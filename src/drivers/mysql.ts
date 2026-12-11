// @ts-nocheck
/**
 * MySQL and MariaDB through mysql2. A MySQL database is the schema: with a
 * database selected the tree shows that one; without one it shows every user
 * database. Statements with bound values use server-side prepared statements, so
 * values never pass through client-side string escaping.
 */
import net from "node:net";
import { statementRanges } from "../../public/sql-statements";
import { buildCatalog, commandOf, jsonSafe } from "./generic";

const systemSchemas = "('mysql', 'information_schema', 'performance_schema', 'sys')";
const sslModes = ["disable", "allow", "prefer", "require", "verify-ca", "verify-full"];
const constraintTypes = { "PRIMARY KEY": "p", UNIQUE: "u", "FOREIGN KEY": "f", CHECK: "c" };

async function mysql2() {
  const module = await import("mysql2/promise");
  return module.default ?? module;
}

/** Connection steps for the diagnosis, from mysql2 and server error codes. */
export function mysqlErrorStage(error) {
  if (error?.stage) return error.stage;
  const code = String(error?.code || "");
  const message = String(error?.message || "");
  if (["ENOTFOUND", "EAI_AGAIN", "EAI_NONAME"].includes(code)) return "dns";
  if (code.startsWith("HANDSHAKE_") || /ssl|tls|certificate|secure connection/i.test(message)) return "tls";
  if (["ER_ACCESS_DENIED_ERROR", "ER_NOT_SUPPORTED_AUTH_MODE", "ER_ACCESS_DENIED_NO_PASSWORD_ERROR", "AUTH_SWITCH_PLUGIN_ERROR"].includes(code)) return "auth";
  if (["ER_BAD_DB_ERROR", "ER_DBACCESS_DENIED_ERROR"].includes(code)) return "database";
  if (["ECONNREFUSED", "ETIMEDOUT", "EHOSTUNREACH", "ENETUNREACH", "ECONNRESET", "PROTOCOL_CONNECTION_LOST"].includes(code)) return "tcp";
  return "";
}

export function createAdapter(engine, helpers) {
  const dialect = engine.dialect;
  const q = dialect.quoteIdent;

  /** TLS like libpq's sslmode: require encrypts, verify-ca checks the chain, verify-full also the host name. */
  async function sslFor(config) {
    if (config.sslMode === "disable") return undefined;
    const files = await helpers.tlsOptionsFor(config);
    return {
      ...(files.ca ? { ca: files.ca } : {}),
      ...(files.cert ? { cert: files.cert } : {}),
      ...(files.key ? { key: files.key } : {}),
      rejectUnauthorized: config.sslMode === "verify-ca" || config.sslMode === "verify-full",
      verifyIdentity: config.sslMode === "verify-full"
    };
  }

  async function connect(config, tunnel) {
    const { createConnection } = await mysql2();
    const options = {
      // Through SSH the socket goes to the tunnel, but the host name stays the server's for TLS checks.
      host: config.host,
      port: config.port,
      ...(tunnel ? { stream: () => net.connect(tunnel.port, tunnel.host) } : {}),
      user: config.user,
      password: config.password,
      database: config.database || undefined,
      charset: "utf8mb4",
      dateStrings: true,
      supportBigNumbers: true,
      bigNumberStrings: true,
      connectTimeout: 30000,
      multipleStatements: false,
      // caching_sha2_password without TLS fetches the server's RSA key. That is only safe where nobody sits
      // on the path: this machine, or the far end of an SSH tunnel. Elsewhere the error asks for TLS.
      allowPublicKeyRetrieval: Boolean(tunnel) || /^(localhost|127\.\d+\.\d+\.\d+|::1)$/i.test(String(config.host))
    };
    const ssl = await sslFor(config);
    try {
      return await createConnection({ ...options, ssl });
    } catch (error) {
      // prefer/allow fall back to an unencrypted connection when the server has no TLS.
      if (ssl && ["prefer", "allow"].includes(config.sslMode) && error.code === "HANDSHAKE_NO_SSL_SUPPORT") return createConnection(options);
      throw error;
    }
  }

  const rowsOf = async (connection, sql, params = []) => (await connection.query(sql, params))[0];

  /** Limits catalog queries to the selected database, or to every user database. */
  const schemaFilter = (config, column) => (config.database ? `${column} = DATABASE()` : `${column} NOT IN ${systemSchemas}`);

  return {
    engine,
    normalize(config = {}) {
      return {
        type: engine.id,
        host: String(config.host || "localhost"),
        port: Number(config.port || engine.defaultPort),
        database: String(config.database || "").trim(),
        user: String(config.user || config.username || "root"),
        password: String(config.password || ""),
        sslMode: sslModes.includes(config.sslMode) ? config.sslMode : config.ssl ? "require" : "disable",
        sslCaPath: config.sslCaPath || "",
        sslCertPath: config.sslCertPath || "",
        sslKeyPath: config.sslKeyPath || "",
        initSql: typeof config.initSql === "string" ? config.initSql.trim() : "",
        ssh: config.ssh || {}
      };
    },
    async open(config) {
      let ssh = null, tunnel = null, connection = null;
      const closeTransport = async () => {
        if (tunnel) await tunnel.close().catch(() => {});
        if (ssh) ssh.end();
      };
      try {
        if (config.ssh?.enabled) {
          ssh = await helpers.connectSsh(config.ssh);
          tunnel = await helpers.createSshTunnel(ssh, config.host, config.port);
        }
        connection = await connect(config, tunnel);
        for (const statement of statementRanges(config.initSql).filter((range) => range.hasCode)) {
          try { await connection.query(statement.text); }
          catch (error) { throw Object.assign(error, { stage: "init", message: `Startup SQL failed: ${error.message}` }); }
        }
      } catch (error) {
        await connection?.end().catch(() => {});
        await closeTransport();
        if (tunnel?.state?.lastError && !error.stage) Object.assign(error, { stage: "tcp", message: `The SSH host could not reach ${config.host}:${config.port}: ${tunnel.state.lastError.message}` });
        throw Object.assign(error, { stage: mysqlErrorStage(error) || "tcp" });
      }
      const conn = {
        closed: false,
        tls: Boolean(connection.connection?.stream?.encrypted),
        connection,
        async query(sql, params = []) {
          const [result, fields] = params.length ? await connection.execute(sql, params) : await connection.query(sql);
          const command = commandOf(sql);
          if (!Array.isArray(result)) return { command, rowCount: result.affectedRows ?? null, fields: [], rows: [] };
          // CALL returns several result sets; the first one is shown.
          const multiple = Array.isArray(result[0]);
          const rows = (multiple ? result[0] : result).map(jsonSafe);
          const columns = (multiple ? fields?.[0] : fields) || [];
          return { command, rowCount: rows.length, fields: columns.map((field) => ({ name: field.name })), rows };
        },
        /** KILL QUERY stops the statement and keeps the session, like PostgreSQL's cancel. */
        async interrupt() {
          const killer = await connect(config, tunnel);
          try { await killer.query(`KILL QUERY ${Number(connection.threadId)}`); }
          finally { await killer.end().catch(() => {}); }
        },
        async close() {
          if (conn.closed) return;
          conn.closed = true;
          await connection.end().catch(() => connection.destroy());
          await closeTransport();
        }
      };
      connection.on("error", () => { conn.closed = true; });
      connection.on("end", () => { conn.closed = true; });
      return conn;
    },
    async serverInfo(conn, config) {
      const [info] = await rowsOf(conn.connection, "SELECT DATABASE() AS db, CURRENT_USER() AS user, VERSION() AS version");
      const mariadb = /mariadb/i.test(info.version);
      return { database: info.db || "(all databases)", user: info.user, version: `${mariadb ? "MariaDB" : "MySQL"} ${info.version}`, server_version: info.version, host: config.host, port: config.port };
    },
    async catalog(conn, config) {
      const c = conn.connection;
      const tableScope = schemaFilter(config, "TABLE_SCHEMA");
      const schemas = await rowsOf(c, `SELECT SCHEMA_NAME AS name FROM information_schema.SCHEMATA WHERE ${schemaFilter(config, "SCHEMA_NAME")} ORDER BY SCHEMA_NAME`);
      const tables = await rowsOf(c, `SELECT TABLE_SCHEMA AS table_schema, TABLE_NAME AS table_name, TABLE_TYPE AS table_type, TABLE_ROWS AS table_rows,
        DATA_LENGTH AS data_length, INDEX_LENGTH AS index_length, TABLE_COMMENT AS comment
        FROM information_schema.TABLES WHERE ${tableScope} ORDER BY TABLE_SCHEMA, TABLE_NAME`);
      const columns = await rowsOf(c, `SELECT TABLE_SCHEMA AS table_schema, TABLE_NAME AS table_name, COLUMN_NAME AS name, ORDINAL_POSITION AS position,
        COLUMN_TYPE AS type, IS_NULLABLE AS nullable, COLUMN_DEFAULT AS default_value, EXTRA AS extra, COLUMN_COMMENT AS comment
        FROM information_schema.COLUMNS WHERE ${tableScope} ORDER BY TABLE_SCHEMA, TABLE_NAME, ORDINAL_POSITION`);
      const keys = await rowsOf(c, `SELECT tc.TABLE_SCHEMA AS table_schema, tc.TABLE_NAME AS table_name, tc.CONSTRAINT_NAME AS name, tc.CONSTRAINT_TYPE AS type,
        k.COLUMN_NAME AS column_name, k.REFERENCED_TABLE_SCHEMA AS foreign_schema, k.REFERENCED_TABLE_NAME AS foreign_table, k.REFERENCED_COLUMN_NAME AS foreign_column,
        rc.UPDATE_RULE AS update_rule, rc.DELETE_RULE AS delete_rule
        FROM information_schema.TABLE_CONSTRAINTS tc
        JOIN information_schema.KEY_COLUMN_USAGE k ON k.CONSTRAINT_SCHEMA = tc.CONSTRAINT_SCHEMA AND k.CONSTRAINT_NAME = tc.CONSTRAINT_NAME AND k.TABLE_SCHEMA = tc.TABLE_SCHEMA AND k.TABLE_NAME = tc.TABLE_NAME
        LEFT JOIN information_schema.REFERENTIAL_CONSTRAINTS rc ON rc.CONSTRAINT_SCHEMA = tc.CONSTRAINT_SCHEMA AND rc.CONSTRAINT_NAME = tc.CONSTRAINT_NAME AND rc.TABLE_NAME = tc.TABLE_NAME
        WHERE ${schemaFilter(config, "tc.TABLE_SCHEMA")} AND tc.CONSTRAINT_TYPE IN ('PRIMARY KEY', 'UNIQUE', 'FOREIGN KEY')
        ORDER BY tc.TABLE_SCHEMA, tc.TABLE_NAME, FIELD(tc.CONSTRAINT_TYPE, 'PRIMARY KEY', 'UNIQUE', 'FOREIGN KEY'), tc.CONSTRAINT_NAME, k.ORDINAL_POSITION`);
      // CHECK constraints exist from MySQL 8.0.16 and MariaDB 10.2; older servers just show none.
      const checks = await rowsOf(c, `SELECT tc.TABLE_SCHEMA AS table_schema, tc.TABLE_NAME AS table_name, tc.CONSTRAINT_NAME AS name, cc.CHECK_CLAUSE AS clause
        FROM information_schema.TABLE_CONSTRAINTS tc JOIN information_schema.CHECK_CONSTRAINTS cc ON cc.CONSTRAINT_SCHEMA = tc.CONSTRAINT_SCHEMA AND cc.CONSTRAINT_NAME = tc.CONSTRAINT_NAME
        WHERE ${schemaFilter(config, "tc.TABLE_SCHEMA")} AND tc.CONSTRAINT_TYPE = 'CHECK'`).catch(() => []);
      const indexes = await rowsOf(c, `SELECT TABLE_SCHEMA AS table_schema, TABLE_NAME AS table_name, INDEX_NAME AS name, NON_UNIQUE AS non_unique, COLUMN_NAME AS column_name, SUB_PART AS sub_part, INDEX_TYPE AS index_type
        FROM information_schema.STATISTICS WHERE ${tableScope} AND INDEX_NAME <> 'PRIMARY' ORDER BY TABLE_SCHEMA, TABLE_NAME, INDEX_NAME, SEQ_IN_INDEX`);
      const views = await rowsOf(c, `SELECT TABLE_SCHEMA AS table_schema, TABLE_NAME AS table_name, VIEW_DEFINITION AS definition FROM information_schema.VIEWS WHERE ${tableScope}`);
      const triggers = await rowsOf(c, `SELECT EVENT_OBJECT_SCHEMA AS table_schema, EVENT_OBJECT_TABLE AS table_name, TRIGGER_NAME AS name, ACTION_TIMING AS timing, EVENT_MANIPULATION AS event, ACTION_STATEMENT AS body
        FROM information_schema.TRIGGERS WHERE ${schemaFilter(config, "EVENT_OBJECT_SCHEMA")}`);

      const key = (row) => `${row.table_schema}.${row.table_name}`;
      const group = (rows) => rows.reduce((map, row) => map.set(key(row), [...(map.get(key(row)) || []), row]), new Map());
      const [columnsBy, keysBy, checksBy, indexesBy, viewsBy, triggersBy] = [columns, keys, checks, indexes, views, triggers].map(group);

      const infos = [];
      // ponytail: one SHOW CREATE per object; fine for hundreds of tables, cache per catalog hash if it gets slow.
      for (const row of tables) {
        const isView = row.table_type === "VIEW";
        const constraints = [];
        const byName = new Map();
        for (const item of keysBy.get(key(row)) || []) {
          if (!byName.has(item.name)) byName.set(item.name, { ...item, columns: [], foreign_columns: [] });
          byName.get(item.name).columns.push(item.column_name);
          if (item.foreign_column) byName.get(item.name).foreign_columns.push(item.foreign_column);
        }
        for (const item of byName.values()) {
          const type = constraintTypes[item.type];
          const cols = `(${item.columns.map(q).join(", ")})`;
          const actions = type === "f" ? [["ON UPDATE", item.update_rule], ["ON DELETE", item.delete_rule]].filter(([, rule]) => rule && !["NO ACTION", "RESTRICT"].includes(rule)).map(([label, rule]) => ` ${label} ${rule}`).join("") : "";
          constraints.push({
            name: item.name,
            type,
            definition: type === "f" ? `FOREIGN KEY ${cols} REFERENCES ${q(item.foreign_schema)}.${q(item.foreign_table)} (${item.foreign_columns.map(q).join(", ")})${actions}` : `${item.type} ${cols}`,
            columns: item.columns,
            foreign_schema: item.foreign_schema || null,
            foreign_table: item.foreign_table || null,
            foreign_columns: item.foreign_columns
          });
        }
        for (const check of checksBy.get(key(row)) || []) constraints.push({ name: check.name, type: "c", definition: `CHECK (${check.clause})` });
        const primaryKey = constraints.find((item) => item.type === "p")?.columns || [];
        const indexMap = new Map();
        for (const item of indexesBy.get(key(row)) || []) {
          if (!indexMap.has(item.name)) indexMap.set(item.name, { ...item, columns: [] });
          indexMap.get(item.name).columns.push(item.column_name ? `${q(item.column_name)}${item.sub_part ? `(${item.sub_part})` : ""}` : "(expression)");
        }
        let ddl = "";
        try {
          const [created] = await rowsOf(c, `SHOW CREATE ${isView ? "VIEW" : "TABLE"} ${q(row.table_schema)}.${q(row.table_name)}`);
          ddl = `${created?.["Create Table"] || created?.["Create View"] || ""};`;
        } catch {}
        infos.push({
          schema: row.table_schema,
          table: row.table_name,
          relkind: isView ? "v" : "r",
          comment: row.comment || null,
          estimated_rows: isView ? null : row.table_rows,
          view_definition: viewsBy.get(key(row))?.[0]?.definition ?? null,
          primaryKey,
          columns: (columnsBy.get(key(row)) || []).map((column) => ({
            ordinal_position: column.position,
            name: column.name,
            type: column.type,
            nullable: column.nullable === "YES",
            // MariaDB reports "no default" on a nullable column as the expression NULL.
            default_value: engine.id === "mariadb" && column.default_value === "NULL" ? null : column.default_value,
            comment: column.comment || null,
            identity: /auto_increment/i.test(column.extra || "") ? "d" : "",
            generated: /STORED GENERATED/i.test(column.extra || "") ? "s" : /VIRTUAL GENERATED/i.test(column.extra || "") ? "v" : ""
          })),
          constraints,
          indexes: [...indexMap.values()].map((item) => ({
            name: item.name,
            definition: `CREATE ${item.non_unique ? "" : "UNIQUE "}INDEX ${q(item.name)} ON ${q(row.table_schema)}.${q(row.table_name)} (${item.columns.join(", ")}) USING ${item.index_type}`
          })),
          triggers: (triggersBy.get(key(row)) || []).map((item) => ({ name: item.name, definition: `CREATE TRIGGER ${q(item.name)} ${item.timing} ${item.event} ON ${q(row.table_name)} FOR EACH ROW ${item.body}`, enabled: true })),
          ddl
        });
      }
      return buildCatalog(schemas.map((row) => row.name), infos);
    },
    async tableMeta(conn, schema, table) {
      const columns = await rowsOf(conn.connection, "SELECT COLUMN_NAME AS name, COLUMN_TYPE AS type FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? ORDER BY ORDINAL_POSITION", [schema, table]);
      if (!columns.length) throw new Error(`Table not found: ${schema}.${table}`);
      const keys = await rowsOf(conn.connection, "SELECT COLUMN_NAME AS name FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND CONSTRAINT_NAME = 'PRIMARY' ORDER BY ORDINAL_POSITION", [schema, table]);
      return { columns, primaryKey: keys.map((row) => row.name) };
    },
    async databases(conn) {
      return rowsOf(conn.connection, `SELECT s.SCHEMA_NAME AS name, CONCAT(ROUND(COALESCE(SUM(t.DATA_LENGTH + t.INDEX_LENGTH), 0) / 1024 / 1024, 1), ' MB') AS size
        FROM information_schema.SCHEMATA s LEFT JOIN information_schema.TABLES t ON t.TABLE_SCHEMA = s.SCHEMA_NAME
        GROUP BY s.SCHEMA_NAME ORDER BY s.SCHEMA_NAME IN ${systemSchemas}, s.SCHEMA_NAME`);
    },
    async createDatabase(conn, _config, name) {
      await conn.connection.query(`CREATE DATABASE ${q(name)}`);
      return { name };
    },
    isFatal: (error) => Boolean(error?.fatal),
    stage: mysqlErrorStage
  };
}
