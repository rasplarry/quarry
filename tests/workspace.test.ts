import { describe, expect, test } from "bun:test";
import { parseCellInput, parseCsvRows, rowMatches, rowsForExport, sameValue } from "../public/grid-values";
import { splitSqlStatements, statementAtCursor } from "../public/sql-statements";

describe("row value contracts", () => {
  test("an unchanged editor preserves the actual value type", () => {
    for (const value of [null, undefined, false, 0, 12, "", { nested: [1, true] }]) {
      const input = value == null ? "" : typeof value === "object" ? JSON.stringify(value, null, 2) : String(value);
      expect(parseCellInput(input, value)).toEqual(value);
    }
  });
  test("empty text is distinct from NULL and JSON is validated", () => {
    expect(parseCellInput("", "before")).toBe("");
    expect(parseCellInput('{"a":2}', { a: 1 })).toEqual({ a: 2 });
    expect(() => parseCellInput("invalid", null, "jsonb")).toThrow("valid JSON");
    expect(sameValue(null, "")).toBe(false);
  });
  test("search sees nested JSON; export excludes internal edit metadata", () => {
    const fields = [{ name: "payload" }];
    const row = { payload: { note: "검색 Target" }, __rowKey: "private" };
    expect(rowMatches(fields, row, "검색 target")).toBe(true);
    expect(rowMatches(fields, row, "private")).toBe(false);
    expect(rowsForExport(fields, [row])).toEqual([{ payload: row.payload }]);
  });
});

describe("CSV import validation", () => {
  test("quoted commas, newlines, CRLF, empty strings and escaped quotes", () => {
    expect(parseCsvRows('id,body\r\n1,"a,b\nnext ""line"""\r\n2,')).toEqual([{ id: "1", body: 'a,b\nnext "line"' }, { id: "2", body: "" }]);
  });
  test("malformed input fails without dropping or shifting columns", () => {
    for (const source of ['a,,b\n1,2,3', 'a,a\n1,2', 'a,b\n1', 'a,b\n1,"oops', 'a,b\n1,"ok"bad']) expect(() => parseCsvRows(source)).toThrow();
  });
  test("quoted empty single-column rows are retained", () => {
    expect(parseCsvRows('\uFEFF"body"\n""\nvalue')).toEqual([{ body: "" }, { body: "value" }]);
  });
  test("BOM and heterogeneous whitespace", () => {
    expect(parseCsvRows('\uFEFFid,body\n1,  text  \n')).toEqual([{ id: "1", body: "  text  " }]);
  });
});

describe("SQL execution boundaries", () => {
  test("literals, quoted identifiers and dollar-quoted procedure bodies", () => {
    const sql = `SELECT 'a;b', "semi;column"; DO $body$ BEGIN RAISE NOTICE 'hello;'; END $body$; SELECT 3;`;
    expect(splitSqlStatements(sql)).toHaveLength(3);
    expect(statementAtCursor(sql, sql.indexOf("a;b") + 1)).toContain("SELECT 'a;b'");
    expect(statementAtCursor(sql, sql.indexOf("RAISE"))).toContain("DO $body$");
  });
  test("nested comments and escape strings do not split a statement", () => {
    expect(splitSqlStatements("/* a /* ; */ b ; */ SELECT E'it\\'s;valid'; SELECT 2")).toHaveLength(2);
  });
  test("trailing whitespace selects the last statement", () => {
    expect(statementAtCursor("SELECT 1; SELECT 2;  ", 20)).toBe("SELECT 2");
  });
});
