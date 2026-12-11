import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { startServer } from "../src/server";

// SQLite end to end through the HTTP API the workspace uses: browse, query, edit with review, import.
const folder = mkdtempSync(path.join(os.tmpdir(), "quarry-sqlite-"));
const file = path.join(folder, "shop.sqlite");
const config = { type: "sqlite", database: file };
let server: { close: () => void };
let url = "";

const call = async (route: string, body: Record<string, unknown> = {}, connection: Record<string, unknown> = config) => {
  const response = await fetch(`${url}${route}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ config: connection, ...body }) });
  return response.json();
};
const ok = async (route: string, body: Record<string, unknown> = {}) => {
  const json = await call(route, body);
  if (!json.ok) throw new Error(`${route}: ${json.error}`);
  return json;
};
const sql = (text: string, params: unknown[] = []) => ok("/api/query", { statements: [{ sql: text, params }] });

beforeAll(async () => {
  ({ server, url } = await startServer({ port: 0, attempts: 0 }));
});
afterAll(() => {
  server?.close();
  rmSync(folder, { recursive: true, force: true });
});

describe("SQLite through the API", () => {
  test("a missing file is refused until the user confirms creating it", async () => {
    const missing = await call("/api/diagnose-connection");
    expect(missing.data).toMatchObject({ success: false, stage: "file", code: "ENOENT" });
    expect((await call("/api/test-connection", {}, { type: "sqlite", database: "relative.sqlite" })).stage).toBe("file");
    const confirmed = await call("/api/diagnose-connection", {}, { ...config, createFile: true });
    expect(confirmed.data.success).toBe(true);
    expect(confirmed.data.server.version).toStartWith("SQLite ");
  });

  test("schema, data and filters", async () => {
    await sql(`create table customers (region text not null, id integer not null, name text, primary key (region, id));
      create table orders (id integer primary key, region text, customer_id integer, total numeric check (total >= 0), note text,
        foreign key (region, customer_id) references customers (region, id) on delete cascade);
      insert into customers values ('eu', 1, 'Ada'), ('eu', 2, 'Bob');
      insert into orders values (1, 'eu', 1, 120.5, 'two
lines'), (2, 'eu', 2, 5, 'a;b');
      create table log (msg text);
      create trigger orders_log after insert on orders begin insert into log values ('order ' || new.id); select 1; end;
      insert into orders values (3, 'eu', 1, 0, null);
      delete from orders where id = 3;`);
    expect((await sql("select msg from log")).data.results[0].rows).toEqual([{ msg: "order 3" }]);
    const schema = await ok("/api/schema");
    const orders = schema.catalog.tables["main.orders"];
    expect(orders.primaryKey).toEqual(["id"]);
    expect(orders.constraints.map((constraint) => constraint.type).sort()).toEqual(["c", "f", "p"]);
    expect(orders.constraints.find((constraint) => constraint.type === "f")).toMatchObject({ foreign_table: "customers", foreign_columns: ["region", "id"] });
    expect(schema.catalog.tables["main.customers"].primaryKey).toEqual(["region", "id"]);

    const data = await ok("/api/table-data", {
      schema: "main", table: "orders", limit: 1,
      filters: [{ enabled: true, column: "note", operator: "CONTAINS", value: ";" }, { enabled: true, column: "__any__", operator: "CONTAINS", value: "LINES" }],
      filterJoin: "or", sorts: [{ column: "total", direction: "desc" }]
    });
    expect(data.data.rows).toHaveLength(1);
    expect(data.data.rows[0].id).toBe(1);
    expect(data.data.totalRows).toBe(2);
    expect(data.data.displaySql).toContain(`GLOB '*;*'`);
  });

  test("query variables, per-statement errors and the editor transaction", async () => {
    const result = await ok("/api/query", {
      statements: [{ sql: "select count(*) as n from orders where total > $1", params: [10] }, { sql: "select * from nope", params: [] }, { sql: "select 2 as later", params: [] }],
      continueOnError: true
    });
    expect(result.data.results.map((item) => item.rows)).toEqual([[{ n: 1 }], [{ later: 2 }]]);
    expect(result.data.errors[0]).toMatchObject({ statementIndex: 1 });
    expect((await sql("begin")).data.transaction).toBe("active");
    const blocked = await call("/api/commit-table-edits", { schema: "main", table: "customers", changes: [{ action: "delete", pkValues: { region: "eu", id: 2 } }] });
    expect(blocked.error).toContain("open transaction");
    expect((await sql("rollback")).data.transaction).toBe("idle");
  });

  test("grid edits: the review shows the statements that commit, and stale rows are refused", async () => {
    const changes = [
      { action: "update", pkValues: { region: "eu", id: 2 }, column: "name", value: "Bobby", originalValue: "Bob" },
      { action: "insert", values: { region: "us", id: 9, name: "Новый" } }
    ];
    const review = await ok("/api/commit-table-edits", { schema: "main", table: "customers", changes, dryRun: true });
    expect(review.data.statements).toEqual([
      `UPDATE "main"."customers" SET "name" = 'Bobby' WHERE "region" IS 'eu' AND "id" IS 2 AND "name" IS 'Bob'`,
      `INSERT INTO "main"."customers" ("region", "id", "name") VALUES ('us', 9, 'Новый')`
    ]);
    expect((await ok("/api/commit-table-edits", { schema: "main", table: "customers", changes })).data).toEqual({ updated: 1, inserted: 1, deleted: 0 });
    const stale = await call("/api/commit-table-edits", { schema: "main", table: "customers", changes: [{ ...changes[0], value: "X" }] });
    expect(stale.error).toContain("changed or removed since loading");
    const names = await sql("select name from customers order by region, id");
    expect(names.data.results[0].rows.map((row) => row.name)).toEqual(["Ada", "Bobby", "Новый"]);
  });

  test("imports are atomic", async () => {
    expect((await ok("/api/import-rows", { schema: "main", table: "customers", rows: [{ region: "kr", id: 1, name: "김" }, { region: "kr", id: 2, name: null }] })).data).toEqual({ inserted: 2 });
    const duplicate = await call("/api/import-rows", { schema: "main", table: "customers", rows: [{ region: "kr", id: 3, name: "ok" }, { region: "kr", id: 1, name: "dup" }] });
    expect(duplicate.ok).toBe(false);
    expect((await sql("select count(*) as n from customers where region = 'kr'")).data.results[0].rows[0].n).toBe(2);
  });

  test("server-only tools are refused with the reason the UI shows", async () => {
    const refused = await call("/api/admin/processes");
    expect(refused.ok).toBe(false);
    expect(refused.error).toContain("database server");
    const dropReview = await ok("/api/commit-object-deletes", { changes: [{ schema: "main", name: "orders", type: "BASE TABLE", cascade: true }], dryRun: true });
    expect(dropReview.data.statements).toEqual([`DROP TABLE IF EXISTS "main"."orders"`]);
  });

  test("new database files are created next to the open one, never over an existing file", async () => {
    expect((await ok("/api/create-database", { database: "second" })).data.label).toBe("second.sqlite");
    expect((await call("/api/create-database", { database: "second.sqlite" })).error).toContain("already exists");
    expect((await call("/api/create-database", { database: "../escape" })).error).toContain("without folders");
    const listed = await ok("/api/databases");
    expect(listed.data.map((item) => item.label)).toEqual(["second.sqlite", "shop.sqlite"]);
  });
});
