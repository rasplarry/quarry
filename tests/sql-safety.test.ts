import { describe, expect, test } from "bun:test";
import { analyzeSql, evaluateSafety, statementRanges, splitSqlStatements } from "../public/sql-statements";
import { bindVariables, findVariables } from "../public/query-variables";

const only = (sql: string) => analyzeSql(sql)[0];

describe("statement kinds", () => {
  test("reads, writes, DDL and session commands", () => {
    expect(only("select 1").kind).toBe("read");
    expect(only("  -- note\nSELECT * FROM t").kind).toBe("read");
    expect(only("insert into t values (1)").kind).toBe("write");
    expect(only("alter table t add column c int").kind).toBe("ddl");
    expect(only("begin").kind).toBe("session");
    expect(only("select * into t2 from t").kind).toBe("write");
    expect(only("explain select 1").kind).toBe("read");
    expect(only("explain analyze delete from t where id = 1").kind).toBe("write");
    expect(only("copy t to stdout").kind).toBe("read");
    expect(only("copy t from stdin").kind).toBe("write");
  });
  test("WITH uses the main command and spots data-modifying CTEs", () => {
    expect(only("with x as (select 1) select * from x").kind).toBe("read");
    expect(only("with recursive x(n) as (select 1 union all select n+1 from x) select * from x").kind).toBe("read");
    expect(only("with d as (delete from t where id = 1 returning *) select * from d").kind).toBe("write");
    expect(only("with x as materialized (select 1), y as (select 2) update t set a = 1 where id in (select * from x)").command).toBe("UPDATE");
  });
  test("comment-only statements are ignored", () => {
    expect(analyzeSql("select 1; -- trailing note")).toHaveLength(1);
    expect(statementRanges("-- a\n;select 1").map((range) => range.hasCode)).toEqual([false, true]);
  });
});

describe("unbounded UPDATE and DELETE", () => {
  test("a bare UPDATE/DELETE is unbounded", () => {
    expect(only("update t set a = 1").unbounded).toEqual(["UPDATE"]);
    expect(only("DELETE FROM t").unbounded).toEqual(["DELETE"]);
    expect(only("delete from t where id = 1").unbounded).toEqual([]);
    expect(only("update t set a = 1 from u where u.id = t.id").unbounded).toEqual([]);
  });
  test("WHERE inside strings, comments or subqueries does not count", () => {
    expect(only("update t set note = 'where x'").unbounded).toEqual(["UPDATE"]);
    expect(only("update t set note = 1 -- where id = 1").unbounded).toEqual(["UPDATE"]);
    expect(only("update t set a = (select b from u where u.id = 1)").unbounded).toEqual(["UPDATE"]);
    expect(only('update "where" set a = 1').unbounded).toEqual(["UPDATE"]);
  });
  test("a CTE's WHERE does not clear the outer command", () => {
    expect(only("with x as (select id from t where a = 1) delete from t").unbounded).toEqual(["DELETE"]);
    expect(only("with d as (delete from t) select 1").unbounded).toEqual(["DELETE"]);
  });
  test("non-command uses of UPDATE/DELETE are ignored", () => {
    expect(only("select * from t for update").unbounded).toEqual([]);
    expect(only("insert into t values (1) on conflict (id) do update set a = 2").unbounded).toEqual([]);
    expect(only("alter table t add foreign key (a) references u on delete cascade on update cascade").unbounded).toEqual([]);
    expect(only("grant update, delete on t to r").unbounded).toEqual([]);
    expect(only("create trigger tr before update or delete on t for each row execute function f()").unbounded).toEqual([]);
  });
  test("multi-statement input is judged per statement", () => {
    const statements = analyzeSql("update t set a = 1 where id = 2; delete from t; select 1");
    expect(statements.map((statement) => statement.unbounded.length)).toEqual([0, 1, 0]);
  });
});

describe("safe mode policies", () => {
  const read = analyzeSql("select 1");
  const write = analyzeSql("update t set a = 1 where id = 1");
  const unbounded = analyzeSql("delete from t");
  test("silent runs, except the unbounded warning", () => {
    expect(evaluateSafety(write, "silent").level).toBe("none");
    expect(evaluateSafety(unbounded, "silent").level).toBe("warn");
    expect(evaluateSafety(unbounded, "silent", { warnUnbounded: false }).level).toBe("none");
  });
  test("read-exempt policies skip reads", () => {
    expect(evaluateSafety(read, "warn-write").level).toBe("none");
    expect(evaluateSafety(write, "warn-write").level).toBe("warn");
    expect(evaluateSafety(read, "confirm-write").level).toBe("none");
    expect(evaluateSafety(write, "confirm-write").level).toBe("confirm");
  });
  test("all-query policies include reads", () => {
    expect(evaluateSafety(read, "warn-all").level).toBe("warn");
    expect(evaluateSafety(read, "confirm-all").level).toBe("confirm");
    expect(evaluateSafety(read, "bogus").level).toBe("none");
  });
});

describe("statement boundaries", () => {
  test("BEGIN ATOMIC bodies keep their semicolons", () => {
    const sql = "create function f() returns int language sql begin atomic select case when true then 1 end; select 2; end; select 3";
    expect(splitSqlStatements(sql)).toHaveLength(2);
  });
  test("textStart points at the statement's first character", () => {
    const sql = "select 1;\n\n  select 2";
    const [, second] = statementRanges(sql);
    expect(sql.slice(second.textStart, second.textStart + 8)).toBe("select 2");
  });
});

describe("line comments", () => {
  test("end at a carriage return like PostgreSQL", () => {
    const ranges = statementRanges("-- note\rDROP TABLE shop.orders;").filter((range) => range.hasCode);
    expect(ranges).toHaveLength(1);
    expect(ranges[0].text).toContain("DROP TABLE");
    expect(analyzeSql("-- note\rDROP TABLE shop.orders;")[0].destructive).toBe(true);
  });
});

describe("query variables", () => {
  test("found outside literals, casts, comments and slices", () => {
    const sql = "select :a, ':b', \":c\", now()::date, arr[1:2], x[1:n] -- :d\n where id = :a and name = :이름";
    expect(findVariables(sql)).toEqual(["a", "이름"]);
  });
  test("repeated variables bind once and values never enter the SQL", () => {
    const bound = bindVariables("select * from t where a = :v or b = :v and c = :w", { v: "x'; drop table t; --", w: null });
    expect(bound.sql).toBe("select * from t where a = $1 or b = $1 and c = $2");
    expect(bound.params).toEqual(["x'; drop table t; --", null]);
  });
  test("other syntaxes", () => {
    expect(findVariables("select ${a}, {{ b }}", "dollar-brace")).toEqual(["a"]);
    expect(bindVariables("select {{ b }}, {{b}}", { b: "1" }, "mustache")).toEqual({ sql: "select $1, $1", params: ["1"] });
  });
  test("missing values are rejected", () => {
    expect(() => bindVariables("select :a", {})).toThrow("No value");
  });
});
