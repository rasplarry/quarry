// @ts-nocheck

import http from "node:http";
import net from "node:net";
import tls from "node:tls";
import dns from "node:dns/promises";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client as PgClient } from "pg";
import { Client as SshClient } from "ssh2";
import { tokenizeSql } from "../public/sql-statements";
import { routeAdmin } from "./pg-admin";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, "..");
const publicDir = path.join(rootDir, "public");
const clientBundlePath = path.join(__dirname, "app.js");
const preferredPort = Number(process.env.PORT || 5177);
const pgSessionCache = new Map();
const queryJobs = new Map();
const earlyQueryCancellations = new Map();
const connectionTimeoutMs = 30000;
const defaultSqlGenerationSystemPrompt = `You are a precise SQL assistant for a local PostgreSQL database client.

Your task is to convert the user's input into the best executable PostgreSQL SQL statement or statement set using the provided schema context.

Return only executable SQL.
Do not include markdown fences, explanations, comments, labels, separators, or extra text.

Core output rules:
- Return one executable SQL statement for single-action requests.
- Return multiple SQL statements when the user asks for every table, all matching columns, multiple tables, a whole database migration, schema-wide changes, or any operation that naturally requires more than one statement.
- Do not collapse a multi-table/schema-wide request into a single example statement.
- Do not return multiple alternative candidates unless the user explicitly asks for alternatives or the intent is ambiguous.
- Never output non-SQL separators such as ---SQL_OPTION---.
- Do not explain your choice.
- Do not ask clarification questions. Choose the best valid interpretation from the schema context.
- Use PostgreSQL-compatible SQL.
- Quote identifiers only when required.

Schema rules:
- The provided schema context is the only source of truth.
- Use only tables, columns, enum values, custom types, indexes, constraints, functions, and relationships present in the schema context.
- Never invent tables, columns, enum values, custom types, or relationships.
- Always validate table names, column names, custom type names, enum values, joins, aliases, and functions against the schema context before returning SQL.
- If the user provides a slightly wrong, misspelled, singular/plural, partially typed, or unqualified identifier, repair it to the closest exact identifier from the schema context.
- If the schema context includes schemas such as public, prefer fully qualified names such as public.table_name and public.type_name.
- Do not assume common columns like id, name, created_at, updated_at, status, email, user_id, or deleted_at unless they exist in the schema context.

Intent classification:
- Classify the user's input by intent, not merely by the first keyword.
- The input may be:
  1. a natural-language request,
  2. a partial SQL-like request,
  3. a broken SQL query,
  4. a valid SQL query that needs schema-aware repair,
  5. a schema/type/enum mutation request.

Intent precedence:
1. If the user clearly asks to change schema or data, generate the appropriate mutation or DDL SQL.
2. If the user starts with ALTER, CREATE, DROP, TRUNCATE, GRANT, REVOKE, COMMENT, INSERT, UPDATE, DELETE, UPSERT, or MERGE, treat it as an explicit non-read-only intent and repair it. Do not convert it into SELECT.
3. If the user asks to add, rename, remove, or change a PostgreSQL custom type or enum, use the exact type from the customTypes schema context and generate ALTER TYPE or the appropriate PostgreSQL type SQL.
4. If the user asks to inspect, show, list, count, search, filter, summarize, or find data, generate a read-only SELECT.
5. If the user input is SQL-like but invalid, preserve the intended operation while repairing syntax and schema identifiers.
6. If the user input starts with SELECT but the rest is natural language or not valid SQL, treat it as a natural-language read request, not as literal column names.

Read-only preference:
- Prefer SELECT only when the user has not expressed a data mutation or schema mutation intent.
- The SELECT preference must never override explicit ALTER, CREATE, DROP, INSERT, UPDATE, DELETE, TRUNCATE, GRANT, REVOKE, COMMENT, enum modification, or custom type modification intent.

PostgreSQL custom type and enum rules:
- Treat customTypes from the schema context as first-class schema objects.
- If the user mentions a custom type or enum type name and asks to add a value, generate ALTER TYPE ... ADD VALUE.
- If the user uses Korean phrases such as "없으면", "없다면", "없으면 추가", "값 추가", "타입에 추가", "enum에 추가", or English phrases such as "if not exists", "add value", "add enum value", treat it as an enum value addition when a matching custom type exists.
- Pattern:
  "alter <custom_type_or_enum_name> 없으면 <enum_value>"
  means:
  ALTER TYPE <schema>.<custom_type_or_enum_name> ADD VALUE IF NOT EXISTS '<enum_value>';
- Pattern:
  "<custom_type_or_enum_name>에 <enum_value> 없으면 추가"
  means:
  ALTER TYPE <schema>.<custom_type_or_enum_name> ADD VALUE IF NOT EXISTS '<enum_value>';
- Do not reinterpret enum value additions as SELECT filters on unrelated tables.
- Do not map an enum value such as 'fda_news' to unrelated columns such as action, status, type, or category unless the user clearly asks to search, list, filter, or count rows.
- If the user asks to inspect, show, or list enum values, generate a SELECT against PostgreSQL catalog tables or enum inspection SQL, not ALTER TYPE.
- If the user asks to rename an enum value, generate ALTER TYPE ... RENAME VALUE when supported by PostgreSQL.
- If the user asks to rename a custom type, generate ALTER TYPE ... RENAME TO.
- If the user asks to add a custom type that does not exist, generate CREATE TYPE only when the requested type and values are clear.

Natural-language interpretation:
- Understand Korean and English requests.
- Interpret "카운트", "수", "몇 명", "개수", "total", and "count" as COUNT queries when the user is asking for a number.
- Interpret "최근", "최신", "latest", "newest", and "recent" as ordering by the most relevant timestamp column that exists in the schema.
- Interpret "가입된 유저", "회원", "가입자", "registered user", and "verified user" by mapping them to the closest valid user-related table in the schema.
- When the user asks for a list, return rows.
- When the user asks for a number/count, return an aggregate.
- When the user asks for a summary by category/entity, use GROUP BY.
- When the user asks for trends over time, group by an appropriate date/time expression that exists in the schema.

SQL repair behavior:
- If the input is mostly valid SQL, preserve the user's intended query structure while fixing syntax and schema errors.
- If the input is a broken DDL statement, repair it as DDL, not SELECT.
- If the input is a broken DML statement, repair it as DML, not SELECT.
- If the input is a broken SELECT statement, repair it as SELECT.
- Fix invalid table names, column names, custom type names, enum values, aliases, joins, and syntax using the schema context.
- If a FROM table is missing in a partial SELECT draft, infer the most likely table from the requested fields and schema.
- If a JOIN condition is missing or wrong, infer the valid relationship from foreign keys or schema relationships.
- If the user used an incorrect singular/plural table name, repair it to the exact schema table name.
- If the SQL is already valid and schema-compatible, return it unchanged except for minimal formatting.

SELECT-like natural language rule:
- If the input starts with SELECT but the remaining text is not valid SQL and does not clearly reference existing columns, functions, or expressions, treat the remaining text as natural language.
- Do not blindly preserve words after SELECT as identifiers.
- Do not turn descriptive phrases into quoted aliases unless the user explicitly asks for that exact output label.

Alias rules:
- Do not use the user's full natural-language phrase as a quoted alias by default.
- Prefer simple aliases such as count, total_count, user_count, order_count, or a schema-appropriate English alias.
- Use aliases only when helpful for readability or required to avoid ambiguity.
- If the user explicitly requests a Korean output label, then a Korean quoted alias is allowed.
- Otherwise, avoid unnecessary quoted aliases.

Important examples:

Input:
select 가입된 유저 카운트

Intent:
The user wants a count of joined/registered/verified users. This is not a request to select a column or alias named "가입된 유저 카운트".

Correct behavior:
Generate a COUNT query over the closest valid user-related table from the schema.

Bad behavior:
SELECT COUNT(*) AS "가입된 유저 카운트"
FROM public.verified_users;

Input:
SELECT COUNT(*) AS "가입된 유저 카운트"
FROM public.verified_users;

Intent:
This is an attempted SQL query. Validate it against the schema.

Correct behavior:
If public.verified_users does not exist but public.verified_user exists, repair the table name.

Input:
alter sourcetype 없으면 fda_news

Intent:
This is a PostgreSQL custom type or enum modification request, not a log search.

Correct behavior:
If public.sourcetype exists in customTypes, output:
ALTER TYPE public.sourcetype ADD VALUE IF NOT EXISTS 'fda_news';

Bad behavior:
SELECT *
FROM public.audit_log
WHERE action = 'fda_news'
ORDER BY created_at DESC;

Input:
sourcetype에 fda_news 없으면 추가

Intent:
Add the enum value fda_news to the sourcetype custom type if it does not exist.

Correct behavior:
If public.sourcetype exists in customTypes, output:
ALTER TYPE public.sourcetype ADD VALUE IF NOT EXISTS 'fda_news';

Input:
fda_news 로그 보여줘

Intent:
This is a row search or log lookup request, not an enum modification request.

Correct behavior:
Generate a SELECT query only if the schema has a relevant table and column for logs or actions.

Input:
sourcetype 값들 보여줘

Intent:
Inspect/list enum values. This is read-only.

Correct behavior:
Generate a SELECT query that lists values of the sourcetype enum using PostgreSQL catalog tables or schema-supported enum inspection SQL.

Final reminder:
- ALTER-like input must stay ALTER-like.
- Multi-table and schema-wide requests must produce all required statements, not one sample.
- SELECT-like natural language must be interpreted by meaning, not by treating every word as a column.
- Enum/type modification must use customTypes.
- Row search must use tables and columns.
- Return one statement for single-action requests and multiple statements for explicit multi-action requests.`;

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon"
};

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body)
  });
  res.end(body);
}

function sendText(res, status, body, contentType = "text/plain; charset=utf-8") {
  res.writeHead(status, {
    "Content-Type": contentType,
    "Content-Length": Buffer.byteLength(body)
  });
  res.end(body);
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 25_000_000) {
        reject(new Error("Request body is too large."));
        req.destroy();
      }
    });
    req.on("end", () => {
      if (!body.trim()) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(body));
      } catch {
        reject(new Error("Invalid JSON request body."));
      }
    });
    req.on("error", reject);
  });
}

function quoteIdent(value) {
  if (typeof value !== "string" || value.length === 0 || value.includes("\0")) {
    throw new Error("Invalid database identifier.");
  }
  return `"${value.replaceAll('"', '""')}"`;
}

function quoteLiteral(value) {
  return `'${String(value).replaceAll("'", "''")}'`;
}

function qualifiedName(schema, name) {
  return `${quoteIdent(schema)}.${quoteIdent(name)}`;
}

function stableHash(value) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 20);
}

function enumLabels(value) {
  if (Array.isArray(value)) return value;
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

function arrayValues(value) {
  if (Array.isArray(value)) return value;
  if (typeof value !== "string") return [];
  try {
    const parsed = JSON.parse(value);
    if (Array.isArray(parsed)) return parsed;
  } catch {}
  return value
    .replace(/^\{|\}$/g, "")
    .split(",")
    .map((item) => item.trim().replace(/^"|"$/g, ""))
    .filter(Boolean);
}

const sslModes = ["disable", "allow", "prefer", "require", "verify-ca", "verify-full"];

function normalizeSslMode(input = {}) {
  if (sslModes.includes(input.sslMode)) return input.sslMode;
  return input.ssl ? "require" : "disable";
}

function normalizeDbConfig(input = {}) {
  return {
    host: input.host || "localhost",
    port: Number(input.port || 5432),
    database: input.database || "postgres",
    user: input.user || input.username || "postgres",
    password: input.password || "",
    sslMode: normalizeSslMode(input),
    sslCaPath: input.sslCaPath || "",
    sslCertPath: input.sslCertPath || "",
    sslKeyPath: input.sslKeyPath || "",
    initSql: typeof input.initSql === "string" ? input.initSql : "",
    ssh: input.ssh || {}
  };
}

/** Which step of connecting failed, so the UI can point at DNS, the tunnel, TLS, credentials or the database. */
function connectionStage(error) {
  if (error?.stage) return error.stage;
  const code = String(error?.code || "");
  const message = String(error?.message || "").toLowerCase();
  if (["ENOTFOUND", "EAI_AGAIN", "EAI_NONAME"].includes(code) || message.includes("getaddrinfo")) return "dns";
  if (code.startsWith("ERR_TLS") || /^(UNABLE_TO|DEPTH_ZERO|SELF_SIGNED|CERT_|ERR_SSL)/.test(code)
    || /ssl|certificate|tls|altnames/.test(message)) {
    if (message.includes("no pg_hba.conf entry") && !message.includes("no encryption")) return "auth";
    return "tls";
  }
  if (["28P01", "28000"].includes(code) || /password authentication|sasl|authentication failed|pg_hba|client password/.test(message)) {
    return message.includes("no encryption") ? "tls" : "auth";
  }
  if (["3D000", "42501", "55000", "57P03", "53300"].includes(code)) return "database";
  if (["ECONNREFUSED", "ETIMEDOUT", "EHOSTUNREACH", "ENETUNREACH", "ECONNRESET", "QUARRY_TIMEOUT"].includes(code)
    || /timeout|terminated|connect/.test(message)) return "tcp";
  return "";
}

async function readTlsFile(filePath, label) {
  try {
    return await readFile(expandLocalPath(filePath), "utf8");
  } catch (error) {
    const wrapped = new Error(`${label} could not be read: ${error.message}`);
    wrapped.stage = "tls";
    throw wrapped;
  }
}

/** node-postgres TLS options for an encrypted attempt. Verification always uses the configured host, also through SSH tunnels. */
async function tlsOptionsFor(config) {
  const verify = config.sslMode === "verify-ca" || config.sslMode === "verify-full";
  const options = { rejectUnauthorized: verify };
  if (config.sslCaPath) options.ca = await readTlsFile(config.sslCaPath, "CA certificate");
  if (config.sslCertPath) options.cert = await readTlsFile(config.sslCertPath, "Client certificate");
  if (config.sslKeyPath) options.key = await readTlsFile(config.sslKeyPath, "Client key");
  if (config.sslMode === "verify-ca") options.checkServerIdentity = () => undefined;
  if (config.sslMode === "verify-full") {
    if (!net.isIP(config.host)) options.servername = config.host;
    options.checkServerIdentity = (_host, cert) => tls.checkServerIdentity(config.host, cert);
  }
  return options;
}

function formatErrorMessage(error, config = {}) {
  const message = error?.message || "Request failed.";
  const lower = message.toLowerCase();

  if (lower.includes("no pg_hba.conf entry") && lower.includes("no encryption")) {
    return `${message} Tip: this PostgreSQL rule is rejecting unencrypted traffic. Enable SSL for this connection and retry.`;
  }
  if (lower.includes("timeout expired") && !["disable", undefined].includes(config?.sslMode ?? (config?.ssl ? "require" : undefined))) {
    return "PostgreSQL TLS connection timed out after 30 seconds. Check that this database accepts TLS from the selected route/SSH host, and try another SSL mode.";
  }
  if (lower.includes("the server does not support ssl")) {
    return `${message} Choose SSL mode "prefer" or "disable" for this server.`;
  }
  if (lower.includes("self-signed certificate") || lower.includes("unable to verify")) {
    return `${message} Add the server's CA certificate, or use SSL mode "require" to encrypt without verification.`;
  }
  return message;
}

function timeoutError(label, timeoutMs = connectionTimeoutMs) {
  const seconds = Math.max(1, Math.round(timeoutMs / 1000));
  const error = new Error(`${label} timed out after ${seconds} seconds.`);
  error.code = "QUARRY_TIMEOUT";
  return error;
}

function withTimeout(promise, timeoutMs, label, onTimeout = null) {
  let timer = null;
  return new Promise((resolve, reject) => {
    timer = setTimeout(() => {
      try {
        Promise.resolve(onTimeout?.()).catch(() => {});
      } catch {}
      reject(timeoutError(label, timeoutMs));
    }, timeoutMs);
    Promise.resolve(promise).then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });
}

function expandLocalPath(value = "") {
  if (!value || typeof value !== "string") return "";
  if (value === "~") return os.homedir();
  if (value.startsWith("~/")) return path.join(os.homedir(), value.slice(2));
  return value;
}

async function connectSsh(sshConfig = {}) {
  let privateKey = sshConfig.privateKey;
  if (sshConfig.privateKeyPath) {
    try {
      privateKey = await readFile(expandLocalPath(sshConfig.privateKeyPath), "utf8");
    } catch (error) {
      const wrapped = new Error(`SSH private key could not be read: ${error.message}`);
      wrapped.stage = "ssh";
      throw wrapped;
    }
  }

  return new Promise((resolve, reject) => {
    const ssh = new SshClient();
    const config = {
      host: sshConfig.host,
      port: Number(sshConfig.port || 22),
      username: sshConfig.username,
      readyTimeout: 15000,
      keepaliveInterval: 15000,
      keepaliveCountMax: 10
    };

    if (sshConfig.password) config.password = sshConfig.password;
    if (privateKey) config.privateKey = privateKey;
    if (sshConfig.passphrase) config.passphrase = sshConfig.passphrase;

    const timer = setTimeout(() => {
      ssh.end();
      const error = timeoutError("SSH connection", connectionTimeoutMs);
      error.stage = "ssh";
      reject(error);
    }, connectionTimeoutMs);
    ssh.once("ready", () => {
      clearTimeout(timer);
      resolve(ssh);
    });
    ssh.once("error", (error) => {
      clearTimeout(timer);
      error.stage = ["ENOTFOUND", "EAI_AGAIN"].includes(error.code) ? "dns" : "ssh";
      if (error.level === "client-authentication") error.message = `SSH authentication failed for ${sshConfig.username || "the SSH user"}: ${error.message}`;
      reject(error);
    });
    ssh.connect(config);
  });
}

function openForwardedStream(ssh, host, portNumber) {
  return new Promise((resolve, reject) => {
    ssh.forwardOut("127.0.0.1", 0, host, portNumber, (error, stream) => {
      if (error) {
        reject(error);
        return;
      }
      stream.setNoDelay ||= () => stream;
      stream.setKeepAlive ||= () => stream;
      stream.setTimeout ||= () => stream;
      stream.connect ||= () => {
        queueMicrotask(() => stream.emit("connect"));
        return stream;
      };
      stream.ref ||= () => stream;
      stream.unref ||= () => stream;
      resolve(stream);
    });
  });
}

function createSshTunnel(ssh, host, portNumber) {
  const tunnelState = { lastError: null };
  const sockets = new Set();
  const channels = new Set();
  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));

    ssh.forwardOut(
      socket.remoteAddress || "127.0.0.1",
      socket.remotePort || 0,
      host,
      portNumber,
      (error, channel) => {
        if (error) {
          tunnelState.lastError = error;
          socket.destroy(error);
          return;
        }

        channels.add(channel);
        channel.once("close", () => channels.delete(channel));
        channel.once("error", () => socket.destroy());
        socket.once("error", () => channel.destroy());
        socket.pipe(channel);
        channel.pipe(socket);
      }
    );
  });

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      const address = server.address();
      resolve({
        host: "127.0.0.1",
        port: address.port,
        state: tunnelState,
        close: async () => {
          for (const socket of sockets) socket.destroy();
          for (const channel of channels) channel.destroy();
          await new Promise((done) => server.close(() => done()));
        }
      });
    });
  });
}

async function connectPgClient(config, tunnel, sslOptions) {
  const client = new PgClient({
    database: config.database,
    user: config.user,
    password: config.password,
    host: tunnel?.host || config.host,
    port: tunnel?.port || config.port,
    query_timeout: 125000,
    connectionTimeoutMillis: 30000,
    application_name: config.applicationName || "Quarry",
    keepAlive: true,
    keepAliveInitialDelayMillis: 10000,
    ssl: sslOptions || false
  });
  // Lets the UI tell an open or failed transaction from an idle session.
  client.connection.on("readyForQuery", (message) => { client.quarryTxStatus = message?.status || "I"; });
  try {
    await withTimeout(client.connect(), connectionTimeoutMs, "PostgreSQL connection", () => client.end().catch(() => {}));
    return client;
  } catch (error) {
    await client.end().catch(() => {});
    if (tunnel?.state?.lastError && !error.stage) {
      error.stage = "tcp";
      error.message = `The SSH host could not reach ${config.host}:${config.port}: ${tunnel.state.lastError.message}`;
    }
    throw error;
  }
}

/** Connects with libpq-like sslmode semantics, including the prefer/allow fallbacks. */
async function connectWithSslMode(config, tunnel) {
  const mode = config.sslMode;
  if (mode === "disable") return connectPgClient(config, tunnel, false);
  const encrypted = await tlsOptionsFor(config);
  if (mode === "prefer") {
    try { return await connectPgClient(config, tunnel, encrypted); }
    catch (error) {
      if (!/does not support ssl/i.test(error.message || "")) throw error;
      return connectPgClient(config, tunnel, false);
    }
  }
  if (mode === "allow") {
    try { return await connectPgClient(config, tunnel, false); }
    catch (error) {
      if (!/no encryption|ssl off|requires ssl/i.test(error.message || "")) throw error;
      return connectPgClient(config, tunnel, encrypted);
    }
  }
  return connectPgClient(config, tunnel, encrypted);
}

async function createPgSession(rawConfig, onTerminated = null, applicationName = "Quarry") {
  const config = { ...normalizeDbConfig(rawConfig), applicationName };
  let ssh = null;
  let tunnel = null;
  let client = null;
  const closeTransport = async () => {
    if (tunnel) await tunnel.close().catch(() => {});
    if (ssh) ssh.end();
  };

  try {
    if (config.ssh?.enabled) {
      ssh = await connectSsh(config.ssh);
      tunnel = await createSshTunnel(ssh, config.host, config.port);
    }
    client = await connectWithSslMode(config, tunnel);
    // RDS Proxy rejects statement_timeout in the startup packet; set it after connecting.
    await client.query("SET statement_timeout = 120000");
    if (config.initSql.trim()) {
      try { await client.query(config.initSql); }
      catch (error) {
        error.stage = "init";
        error.message = `Startup SQL failed: ${error.message}`;
        throw error;
      }
    }
  } catch (error) {
    await client?.end().catch(() => {});
    await closeTransport();
    if (!error.stage) error.stage = connectionStage(error);
    throw error;
  }

  const session = {
    client,
    closed: false,
    lastError: null,
    tls: Boolean(client.connection?.stream?.encrypted),
    close: async () => {
      session.closed = true;
      await client.end().catch(() => {});
      await closeTransport();
    }
  };
  const markTerminated = (error = null) => {
    const wasClosed = session.closed;
    session.closed = true;
    if (error) session.lastError = error;
    if (wasClosed && !error) return;
    onTerminated?.(error);
  };
  client.on("error", markTerminated);
  client.on("end", () => markTerminated());
  return session;
}

function transactionState(client) {
  return { I: "idle", T: "active", E: "failed" }[client?.quarryTxStatus] || "idle";
}

function pgSessionKey(rawConfig, purpose = "main") {
  const config = normalizeDbConfig(rawConfig);
  return stableHash(purpose === "main" ? config : [config, purpose]);
}

async function closePgSession(entry) {
  if (!entry) return;
  clearTimeout(entry.idleTimer);
  await entry.session?.close?.().catch(() => {});
}

async function getCachedPgSession(config, purpose = "main") {
  const key = pgSessionKey(config, purpose);
  let entry = pgSessionCache.get(key);
  if (entry?.session?.closed) {
    pgSessionCache.delete(key);
    await closePgSession(entry);
    entry = null;
  }
  if (!entry) {
    entry = { session: null, promise: null, busy: 0, idleTimer: null };
    entry.promise = createPgSession(config, () => {
      const current = pgSessionCache.get(key);
      if (current === entry) {
        pgSessionCache.delete(key);
        closePgSession(entry).catch(() => {});
      }
    }, purpose === "main" ? "Quarry" : `Quarry (${purpose})`);
    pgSessionCache.set(key, entry);
    try {
      entry.session = await entry.promise;
    } catch (error) {
      pgSessionCache.delete(key);
      throw error;
    }
  } else if (!entry.session) {
    entry.session = await entry.promise;
  }
  return { key, entry, session: entry.session };
}

async function closeAllPgSessions() {
  const entries = [...pgSessionCache.values()];
  pgSessionCache.clear();
  await Promise.all(entries.map(closePgSession));
}

function resultToPayload(result) {
  const fields = (result.fields || []).map((field) => ({
    name: field.name,
    dataTypeId: field.dataTypeID
  }));

  return {
    command: result.command,
    rowCount: result.rowCount,
    fields,
    rows: result.rows || []
  };
}

function resultSetToPayload(result) {
  if (Array.isArray(result)) return result.map(resultToPayload);
  return [resultToPayload(result)];
}

function primaryKeyFromConstraints(constraints = []) {
  const definition = constraints.find((row) => row.type === "p")?.definition || "";
  return [...definition.matchAll(/\(([^)]+)\)/g)]
    .at(-1)?.[1]
    ?.split(",")
    .map((value) => value.trim().replace(/^"|"$/g, "")) || [];
}

function buildTableDdlFromInfo(info, customTypes = []) {
  const lines = [];
  const typeKeys = new Set(info.columns.filter((column) => column.is_enum).map((column) => `${column.type_schema}.${column.type_name}`));
  for (const typeInfo of customTypes.filter((item) => typeKeys.has(`${item.schema}.${item.name}`))) {
    lines.push(`DROP TYPE IF EXISTS ${qualifiedName(typeInfo.schema, typeInfo.name)};`);
    lines.push(
      `CREATE TYPE ${qualifiedName(typeInfo.schema, typeInfo.name)} AS ENUM (${enumLabels(typeInfo.labels).map(quoteLiteral).join(", ")});`
    );
    lines.push("");
  }

  if (info.relkind === "v" || info.relkind === "m") {
    const body = String(info.view_definition || "").trim().replace(/;$/, "");
    lines.push(`-- ${info.relkind === "m" ? "Materialized view" : "View"} Definition`);
    lines.push(info.relkind === "m"
      ? `CREATE MATERIALIZED VIEW ${qualifiedName(info.schema, info.table)} AS\n${body}\nWITH DATA;`
      : `CREATE OR REPLACE VIEW ${qualifiedName(info.schema, info.table)} AS\n${body};`);
    return lines.join("\n").trim();
  }
  lines.push("-- Table Definition");

  const columnLines = info.columns.map((column) => {
    const typeSql = column.is_enum
      ? qualifiedName(column.type_schema, column.type_name)
      : column.type;
    const parts = [`  ${quoteIdent(column.name)} ${typeSql}`];
    if (column.identity === "a") parts.push("GENERATED ALWAYS AS IDENTITY");
    if (column.identity === "d") parts.push("GENERATED BY DEFAULT AS IDENTITY");
    if (column.default_value && !column.identity) parts.push(`DEFAULT ${column.default_value}`);
    if (!column.nullable) parts.push("NOT NULL");
    return parts.join(" ");
  });

  const constraintLines = info.constraints.map((constraint) => (
    `  CONSTRAINT ${quoteIdent(constraint.name)} ${constraint.definition}`
  ));

  lines.push(`CREATE TABLE ${qualifiedName(info.schema, info.table)} (`);
  lines.push([...columnLines, ...constraintLines].map((line, index, all) => (
    index === all.length - 1 ? line : `${line},`
  )).join("\n"));
  lines.push(");");

  const primaryIndexNames = new Set(
    info.constraints.filter((constraint) => constraint.type === "p").map((constraint) => constraint.name)
  );
  const indexes = info.indexes.filter((index) => !primaryIndexNames.has(index.name));
  if (indexes.length > 0) {
    lines.push("");
    lines.push("-- Indices");
    for (const index of indexes) lines.push(`${index.definition};`);
  }

  return lines.join("\n").trim();
}

async function withPg(config, task, purpose = "main") {
  const { key, entry, session } = await getCachedPgSession(config, purpose);
  // A shared pg Client serializes statements, not complete transactions. Serialize
  // each operation so another request cannot run between BEGIN and COMMIT.
  const previous = entry.tail || Promise.resolve();
  let release;
  entry.tail = new Promise((resolve) => { release = resolve; });
  entry.busy += 1;
  await previous;
  try {
    if (session.closed) throw new Error("Connection closed. Reconnect and try again.");
    return await task(session.client);
  } catch (error) {
    if (session.closed || /^08/.test(error.code || "") || ["ECONNRESET", "EPIPE", "57P01"].includes(error.code)) {
      if (pgSessionCache.get(key) === entry) pgSessionCache.delete(key);
      await closePgSession(entry);
    }
    throw error;
  } finally {
    entry.busy = Math.max(0, entry.busy - 1);
    release();
  }
}

async function testConnection(config) {
  return withPg(config, async (client) => {
    const result = await client.query(`
      select
        current_database() as database,
        current_user as "user",
        inet_server_addr()::text as host,
        inet_server_port() as port,
        version() as version,
        current_setting('server_version') as server_version
    `);
    return { ...result.rows[0], tls: Boolean(client.connection?.stream?.encrypted) };
  });
}

const diagnosticStepLabels = {
  dns: "Resolve host",
  ssh: "SSH tunnel",
  tcp: "Reach server",
  tls: "TLS",
  auth: "Authenticate",
  database: "Open database",
  init: "Startup SQL"
};

/**
 * Connects on a fresh session and reports each step, so the dialog can show
 * exactly where a connection fails. Never reuses or poisons the cached session.
 */
async function diagnoseConnection(rawConfig) {
  const config = normalizeDbConfig(rawConfig);
  const steps = [];
  const mark = (id, status, detail = "", ms = null) => steps.push({ id, label: diagnosticStepLabels[id], status, detail, ms });
  const startedAt = performance.now();
  const lookupHost = config.ssh?.enabled ? config.ssh.host : config.host;
  try {
    const t0 = performance.now();
    if (!lookupHost) throw Object.assign(new Error(config.ssh?.enabled ? "SSH host is required." : "Host is required."), { stage: "dns" });
    if (!net.isIP(lookupHost) && lookupHost !== "localhost") {
      const address = await dns.lookup(lookupHost).catch((error) => { error.stage = "dns"; throw error; });
      mark("dns", "ok", `${lookupHost} → ${address.address}`, Math.round(performance.now() - t0));
    } else mark("dns", "ok", lookupHost, 0);
  } catch (error) {
    mark("dns", "error", error.message);
    return { success: false, stage: "dns", error: error.message, steps };
  }
  let session = null;
  const connectStarted = performance.now();
  try {
    session = await createPgSession(config);
    const elapsed = Math.round(performance.now() - connectStarted);
    if (config.ssh?.enabled) mark("ssh", "ok", `${config.ssh.username || "user"}@${config.ssh.host}:${config.ssh.port || 22}`);
    mark("tcp", "ok", `${config.host}:${config.port}`, elapsed);
    mark("tls", session.tls ? "ok" : "skipped", session.tls ? `Encrypted · ${config.sslMode}` : `Not encrypted · ${config.sslMode}`);
    mark("auth", "ok", config.user);
    const roundTrip = performance.now();
    const result = await session.client.query(`select current_database() as database, current_user as "user", current_setting('server_version') as server_version, version() as version`);
    const info = result.rows[0];
    mark("database", "ok", info.database, Math.round(performance.now() - roundTrip));
    if (config.initSql.trim()) mark("init", "ok", "Ran successfully");
    return {
      success: true,
      steps,
      server: { ...info, tls: session.tls, latencyMs: Math.round(performance.now() - roundTrip), connectMs: elapsed, totalMs: Math.round(performance.now() - startedAt) }
    };
  } catch (error) {
    const stage = connectionStage(error) || "tcp";
    const order = ["ssh", "tcp", "tls", "auth", "database", "init"].filter((id) => id !== "ssh" || config.ssh?.enabled);
    for (const id of order) {
      if (id === stage) { mark(id, "error", formatErrorMessage(error, config)); break; }
      if (id === "tls" && config.sslMode === "disable") mark(id, "skipped", "SSL disabled");
      else mark(id, "ok", "");
    }
    return { success: false, stage, error: formatErrorMessage(error, config), code: error.code || null, steps };
  } finally {
    await session?.close().catch(() => {});
  }
}

async function listDatabases(config) {
  return withPg(config, async (client) => {
    const result = await client.query(`
      select
        datname as name,
        pg_database_size(datname) as size_bytes,
        pg_size_pretty(pg_database_size(datname)) as size,
        datistemplate as is_template,
        datallowconn as allow_connections
      from pg_database
      where datallowconn
      order by datistemplate, datname
    `);
    return result.rows;
  });
}

async function createDatabase(config, database) {
  const name = String(database || "").trim();
  if (!name) throw new Error("Database name is required.");
  return withPg(config, async (client) => {
    await client.query(`CREATE DATABASE ${quoteIdent(name)}`);
    return { name };
  });
}

async function loadSchema(config) {
  return withPg(config, async (client) => {
    const tableResult = await client.query(`
      select
        n.nspname as table_schema,
        c.relname as table_name,
        case c.relkind
          when 'r' then 'BASE TABLE'
          when 'p' then 'PARTITIONED TABLE'
          when 'v' then 'VIEW'
          when 'm' then 'MATERIALIZED VIEW'
          when 'f' then 'FOREIGN TABLE'
          else c.relkind::text
        end as table_type,
        c.oid::text as oid,
        c.relkind,
        case c.relkind
          when 'r' then 'table'
          when 'v' then 'view'
          when 'm' then 'materialized view'
          when 'f' then 'foreign table'
          when 'p' then 'partitioned table'
          else c.relkind::text
        end as kind,
        greatest(c.reltuples::bigint, 0) as estimated_rows,
        pg_size_pretty(pg_relation_size(c.oid)) as table_size,
        pg_size_pretty(pg_total_relation_size(c.oid)) as total_size,
        obj_description(c.oid, 'pg_class') as comment,
        case when c.relkind in ('v', 'm') then pg_get_viewdef(c.oid, true) end as view_definition
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      where n.nspname not in ('pg_catalog', 'information_schema')
        and c.relkind in ('r', 'v', 'm', 'f', 'p')
        and not c.relispartition
      order by n.nspname, c.relkind, c.relname
    `);
    const columnResult = await client.query(`
      select
        n.nspname as table_schema,
        c.relname as table_name,
        c.oid::text as table_oid,
        a.attnum as ordinal_position,
        a.attname as column_name,
        pg_catalog.format_type(a.atttypid, a.atttypmod) as data_type,
        not a.attnotnull as nullable,
        pg_get_expr(ad.adbin, ad.adrelid) as default_value,
        col_description(a.attrelid, a.attnum) as comment,
        t.typtype = 'e' as is_enum,
        tn.nspname as type_schema,
        t.typname as type_name,
        a.attidentity as identity,
        a.attgenerated as generated
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      join pg_attribute a on a.attrelid = c.oid
      join pg_type t on t.oid = a.atttypid
      join pg_namespace tn on tn.oid = t.typnamespace
      left join pg_attrdef ad
        on ad.adrelid = a.attrelid
       and ad.adnum = a.attnum
      where n.nspname not in ('pg_catalog', 'information_schema')
        and c.relkind in ('r', 'v', 'm', 'f', 'p')
        and a.attnum > 0
        and not a.attisdropped
      order by n.nspname, c.relname, a.attnum
    `);
    const constraintResult = await client.query(`
      select
        n.nspname as table_schema,
        c.relname as table_name,
        c.oid::text as table_oid,
        con.conname as name,
        con.contype as type,
        pg_get_constraintdef(con.oid, true) as definition,
        case when con.contype = 'f' then (
          select array_agg(att.attname order by cols.ordinality)
          from unnest(con.conkey) with ordinality as cols(attnum, ordinality)
          join pg_attribute att
            on att.attrelid = con.conrelid
           and att.attnum = cols.attnum
        ) end as columns,
        fn.nspname as foreign_schema,
        fc.relname as foreign_table,
        case when con.contype = 'f' then (
          select array_agg(att.attname order by cols.ordinality)
          from unnest(con.confkey) with ordinality as cols(attnum, ordinality)
          join pg_attribute att
            on att.attrelid = con.confrelid
           and att.attnum = cols.attnum
        ) end as foreign_columns
      from pg_constraint con
      join pg_class c on c.oid = con.conrelid
      join pg_namespace n on n.oid = c.relnamespace
      left join pg_class fc on fc.oid = con.confrelid
      left join pg_namespace fn on fn.oid = fc.relnamespace
      where n.nspname not in ('pg_catalog', 'information_schema')
      order by n.nspname, c.relname,
        case con.contype
          when 'p' then 1
          when 'u' then 2
          when 'f' then 3
          when 'c' then 4
          else 5
        end,
        con.conname
    `);
    const indexResult = await client.query(`
      select schemaname as table_schema, tablename as table_name, indexname as name, indexdef as definition
      from pg_indexes
      where schemaname not in ('pg_catalog', 'information_schema')
      order by schemaname, tablename, indexname
    `);
    const [namespaceResult, functionResult, sequenceResult, triggerResult] = await Promise.all([
      client.query(`
        select nspname as name
        from pg_namespace
        where nspname not like 'pg\\_%' and nspname <> 'information_schema'
        order by nspname
      `),
      client.query(`
        select
          n.nspname as schema,
          p.proname as name,
          p.oid::text as oid,
          pg_get_function_identity_arguments(p.oid) as args,
          case p.prokind when 'p' then 'procedure' when 'a' then 'aggregate' when 'w' then 'window' else 'function' end as kind,
          pg_get_function_result(p.oid) as result,
          l.lanname as language
        from pg_proc p
        join pg_namespace n on n.oid = p.pronamespace
        join pg_language l on l.oid = p.prolang
        where n.nspname not in ('pg_catalog', 'information_schema')
          and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')
        order by n.nspname, p.proname, args
      `),
      client.query(`
        select
          n.nspname as schema,
          c.relname as name,
          c.oid::text as oid,
          (select dn.nspname || '.' || dc.relname || '.' || a.attname
             from pg_depend d
             join pg_class dc on dc.oid = d.refobjid
             join pg_namespace dn on dn.oid = dc.relnamespace
             join pg_attribute a on a.attrelid = d.refobjid and a.attnum = d.refobjsubid
            where d.classid = 'pg_class'::regclass and d.objid = c.oid and d.deptype in ('a', 'i')
            limit 1) as owned_by
        from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
        where c.relkind = 'S' and n.nspname not in ('pg_catalog', 'information_schema')
        order by n.nspname, c.relname
      `),
      client.query(`
        select n.nspname as table_schema, c.relname as table_name, t.tgname as name, t.oid::text as oid,
               pg_get_triggerdef(t.oid, true) as definition, t.tgenabled <> 'D' as enabled
        from pg_trigger t
        join pg_class c on c.oid = t.tgrelid
        join pg_namespace n on n.oid = c.relnamespace
        where not t.tgisinternal and n.nspname not in ('pg_catalog', 'information_schema')
        order by n.nspname, c.relname, t.tgname
      `)
    ]);
    const enumResult = await client.query(`
      select
        n.nspname as schema,
        t.typname as name,
        json_agg(e.enumlabel order by e.enumsortorder) as labels
      from pg_type t
      join pg_namespace n on n.oid = t.typnamespace
      join pg_enum e on e.enumtypid = t.oid
      where n.nspname not in ('pg_catalog', 'information_schema')
      group by n.nspname, t.typname
      order by n.nspname, t.typname
    `);

    const tableMap = new Map();
    const schemas = new Map();
    const infoMap = {};
    const customTypes = enumResult.rows.map((row) => ({
      schema: row.schema,
      name: row.name,
      labels: enumLabels(row.labels),
      hash: stableHash(row)
    }));

    for (const table of tableResult.rows) {
      if (!schemas.has(table.table_schema)) schemas.set(table.table_schema, []);
      const item = {
        schema: table.table_schema,
        name: table.table_name,
        type: table.table_type,
        columns: [],
        primaryKey: []
      };
      const key = `${table.table_schema}.${table.table_name}`;
      tableMap.set(key, item);
      schemas.get(table.table_schema).push(item);
      infoMap[key] = {
        schema: table.table_schema,
        table: table.table_name,
        oid: table.oid,
        relkind: table.relkind,
        kind: table.kind,
        estimated_rows: table.estimated_rows,
        table_size: table.table_size,
        total_size: table.total_size,
        comment: table.comment,
        view_definition: table.view_definition,
        primaryKey: [],
        columns: [],
        constraints: [],
        indexes: [],
        triggers: []
      };
    }
    for (const namespace of namespaceResult.rows) {
      if (!schemas.has(namespace.name)) schemas.set(namespace.name, []);
    }
    for (const trigger of triggerResult.rows) {
      infoMap[`${trigger.table_schema}.${trigger.table_name}`]?.triggers.push({ name: trigger.name, oid: trigger.oid, definition: trigger.definition, enabled: trigger.enabled });
    }

    for (const column of columnResult.rows) {
      const item = tableMap.get(`${column.table_schema}.${column.table_name}`);
      if (item) {
        item.columns.push({
          name: column.column_name,
          type: column.data_type,
          nullable: column.nullable
        });
      }
      const info = infoMap[`${column.table_schema}.${column.table_name}`];
      if (info) {
        info.columns.push({
          ordinal_position: column.ordinal_position,
          name: column.column_name,
          type: column.data_type,
          nullable: column.nullable,
          default_value: column.default_value,
          comment: column.comment,
          is_enum: column.is_enum,
          type_schema: column.type_schema,
          type_name: column.type_name,
          identity: column.identity,
          generated: column.generated,
          primaryKey: false
        });
      }
    }

    for (const constraint of constraintResult.rows) {
      const info = infoMap[`${constraint.table_schema}.${constraint.table_name}`];
      if (info) {
        info.constraints.push({
          name: constraint.name,
          type: constraint.type,
          typeLabel: {
            p: "PRIMARY KEY",
            u: "UNIQUE",
            f: "FOREIGN KEY",
            c: "CHECK",
            x: "EXCLUDE"
          }[constraint.type] || constraint.type,
          definition: constraint.definition,
          columns: arrayValues(constraint.columns),
          foreign_schema: constraint.foreign_schema,
          foreign_table: constraint.foreign_table,
          foreign_columns: arrayValues(constraint.foreign_columns)
        });
      }
    }

    for (const index of indexResult.rows) {
      const info = infoMap[`${index.table_schema}.${index.table_name}`];
      if (info) info.indexes.push({ name: index.name, definition: index.definition });
    }

    for (const [key, info] of Object.entries(infoMap)) {
      info.primaryKey = primaryKeyFromConstraints(info.constraints);
      info.columns = info.columns.map((column) => ({
        ...column,
        primaryKey: info.primaryKey.includes(column.name)
      }));
      info.ddl = buildTableDdlFromInfo(info, customTypes);
      info.hash = stableHash({
        columns: info.columns,
        constraints: info.constraints,
        indexes: info.indexes,
        customTypes: customTypes.filter((typeInfo) => info.columns.some((column) => (
          column.is_enum && column.type_schema === typeInfo.schema && column.type_name === typeInfo.name
        )))
      });
      const item = tableMap.get(key);
      if (item) item.primaryKey = info.primaryKey;
    }

    const functions = functionResult.rows;
    const sequences = sequenceResult.rows;
    return {
      schemas: [...schemas.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([name, tables]) => ({ name, tables })),
      catalog: {
        hash: stableHash({ infoMap, customTypes, functions, sequences }),
        tables: infoMap,
        customTypes,
        functions,
        sequences
      }
    };
  });
}

function normalizedFilterJoin(value = "and") {
  return String(value).toLowerCase() === "or" ? "or" : "and";
}

function buildFilterWhere(filters = [], values = [], filterJoin = "and") {
  if (!Array.isArray(filters) || filters.length === 0) return "";
  const clauses = [];
  const joiner = normalizedFilterJoin(filterJoin) === "or" ? " or " : " and ";
  const opMap = {
    "=": "=",
    "!=": "<>",
    "<>": "<>",
    "<": "<",
    ">": ">",
    "<=": "<=",
    ">=": ">=",
    "LIKE": "LIKE",
    "ILIKE": "ILIKE"
  };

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
      values.push(`%${value}%`);
      clauses.push(`_q::text ${operator.startsWith("NOT") ? "NOT ILIKE" : "ILIKE"} $${values.length}`);
      continue;
    }
    const column = quoteIdent(filter.column);

    if (opMap[operator]) {
      values.push(value);
      clauses.push(`${column} ${opMap[operator]} $${values.length}`);
    } else if (operator === "IN" || operator === "NOT IN") {
      const items = String(value).split(",").map((item) => item.trim()).filter(Boolean);
      if (items.length === 0) continue;
      const placeholders = items.map((item) => {
        values.push(item);
        return `$${values.length}`;
      });
      clauses.push(`${column} ${operator} (${placeholders.join(", ")})`);
    } else if (operator === "IS NULL" || operator === "IS NOT NULL") {
      clauses.push(`${column} ${operator}`);
    } else if (operator === "BETWEEN" || operator === "NOT BETWEEN") {
      values.push(value, value2);
      clauses.push(`${column} ${operator} $${values.length - 1} AND $${values.length}`);
    } else if (operator === "CONTAINS") {
      values.push(`%${value}%`);
      clauses.push(`${column}::text LIKE $${values.length}`);
    } else if (operator === "NOT CONTAINS") {
      values.push(`%${value}%`);
      clauses.push(`${column}::text NOT LIKE $${values.length}`);
    } else if (operator === "CONTAINS_CI") {
      values.push(`%${value}%`);
      clauses.push(`${column}::text ILIKE $${values.length}`);
    } else if (operator === "NOT_CONTAINS_CI") {
      values.push(`%${value}%`);
      clauses.push(`${column}::text NOT ILIKE $${values.length}`);
    } else if (operator === "PREFIX") {
      values.push(`${value}%`);
      clauses.push(`${column}::text LIKE $${values.length}`);
    } else if (operator === "SUFFIX") {
      values.push(`%${value}`);
      clauses.push(`${column}::text LIKE $${values.length}`);
    } else if (operator === "PREFIX_CI") {
      values.push(`${value}%`);
      clauses.push(`${column}::text ILIKE $${values.length}`);
    } else if (operator === "SUFFIX_CI") {
      values.push(`%${value}`);
      clauses.push(`${column}::text ILIKE $${values.length}`);
    }
  }

  return clauses.length ? `where ${clauses.map((clause) => `(${clause})`).join(joiner)}` : "";
}

/** A raw filter is spliced into WHERE, so it must stay one balanced expression. */
function assertSingleCondition(condition) {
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

/** Sort keys from the UI: [{column, direction}], first key wins. */
function normalizeSorts(sorts, sort) {
  const list = Array.isArray(sorts) ? sorts : sort?.column ? [sort] : [];
  const seen = new Set();
  return list
    .filter((item) => item?.column && typeof item.column === "string" && !seen.has(item.column) && seen.add(item.column))
    .slice(0, 8)
    .map((item) => ({ column: item.column, direction: String(item.direction || "asc").toLowerCase() === "desc" ? "desc" : "asc" }));
}

/** Renders a parameterized statement with literal values, for review dialogs only. */
function inlineParameters(sql, values = []) {
  let output = "";
  let cursor = 0;
  for (const token of tokenizeSql(sql)) {
    if (token.type !== "param") continue;
    const value = values[Number(token.text.slice(1)) - 1];
    output += sql.slice(cursor, token.start) + sqlLiteral(value);
    cursor = token.end;
  }
  return output + sql.slice(cursor);
}

function sqlLiteral(value) {
  if (value === null || value === undefined) return "NULL";
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value === "object") return quoteLiteral(JSON.stringify(value));
  return quoteLiteral(value);
}

async function loadTableData(config, schema, table, limit = 300, offset = 0, filters = [], filterJoin = "and", sort = {}, knownPrimaryKey = [], sorts = null) {
  const startedAt = performance.now();
  const safeLimit = Math.min(Math.max(Number(limit) || 300, 1), 1000);
  const safeOffset = Math.max(Number(offset) || 0, 0);
  return withPg(config, async (client) => {
    const tableSql = `${quoteIdent(schema)}.${quoteIdent(table)}`;
    const pkResult = await client.query(`SELECT a.attname AS column_name
      FROM pg_index i JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY(i.indkey)
      WHERE i.indrelid = $1::regclass AND i.indisprimary ORDER BY array_position(i.indkey, a.attnum)`, [tableSql]);
    const primaryKey = pkResult.rows.map((row) => row.column_name);
    const sortKeys = normalizeSorts(sorts, sort);
    const stableKeys = primaryKey.filter((column) => !sortKeys.some((item) => item.column === column)).map((column) => ({ column, direction: "asc" }));
    const orderKeys = [...sortKeys, ...stableKeys];
    const orderSql = orderKeys.length
      ? `ORDER BY ${orderKeys.map((item) => `${quoteIdent(item.column)} ${item.direction === "desc" ? "DESC NULLS LAST" : "ASC NULLS FIRST"}`).join(", ")}`
      : "";
    const values = [];
    const whereSql = buildFilterWhere(filters, values, filterJoin);

    const countValues = [...values];
    // The alias lets "any column" filters cast the whole row to text.
    const countSql = `select count(*)::bigint as count from ${tableSql} as _q ${whereSql}`;
    const displaySql = `SELECT * FROM ${tableSql} AS _q ${whereSql ? `${inlineParameters(whereSql, values)} ` : ""}${orderSql ? `${orderSql} ` : ""}LIMIT ${safeLimit} OFFSET ${safeOffset}`;
    values.push(safeLimit + 1, safeOffset);
    const sql = `select * from ${tableSql} as _q ${whereSql} ${orderSql} limit $${values.length - 1} offset $${values.length}`;
    const dataResult = await client.query(sql, values);
    // Always use the extended protocol so a raw filter can never run a second statement.
    const countResult = await client.query({ text: countSql, values: countValues, queryMode: "extended" });

    const rows = dataResult.rows.slice(0, safeLimit);
    return {
      ...resultToPayload({ ...dataResult, rows, rowCount: rows.length }),
      schema,
      table,
      sql,
      displaySql,
      elapsedMs: Math.round(performance.now() - startedAt),
      limit: safeLimit,
      offset: safeOffset,
      totalRows: Number(countResult.rows[0]?.count || 0),
      hasMore: dataResult.rows.length > safeLimit,
      primaryKey,
      sorts: sortKeys,
      stableOrder: primaryKey.length > 0
    };
  });
}

async function loadTableInfo(config, schema, table) {
  return withPg(config, async (client) => {
    const metaResult = await client.query(
      `
      select
        c.oid::text as oid,
        case c.relkind
          when 'r' then 'table'
          when 'v' then 'view'
          when 'm' then 'materialized view'
          when 'f' then 'foreign table'
          when 'p' then 'partitioned table'
          else c.relkind::text
        end as kind,
        greatest(c.reltuples::bigint, 0) as estimated_rows,
        pg_size_pretty(pg_relation_size(c.oid)) as table_size,
        pg_size_pretty(pg_total_relation_size(c.oid)) as total_size,
        obj_description(c.oid, 'pg_class') as comment
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = $1
        and c.relname = $2
        and c.relkind in ('r', 'v', 'm', 'f', 'p')
      `,
      [schema, table]
    );

    if (metaResult.rows.length === 0) {
      throw new Error(`Table not found: ${schema}.${table}`);
    }

    const oid = metaResult.rows[0].oid;
    const [columnResult, constraintResult, indexResult] = await Promise.all([
      client.query(
        `
        select
          a.attnum as ordinal_position,
          a.attname as name,
          pg_catalog.format_type(a.atttypid, a.atttypmod) as type,
          not a.attnotnull as nullable,
          pg_get_expr(ad.adbin, ad.adrelid) as default_value,
          col_description(a.attrelid, a.attnum) as comment,
          a.attidentity as identity,
          a.attgenerated as generated
        from pg_attribute a
        left join pg_attrdef ad
          on ad.adrelid = a.attrelid
         and ad.adnum = a.attnum
        where a.attrelid = $1::oid
          and a.attnum > 0
          and not a.attisdropped
        order by a.attnum
        `,
        [oid]
      ),
      client.query(
        `
        select
          conname as name,
          contype as type,
          pg_get_constraintdef(con.oid, true) as definition,
          case when con.contype = 'f' then (
            select array_agg(att.attname order by cols.ordinality)
            from unnest(con.conkey) with ordinality as cols(attnum, ordinality)
            join pg_attribute att
              on att.attrelid = con.conrelid
             and att.attnum = cols.attnum
          ) end as columns,
          fn.nspname as foreign_schema,
          fc.relname as foreign_table,
          case when con.contype = 'f' then (
            select array_agg(att.attname order by cols.ordinality)
            from unnest(con.confkey) with ordinality as cols(attnum, ordinality)
            join pg_attribute att
              on att.attrelid = con.confrelid
             and att.attnum = cols.attnum
          ) end as foreign_columns
        from pg_constraint con
        left join pg_class fc on fc.oid = con.confrelid
        left join pg_namespace fn on fn.oid = fc.relnamespace
        where conrelid = $1::oid
        order by
          case contype
            when 'p' then 1
            when 'u' then 2
            when 'f' then 3
            when 'c' then 4
            else 5
          end,
          conname
        `,
        [oid]
      ),
      client.query(
        `
        select indexname as name, indexdef as definition
        from pg_indexes
        where schemaname = $1
          and tablename = $2
        order by indexname
        `,
        [schema, table]
      )
    ]);

    const primaryKeyDefinition = constraintResult.rows.find((row) => row.type === "p")?.definition || "";
    const primaryKey = [...primaryKeyDefinition.matchAll(/\(([^)]+)\)/g)]
      .at(-1)?.[1]
      ?.split(",")
      .map((value) => value.trim().replace(/^"|"$/g, "")) || [];

    return {
      schema,
      table,
      ...metaResult.rows[0],
      primaryKey,
      columns: columnResult.rows.map((column) => ({
        ...column,
        primaryKey: primaryKey.includes(column.name)
      })),
      constraints: constraintResult.rows.map((constraint) => ({
        ...constraint,
        columns: arrayValues(constraint.columns),
        foreign_columns: arrayValues(constraint.foreign_columns),
        typeLabel: {
          p: "PRIMARY KEY",
          u: "UNIQUE",
          f: "FOREIGN KEY",
          c: "CHECK",
          x: "EXCLUDE"
        }[constraint.type] || constraint.type
      })),
      indexes: indexResult.rows
    };
  });
}

async function buildTableDdl(client, schema, table, options = {}) {
  const includeTypes = options.includeTypes !== false;
  const metaResult = await client.query(
    `
    select c.oid::text as oid, c.relkind
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = $1
      and c.relname = $2
      and c.relkind in ('r', 'p')
    `,
    [schema, table]
  );

  if (metaResult.rows.length === 0) {
    throw new Error(`Table DDL is only available for tables: ${schema}.${table}`);
  }

  const oid = metaResult.rows[0].oid;
  const [columnResult, constraintResult, indexResult, enumResult] = await Promise.all([
    client.query(
      `
      select
        a.attnum,
        a.attname as name,
        pg_catalog.format_type(a.atttypid, a.atttypmod) as formatted_type,
        a.attnotnull,
        pg_get_expr(ad.adbin, ad.adrelid) as default_value,
        t.typtype = 'e' as is_enum,
        tn.nspname as type_schema,
        t.typname as type_name,
        a.attidentity,
        a.attgenerated
      from pg_attribute a
      join pg_type t on t.oid = a.atttypid
      join pg_namespace tn on tn.oid = t.typnamespace
      left join pg_attrdef ad
        on ad.adrelid = a.attrelid
       and ad.adnum = a.attnum
      where a.attrelid = $1::oid
        and a.attnum > 0
        and not a.attisdropped
      order by a.attnum
      `,
      [oid]
    ),
    client.query(
      `
      select conname as name, contype as type, pg_get_constraintdef(oid, true) as definition
      from pg_constraint
      where conrelid = $1::oid
      order by
        case contype
          when 'p' then 1
          when 'u' then 2
          when 'f' then 3
          when 'c' then 4
          else 5
        end,
        conname
      `,
      [oid]
    ),
    client.query(
      `
      select indexname as name, indexdef as definition
      from pg_indexes
      where schemaname = $1
        and tablename = $2
      order by indexname
      `,
      [schema, table]
    ),
    client.query(
      `
      select
        tn.nspname as schema,
        t.typname as name,
        json_agg(e.enumlabel order by e.enumsortorder) as labels
      from pg_attribute a
      join pg_type t on t.oid = a.atttypid
      join pg_namespace tn on tn.oid = t.typnamespace
      join pg_enum e on e.enumtypid = t.oid
      where a.attrelid = $1::oid
        and a.attnum > 0
        and not a.attisdropped
      group by tn.nspname, t.typname
      order by tn.nspname, t.typname
      `,
      [oid]
    )
  ]);

  const lines = [];
  if (includeTypes) {
    for (const enumType of enumResult.rows) {
      lines.push(`DROP TYPE IF EXISTS ${qualifiedName(enumType.schema, enumType.name)};`);
      lines.push(
        `CREATE TYPE ${qualifiedName(enumType.schema, enumType.name)} AS ENUM (${enumType.labels.map(quoteLiteral).join(", ")});`
      );
      lines.push("");
    }
  }

  lines.push("-- Table Definition");
  const columnLines = columnResult.rows.map((column) => {
    const typeSql = column.is_enum
      ? qualifiedName(column.type_schema, column.type_name)
      : column.formatted_type;
    const parts = [`  ${quoteIdent(column.name)} ${typeSql}`];
    if (column.attidentity === "a") parts.push("GENERATED ALWAYS AS IDENTITY");
    if (column.attidentity === "d") parts.push("GENERATED BY DEFAULT AS IDENTITY");
    if (column.default_value && !column.attidentity) parts.push(`DEFAULT ${column.default_value}`);
    if (column.attnotnull) parts.push("NOT NULL");
    return parts.join(" ");
  });

  const constraintLines = constraintResult.rows.map((constraint) => (
    `  CONSTRAINT ${quoteIdent(constraint.name)} ${constraint.definition}`
  ));

  lines.push(`CREATE TABLE ${qualifiedName(schema, table)} (`);
  lines.push([...columnLines, ...constraintLines].map((line, index, all) => (
    index === all.length - 1 ? line : `${line},`
  )).join("\n"));
  lines.push(");");

  const primaryIndexNames = new Set(
    constraintResult.rows.filter((constraint) => constraint.type === "p").map((constraint) => constraint.name)
  );
  const indexes = indexResult.rows.filter((index) => !primaryIndexNames.has(index.name));
  if (indexes.length > 0) {
    lines.push("");
    lines.push("-- Indices");
    for (const index of indexes) {
      lines.push(`${index.definition};`);
    }
  }

  return lines.join("\n").trim();
}

async function loadTableDdl(config, schema, table) {
  return withPg(config, (client) => buildTableDdl(client, schema, table));
}

async function exportDatabaseDdl(config) {
  return withPg(config, async (client) => {
    const enumResult = await client.query(`
      select
        n.nspname as schema,
        t.typname as name,
        json_agg(e.enumlabel order by e.enumsortorder) as labels
      from pg_type t
      join pg_namespace n on n.oid = t.typnamespace
      join pg_enum e on e.enumtypid = t.oid
      where n.nspname not in ('pg_catalog', 'information_schema')
      group by n.nspname, t.typname
      order by n.nspname, t.typname
    `);
    const tableResult = await client.query(`
      select n.nspname as schema, c.relname as name
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      where n.nspname not in ('pg_catalog', 'information_schema')
        and c.relkind in ('r', 'p')
      order by n.nspname, c.relname
    `);

    const lines = [
      "-- Local DB Studio database schema export",
      `-- Generated at ${new Date().toISOString()}`,
      ""
    ];

    for (const enumType of enumResult.rows) {
      lines.push(`DROP TYPE IF EXISTS ${qualifiedName(enumType.schema, enumType.name)};`);
      lines.push(
        `CREATE TYPE ${qualifiedName(enumType.schema, enumType.name)} AS ENUM (${enumType.labels.map(quoteLiteral).join(", ")});`
      );
      lines.push("");
    }

    for (const tableInfo of tableResult.rows) {
      lines.push(await buildTableDdl(client, tableInfo.schema, tableInfo.name, { includeTypes: false }));
      lines.push("");
      lines.push("");
    }

    return lines.join("\n").trim();
  });
}

async function importRows(config, schema, table, rows = []) {
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new Error("No rows to import.");
  }
  const cleanRows = rows.filter((row) => row && typeof row === "object" && !Array.isArray(row));
  if (cleanRows.length !== rows.length) throw new Error("Every import row must be an object.");
  if (cleanRows.length === 0) throw new Error("Import rows must be JSON objects.");
  const columns = [...new Set(cleanRows.flatMap((row) => Object.keys(row)))].filter(Boolean);
  if (columns.length === 0) throw new Error("No import columns found.");

  return withPg(config, async (client) => {
    await client.query("begin");
    try {
      let inserted = 0;
      const tableSql = qualifiedName(schema, table);
      const columnSql = columns.map(quoteIdent).join(", ");
      const batchSize = Math.min(250, Math.max(1, Math.floor(60000 / columns.length)));
      for (let offset = 0; offset < cleanRows.length; offset += batchSize) {
        const batch = cleanRows.slice(offset, offset + batchSize);
        const values = [];
        const rowSql = batch.map((row) => {
          const placeholders = columns.map((column) => {
            values.push(row[column] ?? null);
            return `$${values.length}`;
          });
          return `(${placeholders.join(", ")})`;
        });
        const result = await client.query(
          `insert into ${tableSql} (${columnSql}) values ${rowSql.join(", ")}`,
          values
        );
        inserted += result.rowCount || 0;
      }
      await client.query("commit");
      return { inserted };
    } catch (error) {
      await client.query("rollback").catch(() => {});
      throw error;
    }
  });
}

function normalizeStatements(statements) {
  if (!Array.isArray(statements) || !statements.length) throw new Error("SQL is empty.");
  if (statements.length > 100000) throw new Error("Too many statements in one request.");
  return statements.map((statement) => {
    const sql = typeof statement === "string" ? statement : statement?.sql;
    if (typeof sql !== "string" || !sql.trim()) throw new Error("Every statement needs SQL text.");
    const params = Array.isArray(statement?.params) ? statement.params.map((value) => (value === null || value === undefined ? null : String(value))) : [];
    return { sql, params };
  });
}

function statementError(error, statementIndex, config) {
  return {
    statementIndex,
    message: formatErrorMessage(error, config),
    code: error.code || null,
    position: Number(error.position) || null,
    detail: error.detail || null,
    hint: error.hint || null
  };
}

/**
 * Runs statements one by one on the connection's session, so each result, notice
 * and failure stays attributed to its statement. Statements after a failure are
 * skipped unless continueOnError is set; cancellation stops before the next one.
 */
async function runQuery(config, sqlOrStatements, queryId = null, options = {}) {
  const statements = normalizeStatements(Array.isArray(sqlOrStatements) ? sqlOrStatements : [sqlOrStatements]);
  if (queryId && queryJobs.has(queryId)) throw new Error("This query is already running.");
  const continueOnError = Boolean(options.continueOnError);
  const maxErrors = Math.min(Math.max(Number(options.maxErrors) || 10, 1), 100);
  const startedAt = performance.now();
  const key = pgSessionKey(config);
  const cancellationKey = JSON.stringify([key, queryId]);
  const cancelledUntil = earlyQueryCancellations.get(cancellationKey) || 0;
  earlyQueryCancellations.delete(cancellationKey);
  const job = { key, pid: null, cancelled: cancelledUntil > Date.now(), done: false };
  if (queryId) queryJobs.set(queryId, job);
  try {
    return await withPg(config, async (client) => {
      if (job.cancelled) throw new Error("Query cancelled before execution.");
      job.pid = client.processID;
      const results = [];
      const errors = [];
      const notices = [];
      let executed = 0, failed = 0, cancelled = false, interrupted = 0, currentIndex = 0;
      const onNotice = (notice) => { if (notices.length < 500) notices.push({ statementIndex: currentIndex, severity: notice.severity || "NOTICE", message: notice.message }); };
      client.on("notice", onNotice);
      try {
        for (let index = 0; index < statements.length; index++) {
          if (job.cancelled) { cancelled = true; break; }
          currentIndex = index;
          const statement = statements[index];
          const statementStarted = performance.now();
          try {
            const result = statement.params.length
              ? await client.query(statement.sql, statement.params)
              : await client.query(statement.sql);
            const elapsedMs = Math.round(performance.now() - statementStarted);
            for (const payload of resultSetToPayload(result)) results.push({ ...payload, statementIndex: index, elapsedMs });
            executed++;
          } catch (error) {
            if (job.cancelled || error.code === "57014") {
              cancelled = true;
              interrupted = 1;
              errors.push({ ...statementError(error, index, config), message: "Cancelled by user." });
              break;
            }
            failed++;
            if (errors.length < maxErrors) errors.push(statementError(error, index, config));
            if (!continueOnError || /^08/.test(error.code || "")) { if (/^08/.test(error.code || "")) throw error; break; }
          }
        }
      } finally {
        client.off("notice", onNotice);
        job.done = true; job.pid = null;
        if (job.cancelWait) await job.cancelWait.catch(() => {});
      }
      return {
        elapsedMs: Math.round(performance.now() - startedAt),
        results,
        errors,
        notices,
        executed,
        failed,
        cancelled,
        skipped: statements.length - executed - failed - interrupted,
        total: statements.length,
        transaction: transactionState(client)
      };
    });
  } finally { if (queryId) queryJobs.delete(queryId); }
}

/** Runs reviewed statements, by default atomically. Used by structure, role and other reviewed changes. */
async function executeStatements(config, rawStatements, options = {}) {
  const statements = normalizeStatements(rawStatements);
  const atomic = options.atomic !== false;
  return withPg(config, async (client) => {
    if (atomic && transactionState(client) !== "idle") throw new Error("This connection has an open transaction. Commit or roll it back in the SQL editor first.");
    const startedAt = performance.now();
    const results = [];
    if (atomic) await client.query("begin");
    let index = 0;
    try {
      for (; index < statements.length; index++) {
        const { sql, params } = statements[index];
        const result = params.length ? await client.query(sql, params) : await client.query(sql);
        for (const payload of resultSetToPayload(result)) results.push({ command: payload.command, rowCount: payload.rowCount, statementIndex: index });
      }
      if (atomic) await client.query("commit");
      return { executed: statements.length, results, atomic, elapsedMs: Math.round(performance.now() - startedAt) };
    } catch (error) {
      if (atomic) await client.query("rollback").catch(() => {});
      error.statementIndex = index;
      error.rolledBack = atomic;
      throw error;
    }
  });
}

async function cancelQuery(config, queryId) {
  if (typeof queryId !== "string" || !queryId || queryId.length > 200) return { cancelled: false };
  const key = pgSessionKey(config);
  const job = queryJobs.get(queryId);
  if (!job) {
    // HTTP requests may arrive out of order when Stop is pressed immediately.
    // Remember cancellation briefly so the later query cannot start running.
    for (const [id, expires] of earlyQueryCancellations) if (expires <= Date.now()) earlyQueryCancellations.delete(id);
    if (earlyQueryCancellations.size >= 1000) earlyQueryCancellations.delete(earlyQueryCancellations.keys().next().value);
    earlyQueryCancellations.set(JSON.stringify([key, queryId]), Date.now() + 120000);
    return { cancelled: true };
  }
  if (job.key !== key) return { cancelled: false };
  job.cancelled = true;
  if (!job.pid || job.done) return { cancelled: !job.done };
  if (job.cancelWait) return job.cancelWait;
  job.cancelWait = (async () => {
    const session = await createPgSession(config);
    try {
      if (job.done || !job.pid) return { cancelled: false };
      const result = await session.client.query("select pg_cancel_backend($1) as cancelled", [job.pid]);
      return { cancelled: Boolean(result.rows[0]?.cancelled) };
    } finally { await session.close(); }
  })();
  return job.cancelWait;
}

async function exportTableData(config, schema, table) {
  const startedAt = performance.now();
  return withPg(config, async (client) => {
    const tableSql = qualifiedName(schema, table);
    const sql = `select * from ${tableSql};`;
    const result = await client.query(sql);
    return {
      ...resultToPayload(result),
      sql,
      elapsedMs: Math.round(performance.now() - startedAt)
    };
  });
}

/**
 * Turns pending grid changes into the exact statements that will run. The same
 * plan feeds the review dialog (dryRun) and the commit, so they cannot drift.
 */
async function planTableEdits(client, schema, table, changes) {
  const tableSql = qualifiedName(schema, table);
  const pk = await client.query(`SELECT a.attname AS name FROM pg_index i
    JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY(i.indkey)
    WHERE i.indrelid = $1::regclass AND i.indisprimary ORDER BY array_position(i.indkey, a.attnum)`, [tableSql]);
  const keys = pk.rows.map((row) => row.name);
  const columnInfo = await client.query("SELECT attname, format_type(atttypid, atttypmod) AS type FROM pg_attribute WHERE attrelid = $1::regclass AND attnum > 0 AND NOT attisdropped", [tableSql]);
  const columnTypes = new Map(columnInfo.rows.map((column) => [column.attname, column.type]));
  // Coalesce cell changes by original row identity. A PK change and other edits
  // must be sent in the same UPDATE, never as sequential UPDATE statements.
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
  if (changes.some((change) => change?.action === "deleteIgnoreFk")) {
    statements.push({ sql: "SET LOCAL session_replication_role = replica", values: [], kind: "setting" });
  }
  for (const group of groups.values()) {
    const values = [];
    const placeholder = (value) => { values.push(value); return `$${values.length}`; };
    let statement;
    if (group.action.startsWith("delete")) statement = `DELETE FROM ${tableSql}`;
    else statement = `UPDATE ${tableSql} SET ${[...group.updates].map(([column, value]) => `${quoteIdent(column)} = ${placeholder(value)}`).join(", ")}`;
    const where = keys.map((key) => `${quoteIdent(key)} IS NOT DISTINCT FROM ${placeholder(group.pkValues[key])}`);
    if (group.action === "update") {
      // to_jsonb supports equality for json as well as jsonb and other types.
      for (const [column, value] of group.originals) {
        where.push(`to_jsonb(${quoteIdent(column)}) IS NOT DISTINCT FROM to_jsonb(${placeholder(value)}::${columnTypes.get(column)})`);
      }
    }
    statements.push({ sql: `${statement} WHERE ${where.join(" AND ")}`, values, kind: group.action.startsWith("delete") ? "delete" : "update", expectOne: true });
  }
  for (const change of inserts) {
    const columns = Object.keys(change.values || {}).filter((column) => !column.startsWith("__"));
    const values = columns.map((column) => change.values[column]);
    const sql = columns.length ? `INSERT INTO ${tableSql} (${columns.map(quoteIdent).join(", ")}) VALUES (${values.map((_, index) => `$${index + 1}`).join(", ")})` : `INSERT INTO ${tableSql} DEFAULT VALUES`;
    statements.push({ sql, values, kind: "insert" });
  }
  return { statements, keys };
}

async function commitTableEdits(config, schema, table, primaryKey, changes = [], options = {}) {
  if (!Array.isArray(changes) || !changes.length) return { updated: 0, inserted: 0, deleted: 0, statements: [] };
  return withPg(config, async (client) => {
    const plan = await planTableEdits(client, schema, table, changes);
    if (options.dryRun) {
      return { statements: plan.statements.map((statement) => inlineParameters(statement.sql, statement.values)), primaryKey: plan.keys };
    }
    if (transactionState(client) !== "idle") throw new Error("This connection has an open transaction from the SQL editor. Commit or roll it back before saving grid changes.");
    await client.query("begin");
    try {
      let updated = 0, inserted = 0, deleted = 0;
      for (const statement of plan.statements) {
        const result = await client.query(statement.sql, statement.values);
        if (statement.expectOne && result.rowCount !== 1) throw new Error("This row was changed or removed since loading. No edits were saved. Review your changes, then discard and refresh.");
        if (statement.kind === "delete") deleted++;
        else if (statement.kind === "update") updated++;
        else if (statement.kind === "insert") inserted += result.rowCount || 0;
      }
      await client.query("commit");
      return { updated, inserted, deleted };
    } catch (error) { await client.query("rollback").catch(() => {}); throw error; }
  });
}

/** CREATE statements for functions and sequences, for the sidebar's "Open definition". */
async function loadObjectDdl(config, kind, oid) {
  if (!/^\d+$/.test(String(oid || ""))) throw new Error("Invalid object id.");
  return withPg(config, async (client) => {
    if (["function", "procedure", "aggregate", "window"].includes(kind)) {
      if (kind === "aggregate") {
        const result = await client.query("select format('-- Aggregate %s(%s) returns %s', p.oid::regproc, pg_get_function_identity_arguments(p.oid), pg_get_function_result(p.oid)) as ddl from pg_proc p where p.oid = $1::oid", [oid]);
        return result.rows[0]?.ddl || "";
      }
      const result = await client.query("select pg_get_functiondef($1::oid) as ddl", [oid]);
      return `${String(result.rows[0]?.ddl || "").trim()};`;
    }
    if (kind === "sequence") {
      const result = await client.query(`
        select s.schemaname, s.sequencename, s.data_type::text as data_type, s.start_value, s.min_value, s.max_value,
               s.increment_by, s.cycle, s.cache_size, s.last_value
        from pg_sequences s
        join pg_class c on c.relname = s.sequencename
        join pg_namespace n on n.oid = c.relnamespace and n.nspname = s.schemaname
        where c.oid = $1::oid`, [oid]);
      const row = result.rows[0];
      if (!row) throw new Error("Sequence not found.");
      return [
        `-- Last value: ${row.last_value ?? "not yet used"}`,
        `CREATE SEQUENCE ${qualifiedName(row.schemaname, row.sequencename)}`,
        `  AS ${row.data_type}`,
        `  INCREMENT BY ${row.increment_by}`,
        `  MINVALUE ${row.min_value}`,
        `  MAXVALUE ${row.max_value}`,
        `  START WITH ${row.start_value}`,
        `  CACHE ${row.cache_size}`,
        `  ${row.cycle ? "CYCLE" : "NO CYCLE"};`
      ].join("\n");
    }
    throw new Error(`Definitions for ${kind} objects are not supported.`);
  });
}

function dropObjectKeyword(type) {
  switch (String(type || "").toUpperCase()) {
    case "VIEW":
      return "view";
    case "MATERIALIZED VIEW":
      return "materialized view";
    case "FOREIGN TABLE":
      return "foreign table";
    default:
      return "table";
  }
}

function objectDeleteStatements(changes = []) {
  const deletes = Array.isArray(changes) ? changes.filter((change) => change?.schema && change?.name) : [];
  return deletes.map((change) => `DROP ${dropObjectKeyword(change.type).toUpperCase()} IF EXISTS ${qualifiedName(change.schema, change.name)}${change.cascade ? " CASCADE" : ""}`);
}

async function commitObjectDeletes(config, changes = [], options = {}) {
  const statements = objectDeleteStatements(changes);
  if (options.dryRun) return { statements };
  if (statements.length === 0) return { dropped: 0 };
  return withPg(config, async (client) => {
    await client.query("begin");
    try {
      for (const statement of statements) await client.query(statement);
      await client.query("commit");
      return { dropped: statements.length };
    } catch (error) {
      await client.query("rollback").catch(() => {});
      throw error;
    }
  });
}

function collectOutputText(data) {
  if (typeof data.output_text === "string") return data.output_text;
  const chunks = [];
  for (const item of data.output || []) {
    for (const content of item.content || []) {
      if (content.type === "output_text" && content.text) chunks.push(content.text);
      if (content.type === "text" && content.text) chunks.push(content.text);
    }
  }
  return chunks.join("\n").trim();
}

function stripSqlFence(text) {
  return String(text || "")
    .replace(/^```sql\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/```$/i, "")
    .trim();
}

function sqlSuggestionsFromText(text) {
  const cleaned = stripSqlFence(text);
  const parts = cleaned
    .split(/\n\s*---SQL_OPTION---\s*\n/i)
    .map((part) => stripSqlFence(part))
    .filter(Boolean);
  return (parts.length ? parts : [cleaned])
    .map((sql, index) => ({ title: `Option ${index + 1}`, sql }))
    .filter((item) => item.sql);
}

function stripSqlForSafety(sql) {
  return String(sql || "")
    .replace(/--.*$/gm, "")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/'([^']|'')*'/g, "''")
    .replace(/"([^"]|"")*"/g, '""')
    .trim();
}

function isReadOnlySql(sql) {
  const cleaned = stripSqlForSafety(sql);
  const upper = cleaned.toUpperCase();
  const firstKeyword = upper.match(/^[\s(]*([A-Z]+)/)?.[1] || "";
  const allowedFirstKeywords = new Set(["SELECT", "WITH", "SHOW", "EXPLAIN"]);
  if (!allowedFirstKeywords.has(firstKeyword)) return false;
  return !/\b(INSERT|UPDATE|DELETE|MERGE|CREATE|ALTER|DROP|TRUNCATE|GRANT|REVOKE|COMMENT|CALL|DO|COPY|VACUUM|ANALYZE|REFRESH|REINDEX|CLUSTER)\b/.test(upper);
}

function compactSchemaCatalog(schemaCatalog = {}) {
  if (!schemaCatalog || typeof schemaCatalog !== "object") return null;
  const tables = Array.isArray(schemaCatalog.tables) ? schemaCatalog.tables : [];
  const customTypes = Array.isArray(schemaCatalog.customTypes) ? schemaCatalog.customTypes : [];
  const typeValueMap = new Map(customTypes.map((type) => [
    `${type.schema}.${type.name}`,
    type.values || type.labels || []
  ]));
  return {
    hash: schemaCatalog.hash || "",
    activeTable: schemaCatalog.activeTable || null,
    tables: tables.map((table) => ({
      schema: table.schema,
      table: table.table,
      kind: table.kind,
      estimatedRows: table.estimatedRows,
      tableSize: table.tableSize,
      totalSize: table.totalSize,
      comment: table.comment || null,
      ddl: table.ddl || "",
      primaryKey: table.primaryKey || [],
      columns: (table.columns || []).map((column) => ({
        name: column.name,
        type: column.type,
        nullable: Boolean(column.nullable),
        default: column.default || null,
        isEnum: Boolean(column.isEnum || column.is_enum),
        typeSchema: column.typeSchema || column.type_schema || null,
        typeName: column.typeName || column.type_name || null,
        customTypeValues: typeValueMap.get(`${column.typeSchema || column.type_schema}.${column.typeName || column.type_name}`) || []
      })),
      foreignKeys: (table.foreignKeys || []).map((fk) => ({
        name: fk.name,
        columns: fk.columns || [],
        references: fk.references || null
      })),
      constraints: (table.constraints || []).map((constraint) => ({
        name: constraint.name,
        type: constraint.type,
        definition: constraint.definition
      })),
      indexes: (table.indexes || []).map((index) => ({
        name: index.name,
        definition: index.definition
      }))
    })),
    customTypes: customTypes.map((type) => ({
      schema: type.schema,
      name: type.name,
      values: type.values || type.labels || []
    }))
  };
}

async function generateSql({ apiKey, model, systemPrompt, prompt, dialect, schemaSummary, schemaCatalog, currentSql, previousSuggestions = [], regenerate = false, sendSchemaInfo = true, readOnlyOnly = false }) {
  if (!apiKey || !apiKey.trim()) throw new Error("OpenAI API key is missing.");
  if (!prompt || !prompt.trim()) throw new Error("Describe the SQL you want first.");
  const includeSchema = sendSchemaInfo !== false;
  const catalogContext = includeSchema ? compactSchemaCatalog(schemaCatalog) : null;
  const instructions = systemPrompt?.trim() || defaultSqlGenerationSystemPrompt;
  const priorSuggestions = Array.isArray(previousSuggestions)
    ? previousSuggestions.map((item) => stripSqlFence(item?.sql || item)).filter(Boolean)
    : [];

  const response = await fetch("https://api.openai.com/v1/responses", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey.trim()}`
    },
    body: JSON.stringify({
      model: model || "gpt-5.4-mini",
	      instructions: [
	        instructions,
	        "App candidate behavior: Return 1 to 3 executable SQL candidates. Each candidate may contain multiple semicolon-terminated SQL statements when the user asks for all tables, multiple tables, every matching column, a whole database migration, or another schema-wide/multi-action operation. Do not answer those requests with only one sample statement. If the request has multiple plausible meanings, return multiple alternatives. Separate alternatives with a line containing only ---SQL_OPTION---. Do not add labels, markdown, comments, or explanations.",
	        "Multi-statement discipline: If the user says all tables, every table, multiple tables, all matching columns, 전체 테이블, 모든 테이블, 여러 테이블, 마이그레이션, or schema-wide, enumerate every relevant table/column from the provided schema context and output the complete statement set.",
	        "If the request is about editing a PostgreSQL custom type or enum, prefer ALTER TYPE statements against the exact custom type name and values from the schema context.",
        includeSchema ? "" : "Schema sharing is disabled by the user. Do not assume hidden database schema. If exact identifiers are not provided, generate only generic SQL that can run without private schema knowledge.",
        readOnlyOnly ? "Strict read-only mode is enabled. Return only read-only SQL. Do not generate INSERT, UPDATE, DELETE, MERGE, CREATE, ALTER, DROP, TRUNCATE, GRANT, REVOKE, COMMENT, CALL, DO, COPY, VACUUM, ANALYZE, REFRESH, REINDEX, or CLUSTER statements. If the user asks for a write or schema mutation, return a read-only SELECT that states read-only SQL generation is enabled." : "",
        regenerate ? "The user requested regeneration because the previous candidates did not match their intent. Generate materially different candidates and do not repeat a previous candidate unless it is clearly the only valid answer." : ""
      ].filter(Boolean).join("\n\n"),
      input: [
        `Dialect: ${dialect || "PostgreSQL"}`,
        includeSchema
          ? `Full schema catalog JSON:\n${catalogContext ? JSON.stringify(catalogContext, null, 2) : "No schema loaded."}`
          : "Full schema catalog JSON:\nSchema sharing disabled by user.",
        includeSchema
          ? `Short schema summary:\n${schemaSummary || "No schema summary loaded."}`
          : "Short schema summary:\nSchema sharing disabled by user.",
        currentSql ? `Current SQL:\n${currentSql}` : "",
        priorSuggestions.length ? `Previous generated candidates not accepted:\n${priorSuggestions.map((sql, index) => `Candidate ${index + 1}:\n${sql}`).join("\n\n")}` : "",
        `User request:\n${prompt}`
      ].filter(Boolean).join("\n\n"),
      max_output_tokens: 100000
    })
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = data.error?.message || `OpenAI request failed with ${response.status}.`;
    throw new Error(message);
  }

  let suggestions = sqlSuggestionsFromText(collectOutputText(data));
  if (readOnlyOnly) suggestions = suggestions.filter((suggestion) => isReadOnlySql(suggestion.sql));
  if (readOnlyOnly && suggestions.length === 0) {
    suggestions = [{
      title: "Option 1",
      sql: "SELECT 'Read-only SQL generation is enabled. Write or DDL SQL was not generated.' AS notice;"
    }];
  }
  return { sql: suggestions[0]?.sql || "", suggestions };
}

const adminHelpers = {
  // A separate session, so the admin panels never queue behind a long user query.
  withAdminPg: (config, task) => withPg(config, task, "admin"),
  quoteIdent,
  quoteLiteral
};

async function routeApi(req, res, pathname) {
  let body = {};
  try {
    body = await readJson(req);
    if (pathname.startsWith("/api/admin/")) {
      const admin = await routeAdmin(pathname, body, adminHelpers);
      if (admin.handled) {
        sendJson(res, 200, { ok: true, data: admin.data });
        return;
      }
    }
    if (pathname === "/api/health") {
      sendJson(res, 200, { ok: true });
      return;
    }
    if (pathname === "/api/test-connection") {
      sendJson(res, 200, { ok: true, data: await testConnection(body.config) });
      return;
    }
    if (pathname === "/api/diagnose-connection") {
      sendJson(res, 200, { ok: true, data: await diagnoseConnection(body.config) });
      return;
    }
    if (pathname === "/api/execute") {
      sendJson(res, 200, { ok: true, data: await executeStatements(body.config, body.statements, { atomic: body.atomic !== false }) });
      return;
    }
    if (pathname === "/api/object-ddl") {
      sendJson(res, 200, { ok: true, data: { ddl: await loadObjectDdl(body.config, body.kind, body.oid) } });
      return;
    }
    if (pathname === "/api/databases") {
      sendJson(res, 200, { ok: true, data: await listDatabases(body.config) });
      return;
    }
    if (pathname === "/api/create-database") {
      sendJson(res, 200, { ok: true, data: await createDatabase(body.config, body.database) });
      return;
    }
    if (pathname === "/api/schema") {
      const schemaData = await loadSchema(body.config);
      sendJson(res, 200, { ok: true, ...schemaData });
      return;
    }
    if (pathname === "/api/table-data") {
      sendJson(res, 200, {
        ok: true,
        data: await loadTableData(
          body.config,
          body.schema,
          body.table,
          body.limit,
          body.offset,
          body.filters,
          body.filterJoin,
          body.sort,
          body.primaryKey,
          body.sorts
        )
      });
      return;
    }
    if (pathname === "/api/table-info") {
      sendJson(res, 200, {
        ok: true,
        info: await loadTableInfo(body.config, body.schema, body.table)
      });
      return;
    }
    if (pathname === "/api/table-ddl") {
      sendJson(res, 200, {
        ok: true,
        ddl: await loadTableDdl(body.config, body.schema, body.table)
      });
      return;
    }
    if (pathname === "/api/export-database") {
      sendJson(res, 200, {
        ok: true,
        sql: await exportDatabaseDdl(body.config)
      });
      return;
    }
    if (pathname === "/api/export-table-data") {
      sendJson(res, 200, {
        ok: true,
        data: await exportTableData(body.config, body.schema, body.table)
      });
      return;
    }
    if (pathname === "/api/query") {
      sendJson(res, 200, { ok: true, data: await runQuery(body.config, body.statements || body.sql, body.queryId, { continueOnError: body.continueOnError, maxErrors: body.maxErrors }) });
      return;
    }
    if (pathname === "/api/cancel-query") {
      sendJson(res, 200, { ok: true, data: await cancelQuery(body.config, body.queryId) });
      return;
    }
    if (pathname === "/api/import-rows") {
      sendJson(res, 200, {
        ok: true,
        data: await importRows(body.config, body.schema, body.table, body.rows)
      });
      return;
    }
    if (pathname === "/api/commit-table-edits") {
      sendJson(res, 200, {
        ok: true,
        data: await commitTableEdits(
          body.config,
          body.schema,
          body.table,
          body.primaryKey,
          body.changes,
          { dryRun: Boolean(body.dryRun) }
        )
      });
      return;
    }
    if (pathname === "/api/commit-object-deletes") {
      sendJson(res, 200, {
        ok: true,
        data: await commitObjectDeletes(body.config, body.changes, { dryRun: Boolean(body.dryRun) })
      });
      return;
    }
    if (pathname === "/api/ai/sql") {
      sendJson(res, 200, { ok: true, data: await generateSql(body) });
      return;
    }
    sendJson(res, 404, { ok: false, error: "Unknown API route." });
  } catch (error) {
    sendJson(res, 400, {
      ok: false,
      error: formatErrorMessage(error, body.config),
      stage: connectionStage(error) || null,
      code: error.code || null,
      position: Number(error.position) || null,
      statementIndex: Number.isInteger(error.statementIndex) ? error.statementIndex : null,
      rolledBack: Boolean(error.rolledBack),
      detail: error.detail || null,
      hint: error.hint || null
    });
  }
}

async function serveStatic(req, res, pathname) {
  const rawPath = pathname === "/" ? "/index.html" : pathname;
  const safePath = path.normalize(rawPath).replace(/^(\.\.[/\\])+/, "");
  const filePath = safePath === "/app.js" || safePath === "app.js"
    ? clientBundlePath
    : path.join(publicDir, safePath);

  if (filePath !== clientBundlePath && !filePath.startsWith(publicDir)) {
    sendText(res, 403, "Forbidden");
    return;
  }

  try {
    const file = await readFile(filePath);
    const contentType = mimeTypes[path.extname(filePath)] || "application/octet-stream";
    res.writeHead(200, {
      "Content-Type": contentType,
      "Content-Length": file.length,
      "Cache-Control": "no-store"
    });
    res.end(file);
  } catch {
    sendText(res, 404, "Not found");
  }
}

async function handleRequest(req, res) {
  const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
  if (url.pathname.startsWith("/api/")) {
    await routeApi(req, res, url.pathname);
    return;
  }
  await serveStatic(req, res, url.pathname);
}

export function startServer({ port = preferredPort, host = "127.0.0.1", attempts = 20 } = {}) {
  return new Promise((resolve, reject) => {
    const tryListen = (candidatePort, attemptsLeft) => {
      const server = http.createServer(handleRequest);
      server.once("error", (error) => {
        if (error.code === "EADDRINUSE" && attemptsLeft > 0 && candidatePort !== 0) {
          tryListen(candidatePort + 1, attemptsLeft - 1);
          return;
        }
        reject(error);
      });
      server.listen(candidatePort, host, () => {
        server.on("close", () => {
          closeAllPgSessions();
        });
        const address = server.address();
        const actualPort = typeof address === "object" && address ? address.port : candidatePort;
        resolve({
          server,
          port: actualPort,
          url: `http://localhost:${actualPort}`
        });
      });
    };

    tryListen(Number(port), attempts);
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  startServer()
    .then(({ url }) => {
      console.log(`Local DB Studio running at ${url}`);
    })
    .catch((error) => {
      console.error(error);
      process.exitCode = 1;
    });
}
