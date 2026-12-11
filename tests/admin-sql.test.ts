import { describe, expect, test } from "bun:test";
import { formatDuration } from "../public/admin/process-panel";
import {
  ROLE_DEFAULTS, alterRoleSql, createRoleSql, dropRoleSql, membershipStatements, privilegeStatements, quoteIdent, quoteLiteral,
  renameRoleSql, saslPrep, scramSha256Verifier, tablePrivileges
} from "../public/admin/role-sql";

/** A well-formed verifier; role builders refuse anything else as a password. */
const VERIFIER = "SCRAM-SHA-256$4096:c2FsdA==$a2V5:c2Vy";
const char = (code: number) => String.fromCharCode(code);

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
    expect(createRoleSql('App "Reader"', { ...ROLE_DEFAULTS, login: true, inherit: false, connectionLimit: 5 }, VERIFIER))
      .toBe(`CREATE ROLE "App ""Reader""" WITH LOGIN NOINHERIT CONNECTION LIMIT 5 PASSWORD '${VERIFIER}';`);
  });
  test("ALTER ROLE diffs attributes and returns null when unchanged", () => {
    const before = { ...ROLE_DEFAULTS, login: true, validUntil: "2027-01-01T00:00:00.000Z" };
    expect(alterRoleSql("r", before, before)).toBeNull();
    expect(alterRoleSql("Ünïcode", before, { ...before, login: false, createdb: true, validUntil: null }))
      .toBe(`ALTER ROLE "Ünïcode" WITH NOLOGIN CREATEDB VALID UNTIL 'infinity';`);
    expect(alterRoleSql("r", before, { ...before, validUntil: "2030-06-01T12:00:00.000Z" }, VERIFIER))
      .toBe(`ALTER ROLE "r" WITH VALID UNTIL '2030-06-01T12:00:00.000Z' PASSWORD '${VERIFIER}';`);
    expect(() => alterRoleSql("r", before, { ...before, connectionLimit: 1.5 })).toThrow("Connection limit");
    expect(() => alterRoleSql("r", before, { ...before, connectionLimit: -2 })).toThrow("Connection limit");
  });
  test("a plaintext password is refused", () => {
    expect(() => createRoleSql("r", ROLE_DEFAULTS, "hunter2")).toThrow("SCRAM-SHA-256");
    expect(() => alterRoleSql("r", ROLE_DEFAULTS, ROLE_DEFAULTS, "hunter2")).toThrow("SCRAM-SHA-256");
  });
  test("DROP ROLE and RENAME quote the names", () => {
    expect(dropRoleSql('x"; DROP TABLE t; --')).toBe('DROP ROLE "x""; DROP TABLE t; --";');
    expect(renameRoleSql("old", 'new "name"')).toBe('ALTER ROLE "old" RENAME TO "new ""name""";');
  });
});

describe("SCRAM-SHA-256 verifiers", () => {
  // Made by PostgreSQL 18 (password_encryption = scram-sha-256) and read back from pg_authid.rolpassword.
  const vectors: Array<[string, string]> = [
    ["pencil", "SCRAM-SHA-256$4096:1VEcwlqRQKT0NadkgbGDDg==$x9o0Fjf1+fuj1o9NsYB673sSEU8X2Azh1JVbgG5qjVY=:yyf8dxcsjOdtu6yihISLp6hvCHpC9dkGX2Taj5PYMqA="],
    // NBSP, soft hyphen and a full-width letter: SASLprep turns this into "päss wördA" before hashing.
    [`päss${char(0xa0)}wörd${char(0xad)}${char(0xff21)}`, "SCRAM-SHA-256$4096:RpRYtIkZwMLark4YUrP88g==$4CxY9il06MZP6GGqC99OCczn+15xUwUYvaEq/P/Pl7A=:7yQAUetBFAYWc6UxXHhecbQLpD43rNQLa9J/QCk5HdM="],
    [`it's${char(92)}x`, "SCRAM-SHA-256$4096:cs+OUFw8Cny3oCnVtcYBmg==$CGuJvWhFT0qi2+LrFUuJIUwvBQ1rW4TixsLO8tPRKRU=:Hct3orsHpyhbmUVTGoPyDn4o+4skrwUihkydoskBPrg="]
  ];
  const saltOf = (verifier: string) => Uint8Array.from(atob(verifier.split(":")[1].split("$")[0]), (c) => c.charCodeAt(0));

  test.each(vectors)("matches the server's verifier for %p", async (password, expected) => {
    expect(await scramSha256Verifier(password, saltOf(expected))).toBe(expected);
  });
  test("random salt, PostgreSQL's format, plaintext nowhere in the SQL", async () => {
    const first = await scramSha256Verifier("hunter2");
    expect(first).toMatch(/^SCRAM-SHA-256\$4096:[A-Za-z0-9+/]{22}==\$[A-Za-z0-9+/]{43}=:[A-Za-z0-9+/]{43}=$/);
    expect(await scramSha256Verifier("hunter2")).not.toBe(first);
    const sql = createRoleSql("r", { ...ROLE_DEFAULTS, login: true }, first);
    expect(sql).toBe(`CREATE ROLE "r" WITH LOGIN PASSWORD '${first}';`);
    expect(sql).not.toContain("hunter2");
    await expect(scramSha256Verifier("")).rejects.toThrow("empty");
  });
  test("SASLprep follows pg_saslprep", () => {
    expect(saslPrep("ascii stays as is")).toBe("ascii stays as is");
    expect(saslPrep(`e${char(0x301)}`)).toBe(char(0xe9));
    // A prohibited character (here a control character) makes PostgreSQL hash the raw password.
    const prohibited = `e${char(0x301)}${char(7)}`;
    expect(saslPrep(prohibited)).toBe(prohibited);
  });
});

describe("memberships", () => {
  const plain = { admin: false, inherit: true, set: true };
  test("PostgreSQL 16+ grants with explicit options and re-grants only what changed", () => {
    expect(membershipStatements("app", { readers: plain, writers: plain, old: plain },
      { readers: { ...plain, admin: true, set: false }, writers: plain, 'Odd "Group"': { admin: false, inherit: false, set: true } }, 180004))
      .toEqual([
        'GRANT "readers" TO "app" WITH ADMIN TRUE, SET FALSE;',
        'REVOKE "old" FROM "app";',
        'GRANT "Odd ""Group""" TO "app" WITH ADMIN FALSE, INHERIT FALSE, SET TRUE;'
      ]);
  });
  test("older servers only know ADMIN OPTION", () => {
    expect(membershipStatements("app", { a: plain, b: { ...plain, admin: true } },
      { a: { ...plain, admin: true, inherit: false }, b: plain, c: { ...plain, admin: true } }, 150008))
      .toEqual([
        'GRANT "a" TO "app" WITH ADMIN OPTION;',
        'REVOKE ADMIN OPTION FOR "b" FROM "app";',
        'GRANT "c" TO "app" WITH ADMIN OPTION;'
      ]);
  });
  test("no changes, no statements", () => {
    expect(membershipStatements("app", { a: plain }, { a: { ...plain } }, 180004)).toEqual([]);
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
  test("column privileges share one statement per table and direction", () => {
    expect(privilegeStatements("r", [
      { scope: "COLUMN", schema: "s", table: "t", name: "b", privilege: "UPDATE", grant: true },
      { scope: "COLUMN", schema: "s", table: "t", name: "a", privilege: "SELECT", grant: true },
      { scope: "COLUMN", schema: "s", table: "t", name: 'b"', privilege: "SELECT", grant: true },
      { scope: "COLUMN", schema: "s", table: "t", name: "a", privilege: "REFERENCES", grant: false },
      { scope: "TABLE", schema: "s", name: "t", privilege: "MAINTAIN", grant: true }
    ])).toEqual([
      'GRANT SELECT ("a", "b"""), UPDATE ("b") ON "s"."t" TO "r";',
      'REVOKE REFERENCES ("a") ON "s"."t" FROM "r";',
      'GRANT MAINTAIN ON "s"."t" TO "r";'
    ]);
    expect(() => privilegeStatements("r", [{ scope: "COLUMN", schema: "s", table: "t", name: "a", privilege: "DELETE", grant: true }])).toThrow("Unsupported");
  });
  test("sequences, functions and procedures", () => {
    expect(privilegeStatements("r", [
      { scope: "SEQUENCE", schema: "s", name: "ids", privilege: "UPDATE", grant: true },
      { scope: "SEQUENCE", schema: "s", name: "ids", privilege: "USAGE", grant: true },
      { scope: "FUNCTION", schema: "s", name: "f", args: "a integer, b text", privilege: "EXECUTE", grant: false },
      { scope: "FUNCTION", schema: "s", name: "f", args: "", privilege: "EXECUTE", grant: true },
      { scope: "FUNCTION", schema: "s", name: "p", args: "x integer", routine: "PROCEDURE", privilege: "EXECUTE", grant: true }
    ])).toEqual([
      'GRANT USAGE, UPDATE ON SEQUENCE "s"."ids" TO "r";',
      'REVOKE EXECUTE ON FUNCTION "s"."f"(a integer, b text) FROM "r";',
      'GRANT EXECUTE ON FUNCTION "s"."f"() TO "r";',
      'GRANT EXECUTE ON PROCEDURE "s"."p"(x integer) TO "r";'
    ]);
    expect(() => privilegeStatements("r", [{ scope: "SEQUENCE", schema: "s", name: "ids", privilege: "EXECUTE", grant: true }])).toThrow("Unsupported");
  });
  test("MAINTAIN only from PostgreSQL 17", () => {
    expect(tablePrivileges(160004)).not.toContain("MAINTAIN");
    expect(tablePrivileges(170000)).toContain("MAINTAIN");
  });
});

test("durations", () => {
  expect([null, 0.4, 59.9, 64, 3725, 90061].map(formatDuration)).toEqual(["", "0s", "59s", "1m 04s", "1h 02m", "1d 1h"]);
});
