import { expect, spyOn, test } from "bun:test";
import { Client } from "pg";
import { startServer } from "../src/server";

test("proxy connections set the statement limit after startup and preserve error messages", async () => {
  const unsupported = "Feature not supported: RDS Proxy currently doesn't support the option statement_timeout.";
  const calls: string[] = [];
  const connect = spyOn(Client.prototype, "connect").mockImplementation(async function () {
    calls.push("connect");
    // Use the real driver's startup options to reproduce the proxy's rejection.
    if (this.getStartupConf().statement_timeout || this.database === "unsupported") throw new Error(unsupported);
    expect(this.connectionParameters.query_timeout).toBe(125000);
  });
  const query = spyOn(Client.prototype, "query").mockImplementation(async function (sql: string) {
    calls.push(sql.trim());
    if (this.database === "setup-failure") throw new Error("permission denied to set parameter statement_timeout");
    if (this.database === "query-timeout" && sql.startsWith("\n")) throw new Error("canceling statement due to statement timeout");
    return { rows: [{ database: this.database, user: "postgres" }] };
  });
  const end = spyOn(Client.prototype, "end").mockResolvedValue(undefined);
  const { server, url } = await startServer({ port: 0 });
  const request = async (database: string) => {
    const response = await fetch(`${url}/api/test-connection`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ config: { database } })
    });
    return response.json();
  };
  try {
    expect(await request("postgres")).toEqual({ ok: true, data: { database: "postgres", user: "postgres", tls: false } });
    expect(calls[0]).toBe("connect");
    expect(calls[1]).toBe("SET statement_timeout = 120000");
    expect(calls[2]).toContain("current_database()");
    await request("postgres");
    expect(calls.filter((sql) => sql.startsWith("SET "))).toHaveLength(1);

    expect(await request("unsupported")).toMatchObject({ ok: false, error: unsupported });
    expect(await request("query-timeout")).toMatchObject({ ok: false, error: "canceling statement due to statement timeout" });
    const closedBefore = end.mock.calls.length;
    expect(await request("setup-failure")).toMatchObject({ ok: false, error: "permission denied to set parameter statement_timeout" });
    expect(end.mock.calls.length).toBe(closedBefore + 1);
  } finally {
    await new Promise<void>((resolve) => { server.close(() => resolve()); server.closeAllConnections(); });
    connect.mockRestore();
    query.mockRestore();
    end.mockRestore();
  }
});
