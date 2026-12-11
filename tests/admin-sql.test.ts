import { describe, expect, test } from "bun:test";
import {
  ROLE_DEFAULTS, alterRoleSql, createRoleSql, dropRoleSql, formatDuration, privilegeStatements, quoteIdent, quoteLiteral
} from "../public/admin-panels";

describe("quoting", () => {
  test("identifiers keep case, unicode and doubled quotes", () => {
    expect(quoteIdent("Reporting")).toBe('"Reporting"');
    expect(quoteIdent('my "odd" role')).toBe('"my ""odd"" role"');
    expect(quoteIdent("고객 메모")).toBe('"고객 메모"');
    expect(() => quoteIdent("")).toThrow();
    expect(() => quoteIdent("a\0b")).toThrow();
  });
  test("literals double quotes and use E'' for backslashes", () => {
    expect(quoteLiteral("it's")).toBe("'it''s'");
    expect(quoteLiteral("a\\b'c")).toBe("E'a\\\\b''c'");
  });
});

describe("role statements", () => {
  test("CREATE ROLE emits only non-default options", () => {
    expect(createRoleSql("plain", ROLE_DEFAULTS)).toBe('CREATE ROLE "plain";');
    expect(createRoleSql('App "Reader"', { ...ROLE_DEFAULTS, login: true, inherit: false, connectionLimit: 5 }, "p'w"))
      .toBe(`CREATE ROLE "App ""Reader""" WITH LOGIN NOINHERIT CONNECTION LIMIT 5 PASSWORD 'p''w';`);
  });
  test("ALTER ROLE diffs attributes and returns null when unchanged", () => {
    const before = { ...ROLE_DEFAULTS, login: true, validUntil: "2027-01-01T00:00:00.000Z" };
    expect(alterRoleSql("r", before, before)).toBeNull();
    expect(alterRoleSql("Ünïcode", before, { ...before, login: false, createdb: true, validUntil: null }))
      .toBe(`ALTER ROLE "Ünïcode" WITH NOLOGIN CREATEDB VALID UNTIL 'infinity';`);
    expect(alterRoleSql("r", before, { ...before, validUntil: "2030-06-01T12:00:00.000Z" }, "new"))
      .toBe(`ALTER ROLE "r" WITH VALID UNTIL '2030-06-01T12:00:00.000Z' PASSWORD 'new';`);
    expect(() => alterRoleSql("r", before, { ...before, connectionLimit: 1.5 })).toThrow("Connection limit");
    expect(() => alterRoleSql("r", before, { ...before, connectionLimit: -2 })).toThrow("Connection limit");
  });
  test("DROP ROLE quotes the name", () => {
    expect(dropRoleSql('x"; DROP TABLE t; --')).toBe('DROP ROLE "x""; DROP TABLE t; --";');
  });
});

describe("GRANT / REVOKE", () => {
  test("groups per object and direction, privileges in canonical order", () => {
    const statements = privilegeStatements("Reader", [
      { scope: "TABLE", schema: "shop", name: "orders", privilege: "INSERT", grant: true },
      { scope: "TABLE", schema: "shop", name: "orders", privilege: "SELECT", grant: true },
      { scope: "TABLE", schema: "shop", name: "orders", privilege: "DELETE", grant: false },
      { scope: "TABLE", schema: "shop", name: "고객 메모", privilege: "SELECT", grant: true },
      { scope: "SCHEMA", name: "shop", privilege: "USAGE", grant: true },
      { scope: "DATABASE", name: "quarry_test", privilege: "TEMPORARY", grant: false },
      { scope: "DATABASE", name: "quarry_test", privilege: "CONNECT", grant: false }
    ]);
    expect(statements).toEqual([
      'GRANT SELECT, INSERT ON "shop"."orders" TO "Reader";',
      'REVOKE DELETE ON "shop"."orders" FROM "Reader";',
      'GRANT SELECT ON "shop"."고객 메모" TO "Reader";',
      'GRANT USAGE ON SCHEMA "shop" TO "Reader";',
      'REVOKE CONNECT, TEMPORARY ON DATABASE "quarry_test" FROM "Reader";'
    ]);
  });
  test("role and object names with quotes are escaped", () => {
    expect(privilegeStatements('we"ird', [{ scope: "TABLE", schema: 'S"', name: 'T"', privilege: "TRIGGER", grant: true }]))
      .toEqual(['GRANT TRIGGER ON "S"""."T""" TO "we""ird";']);
  });
  test("unknown privileges and missing table schema are rejected", () => {
    expect(() => privilegeStatements("r", [{ scope: "TABLE", schema: "s", name: "t", privilege: "ALL; DROP", grant: true }])).toThrow("Unsupported");
    expect(() => privilegeStatements("r", [{ scope: "SCHEMA", name: "s", privilege: "SELECT", grant: true }])).toThrow("Unsupported");
    expect(() => privilegeStatements("r", [{ scope: "TABLE", name: "t", privilege: "SELECT", grant: true }])).toThrow();
  });
  test("no changes, no statements", () => {
    expect(privilegeStatements("r", [])).toEqual([]);
  });
});

test("durations", () => {
  expect([null, 0.4, 59.9, 64, 3725, 90061].map(formatDuration)).toEqual(["", "0s", "59s", "1m 04s", "1h 02m", "1d 1h"]);
});
