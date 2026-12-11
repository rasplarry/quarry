import { describe, expect, test } from "bun:test";
import {
  buildFilterWhere, engineOf, engines, inlineParameters, normalizeSorts, orderByClause, toDriverParams, trimStatement, unsupportedReason
} from "../public/engines";
import { bindable, dropStatements, insertBatches, jsonSafe, nextTransactionState, planTableEdits } from "../src/drivers/generic";
import { checkConstraintsFromSql } from "../src/drivers/sqlite";
import { mysqlErrorStage } from "../src/drivers/mysql";
import { statementRanges } from "../public/sql-statements";

const { postgres: pg, sqlite, duckdb, mysql } = Object.fromEntries(Object.entries(engines).map(([id, engine]) => [id, engine.dialect]));
const where = (dialect, filters, columns = []) => {
  const values = [];
  const sql = buildFilterWhere(dialect, filters, values, "and", columns);
  return { sql, values, inline: inlineParameters(dialect, sql, values) };
};

describe("engine registry", () => {
  test("unknown or missing types are PostgreSQL, like older profiles", () => {
    expect(engineOf(undefined).id).toBe("postgres");
    expect(engineOf("oracle").id).toBe("postgres");
    expect(engineOf("mariadb").label).toBe("MariaDB");
  });
  test("features an engine lacks carry a reason; PostgreSQL lacks none", () => {
    for (const feature of ["processes", "roles", "structureEdit", "deleteIgnoreFk", "dropCascade", "functions", "materializedViews"]) {
      expect(unsupportedReason("postgres", feature as never)).toBe("");
    }
    expect(unsupportedReason("sqlite", "processes")).toContain("database server");
    expect(unsupportedReason("duckdb", "roles")).toContain("database server");
    expect(unsupportedReason("mysql", "processes")).toContain("PostgreSQL only");
    expect(unsupportedReason("mysql", "deleteIgnoreFk")).toBe("");
    expect(unsupportedReason("sqlite", "deleteIgnoreFk")).not.toBe("");
    expect(unsupportedReason("duckdb", "dropCascade")).toBe("");
  });
  test("file engines list their extensions", () => {
    expect(engines.sqlite.file && engines.sqlite.fileExtensions).toContain(".sqlite");
    expect(engines.duckdb.fileExtensions).toContain(".parquet");
    expect(engines.mysql.file).toBe(false);
  });
});

describe("quoting and literals", () => {
  test("identifiers", () => {
    expect(pg.quoteIdent('we"ird')).toBe('"we""ird"');
    expect(sqlite.quoteIdent("고객 로그")).toBe('"고객 로그"');
    expect(duckdb.quoteIdent("Order")).toBe('"Order"');
    expect(mysql.quoteIdent("we`ird")).toBe("`we``ird`");
  });
  test("literals", () => {
    expect(pg.literal("a'b\\c")).toBe("'a''b\\c'");
    expect(sqlite.literal(null)).toBe("NULL");
    expect(duckdb.literal(true)).toBe("TRUE");
    expect(mysql.literal("a'b\\c")).toBe("'a\\'b\\\\c'");
    expect(mysql.literal({ a: 1 })).toBe(`'{"a":1}'`);
  });
  test("placeholders", () => {
    expect([pg.param(2), duckdb.param(2), sqlite.param(2), mysql.param(2)]).toEqual(["$2", "$2", "?2", "?"]);
  });
});

describe("grid filters per dialect", () => {
  const contains = [{ enabled: true, column: "name", operator: "CONTAINS", value: "50%_a" }];
  test("PostgreSQL keeps its ::text/ILIKE form", () => {
    // As before this change, % and _ typed into a match filter act as wildcards.
    expect(where(pg, contains).inline).toBe(`where ("name"::text LIKE '%50%_a%')`);
    expect(where(pg, [{ enabled: true, column: "__any__", operator: "CONTAINS", value: "x" }]).inline).toBe(`where (_q::text ILIKE '%x%')`);
  });
  test("SQLite uses GLOB for case-sensitive matches and LIKE for the rest", () => {
    expect(where(sqlite, contains).inline).toBe(`where (CAST("name" AS TEXT) GLOB '*50%_a*')`);
    expect(where(sqlite, [{ enabled: true, column: "name", operator: "CONTAINS_CI", value: "a%" }]).sql).toBe(`where (CAST("name" AS TEXT) LIKE ?1)`);
    expect(where(sqlite, [{ enabled: true, column: "name", operator: "PREFIX", value: "[a]*" }]).inline).toBe(`where (CAST("name" AS TEXT) GLOB '[[]a]*')`.replace("]*')", "][*]*')"));
  });
  test("DuckDB and MySQL", () => {
    expect(where(duckdb, [{ enabled: true, column: "name", operator: "CONTAINS_CI", value: "ad" }]).inline).toBe(`where (CAST("name" AS VARCHAR) ILIKE '%ad%')`);
    expect(where(mysql, [{ enabled: true, column: "name", operator: "CONTAINS_CI", value: "ad" }]).inline).toBe("where (LOWER(CAST(`name` AS CHAR)) LIKE LOWER('%ad%'))");
    expect(where(mysql, contains).inline).toBe("where (CAST(CAST(`name` AS CHAR) AS BINARY) LIKE CAST('%50%_a%' AS BINARY))");
  });
  test("any-column search spans the listed columns where rows have no text cast", () => {
    const anyColumn = [{ enabled: true, column: "__any__", operator: "NOT CONTAINS", value: "x" }];
    expect(where(sqlite, anyColumn, ["a", "b"]).inline).toBe(`where (NOT (COALESCE(CAST("a" AS TEXT), '') LIKE '%x%' OR COALESCE(CAST("b" AS TEXT), '') LIKE '%x%'))`);
    expect(where(mysql, anyColumn).sql).toBe("");
  });
  test("comparison, IN, BETWEEN and null checks bind values in order", () => {
    const filters = [
      { enabled: true, column: "id", operator: "IN", value: "1, 2" },
      { enabled: true, column: "total", operator: "BETWEEN", value: "5", value2: "9" },
      { enabled: true, column: "note", operator: "IS NULL" },
      { enabled: false, column: "id", operator: "=", value: "skip" }
    ];
    const result = where(mysql, filters);
    expect(result.sql).toBe("where (`id` IN (?, ?)) and (`total` BETWEEN ? AND ?) and (`note` IS NULL)");
    expect(result.values).toEqual(["1", "2", "5", "9"]);
    expect(where(sqlite, filters).sql).toBe(`where ("id" IN (?1, ?2)) and ("total" BETWEEN ?3 AND ?4) and ("note" IS NULL)`);
  });
  test("a raw SQL filter stays one condition", () => {
    expect(() => where(sqlite, [{ enabled: true, column: "__sql__", operator: "SQL", value: "1=1; drop table t" }])).toThrow("single condition");
    expect(() => where(mysql, [{ enabled: true, column: "__sql__", operator: "SQL", value: "(a = 1" }])).toThrow("unclosed");
  });
});

describe("sorting", () => {
  test("first key wins, duplicates drop, MySQL has no NULLS ordering", () => {
    const keys = normalizeSorts([{ column: "a", direction: "DESC" }, { column: "a" }, { column: "b", direction: "x" }]);
    expect(keys).toEqual([{ column: "a", direction: "desc" }, { column: "b", direction: "asc" }]);
    expect(orderByClause(pg, keys)).toBe(`ORDER BY "a" DESC NULLS LAST, "b" ASC NULLS FIRST`);
    expect(orderByClause(mysql, keys)).toBe("ORDER BY `a` DESC, `b` ASC");
    expect(orderByClause(sqlite, [])).toBe("");
  });
});

describe("parameters", () => {
  test("inlining skips placeholders inside strings and comments", () => {
    expect(inlineParameters(pg, "select $1, '$2' -- $3\n, $2", ["a", 2])).toBe("select 'a', '$2' -- $3\n, 2");
    expect(inlineParameters(sqlite, "select ?2, ?1, '?1'", ["x", null])).toBe("select NULL, 'x', '?1'");
    expect(inlineParameters(mysql, "select ?, ?, '?'", ["it's", true])).toBe("select 'it\\'s', TRUE, '?'");
  });
  test("query variables ($n) become each driver's placeholders", () => {
    expect(toDriverParams(pg, "select $1", [1])).toEqual({ sql: "select $1", params: [1] });
    expect(toDriverParams(duckdb, "select $2, $1", [1, 2])).toEqual({ sql: "select $2, $1", params: [1, 2] });
    expect(toDriverParams(sqlite, "select $2, $1, '$1'", [1, 2])).toEqual({ sql: "select ?2, ?1, '$1'", params: [1, 2] });
    expect(toDriverParams(mysql, "select $2, $1, $2", ["a", "b"])).toEqual({ sql: "select ?, ?, ?", params: ["b", "a", "b"] });
  });
  test("trailing semicolons are trimmed for single-statement drivers", () => {
    expect(trimStatement("  select 1 ;\n ")).toBe("select 1");
  });
});

describe("grid edit plans", () => {
  const types = new Map([["id", "INTEGER"], ["name", "TEXT"], ["price", "DOUBLE"], ["doc", "json"]]);
  const update = (column, value, originalValue) => ({ action: "update", pkValues: { id: 7 }, column, value, originalValue });

  test("updates group per row and guard unchanged originals null-safely", () => {
    const { statements } = planTableEdits("sqlite", `"main"."t"`, ["id"], types, [update("name", "B", "A"), update("price", 2, 1.1), update("doc", "{}", null)]);
    expect(statements).toHaveLength(1);
    expect(statements[0].sql).toBe(`UPDATE "main"."t" SET "name" = ?1, "price" = ?2, "doc" = ?3 WHERE "id" IS ?4 AND "name" IS ?5`);
    expect(statements[0].values).toEqual(["B", 2, "{}", 7, "A"]);
    expect(statements[0].expectOne).toBe(true);
  });
  test("each dialect compares keys its own null-safe way", () => {
    expect(planTableEdits("mysql", "`d`.`t`", ["id"], types, [update("name", "B", null)]).statements[0].sql).toBe("UPDATE `d`.`t` SET `name` = ? WHERE `id` <=> ? AND `name` <=> ?");
    expect(planTableEdits("duckdb", `"main"."t"`, ["id"], types, [{ action: "delete", pkValues: { id: 1 } }]).statements[0].sql).toBe(`DELETE FROM "main"."t" WHERE "id" IS NOT DISTINCT FROM $1`);
  });
  test("inserts list their columns, or use defaults", () => {
    const plan = (engine) => planTableEdits(engine, "t", [], types, [{ action: "insert", values: { name: "x", __rowId: 1 } }, { action: "insert", values: {} }]).statements;
    expect(plan("sqlite").map((statement) => statement.sql)).toEqual([`INSERT INTO t ("name") VALUES (?1)`, "INSERT INTO t DEFAULT VALUES"]);
    expect(plan("mysql").map((statement) => statement.sql)).toEqual(["INSERT INTO t (`name`) VALUES (?)", "INSERT INTO t () VALUES ()"]);
  });
  test("tables without a primary key only take inserts", () => {
    expect(() => planTableEdits("sqlite", "t", [], types, [update("name", "B", "A")])).toThrow("no primary key");
    expect(() => planTableEdits("sqlite", "t", ["id"], types, [update("gone", "B", "A")])).toThrow("no longer exists");
  });
  test("ignoring foreign keys works on MySQL and is refused with a reason elsewhere", () => {
    const changes = [{ action: "deleteIgnoreFk", pkValues: { id: 1 } }];
    const { statements } = planTableEdits("mariadb", "t", ["id"], types, changes);
    expect(statements.map((statement) => statement.sql)).toEqual(["SET FOREIGN_KEY_CHECKS = 0", "DELETE FROM t WHERE `id` <=> ?", "SET FOREIGN_KEY_CHECKS = 1"]);
    expect(statements.at(-1).always).toBe(true);
    expect(() => planTableEdits("sqlite", "t", ["id"], types, changes)).toThrow(unsupportedReason("sqlite", "deleteIgnoreFk"));
    expect(() => planTableEdits("duckdb", "t", ["id"], types, changes)).toThrow(unsupportedReason("duckdb", "deleteIgnoreFk"));
  });
});

describe("imports and drops", () => {
  test("insert batches stay under the bound-value limit", () => {
    const columns = Array.from({ length: 200 }, (_, index) => `c${index}`);
    const rows = Array.from({ length: 401 }, (_, index) => Object.fromEntries(columns.map((column) => [column, index])));
    const batches = insertBatches("sqlite", "t", columns, rows);
    expect(batches.map((batch) => batch.values.length)).toEqual([32000, 32000, 16200]);
    expect(batches[0].sql.startsWith(`INSERT INTO t ("c0", `)).toBe(true);
    expect(batches[2].sql.endsWith("?16200)")).toBe(true);
    expect(insertBatches("mysql", "t", ["a"], [{ a: 1 }, {}])).toEqual([{ sql: "INSERT INTO t (`a`) VALUES (?), (?)", values: [1, null] }]);
  });
  test("drops use CASCADE only where the engine has it", () => {
    const changes = [{ schema: "main", name: "v", type: "VIEW", cascade: true }, { schema: "main", name: "t", type: "BASE TABLE", cascade: true }, { name: "skipped" }];
    expect(dropStatements("sqlite", changes)).toEqual([`DROP VIEW IF EXISTS "main"."v"`, `DROP TABLE IF EXISTS "main"."t"`]);
    expect(dropStatements("duckdb", changes)[1]).toBe(`DROP TABLE IF EXISTS "main"."t" CASCADE`);
    expect(dropStatements("mysql", changes)[1]).toBe("DROP TABLE IF EXISTS `main`.`t`");
  });
});

describe("driver values and transaction state", () => {
  test("values become JSON-safe and bindable", () => {
    expect(jsonSafe(5n)).toBe(5);
    expect(jsonSafe(9007199254740993n)).toBe("9007199254740993");
    expect(jsonSafe(new Uint8Array([1, 255]))).toBe("\\x01ff");
    expect(jsonSafe([1n, null])).toEqual([1, null]);
    expect([bindable(true), bindable(undefined), bindable({ a: 1 }), bindable("x")]).toEqual([1, null, '{"a":1}', "x"]);
  });
  test("transaction state follows BEGIN, COMMIT, ROLLBACK and MySQL's implicit commits", () => {
    expect(nextTransactionState("idle", "/* c */ begin", false, "sqlite")).toBe("active");
    expect(nextTransactionState("idle", "START TRANSACTION READ ONLY", false, "mysql")).toBe("active");
    expect(nextTransactionState("active", "rollback to savepoint a", false, "sqlite")).toBe("active");
    expect(nextTransactionState("active", "ROLLBACK", false, "sqlite")).toBe("idle");
    expect(nextTransactionState("active", "create table t (a int)", false, "mysql")).toBe("idle");
    expect(nextTransactionState("active", "create table t (a int)", false, "duckdb")).toBe("active");
    expect(nextTransactionState("active", "select 1/0", true, "duckdb")).toBe("failed");
    expect(nextTransactionState("idle", "select x", true, "duckdb")).toBe("idle");
  });
});

describe("statement splitting", () => {
  const split = (sql) => statementRanges(sql).filter((range) => range.hasCode).map((range) => range.text);
  test("a trigger body stays one statement, including CASE … END inside it", () => {
    const trigger = "CREATE TEMP TRIGGER t AFTER INSERT ON a BEGIN UPDATE b SET n = CASE WHEN new.x THEN 1 ELSE 0 END; DELETE FROM c; END";
    expect(split(`${trigger}; select 1; begin; commit`)).toEqual([trigger, "select 1", "begin", "commit"]);
  });
  test("PostgreSQL triggers and BEGIN ATOMIC bodies split as before", () => {
    expect(split("create trigger t before insert on a for each row execute function f(); select 1")).toEqual(["create trigger t before insert on a for each row execute function f()", "select 1"]);
    expect(split("create function f() returns int begin atomic select 1; end; select 2")).toEqual(["create function f() returns int begin atomic select 1; end", "select 2"]);
  });
});

describe("engine-specific helpers", () => {
  test("SQLite CHECK constraints come from the table's SQL", () => {
    const sql = `CREATE TABLE "t" (a int CHECK (a > 0), b text, CONSTRAINT b_len CHECK (length(b) < 10), c text default 'check(x)', CHECK (a <> (b + 1)))`;
    expect(checkConstraintsFromSql(sql, "t")).toEqual([
      { name: "t_check", definition: "CHECK (a > 0)" },
      { name: "b_len", definition: "CHECK (length(b) < 10)" },
      { name: "t_check2", definition: "CHECK (a <> (b + 1))" }
    ]);
    expect(checkConstraintsFromSql("CREATE TABLE t (a int)", "t")).toEqual([]);
  });
  test("MySQL errors map to diagnosis steps", () => {
    expect(mysqlErrorStage({ code: "ENOTFOUND" })).toBe("dns");
    expect(mysqlErrorStage({ code: "ECONNREFUSED" })).toBe("tcp");
    expect(mysqlErrorStage({ code: "HANDSHAKE_NO_SSL_SUPPORT" })).toBe("tls");
    expect(mysqlErrorStage({ code: "ER_ACCESS_DENIED_ERROR" })).toBe("auth");
    expect(mysqlErrorStage({ code: "ER_BAD_DB_ERROR" })).toBe("database");
    expect(mysqlErrorStage({ code: "X", stage: "ssh" })).toBe("ssh");
    expect(mysqlErrorStage({ code: "ER_PARSE_ERROR" })).toBe("");
  });
});
