// @ts-nocheck
/**
 * DuckDB through @duckdb/node-api (N-API, so the same binary loads in Node and
 * Electron). A `.parquet` path opens an in-memory database with a read-only view
 * over the file: Quarry never rewrites Parquet files.
 */
import os from "node:os";
import path from "node:path";
import { buildCatalog, commandOf, jsonSafe, newDatabaseFilePath, resolveDatabaseFile, siblingDatabaseFiles } from "./generic";

/** The package is CommonJS; Node only exposes some of its exports as named ESM exports. */
async function duckdb() {
  const module = await import("@duckdb/node-api");
  return module.default ?? module;
}

const internalSchemas = "('information_schema', 'pg_catalog')";
const constraintTypes = { "PRIMARY KEY": "p", UNIQUE: "u", "FOREIGN KEY": "f", CHECK: "c" };

export function createAdapter(engine) {
  const dialect = engine.dialect;
  const q = dialect.quoteIdent;

  async function read(connection, sql, params = []) {
    const prepared = await connection.prepare(sql);
    if (params.length) prepared.bind(params);
    return prepared.runAndReadAll();
  }
  const rowsOf = async (connection, sql, params = []) => (await read(connection, sql, params)).getRowObjectsJson();

  return {
    engine,
    normalize(config) {
      return { type: engine.id, database: String(config?.database || "").trim(), initSql: typeof config?.initSql === "string" ? config.initSql.trim() : "", createFile: config?.createFile === true };
    },
    async open(config) {
      const { DuckDBInstance } = await duckdb();
      const memory = config.database === ":memory:";
      const filePath = memory ? ":memory:" : await resolveDatabaseFile(config.database, engine, config.createFile);
      const parquet = !memory && path.extname(filePath).toLowerCase() === ".parquet";
      let instance, connection;
      try {
        instance = await DuckDBInstance.create(parquet ? ":memory:" : filePath);
        connection = await instance.connect();
      } catch (error) {
        throw Object.assign(error, { stage: "file" });
      }
      try {
        if (parquet) await connection.run(`CREATE VIEW ${q(path.basename(filePath, ".parquet"))} AS SELECT * FROM read_parquet(${dialect.literal(filePath)})`);
        if (config.initSql) {
          try { await connection.run(config.initSql); }
          catch (error) { throw Object.assign(error, { stage: "init", message: `Startup SQL failed: ${error.message}` }); }
        }
      } catch (error) {
        connection.closeSync();
        instance.closeSync?.();
        throw Object.assign(error, { stage: error.stage || "database" });
      }
      const conn = {
        path: filePath,
        parquet,
        closed: false,
        tls: false,
        connection,
        async query(sql, params = []) {
          const { ResultReturnType } = await duckdb();
          const reader = await read(connection, sql, params);
          const command = commandOf(sql);
          if (reader.returnType === ResultReturnType.QUERY_RESULT) {
            const rows = reader.getRowObjectsJson().map(jsonSafe);
            return { command, rowCount: rows.length, fields: reader.columnNames().map((name) => ({ name })), rows };
          }
          return { command, rowCount: reader.returnType === ResultReturnType.CHANGED_ROWS ? Number(reader.rowsChanged) : null, fields: [], rows: [] };
        },
        interrupt: async () => connection.interrupt(),
        async close() {
          if (conn.closed) return;
          conn.closed = true;
          connection.closeSync();
          instance.closeSync?.();
        }
      };
      return conn;
    },
    async serverInfo(conn) {
      const [info] = await rowsOf(conn.connection, "SELECT version() AS version");
      const label = conn.path === ":memory:" ? "memory" : path.basename(conn.path);
      return { database: label, user: os.userInfo().username, version: `DuckDB ${info.version}`, server_version: info.version, path: conn.path };
    },
    async catalog(conn) {
      const c = conn.connection;
      const scope = `database_name = current_database() AND schema_name NOT IN ${internalSchemas}`;
      const [schemas, tables, views, columns, constraints, indexes] = await Promise.all([
        rowsOf(c, `SELECT schema_name FROM duckdb_schemas() WHERE ${scope} ORDER BY schema_name`),
        rowsOf(c, `SELECT schema_name, table_name, estimated_size, comment, sql FROM duckdb_tables() WHERE ${scope} AND NOT internal`),
        rowsOf(c, `SELECT schema_name, view_name AS table_name, comment, sql FROM duckdb_views() WHERE ${scope} AND NOT internal`),
        rowsOf(c, `SELECT schema_name, table_name, column_name, column_index, data_type, is_nullable, column_default, comment, is_generated FROM duckdb_columns() WHERE ${scope} AND NOT internal ORDER BY schema_name, table_name, column_index`),
        rowsOf(c, `SELECT schema_name, table_name, constraint_type, constraint_name, constraint_text, constraint_column_names, referenced_table, referenced_column_names FROM duckdb_constraints() WHERE ${scope} AND constraint_type IN ('PRIMARY KEY', 'UNIQUE', 'FOREIGN KEY', 'CHECK') ORDER BY schema_name, table_name, constraint_index`),
        rowsOf(c, `SELECT schema_name, table_name, index_name, sql FROM duckdb_indexes() WHERE ${scope} ORDER BY index_name`)
      ]);
      const key = (row) => `${row.schema_name}.${row.table_name}`;
      const group = (rows) => rows.reduce((map, row) => map.set(key(row), [...(map.get(key(row)) || []), row]), new Map());
      const columnsBy = group(columns);
      const constraintsBy = group(constraints);
      const indexesBy = group(indexes);
      const infos = [...tables.map((row) => ({ ...row, relkind: "r" })), ...views.map((row) => ({ ...row, relkind: "v" }))].map((row) => {
        const tableConstraints = (constraintsBy.get(key(row)) || []).map((item) => ({
          name: item.constraint_name || item.constraint_text,
          type: constraintTypes[item.constraint_type],
          definition: item.constraint_text,
          columns: item.constraint_column_names || [],
          foreign_schema: item.referenced_table ? row.schema_name : null,
          foreign_table: item.referenced_table || null,
          foreign_columns: item.referenced_column_names || []
        }));
        const primaryKey = tableConstraints.find((item) => item.type === "p")?.columns || [];
        const tableIndexes = (indexesBy.get(key(row)) || []).map((item) => ({ name: item.index_name, definition: String(item.sql || "").replace(/;$/, "") }));
        return {
          schema: row.schema_name,
          table: row.table_name,
          relkind: row.relkind,
          comment: row.comment,
          estimated_rows: row.estimated_size ?? null,
          view_definition: row.relkind === "v" ? row.sql : null,
          primaryKey,
          columns: (columnsBy.get(key(row)) || []).map((column) => ({
            ordinal_position: column.column_index,
            name: column.column_name,
            type: column.data_type,
            nullable: column.is_nullable,
            default_value: column.column_default,
            comment: column.comment,
            identity: /^nextval\(/i.test(column.column_default || "") ? "d" : "",
            generated: column.is_generated ? "s" : ""
          })),
          constraints: tableConstraints,
          indexes: tableIndexes,
          ddl: [row.sql, ...tableIndexes.map((index) => `${index.definition};`)].filter(Boolean).join("\n\n")
        };
      });
      return buildCatalog(schemas.map((row) => row.schema_name), infos);
    },
    async tableMeta(conn, schema, table) {
      const [columns, keys] = await Promise.all([
        rowsOf(conn.connection, "SELECT column_name AS name, data_type AS type FROM duckdb_columns() WHERE database_name = current_database() AND schema_name = $1 AND table_name = $2 ORDER BY column_index", [schema, table]),
        rowsOf(conn.connection, "SELECT constraint_column_names AS columns FROM duckdb_constraints() WHERE database_name = current_database() AND schema_name = $1 AND table_name = $2 AND constraint_type = 'PRIMARY KEY'", [schema, table])
      ]);
      if (!columns.length) throw new Error(`Table not found: ${schema}.${table}`);
      return { columns, primaryKey: keys[0]?.columns || [] };
    },
    async databases(conn) {
      if (conn.path === ":memory:") return [{ name: ":memory:", label: "In-memory database" }];
      return siblingDatabaseFiles(conn.path, engine);
    },
    async createDatabase(conn, _config, name) {
      if (conn.path === ":memory:") throw new Error("An in-memory database has no folder to create a file in.");
      const target = await newDatabaseFilePath(conn.path, path.extname(name) ? name : `${name}.duckdb`, engine);
      if (path.extname(target).toLowerCase() === ".parquet") throw new Error("Create a .duckdb file; Parquet files are written with COPY … TO in SQL.");
      const { DuckDBInstance } = await duckdb();
      const instance = await DuckDBInstance.create(target);
      (await instance.connect()).closeSync();
      instance.closeSync?.();
      return { name: target, label: path.basename(target) };
    },
    stage: (error) => (/could not set lock|IO Error|not a valid DuckDB/i.test(error.message || "") ? "file" : "database")
  };
}
