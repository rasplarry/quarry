// @ts-nocheck
/**
 * SQLite through @photostructure/sqlite, which has the node:sqlite API but also
 * loads in Electron 30 (Node 20), where node:sqlite does not exist.
 * ponytail: statements run synchronously, so a long statement blocks the server
 * until it ends and Stop only takes effect between statements. Move to a worker
 * thread if long SQLite queries matter.
 */
import os from "node:os";
import path from "node:path";
import { tokenizeSql } from "../../public/sql-statements";
import { buildCatalog, commandOf, jsonSafe, newDatabaseFilePath, resolveDatabaseFile, siblingDatabaseFiles } from "./generic";

const changingCommands = new Set(["INSERT", "UPDATE", "DELETE", "REPLACE"]);

/** CHECK constraints from a CREATE TABLE statement; SQLite keeps them only in the SQL text. */
export function checkConstraintsFromSql(sql, table = "table") {
  const tokens = tokenizeSql(String(sql || ""));
  const checks = [];
  let unnamed = 0;
  for (let index = 0; index < tokens.length; index++) {
    const token = tokens[index];
    if (token.type !== "word" || token.text.toUpperCase() !== "CHECK" || token.depth !== 1) continue;
    const open = tokens[index + 1];
    if (open?.text !== "(") continue;
    const close = tokens.slice(index + 2).find((item) => item.text === ")" && item.type === "punct" && item.depth === open.depth);
    if (!close) continue;
    const named = tokens[index - 2]?.type === "word" && tokens[index - 2].text.toUpperCase() === "CONSTRAINT" ? tokens[index - 1] : null;
    const name = named ? named.text.replace(/^["`[]|["`\]]$/g, "") : `${table}_check${unnamed++ ? unnamed : ""}`;
    checks.push({ name, definition: `CHECK (${sql.slice(open.end, close.start).trim()})` });
  }
  return checks;
}

export function createAdapter(engine) {
  const dialect = engine.dialect;
  const q = dialect.quoteIdent;
  const lit = dialect.literal;

  const all = (db, sql, ...params) => db.prepare(sql).all(...params);

  async function openFile(filePath) {
    const { DatabaseSync } = await import("@photostructure/sqlite");
    // Foreign keys are enforced like in TablePlus; a 5 s busy timeout rides out short locks from other apps.
    return new DatabaseSync(filePath, { timeout: 5000, enableForeignKeyConstraints: true });
  }

  function tableInfos(db, schema) {
    const s = q(schema);
    const sl = lit(schema);
    const userObject = "m.name NOT LIKE 'sqlite\\_%' ESCAPE '\\'";
    const objects = all(db, `SELECT type, name, tbl_name, sql FROM ${s}.sqlite_master m WHERE ${userObject} ORDER BY name`);
    const columns = all(db, `SELECT m.name AS tbl, p.* FROM ${s}.sqlite_master m JOIN pragma_table_xinfo(m.name, ${sl}) p WHERE m.type IN ('table', 'view') AND ${userObject} ORDER BY m.name, p.cid`);
    const foreignKeys = all(db, `SELECT m.name AS tbl, f.* FROM ${s}.sqlite_master m JOIN pragma_foreign_key_list(m.name, ${sl}) f WHERE m.type = 'table' AND ${userObject} ORDER BY m.name, f.id, f.seq`);
    const indexColumns = all(db, `SELECT m.name AS tbl, il.name AS index_name, il."unique" AS is_unique, il.origin, ii.name AS column_name, i.sql
      FROM ${s}.sqlite_master m JOIN pragma_index_list(m.name, ${sl}) il JOIN pragma_index_info(il.name, ${sl}) ii
      LEFT JOIN ${s}.sqlite_master i ON i.type = 'index' AND i.name = il.name
      WHERE m.type = 'table' AND ${userObject} ORDER BY m.name, il.name, ii.seqno`);

    const byTable = (rows) => rows.reduce((map, row) => map.set(row.tbl, [...(map.get(row.tbl) || []), row]), new Map());
    const columnsBy = byTable(columns);
    const keysBy = byTable(foreignKeys);
    const indexesBy = byTable(indexColumns);
    const triggers = objects.filter((item) => item.type === "trigger");
    const primaryKeyOf = (table) => (columnsBy.get(table) || []).filter((column) => column.pk > 0).sort((a, b) => a.pk - b.pk).map((column) => column.name);

    return objects.filter((item) => item.type === "table" || item.type === "view").map((item) => {
      const table = item.name;
      const primaryKey = primaryKeyOf(table);
      const tableColumns = (columnsBy.get(table) || []).map((column) => ({
        ordinal_position: column.cid + 1,
        name: column.name,
        type: column.type,
        nullable: !column.notnull && !(column.pk && primaryKey.length === 1 && /^INTEGER$/i.test(column.type)),
        default_value: column.dflt_value,
        // INTEGER PRIMARY KEY is the rowid: omitting it lets SQLite assign the next id.
        identity: primaryKey.length === 1 && column.pk && /^INTEGER$/i.test(column.type) ? "d" : "",
        generated: column.hidden === 3 ? "s" : column.hidden === 2 ? "v" : ""
      }));
      const constraints = [];
      if (primaryKey.length) constraints.push({ name: `${table}_pkey`, type: "p", definition: `PRIMARY KEY (${primaryKey.map(q).join(", ")})`, columns: primaryKey });
      const indexes = new Map();
      for (const row of indexesBy.get(table) || []) {
        if (!indexes.has(row.index_name)) indexes.set(row.index_name, { ...row, columns: [] });
        indexes.get(row.index_name).columns.push(row.column_name);
      }
      for (const index of indexes.values()) {
        if (index.origin === "u") constraints.push({ name: index.index_name, type: "u", definition: `UNIQUE (${index.columns.map((name) => (name ? q(name) : "<expression>")).join(", ")})`, columns: index.columns });
      }
      const keyGroups = new Map();
      for (const row of keysBy.get(table) || []) keyGroups.set(row.id, [...(keyGroups.get(row.id) || []), row]);
      for (const [id, rows] of keyGroups) {
        const target = rows[0].table;
        const from = rows.map((row) => row.from);
        // A foreign key without target columns references the parent's primary key.
        const to = rows.every((row) => row.to) ? rows.map((row) => row.to) : primaryKeyOf(target);
        const actions = [["ON UPDATE", rows[0].on_update], ["ON DELETE", rows[0].on_delete]].filter(([, action]) => action && action !== "NO ACTION").map(([label, action]) => ` ${label} ${action}`).join("");
        constraints.push({
          name: `${table}_${from.join("_")}_fkey${keyGroups.size > 1 ? id : ""}`,
          type: "f",
          definition: `FOREIGN KEY (${from.map(q).join(", ")}) REFERENCES ${q(target)}(${to.map(q).join(", ")})${actions}`,
          columns: from,
          foreign_schema: schema,
          foreign_table: target,
          foreign_columns: to
        });
      }
      for (const check of checkConstraintsFromSql(item.sql, table)) constraints.push({ ...check, type: "c" });
      const indexList = [...indexes.values()].filter((index) => index.origin !== "pk").map((index) => ({
        name: index.index_name,
        definition: index.sql || `CREATE UNIQUE INDEX ${q(index.index_name)} ON ${q(table)} (${index.columns.map((name) => q(name)).join(", ")}) -- automatic`
      }));
      const tableTriggers = triggers.filter((trigger) => trigger.tbl_name === table);
      const ddl = [
        `${String(item.sql || "").trim()};`,
        ...[...indexes.values()].filter((index) => index.sql).map((index) => `${index.sql};`),
        ...tableTriggers.map((trigger) => `${trigger.sql};`)
      ].join("\n\n");
      return {
        schema,
        table,
        relkind: item.type === "view" ? "v" : "r",
        view_definition: item.type === "view" ? item.sql : null,
        primaryKey,
        columns: tableColumns,
        constraints,
        indexes: indexList,
        triggers: tableTriggers.map((trigger) => ({ name: trigger.name, definition: trigger.sql, enabled: true })),
        ddl
      };
    });
  }

  return {
    engine,
    normalize(config) {
      return { type: engine.id, database: String(config?.database || "").trim(), initSql: typeof config?.initSql === "string" ? config.initSql.trim() : "", createFile: config?.createFile === true };
    },
    async open(config) {
      const filePath = await resolveDatabaseFile(config.database, engine, config.createFile);
      let db;
      try { db = await openFile(filePath); }
      catch (error) { throw Object.assign(error, { stage: "file" }); }
      try {
        // A file that is not SQLite opens fine and fails on first read.
        db.prepare("SELECT count(*) FROM sqlite_master").get();
        if (config.initSql) {
          try { db.exec(config.initSql); }
          catch (error) { throw Object.assign(error, { stage: "init", message: `Startup SQL failed: ${error.message}` }); }
        }
      } catch (error) {
        db.close();
        throw Object.assign(error, { stage: error.stage || "database" });
      }
      const conn = {
        path: filePath,
        closed: false,
        tls: false,
        db,
        async query(sql, params = []) {
          const statement = db.prepare(sql);
          statement.setReadBigInts(true);
          const columns = statement.columns();
          const command = commandOf(sql);
          if (columns.length) {
            const rows = statement.all(...params).map(jsonSafe);
            return { command, rowCount: rows.length, fields: columns.map((column) => ({ name: column.name })), rows };
          }
          const result = statement.run(...params);
          return { command, rowCount: changingCommands.has(command) ? Number(result.changes) : null, fields: [], rows: [] };
        },
        transaction: () => (db.isTransaction ? "active" : "idle"),
        async close() {
          if (conn.closed) return;
          conn.closed = true;
          db.close();
        }
      };
      return conn;
    },
    async serverInfo(conn) {
      const version = conn.db.prepare("SELECT sqlite_version() AS version").get().version;
      return { database: path.basename(conn.path), user: os.userInfo().username, version: `SQLite ${version}`, server_version: version, path: conn.path };
    },
    async catalog(conn) {
      const schemas = all(conn.db, "PRAGMA database_list").map((row) => row.name).filter((name) => name !== "temp");
      return buildCatalog(schemas, schemas.flatMap((schema) => tableInfos(conn.db, schema)));
    },
    async tableMeta(conn, schema, table) {
      const columns = all(conn.db, "SELECT name, type, pk FROM pragma_table_xinfo(?1, ?2) ORDER BY cid", table, schema);
      if (!columns.length) throw new Error(`Table not found: ${schema}.${table}`);
      return {
        columns: columns.map((column) => ({ name: column.name, type: column.type })),
        primaryKey: columns.filter((column) => column.pk > 0).sort((a, b) => a.pk - b.pk).map((column) => column.name)
      };
    },
    databases: (conn) => siblingDatabaseFiles(conn.path, engine),
    async createDatabase(conn, _config, name) {
      const target = await newDatabaseFilePath(conn.path, name, engine);
      const db = await openFile(target);
      // An empty file is a valid database; writing the schema version makes it recognisable to other tools.
      db.exec("PRAGMA user_version = 0; VACUUM;");
      db.close();
      return { name: target, label: path.basename(target) };
    },
    stage: (error) => (/not a database|file is encrypted|unable to open/i.test(error.message || "") ? "file" : "database")
  };
}
