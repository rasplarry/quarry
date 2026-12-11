/**
 * Database engines Quarry can open, the features each one lacks, and the SQL
 * dialect helpers shared by the server drivers and the browser (filter SQL,
 * previews, quoting). Pure functions only: no Node or DOM imports.
 */
import { tokenizeSql } from "./sql-statements";

export type EngineId = "postgres" | "sqlite" | "duckdb" | "mysql" | "mariadb";

/** Workspace features that are not available on every engine. */
export type EngineFeature = "processes" | "roles" | "structureEdit" | "deleteIgnoreFk" | "dropCascade" | "ssh" | "functions" | "materializedViews";

export interface SqlDialect {
  quoteIdent(name: string): string;
  /** Placeholder for the n-th (1-based) bound value. Values are pushed in order of appearance. */
  param(n: number): string;
  literal(value: unknown): string;
  textCast(expr: string): string;
  /** `expr [NOT] LIKE pattern`. `raw` means the pattern is the user's own LIKE pattern. */
  like(expr: string, pattern: string, options: { ci: boolean; negate?: boolean; raw?: boolean }): string;
  /** The bound value for a contains/prefix/suffix match. */
  pattern(kind: MatchKind, value: string, ci: boolean): string;
  /** Null-safe equality. */
  same(left: string, right: string): string;
  /** Supports ORDER BY … NULLS FIRST/LAST. */
  nullsOrder: boolean;
  /** Can cast a whole row alias to text (PostgreSQL `_q::text`). */
  rowText: boolean;
}

export type MatchKind = "contains" | "prefix" | "suffix";

export interface EngineInfo {
  id: EngineId;
  label: string;
  /** Opens a local file instead of a server. */
  file: boolean;
  fileExtensions?: string[];
  defaultPort?: number;
  defaultUser?: string;
  defaultDatabase?: string;
  dialect: SqlDialect;
  /** Reasons shown for features this engine does not support. */
  unsupported: Partial<Record<EngineFeature, string>>;
}

function assertIdent(value: unknown): string {
  if (typeof value !== "string" || value.length === 0 || value.includes("\0")) throw new Error("Invalid database identifier.");
  return value;
}

function standardLiteral(value: unknown): string {
  if (value === null || value === undefined) return "NULL";
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value === "bigint") return String(value);
  const text = typeof value === "object" ? JSON.stringify(value) : String(value);
  return `'${text.replaceAll("'", "''")}'`;
}

function likePattern(kind: MatchKind, value: string): string {
  return kind === "contains" ? `%${value}%` : kind === "prefix" ? `${value}%` : `%${value}`;
}

const postgres: SqlDialect = {
  quoteIdent: (name) => `"${assertIdent(name).replaceAll('"', '""')}"`,
  param: (n) => `$${n}`,
  literal: standardLiteral,
  textCast: (expr) => `${expr}::text`,
  like: (expr, pattern, { ci, negate }) => `${expr} ${negate ? "NOT " : ""}${ci ? "ILIKE" : "LIKE"} ${pattern}`,
  pattern: likePattern,
  same: (left, right) => `${left} IS NOT DISTINCT FROM ${right}`,
  nullsOrder: true,
  rowText: true
};

const duckdb: SqlDialect = { ...postgres, textCast: (expr) => `CAST(${expr} AS VARCHAR)`, rowText: false };

/** GLOB is SQLite's case-sensitive match; its wildcards in the value are bracketed. */
const globEscape = (value: string) => value.replace(/[*?[]/g, (char) => `[${char}]`);

const sqlite: SqlDialect = {
  ...postgres,
  param: (n) => `?${n}`,
  textCast: (expr) => `CAST(${expr} AS TEXT)`,
  // SQLite's LIKE ignores ASCII case, so ILIKE maps to LIKE and case-sensitive matches use GLOB.
  like: (expr, pattern, { ci, negate, raw }) => `${expr} ${negate ? "NOT " : ""}${ci || raw ? "LIKE" : "GLOB"} ${pattern}`,
  pattern: (kind, value, ci) => {
    if (ci) return likePattern(kind, value);
    const glob = globEscape(value);
    return kind === "contains" ? `*${glob}*` : kind === "prefix" ? `${glob}*` : `*${glob}`;
  },
  same: (left, right) => `${left} IS ${right}`,
  rowText: false
};

const mysqlEscapes: Record<string, string> = { "\0": "\\0", "\n": "\\n", "\r": "\\r", "\x1a": "\\Z", "'": "\\'", "\\": "\\\\" };

const mysql: SqlDialect = {
  quoteIdent: (name) => `\`${assertIdent(name).replaceAll("`", "``")}\``,
  param: () => "?",
  // Default sql_mode: backslash escapes. Literals are only used for previews; execution binds values.
  literal: (value) => typeof value === "string" || (typeof value === "object" && value !== null)
    ? `'${(typeof value === "string" ? value : JSON.stringify(value)).replace(/[\0\n\r\x1a'\\]/g, (char) => mysqlEscapes[char])}'`
    : standardLiteral(value),
  textCast: (expr) => `CAST(${expr} AS CHAR)`,
  like: (expr, pattern, { ci, negate }) => ci
    ? `LOWER(${expr}) ${negate ? "NOT " : ""}LIKE LOWER(${pattern})`
    : `CAST(${expr} AS BINARY) ${negate ? "NOT " : ""}LIKE CAST(${pattern} AS BINARY)`,
  pattern: likePattern,
  same: (left, right) => `${left} <=> ${right}`,
  // MySQL already sorts NULL first ascending and last descending, which is what Quarry asks for.
  nullsOrder: false,
  rowText: false
};

const noServerTools = {
  processes: "The process list needs a database server. A local database file has none.",
  roles: "Users and roles need a database server. A local database file has none.",
  ssh: "Local database files do not use SSH."
};
const structureByHand = "Structure editing generates PostgreSQL DDL. Use the SQL editor to change this engine's tables.";

export const engines: Record<EngineId, EngineInfo> = {
  postgres: { id: "postgres", label: "PostgreSQL", file: false, defaultPort: 5432, defaultUser: "postgres", defaultDatabase: "postgres", dialect: postgres, unsupported: {} },
  sqlite: {
    id: "sqlite", label: "SQLite", file: true, fileExtensions: [".sqlite", ".sqlite3", ".db", ".db3", ".s3db", ".sl3"], dialect: sqlite,
    unsupported: {
      ...noServerTools,
      structureEdit: structureByHand,
      deleteIgnoreFk: "SQLite cannot switch off foreign keys inside a transaction.",
      dropCascade: "SQLite has no DROP … CASCADE.",
      functions: "SQLite has no stored functions.",
      materializedViews: "SQLite has no materialized views."
    }
  },
  duckdb: {
    id: "duckdb", label: "DuckDB", file: true, fileExtensions: [".duckdb", ".ddb", ".parquet"], dialect: duckdb,
    unsupported: {
      ...noServerTools,
      structureEdit: structureByHand,
      deleteIgnoreFk: "DuckDB cannot switch off foreign keys.",
      functions: "Create DuckDB macros in the SQL editor.",
      materializedViews: "DuckDB has no materialized views."
    }
  },
  mysql: {
    id: "mysql", label: "MySQL", file: false, defaultPort: 3306, defaultUser: "root", defaultDatabase: "", dialect: mysql,
    unsupported: {
      processes: "The process list is available for PostgreSQL only so far.",
      roles: "User management is available for PostgreSQL only so far.",
      structureEdit: structureByHand,
      dropCascade: "MySQL ignores CASCADE on DROP TABLE.",
      functions: "Create MySQL routines in the SQL editor.",
      materializedViews: "MySQL has no materialized views."
    }
  },
  mariadb: {
    id: "mariadb", label: "MariaDB", file: false, defaultPort: 3306, defaultUser: "root", defaultDatabase: "", dialect: mysql,
    unsupported: {
      processes: "The process list is available for PostgreSQL only so far.",
      roles: "User management is available for PostgreSQL only so far.",
      structureEdit: structureByHand,
      dropCascade: "MariaDB ignores CASCADE on DROP TABLE.",
      functions: "Create MariaDB routines in the SQL editor.",
      materializedViews: "MariaDB has no materialized views."
    }
  }
};

/** Unknown or missing types are PostgreSQL, which is what older profiles were. */
export function engineOf(type: unknown): EngineInfo {
  return engines[type as EngineId] || engines.postgres;
}

export function unsupportedReason(type: unknown, feature: EngineFeature): string {
  return engineOf(type).unsupported[feature] || "";
}

export interface FilterInput {
  enabled?: boolean;
  column?: string;
  operator?: string;
  value?: unknown;
  value2?: unknown;
}

const comparisonOps: Record<string, string> = { "=": "=", "!=": "<>", "<>": "<>", "<": "<", ">": ">", "<=": "<=", ">=": ">=" };
const matchOps: Record<string, [MatchKind, boolean, boolean]> = {
  CONTAINS: ["contains", false, false],
  "NOT CONTAINS": ["contains", false, true],
  CONTAINS_CI: ["contains", true, false],
  NOT_CONTAINS_CI: ["contains", true, true],
  PREFIX: ["prefix", false, false],
  SUFFIX: ["suffix", false, false],
  PREFIX_CI: ["prefix", true, false],
  SUFFIX_CI: ["suffix", true, false]
};

/** A raw filter is spliced into WHERE, so it must stay one balanced expression. */
export function assertSingleCondition(condition: string): void {
  const tokens = tokenizeSql(condition);
  let depth = 0;
  for (const token of tokens) {
    if (token.type === "punct" && token.text === ";") throw new Error("A SQL filter must be a single condition without semicolons.");
    if (token.text === "(" && token.type === "punct") depth++;
    if (token.text === ")" && token.type === "punct") depth--;
    if (depth < 0) throw new Error("A SQL filter has an unmatched closing parenthesis.");
  }
  if (depth !== 0) throw new Error("A SQL filter has an unclosed parenthesis.");
  const last = tokens.at(-1);
  if (last && (last.type === "comment" || /^(--|\/\*)/.test(last.text))) throw new Error("End the SQL filter before any comment.");
}

/**
 * WHERE clause for the data grid's filters. Values are appended to `values` and
 * referenced with the dialect's placeholders. `columns` lets engines without a
 * row-to-text cast search every column for "any column" filters.
 */
export function buildFilterWhere(dialect: SqlDialect, filters: FilterInput[] = [], values: unknown[] = [], filterJoin = "and", columns: string[] = []): string {
  if (!Array.isArray(filters) || filters.length === 0) return "";
  const clauses: string[] = [];
  const joiner = String(filterJoin).toLowerCase() === "or" ? " or " : " and ";
  const bind = (value: unknown) => { values.push(value); return dialect.param(values.length); };
  for (const filter of filters) {
    if (!filter?.enabled || !filter.column || !filter.operator) continue;
    const operator = String(filter.operator).toUpperCase();
    const value = filter.value ?? "";
    const value2 = filter.value2 ?? "";
    if (operator === "SQL" || filter.column === "__sql__") {
      const condition = String(value).trim();
      if (!condition) continue;
      assertSingleCondition(condition);
      clauses.push(condition);
      continue;
    }
    if (filter.column === "__any__") {
      const negate = operator.startsWith("NOT");
      if (dialect.rowText) {
        clauses.push(dialect.like("_q::text", bind(`%${value}%`), { ci: true, negate }));
        continue;
      }
      if (!columns.length) continue;
      const pattern = dialect.pattern("contains", String(value), true);
      const any = columns.map((column) => dialect.like(`COALESCE(${dialect.textCast(dialect.quoteIdent(column))}, '')`, bind(pattern), { ci: true })).join(" OR ");
      clauses.push(negate ? `NOT (${any})` : any);
      continue;
    }
    const column = dialect.quoteIdent(filter.column);
    if (comparisonOps[operator]) {
      clauses.push(`${column} ${comparisonOps[operator]} ${bind(value)}`);
    } else if (operator === "LIKE" || operator === "ILIKE") {
      clauses.push(dialect.like(column, bind(value), { ci: operator === "ILIKE", raw: true }));
    } else if (operator === "IN" || operator === "NOT IN") {
      const items = String(value).split(",").map((item) => item.trim()).filter(Boolean);
      if (items.length === 0) continue;
      clauses.push(`${column} ${operator} (${items.map(bind).join(", ")})`);
    } else if (operator === "IS NULL" || operator === "IS NOT NULL") {
      clauses.push(`${column} ${operator}`);
    } else if (operator === "BETWEEN" || operator === "NOT BETWEEN") {
      const low = bind(value);
      clauses.push(`${column} ${operator} ${low} AND ${bind(value2)}`);
    } else if (matchOps[operator]) {
      const [kind, ci, negate] = matchOps[operator];
      clauses.push(dialect.like(dialect.textCast(column), bind(dialect.pattern(kind, String(value), ci)), { ci, negate }));
    }
  }
  return clauses.length ? `where ${clauses.map((clause) => `(${clause})`).join(joiner)}` : "";
}

export interface SortKey { column: string; direction: "asc" | "desc"; }

/** Sort keys from the UI: [{column, direction}], first key wins. */
export function normalizeSorts(sorts: unknown, sort?: { column?: string; direction?: string }): SortKey[] {
  const list = Array.isArray(sorts) ? sorts : sort?.column ? [sort] : [];
  const seen = new Set<string>();
  return list
    .filter((item) => item?.column && typeof item.column === "string" && !seen.has(item.column) && seen.add(item.column))
    .slice(0, 8)
    .map((item) => ({ column: item.column, direction: String(item.direction || "asc").toLowerCase() === "desc" ? "desc" : "asc" }));
}

export function orderByClause(dialect: SqlDialect, keys: SortKey[]): string {
  if (!keys.length) return "";
  const nulls = (direction: string) => !dialect.nullsOrder ? "" : direction === "desc" ? " NULLS LAST" : " NULLS FIRST";
  return `ORDER BY ${keys.map((item) => `${dialect.quoteIdent(item.column)} ${item.direction === "desc" ? "DESC" : "ASC"}${nulls(item.direction)}`).join(", ")}`;
}

/** Placeholder positions in SQL, skipping literals and comments: [start, end, zero-based value index]. */
function placeholders(dialect: SqlDialect, sql: string): Array<[number, number, number]> {
  const style = dialect.param(1);
  const tokens = tokenizeSql(sql);
  const found: Array<[number, number, number]> = [];
  let sequence = 0;
  for (let index = 0; index < tokens.length; index++) {
    const token = tokens[index];
    if (style === "$1" && token.type === "param") found.push([token.start, token.end, Number(token.text.slice(1)) - 1]);
    else if (style !== "$1" && token.type === "punct" && token.text === "?") {
      const next = tokens[index + 1];
      if (style === "?1" && next?.type === "number" && next.start === token.end && /^\d+$/.test(next.text)) {
        found.push([token.start, next.end, Number(next.text) - 1]);
        index++;
      } else found.push([token.start, token.end, sequence++]);
    }
  }
  return found;
}

/** Renders a parameterized statement with literal values, for review dialogs only. */
export function inlineParameters(dialect: SqlDialect, sql: string, values: unknown[] = []): string {
  let output = "";
  let cursor = 0;
  for (const [start, end, index] of placeholders(dialect, sql)) {
    output += sql.slice(cursor, start) + dialect.literal(values[index]);
    cursor = end;
  }
  return output + sql.slice(cursor);
}

/**
 * Query variables arrive as PostgreSQL `$n` placeholders. SQLite gets `?n`
 * (SQLite would treat `$1` as a name), MySQL gets `?` with values in order of use.
 */
export function toDriverParams(dialect: SqlDialect, sql: string, params: unknown[] = []): { sql: string; params: unknown[] } {
  const style = dialect.param(1);
  if (style === "$1" || !params.length) return { sql, params };
  const tokens = tokenizeSql(sql).filter((token) => token.type === "param");
  let output = "";
  let cursor = 0;
  const ordered: unknown[] = [];
  for (const token of tokens) {
    const index = Number(token.text.slice(1));
    output += sql.slice(cursor, token.start) + (style === "?1" ? `?${index}` : "?");
    ordered.push(params[index - 1] ?? null);
    cursor = token.end;
  }
  return { sql: output + sql.slice(cursor), params: style === "?1" ? params : ordered };
}

/** Removes a trailing semicolon and surrounding whitespace, for drivers that prepare one statement at a time. */
export function trimStatement(sql: string): string {
  return String(sql).trim().replace(/;\s*$/, "").trim();
}
