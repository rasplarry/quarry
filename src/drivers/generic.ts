// @ts-nocheck
/**
 * The driver boundary for engines other than PostgreSQL. Each engine module
 * (sqlite.ts, duckdb.ts, mysql.ts) supplies an adapter that connects, runs one
 * statement and reads its catalog; everything the workspace needs on top of that
 * (sessions, per-statement results, table data, reviewed edits, import) lives here.
 *
 * PostgreSQL keeps its own implementation in server.ts; the route handlers pick
 * one or the other with the same method names.
 */
import { createHash } from "node:crypto";
import { readdir, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { buildFilterWhere, engineOf, inlineParameters, normalizeSorts, orderByClause, toDriverParams, trimStatement, unsupportedReason } from "../../public/engines";
import { statementRanges } from "../../public/sql-statements";

export function stableHash(value) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 20);
}

export function expandLocalPath(value = "") {
  if (!value || typeof value !== "string") return "";
  if (value === "~") return os.homedir();
  if (value.startsWith("~/")) return path.join(os.homedir(), value.slice(2));
  return value;
}

/* ---------- Local database files (SQLite, DuckDB) ---------- */

function fileError(message) {
  return Object.assign(new Error(message), { stage: "file" });
}

/**
 * The database file from the connection's path. Relative paths are refused: they would depend on the server's working directory.
 * A missing file is an error (code ENOENT) unless the user confirmed creating it: create is true only for that one request.
 */
export async function resolveDatabaseFile(value, engine, create = false) {
  const raw = String(value || "").trim();
  if (!raw) throw fileError(`Choose a ${engine.label} database file.`);
  const expanded = expandLocalPath(raw);
  if (!path.isAbsolute(expanded)) throw fileError(`Use the full path of the ${engine.label} file, for example ~/data/app${engine.fileExtensions[0]}.`);
  const resolved = path.resolve(expanded);
  const info = await stat(resolved).catch(() => null);
  if (info) {
    if (!info.isFile()) throw fileError(`${resolved} is not a file.`);
    return resolved;
  }
  if (!create) throw Object.assign(fileError(`${resolved} does not exist. Test the connection to create it, or check the path.`), { code: "ENOENT" });
  const extension = path.extname(resolved).toLowerCase();
  if (!engine.fileExtensions.includes(extension) || extension === ".parquet") {
    throw fileError(`Name the new file with a ${engine.label} extension, such as ${engine.fileExtensions[0]}.`);
  }
  const folder = await stat(path.dirname(resolved)).catch(() => null);
  if (!folder?.isDirectory()) throw fileError(`The folder ${path.dirname(resolved)} does not exist.`);
  return resolved;
}

function formatBytes(bytes) {
  const units = ["bytes", "kB", "MB", "GB", "TB"];
  let value = Number(bytes) || 0, unit = 0;
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit++; }
  return `${unit ? value.toFixed(value < 10 ? 1 : 0) : value} ${units[unit]}`;
}

/** Database files of this engine next to the open one: the file engines' "database" list. */
export async function siblingDatabaseFiles(filePath, engine) {
  const directory = path.dirname(filePath);
  const entries = await readdir(directory, { withFileTypes: true });
  const files = entries.filter((entry) => entry.isFile() && engine.fileExtensions.includes(path.extname(entry.name).toLowerCase()));
  const items = await Promise.all(files.map(async (entry) => {
    const full = path.join(directory, entry.name);
    const info = await stat(full).catch(() => null);
    return { name: full, label: entry.name, size: info ? formatBytes(info.size) : "" };
  }));
  return items.sort((a, b) => a.label.localeCompare(b.label));
}

/** Path for a new database file next to the open one. Only a bare file name is accepted, and existing files are never reused. */
export async function newDatabaseFilePath(filePath, name, engine) {
  if (/[/\\]/.test(name) || name === "." || name === ".." || name.includes("\0")) throw new Error("Enter a file name without folders.");
  const fileName = path.extname(name) ? name : `${name}${engine.fileExtensions[0]}`;
  const target = path.join(path.dirname(filePath), fileName);
  if (await stat(target).catch(() => null)) throw new Error(`${fileName} already exists.`);
  return target;
}

/* ---------- Values ---------- */

/** Driver values made JSON-safe for the grid: big integers as strings, bytes as \x hex. */
export function jsonSafe(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === "bigint") return value >= BigInt(Number.MIN_SAFE_INTEGER) && value <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(value) : value.toString();
  if (value instanceof Uint8Array) return `\\x${Buffer.from(value).toString("hex")}`;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString();
  if (Array.isArray(value)) return value.map(jsonSafe);
  if (typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, jsonSafe(item)]));
  return value;
}

/** Values the grid sends, made bindable: no booleans or objects for drivers that only take scalars. */
export function bindable(value) {
  if (value === undefined) return null;
  if (typeof value === "boolean") return value ? 1 : 0;
  if (value !== null && typeof value === "object") return JSON.stringify(value);
  return value;
}

export function commandOf(sql) {
  return String(sql).replace(/^(\s|--[^\n]*\n?|\/\*[\s\S]*?\*\/)+/, "").match(/^[A-Za-z]+/)?.[0]?.toUpperCase() || "";
}

/**
 * Transaction state for engines that do not report it, from the statements that ran.
 * ponytail: keyword heuristic; procedures that commit, or COMMIT inside a string, are not seen.
 */
export function nextTransactionState(state, sql, failed, engineId) {
  const words = String(sql).replace(/^(\s|--[^\n]*\n?|\/\*[\s\S]*?\*\/)+/, "").toUpperCase().split(/\s+/);
  const [first, second] = words;
  if (failed) return state === "idle" ? "idle" : engineId === "duckdb" ? "failed" : state;
  if (first === "BEGIN" || (first === "START" && second?.startsWith("TRANSACTION"))) return "active";
  if (["COMMIT", "END", "ABORT"].includes(first)) return "idle";
  if (first === "ROLLBACK") return /^TO\b/.test(second || "") || (second === "WORK" && words[2] === "TO") ? state : "idle";
  // MySQL commits implicitly before and after DDL.
  if (engineId !== "duckdb" && ["CREATE", "ALTER", "DROP", "RENAME", "TRUNCATE"].includes(first)) return "idle";
  return state;
}

/* ---------- SQL builders (pure) ---------- */

export function qualified(dialect, schema, table) {
  return `${dialect.quoteIdent(schema)}.${dialect.quoteIdent(table)}`;
}

// Approximate or non-scalar values do not round-trip through the grid, so they are not
// used for the "changed since loading" check. The primary key still guards the row.
const uncheckedTypes = /blob|binary|bytea|json|geometry|float|real|double|\[\]|struct|map|list|union/i;

/**
 * Pending grid changes → the exact statements to run. The same plan feeds the
 * review dialog (dryRun) and the commit, so they cannot drift.
 */
export function planTableEdits(engineId, tableSql, keys, columnTypes, changes) {
  const engine = engineOf(engineId);
  const dialect = engine.dialect;
  const groups = new Map();
  const inserts = [];
  for (const change of changes) {
    if (change?.action === "insert") { inserts.push(change); continue; }
    if (!keys.length) throw new Error("This table has no primary key. New rows can be inserted, but existing rows cannot be edited or deleted from the grid. Use SQL instead.");
    if (!change?.pkValues || keys.some((key) => !Object.hasOwn(change.pkValues, key))) throw new Error("Missing primary key values. Reload the table before editing.");
    const identity = JSON.stringify(keys.map((key) => change.pkValues[key]));
    if (!groups.has(identity)) groups.set(identity, { pkValues: change.pkValues, updates: new Map(), originals: new Map(), action: "update" });
    const group = groups.get(identity);
    if (["delete", "deleteCascade", "deleteIgnoreFk"].includes(change.action)) group.action = change.action;
    else {
      if (!change.column) throw new Error("Missing edit column.");
      if (!columnTypes.has(change.column)) throw new Error(`Column ${change.column} no longer exists. Reload the table.`);
      group.updates.set(change.column, change.value);
      if (Object.hasOwn(change, "originalValue") && !group.originals.has(change.column)) group.originals.set(change.column, change.originalValue);
    }
  }
  const statements = [];
  const ignoreFk = changes.some((change) => change?.action === "deleteIgnoreFk");
  if (ignoreFk) {
    const reason = unsupportedReason(engineId, "deleteIgnoreFk");
    if (reason) throw new Error(reason);
    statements.push({ sql: "SET FOREIGN_KEY_CHECKS = 0", values: [], kind: "setting" });
  }
  for (const group of groups.values()) {
    const values = [];
    const bind = (value) => { values.push(value); return dialect.param(values.length); };
    const head = group.action.startsWith("delete")
      ? `DELETE FROM ${tableSql}`
      : `UPDATE ${tableSql} SET ${[...group.updates].map(([column, value]) => `${dialect.quoteIdent(column)} = ${bind(value)}`).join(", ")}`;
    const where = keys.map((key) => dialect.same(dialect.quoteIdent(key), bind(group.pkValues[key])));
    if (group.action === "update") {
      for (const [column, value] of group.originals) {
        if (value !== null && typeof value === "object") continue;
        if (uncheckedTypes.test(columnTypes.get(column) || "")) continue;
        where.push(dialect.same(dialect.quoteIdent(column), bind(value)));
      }
    }
    statements.push({ sql: `${head} WHERE ${where.join(" AND ")}`, values, kind: group.action.startsWith("delete") ? "delete" : "update", expectOne: true });
  }
  for (const change of inserts) {
    const columns = Object.keys(change.values || {}).filter((column) => !column.startsWith("__"));
    const values = columns.map((column) => change.values[column]);
    const sql = columns.length
      ? `INSERT INTO ${tableSql} (${columns.map(dialect.quoteIdent).join(", ")}) VALUES (${values.map((_, index) => dialect.param(index + 1)).join(", ")})`
      : dialect.param(1) === "?" ? `INSERT INTO ${tableSql} () VALUES ()` : `INSERT INTO ${tableSql} DEFAULT VALUES`;
    statements.push({ sql, values, kind: "insert" });
  }
  // MySQL keeps FOREIGN_KEY_CHECKS for the session, so it is restored even after a failure.
  if (ignoreFk) statements.push({ sql: "SET FOREIGN_KEY_CHECKS = 1", values: [], kind: "setting", always: true });
  return { statements, keys };
}

const maxBoundValues = { sqlite: 32000, mysql: 60000, mariadb: 60000, duckdb: 60000 };

/** Multi-row INSERT statements that stay under the engine's bound-value limit. */
export function insertBatches(engineId, tableSql, columns, rows) {
  const dialect = engineOf(engineId).dialect;
  const columnSql = columns.map(dialect.quoteIdent).join(", ");
  const batchSize = Math.min(250, Math.max(1, Math.floor((maxBoundValues[engineId] || 30000) / columns.length)));
  const batches = [];
  for (let offset = 0; offset < rows.length; offset += batchSize) {
    const values = [];
    const rowSql = rows.slice(offset, offset + batchSize).map((row) => `(${columns.map((column) => { values.push(row[column] ?? null); return dialect.param(values.length); }).join(", ")})`);
    batches.push({ sql: `INSERT INTO ${tableSql} (${columnSql}) VALUES ${rowSql.join(", ")}`, values });
  }
  return batches;
}

/** DROP statements for the sidebar's object deletes. */
export function dropStatements(engineId, changes = []) {
  const dialect = engineOf(engineId).dialect;
  const cascadeAllowed = !unsupportedReason(engineId, "dropCascade");
  return (Array.isArray(changes) ? changes : [])
    .filter((change) => change?.schema && change?.name)
    .map((change) => {
      const kind = String(change.type || "").toUpperCase().includes("VIEW") ? "VIEW" : "TABLE";
      return `DROP ${kind} IF EXISTS ${qualified(dialect, change.schema, change.name)}${change.cascade && cascadeAllowed ? " CASCADE" : ""}`;
    });
}

/* ---------- Catalog ---------- */

const constraintLabels = { p: "PRIMARY KEY", u: "UNIQUE", f: "FOREIGN KEY", c: "CHECK", x: "EXCLUDE" };

/**
 * Builds the schema tree and catalog in the shape the workspace already uses for
 * PostgreSQL, from per-table infos an engine adapter collected.
 */
export function buildCatalog(schemaNames, infos) {
  const schemas = new Map(schemaNames.map((name) => [name, []]));
  const tables = {};
  for (const info of infos) {
    const primaryKey = info.primaryKey || [];
    const columns = info.columns.map((column, index) => ({
      ordinal_position: column.ordinal_position ?? index + 1,
      name: column.name,
      type: column.type || "",
      nullable: column.nullable !== false,
      default_value: column.default_value ?? null,
      comment: column.comment ?? null,
      is_enum: false,
      type_schema: null,
      type_name: null,
      identity: column.identity || "",
      is_identity: Boolean(column.identity),
      generated: column.generated || "",
      primaryKey: primaryKey.includes(column.name)
    }));
    const constraints = (info.constraints || []).map((constraint) => ({
      name: constraint.name,
      type: constraint.type,
      typeLabel: constraintLabels[constraint.type] || constraint.type,
      definition: constraint.definition,
      columns: constraint.columns || [],
      foreign_schema: constraint.foreign_schema ?? null,
      foreign_table: constraint.foreign_table ?? null,
      foreign_columns: constraint.foreign_columns || []
    }));
    const isView = info.relkind === "v";
    const full = {
      schema: info.schema,
      table: info.table,
      oid: null,
      relkind: info.relkind,
      kind: isView ? "view" : "table",
      estimated_rows: info.estimated_rows ?? null,
      table_size: info.table_size ?? null,
      total_size: info.total_size ?? null,
      comment: info.comment ?? null,
      view_definition: info.view_definition ?? null,
      primaryKey,
      columns,
      constraints,
      indexes: info.indexes || [],
      triggers: info.triggers || [],
      ddl: info.ddl || ""
    };
    full.hash = stableHash({ columns, constraints, indexes: full.indexes });
    tables[`${info.schema}.${info.table}`] = full;
    if (!schemas.has(info.schema)) schemas.set(info.schema, []);
    schemas.get(info.schema).push({
      schema: info.schema,
      name: info.table,
      type: isView ? "VIEW" : "BASE TABLE",
      columns: columns.map((column) => ({ name: column.name, type: column.type, nullable: column.nullable })),
      primaryKey
    });
  }
  return {
    schemas: [...schemas.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([name, items]) => ({ name, tables: items })),
    catalog: { hash: stableHash(tables), tables, customTypes: [], functions: [], sequences: [] }
  };
}

/* ---------- Sessions ---------- */

const sessions = new Map();
const jobs = new Map();
const earlyCancellations = new Map();
const adapterModules = { sqlite: () => import("./sqlite"), duckdb: () => import("./duckdb"), mysql: () => import("./mysql"), mariadb: () => import("./mysql") };
let helpers = {};

/** server.ts passes its SSH and TLS helpers so server engines can reuse them. */
export function configureGenericDrivers(value) {
  helpers = value;
}

async function adapterFor(config) {
  const engine = engineOf(config?.type);
  const load = adapterModules[engine.id];
  if (!load) throw new Error(`${engine.label} is handled by the PostgreSQL driver.`);
  return (await load()).createAdapter(engine, helpers);
}

async function getSession(config, purpose = "main") {
  const adapter = await adapterFor(config);
  const normalized = adapter.normalize(config);
  const key = stableHash([normalized, purpose]);
  let entry = sessions.get(key);
  if (entry?.conn?.closed) { sessions.delete(key); entry = null; }
  if (!entry) {
    entry = { key, adapter, config: normalized, conn: null, tail: Promise.resolve(), promise: null, transaction: "idle" };
    sessions.set(key, entry);
    entry.promise = adapter.open(normalized).then((conn) => (entry.conn = conn));
    try { await entry.promise; } catch (error) { sessions.delete(key); throw error; }
  } else await entry.promise;
  return entry;
}

/** Runs task with the session's connection, one operation at a time so transactions never interleave. */
async function withSession(config, task, purpose = "main") {
  const entry = await getSession(config, purpose);
  const previous = entry.tail;
  let release;
  entry.tail = new Promise((resolve) => { release = resolve; });
  await previous;
  try {
    if (entry.conn.closed) throw new Error("Connection closed. Reconnect and try again.");
    return await task(entry.conn, entry);
  } catch (error) {
    if (entry.conn.closed || entry.adapter.isFatal?.(error)) {
      if (sessions.get(entry.key) === entry) sessions.delete(entry.key);
      await entry.conn.close().catch(() => {});
    }
    throw error;
  } finally { release(); }
}

function transactionOf(conn, entry) {
  return conn.transaction ? conn.transaction() : entry.transaction;
}

/** Runs one statement and keeps the session's transaction state current. */
async function run(conn, entry, sql, params = []) {
  try {
    const result = await conn.query(sql, params.map(bindable));
    entry.transaction = nextTransactionState(entry.transaction, sql, false, entry.adapter.engine.id);
    return result;
  } catch (error) {
    entry.transaction = nextTransactionState(entry.transaction, sql, true, entry.adapter.engine.id);
    throw error;
  }
}

async function inTransaction(conn, entry, task) {
  if (transactionOf(conn, entry) !== "idle") throw new Error("This connection has an open transaction from the SQL editor. Commit or roll it back first.");
  await run(conn, entry, "BEGIN");
  try {
    const result = await task();
    await run(conn, entry, "COMMIT");
    return result;
  } catch (error) {
    await run(conn, entry, "ROLLBACK").catch(() => {});
    throw error;
  }
}

export async function closeAllGenericSessions() {
  const entries = [...sessions.values()];
  sessions.clear();
  await Promise.all(entries.map((entry) => entry.conn?.close().catch(() => {})));
}

/* ---------- Driver methods (same names as the PostgreSQL functions in server.ts) ---------- */

export async function testConnection(config) {
  return withSession(config, (conn, entry) => entry.adapter.serverInfo(conn, entry.config));
}

const stepLabels = { dns: "Resolve host", ssh: "SSH tunnel", file: "Open file", tcp: "Reach server", tls: "TLS", auth: "Authenticate", database: "Open database", init: "Startup SQL" };

/** Connects on a fresh connection and reports each step, like the PostgreSQL diagnosis. */
export async function diagnoseConnection(rawConfig) {
  const adapter = await adapterFor(rawConfig);
  const steps = [];
  const mark = (id, status, detail = "", ms = null) => steps.push({ id, label: stepLabels[id], status, detail, ms });
  const startedAt = performance.now();
  let config;
  try { config = adapter.normalize(rawConfig); }
  catch (error) {
    mark(adapter.engine.file ? "file" : "dns", "error", error.message);
    return { success: false, stage: adapter.engine.file ? "file" : "dns", error: error.message, steps };
  }
  const order = adapter.engine.file ? ["file", "database", "init"] : ["dns", "ssh", "tcp", "tls", "auth", "database", "init"].filter((id) => id !== "ssh" || config.ssh?.enabled);
  let conn = null;
  try {
    conn = await adapter.open(config);
    const connectMs = Math.round(performance.now() - startedAt);
    const roundTrip = performance.now();
    const info = await adapter.serverInfo(conn, config);
    const details = { file: info.path, dns: config.ssh?.enabled ? config.ssh.host : config.host, ssh: `${config.ssh?.username || "user"}@${config.ssh?.host}:${config.ssh?.port || 22}`, tcp: `${config.host}:${config.port}`, auth: info.user, database: info.database, init: "Ran successfully" };
    for (const id of order) {
      if (id === "init" && !config.initSql) continue;
      if (id === "tls") mark(id, conn.tls ? "ok" : "skipped", conn.tls ? `Encrypted · ${config.sslMode}` : `Not encrypted · ${config.sslMode}`);
      else mark(id, "ok", details[id] || "", id === "file" || id === "tcp" ? connectMs : null);
    }
    return { success: true, steps, server: { ...info, tls: Boolean(conn.tls), latencyMs: Math.round(performance.now() - roundTrip), connectMs, totalMs: Math.round(performance.now() - startedAt) } };
  } catch (error) {
    const reported = error.stage || adapter.stage?.(error);
    const stage = order.includes(reported) ? reported : adapter.engine.file ? "file" : "tcp";
    for (const id of order) {
      if (id === stage) { mark(id, "error", error.message); break; }
      mark(id, "ok", "");
    }
    return { success: false, stage, error: error.message, code: error.code || null, steps };
  } finally {
    await conn?.close().catch(() => {});
  }
}

export async function listDatabases(config) {
  return withSession(config, (conn, entry) => entry.adapter.databases(conn, entry.config));
}

export async function createDatabase(config, database) {
  const name = String(database || "").trim();
  if (!name) throw new Error("Database name is required.");
  return withSession(config, (conn, entry) => entry.adapter.createDatabase(conn, entry.config, name));
}

export async function loadSchema(config) {
  return withSession(config, (conn, entry) => entry.adapter.catalog(conn, entry.config));
}

export async function loadTableInfo(config, schema, table) {
  const { catalog } = await loadSchema(config);
  const info = catalog.tables[`${schema}.${table}`];
  if (!info) throw new Error(`Table not found: ${schema}.${table}`);
  return info;
}

export async function loadTableDdl(config, schema, table) {
  return (await loadTableInfo(config, schema, table)).ddl;
}

export async function exportDatabaseDdl(config) {
  const { catalog } = await loadSchema(config);
  const tables = Object.values(catalog.tables).sort((a, b) => Number(a.relkind === "v") - Number(b.relkind === "v"));
  return [`-- Quarry ${engineOf(config.type).label} schema export`, `-- Generated at ${new Date().toISOString()}`, "", ...tables.map((info) => `${info.ddl}\n\n`)].join("\n").trim();
}

export async function loadTableData(config, schema, table, limit = 300, offset = 0, filters = [], filterJoin = "and", sort = {}, knownPrimaryKey = [], sorts = null) {
  const startedAt = performance.now();
  const safeLimit = Math.min(Math.max(Number(limit) || 300, 1), 1000);
  const safeOffset = Math.max(Math.floor(Number(offset) || 0), 0);
  return withSession(config, async (conn, entry) => {
    const dialect = entry.adapter.engine.dialect;
    const meta = await entry.adapter.tableMeta(conn, schema, table);
    const tableSql = qualified(dialect, schema, table);
    const sortKeys = normalizeSorts(sorts, sort);
    const stableKeys = meta.primaryKey.filter((column) => !sortKeys.some((item) => item.column === column)).map((column) => ({ column, direction: "asc" }));
    const orderSql = orderByClause(dialect, [...sortKeys, ...stableKeys]);
    const values = [];
    const whereSql = buildFilterWhere(dialect, filters, values, filterJoin, meta.columns.map((column) => column.name));
    // Limit and offset are clamped integers; inlining them avoids MySQL's typed LIMIT parameters.
    const sql = `select * from ${tableSql} as _q ${whereSql} ${orderSql} limit ${safeLimit + 1} offset ${safeOffset}`.replace(/\s+/g, " ");
    const displaySql = `SELECT * FROM ${tableSql} AS _q ${whereSql ? `${inlineParameters(dialect, whereSql, values)} ` : ""}${orderSql ? `${orderSql} ` : ""}LIMIT ${safeLimit} OFFSET ${safeOffset}`;
    const data = await run(conn, entry, sql, values);
    const count = await run(conn, entry, `select count(*) as count from ${tableSql} as _q ${whereSql}`.trim(), values);
    const rows = data.rows.slice(0, safeLimit);
    return {
      command: "SELECT",
      rowCount: rows.length,
      fields: data.fields,
      rows,
      schema,
      table,
      sql,
      displaySql,
      elapsedMs: Math.round(performance.now() - startedAt),
      limit: safeLimit,
      offset: safeOffset,
      totalRows: Number(Object.values(count.rows[0] || {})[0] || 0),
      hasMore: data.rows.length > safeLimit,
      primaryKey: meta.primaryKey,
      sorts: sortKeys,
      stableOrder: meta.primaryKey.length > 0
    };
  });
}

export async function exportTableData(config, schema, table) {
  const startedAt = performance.now();
  return withSession(config, async (conn, entry) => {
    const sql = `select * from ${qualified(entry.adapter.engine.dialect, schema, table)};`;
    const result = await run(conn, entry, trimStatement(sql));
    return { ...result, sql, elapsedMs: Math.round(performance.now() - startedAt) };
  });
}

/**
 * Request statements → one statement each. These drivers prepare a single statement (SQLite would
 * silently drop the rest), so an entry holding several is split; entries with variables stay whole.
 */
function normalizeStatements(statements) {
  if (!Array.isArray(statements) || !statements.length) throw new Error("SQL is empty.");
  if (statements.length > 100000) throw new Error("Too many statements in one request.");
  return statements.flatMap((statement) => {
    const sql = typeof statement === "string" ? statement : statement?.sql;
    if (typeof sql !== "string" || !sql.trim()) throw new Error("Every statement needs SQL text.");
    const params = Array.isArray(statement?.params) ? statement.params.map((value) => (value === null || value === undefined ? null : String(value))) : [];
    if (params.length) return [{ sql, params }];
    const parts = statementRanges(sql).filter((range) => range.hasCode).map((range) => ({ sql: range.text, params }));
    return parts.length ? parts : [{ sql, params }];
  });
}

function statementError(error, statementIndex) {
  return { statementIndex, message: error.message || "Statement failed.", code: error.code || null, position: null, detail: error.detail || null, hint: null };
}

/** Per-statement execution with results, errors and cancellation, like the PostgreSQL runQuery. */
export async function runQuery(config, sqlOrStatements, queryId = null, options = {}) {
  const statements = normalizeStatements(Array.isArray(sqlOrStatements) ? sqlOrStatements : [sqlOrStatements]);
  if (queryId && jobs.has(queryId)) throw new Error("This query is already running.");
  const continueOnError = Boolean(options.continueOnError);
  const maxErrors = Math.min(Math.max(Number(options.maxErrors) || 10, 1), 100);
  const startedAt = performance.now();
  const cancelKey = JSON.stringify([config?.type, config?.database, queryId]);
  const cancelledEarly = (earlyCancellations.get(cancelKey) || 0) > Date.now();
  earlyCancellations.delete(cancelKey);
  const job = { cancelled: cancelledEarly, conn: null, done: false };
  if (queryId) jobs.set(queryId, job);
  try {
    return await withSession(config, async (conn, entry) => {
      if (job.cancelled) throw new Error("Query cancelled before execution.");
      job.conn = conn;
      const dialect = entry.adapter.engine.dialect;
      const results = [];
      const errors = [];
      let executed = 0, failed = 0, cancelled = false, interrupted = 0;
      try {
        for (let index = 0; index < statements.length; index++) {
          if (job.cancelled) { cancelled = true; break; }
          const bound = toDriverParams(dialect, trimStatement(statements[index].sql), statements[index].params);
          const statementStarted = performance.now();
          try {
            const result = await run(conn, entry, bound.sql, bound.params);
            results.push({ ...result, statementIndex: index, elapsedMs: Math.round(performance.now() - statementStarted) });
            executed++;
          } catch (error) {
            if (job.cancelled) {
              cancelled = true;
              interrupted = 1;
              errors.push({ ...statementError(error, index), message: "Cancelled by user." });
              break;
            }
            failed++;
            if (errors.length < maxErrors) errors.push(statementError(error, index));
            if (entry.adapter.isFatal?.(error)) throw error;
            if (!continueOnError) break;
          }
        }
      } finally { job.done = true; job.conn = null; }
      return {
        elapsedMs: Math.round(performance.now() - startedAt),
        results,
        errors,
        notices: [],
        executed,
        failed,
        cancelled,
        skipped: statements.length - executed - failed - interrupted,
        total: statements.length,
        transaction: transactionOf(conn, entry)
      };
    });
  } finally { if (queryId) jobs.delete(queryId); }
}

export async function cancelQuery(config, queryId) {
  if (typeof queryId !== "string" || !queryId || queryId.length > 200) return { cancelled: false };
  const job = jobs.get(queryId);
  if (!job) {
    // The cancel request can overtake the query request; remember it briefly.
    for (const [id, expires] of earlyCancellations) if (expires <= Date.now()) earlyCancellations.delete(id);
    if (earlyCancellations.size >= 1000) earlyCancellations.delete(earlyCancellations.keys().next().value);
    earlyCancellations.set(JSON.stringify([config?.type, config?.database, queryId]), Date.now() + 120000);
    return { cancelled: true };
  }
  job.cancelled = true;
  if (job.done || !job.conn) return { cancelled: !job.done };
  // Engines without an interrupt (SQLite runs synchronously) stop before the next statement.
  await job.conn.interrupt?.().catch(() => {});
  return { cancelled: true };
}

/** Reviewed statements, atomically by default. */
export async function executeStatements(config, rawStatements, options = {}) {
  const statements = normalizeStatements(rawStatements);
  const atomic = options.atomic !== false;
  return withSession(config, async (conn, entry) => {
    const dialect = entry.adapter.engine.dialect;
    const startedAt = performance.now();
    const results = [];
    let index = 0;
    const body = async () => {
      for (; index < statements.length; index++) {
        const bound = toDriverParams(dialect, trimStatement(statements[index].sql), statements[index].params);
        const result = await run(conn, entry, bound.sql, bound.params);
        results.push({ command: result.command, rowCount: result.rowCount, statementIndex: index });
      }
    };
    try {
      if (atomic) await inTransaction(conn, entry, body);
      else await body();
      return { executed: statements.length, results, atomic, elapsedMs: Math.round(performance.now() - startedAt) };
    } catch (error) {
      error.statementIndex = index;
      error.rolledBack = atomic;
      throw error;
    }
  });
}

export async function importRows(config, schema, table, rows = []) {
  if (!Array.isArray(rows) || rows.length === 0) throw new Error("No rows to import.");
  if (rows.some((row) => !row || typeof row !== "object" || Array.isArray(row))) throw new Error("Every import row must be an object.");
  const columns = [...new Set(rows.flatMap((row) => Object.keys(row)))].filter(Boolean);
  if (columns.length === 0) throw new Error("No import columns found.");
  return withSession(config, async (conn, entry) => {
    const engineId = entry.adapter.engine.id;
    const tableSql = qualified(entry.adapter.engine.dialect, schema, table);
    return inTransaction(conn, entry, async () => {
      let inserted = 0;
      for (const batch of insertBatches(engineId, tableSql, columns, rows)) inserted += (await run(conn, entry, batch.sql, batch.values)).rowCount || 0;
      return { inserted };
    });
  });
}

export async function commitTableEdits(config, schema, table, primaryKey, changes = [], options = {}) {
  if (!Array.isArray(changes) || !changes.length) return { updated: 0, inserted: 0, deleted: 0, statements: [] };
  return withSession(config, async (conn, entry) => {
    const { engine } = entry.adapter;
    const meta = await entry.adapter.tableMeta(conn, schema, table);
    const plan = planTableEdits(engine.id, qualified(engine.dialect, schema, table), meta.primaryKey, new Map(meta.columns.map((column) => [column.name, column.type])), changes);
    if (options.dryRun) return { statements: plan.statements.map((statement) => inlineParameters(engine.dialect, statement.sql, statement.values)), primaryKey: plan.keys };
    const restore = plan.statements.filter((statement) => statement.always);
    try {
      return await inTransaction(conn, entry, async () => {
        let updated = 0, inserted = 0, deleted = 0;
        for (const statement of plan.statements) {
          if (statement.always) continue;
          const result = await run(conn, entry, statement.sql, statement.values);
          if (statement.expectOne && result.rowCount !== 1) throw new Error("This row was changed or removed since loading. No edits were saved. Review your changes, then discard and refresh.");
          if (statement.kind === "delete") deleted++;
          else if (statement.kind === "update") updated++;
          else if (statement.kind === "insert") inserted += result.rowCount || 0;
        }
        return { updated, inserted, deleted };
      });
    } finally {
      for (const statement of restore) await run(conn, entry, statement.sql).catch(() => {});
    }
  });
}

export async function commitObjectDeletes(config, changes = [], options = {}) {
  const engineId = engineOf(config?.type).id;
  const statements = dropStatements(engineId, changes);
  if (options.dryRun) return { statements };
  if (statements.length === 0) return { dropped: 0 };
  return withSession(config, async (conn, entry) => inTransaction(conn, entry, async () => {
    for (const statement of statements) await run(conn, entry, statement);
    return { dropped: statements.length };
  }));
}

export async function loadObjectDdl(config) {
  throw new Error(`Object definitions are not available for ${engineOf(config?.type).label}.`);
}
