/* Role and privilege SQL builders (pure; covered by tests/admin-sql.test.ts). */

export const TABLE_PRIVILEGES = ["SELECT", "INSERT", "UPDATE", "DELETE", "TRUNCATE", "REFERENCES", "TRIGGER", "MAINTAIN"] as const;
export const COLUMN_PRIVILEGES = ["SELECT", "INSERT", "UPDATE", "REFERENCES"] as const;
export const SEQUENCE_PRIVILEGES = ["USAGE", "SELECT", "UPDATE"] as const;
export const FUNCTION_PRIVILEGES = ["EXECUTE"] as const;
export const SCHEMA_PRIVILEGES = ["USAGE", "CREATE"] as const;
export const DATABASE_PRIVILEGES = ["CONNECT", "CREATE", "TEMPORARY"] as const;
export type PrivilegeScope = "DATABASE" | "SCHEMA" | "TABLE" | "COLUMN" | "SEQUENCE" | "FUNCTION";
export const SCOPE_PRIVILEGES: Record<PrivilegeScope, readonly string[]> = {
  DATABASE: DATABASE_PRIVILEGES, SCHEMA: SCHEMA_PRIVILEGES, TABLE: TABLE_PRIVILEGES,
  COLUMN: COLUMN_PRIVILEGES, SEQUENCE: SEQUENCE_PRIVILEGES, FUNCTION: FUNCTION_PRIVILEGES
};

/** Version gates (server_version_num). */
export const PG16 = 160000;
export const PG17 = 170000;

/** MAINTAIN exists from PostgreSQL 17. */
export const tablePrivileges = (version: number): readonly string[] =>
  (version >= PG17 ? TABLE_PRIVILEGES : TABLE_PRIVILEGES.filter((privilege) => privilege !== "MAINTAIN"));

export interface PrivilegeChange {
  scope: PrivilegeScope;
  /** Schema of a TABLE, COLUMN, SEQUENCE or FUNCTION target. */
  schema?: string;
  /** Table of a COLUMN target. */
  table?: string;
  /** Database, schema, table, column, sequence or function name. */
  name: string;
  /** FUNCTION: identity argument list as pg_get_function_identity_arguments() prints it. */
  args?: string;
  /** FUNCTION: PROCEDURE for prokind 'p'. */
  routine?: "FUNCTION" | "PROCEDURE";
  privilege: string;
  grant: boolean;
}

export interface RoleAttributes {
  login: boolean;
  superuser: boolean;
  createdb: boolean;
  createrole: boolean;
  inherit: boolean;
  replication: boolean;
  bypassrls: boolean;
  connectionLimit: number;
  /** ISO timestamp; null = never expires. */
  validUntil: string | null;
}

export type RoleFlag = Exclude<keyof RoleAttributes, "connectionLimit" | "validUntil">;
export const ROLE_FLAGS: Array<[RoleFlag, string, string]> = [
  ["login", "LOGIN", "Login"], ["superuser", "SUPERUSER", "Superuser"], ["createdb", "CREATEDB", "Create DB"],
  ["createrole", "CREATEROLE", "Create role"], ["inherit", "INHERIT", "Inherit"], ["replication", "REPLICATION", "Replication"],
  ["bypassrls", "BYPASSRLS", "Bypass RLS"]
];

/** PostgreSQL's CREATE ROLE defaults. */
export const ROLE_DEFAULTS: RoleAttributes = {
  login: false, superuser: false, createdb: false, createrole: false, inherit: true, replication: false, bypassrls: false,
  connectionLimit: -1, validUntil: null
};

/** One membership of a role in a group role. inherit/set are only meaningful on PostgreSQL 16+. */
export interface Membership {
  admin: boolean;
  inherit: boolean;
  set: boolean;
}

export function quoteIdent(value: string): string {
  if (typeof value !== "string" || !value || value.includes("\0")) throw new Error("Invalid identifier.");
  return `"${value.replaceAll('"', '""')}"`;
}

/** E'' form when backslashes are present, so the literal is correct regardless of standard_conforming_strings. */
export function quoteLiteral(value: string): string {
  const body = String(value).replaceAll("'", "''");
  return body.includes("\\") ? `E'${body.replaceAll("\\", "\\\\")}'` : `'${body}'`;
}

/* ---------- SCRAM-SHA-256 (RFC 5802 / RFC 7677), as PostgreSQL stores it ---------- */

export const SCRAM_PREFIX = "SCRAM-SHA-256$";
const SCRAM_ITERATIONS = 4096;
const SCRAM_SALT_BYTES = 16;
const NON_ASCII_SPACE = /[\u00A0\u1680\u2000-\u200B\u202F\u205F\u3000]/g;
const MAPPED_TO_NOTHING = /[\u00AD\u034F\u1806\u180B-\u180D\u200B-\u200D\u2060\uFE00-\uFE0F\uFEFF]/g;
const PROHIBITED = /[\p{Cc}\p{Co}\p{Cs}\p{Cn}\u06DD\u070F\u180E\u200C-\u200F\u2028-\u202E\u2060-\u206F\u2FF0-\u2FFB\uFDD0-\uFDEF\uFFF9-\uFFFD\u{1D173}-\u{1D17A}\u{E0001}\u{E0020}-\u{E007F}]/u;

/**
 * SASLprep (RFC 4013) the way PostgreSQL's pg_saslprep applies it before hashing: ASCII is used as is;
 * otherwise non-ASCII spaces become U+0020, "mapped to nothing" characters go, the result is NFKC-normalized,
 * and a prohibited result falls back to the raw password.
 * ponytail: the RFC 3454 bidi rule and Unicode 3.2 "unassigned" table are not mirrored; a password mixing
 * right-to-left and left-to-right letters, or post-3.2 characters, with characters SASLprep rewrites may hash
 * differently from what the server would compute. Port those tables if such passwords matter.
 */
export function saslPrep(password: string): string {
  if (/^[\x00-\x7F]*$/.test(password)) return password;
  const prepared = password.replace(NON_ASCII_SPACE, " ").replace(MAPPED_TO_NOTHING, "").normalize("NFKC");
  return prepared && !PROHIBITED.test(prepared) ? prepared : password;
}

const base64 = (bytes: ArrayBuffer | Uint8Array): string => btoa(String.fromCharCode(...new Uint8Array(bytes)));

/** The verifier PostgreSQL stores for a password: SCRAM-SHA-256$<iterations>:<salt>$<StoredKey>:<ServerKey>. */
export async function scramSha256Verifier(
  password: string,
  salt: Uint8Array<ArrayBuffer> = crypto.getRandomValues(new Uint8Array(SCRAM_SALT_BYTES)),
  iterations = SCRAM_ITERATIONS
): Promise<string> {
  if (!password) throw new Error("Password is empty.");
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new Error("Password hashing needs WebCrypto, which this page does not have.");
  const encoder = new TextEncoder();
  const passwordKey = await subtle.importKey("raw", encoder.encode(saslPrep(password)), "PBKDF2", false, ["deriveBits"]);
  const saltedPassword = await subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, passwordKey, 256);
  const hmacKey = await subtle.importKey("raw", saltedPassword, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const clientKey = await subtle.sign("HMAC", hmacKey, encoder.encode("Client Key"));
  const serverKey = await subtle.sign("HMAC", hmacKey, encoder.encode("Server Key"));
  const storedKey = await subtle.digest("SHA-256", clientKey);
  return `${SCRAM_PREFIX}${iterations}:${base64(salt)}$${base64(storedKey)}:${base64(serverKey)}`;
}

/* ---------- role statements ---------- */

function roleOptions(before: RoleAttributes, after: RoleAttributes, verifier: string): string[] {
  const options = ROLE_FLAGS.filter(([key]) => after[key] !== before[key]).map(([key, keyword]) => (after[key] ? keyword : `NO${keyword}`));
  if (after.connectionLimit !== before.connectionLimit) {
    if (!Number.isInteger(after.connectionLimit) || after.connectionLimit < -1) throw new Error("Connection limit must be an integer of -1 or more.");
    options.push(`CONNECTION LIMIT ${after.connectionLimit}`);
  }
  if (after.validUntil !== before.validUntil) options.push(`VALID UNTIL ${quoteLiteral(after.validUntil ?? "infinity")}`);
  if (verifier) {
    // Plaintext must never reach the review dialog, history or server log: only hashed verifiers are accepted.
    if (!verifier.startsWith(SCRAM_PREFIX)) throw new Error("Passwords must be hashed to a SCRAM-SHA-256 verifier first.");
    options.push(`PASSWORD ${quoteLiteral(verifier)}`);
  }
  return options;
}

/** verifier: from scramSha256Verifier(), never a plaintext password. */
export function createRoleSql(name: string, attributes: RoleAttributes, verifier = ""): string {
  const options = roleOptions(ROLE_DEFAULTS, attributes, verifier);
  return `CREATE ROLE ${quoteIdent(name)}${options.length ? ` WITH ${options.join(" ")}` : ""};`;
}

/** Only changed attributes are emitted; null when nothing changed. */
export function alterRoleSql(name: string, before: RoleAttributes, after: RoleAttributes, verifier = ""): string | null {
  const options = roleOptions(before, after, verifier);
  return options.length ? `ALTER ROLE ${quoteIdent(name)} WITH ${options.join(" ")};` : null;
}

export function renameRoleSql(name: string, newName: string): string {
  return `ALTER ROLE ${quoteIdent(name)} RENAME TO ${quoteIdent(newName)};`;
}

export function dropRoleSql(name: string): string {
  return `DROP ROLE ${quoteIdent(name)};`;
}

/* ---------- memberships ---------- */

const optionSql = (options: Array<[string, boolean]>) => options.map(([word, on]) => `${word} ${on ? "TRUE" : "FALSE"}`).join(", ");

/**
 * GRANT/REVOKE role statements that turn `before` into `after` (group role → options; absent = not a member).
 * PostgreSQL 16+ sets ADMIN/INHERIT/SET per grant, and re-granting with explicit values updates an existing grant;
 * older servers only know WITH ADMIN OPTION.
 */
export function membershipStatements(
  member: string, before: Record<string, Membership>, after: Record<string, Membership>, version: number
): string[] {
  const statements: string[] = [];
  const groups = [...new Set([...Object.keys(before), ...Object.keys(after)])];
  for (const group of groups) {
    const was = before[group];
    const next = after[group];
    const target = `${quoteIdent(group)} TO ${quoteIdent(member)}`;
    if (!next) {
      if (was) statements.push(`REVOKE ${quoteIdent(group)} FROM ${quoteIdent(member)};`);
    } else if (version >= PG16) {
      const changed: Array<[string, boolean]> = (["admin", "inherit", "set"] as const)
        .filter((key) => !was || was[key] !== next[key]).map((key) => [key.toUpperCase(), next[key]]);
      if (changed.length) statements.push(`GRANT ${target} WITH ${optionSql(changed)};`);
    } else if (!was) {
      statements.push(`GRANT ${target}${next.admin ? " WITH ADMIN OPTION" : ""};`);
    } else if (was.admin !== next.admin) {
      statements.push(next.admin ? `GRANT ${target} WITH ADMIN OPTION;` : `REVOKE ADMIN OPTION FOR ${quoteIdent(group)} FROM ${quoteIdent(member)};`);
    }
  }
  return statements;
}

/* ---------- object privileges ---------- */

function objectSql(change: PrivilegeChange): string {
  const qualified = (name: string) => `${quoteIdent(change.schema)}.${quoteIdent(name)}`;
  switch (change.scope) {
    case "DATABASE":
    case "SCHEMA":
      return `${change.scope} ${quoteIdent(change.name)}`;
    case "TABLE":
      return qualified(change.name);
    case "COLUMN":
      return qualified(change.table);
    case "SEQUENCE":
      return `SEQUENCE ${qualified(change.name)}`;
    case "FUNCTION":
      if (typeof (change.args ?? "") !== "string" || change.args?.includes("\0")) throw new Error("Invalid function arguments.");
      return `${change.routine === "PROCEDURE" ? "PROCEDURE" : "FUNCTION"} ${qualified(change.name)}(${change.args ?? ""})`;
  }
}

/**
 * Minimal GRANT/REVOKE statements, one per (object, grant|revoke, scope) with privileges in canonical order.
 * Column privileges on one table share a statement: GRANT SELECT ("a", "b"), UPDATE ("a") ON t TO r.
 */
export function privilegeStatements(role: string, changes: PrivilegeChange[]): string[] {
  const groups = new Map<string, { change: PrivilegeChange; object: string; columns: Map<string, string[]> }>();
  for (const change of changes) {
    if (!SCOPE_PRIVILEGES[change.scope]?.includes(change.privilege)) throw new Error(`Unsupported privilege ${change.privilege} on ${change.scope}.`);
    const object = objectSql(change);
    const key = [change.grant, change.scope, object].join("\0");
    if (!groups.has(key)) groups.set(key, { change, object, columns: new Map() });
    const columns = groups.get(key).columns;
    columns.set(change.privilege, [...(columns.get(change.privilege) ?? []), change.name]);
  }
  return [...groups.values()].map(({ change, object, columns }) => {
    const list = SCOPE_PRIVILEGES[change.scope].filter((privilege) => columns.has(privilege))
      .map((privilege) => (change.scope === "COLUMN" ? `${privilege} (${columns.get(privilege).map(quoteIdent).join(", ")})` : privilege))
      .join(", ");
    return change.grant ? `GRANT ${list} ON ${object} TO ${quoteIdent(role)};` : `REVOKE ${list} ON ${object} FROM ${quoteIdent(role)};`;
  });
}
