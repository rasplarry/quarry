import type { ApplySqlRequest, FeatureContext, FeaturePanel } from "./feature-context";

/* ---------- SQL builders (pure; covered by tests/admin-sql.test.ts) ---------- */

export const TABLE_PRIVILEGES = ["SELECT", "INSERT", "UPDATE", "DELETE", "TRUNCATE", "REFERENCES", "TRIGGER"] as const;
export const SCHEMA_PRIVILEGES = ["USAGE", "CREATE"] as const;
export const DATABASE_PRIVILEGES = ["CONNECT", "CREATE", "TEMPORARY"] as const;
export type PrivilegeScope = "DATABASE" | "SCHEMA" | "TABLE";
const SCOPE_PRIVILEGES: Record<PrivilegeScope, readonly string[]> = { DATABASE: DATABASE_PRIVILEGES, SCHEMA: SCHEMA_PRIVILEGES, TABLE: TABLE_PRIVILEGES };

export interface PrivilegeChange {
  scope: PrivilegeScope;
  /** Schema of a TABLE target. */
  schema?: string;
  /** Database, schema or table name. */
  name: string;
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

type RoleFlag = Exclude<keyof RoleAttributes, "connectionLimit" | "validUntil">;
const ROLE_FLAGS: Array<[RoleFlag, string, string]> = [
  ["login", "LOGIN", "Login"], ["superuser", "SUPERUSER", "Superuser"], ["createdb", "CREATEDB", "Create DB"],
  ["createrole", "CREATEROLE", "Create role"], ["inherit", "INHERIT", "Inherit"], ["replication", "REPLICATION", "Replication"],
  ["bypassrls", "BYPASSRLS", "Bypass RLS"]
];

/** PostgreSQL's CREATE ROLE defaults. */
export const ROLE_DEFAULTS: RoleAttributes = {
  login: false, superuser: false, createdb: false, createrole: false, inherit: true, replication: false, bypassrls: false,
  connectionLimit: -1, validUntil: null
};

export function quoteIdent(value: string): string {
  if (typeof value !== "string" || !value || value.includes("\0")) throw new Error("Invalid identifier.");
  return `"${value.replaceAll('"', '""')}"`;
}

/** E'' form when backslashes are present, so the literal is correct regardless of standard_conforming_strings. */
export function quoteLiteral(value: string): string {
  const body = String(value).replaceAll("'", "''");
  return body.includes("\\") ? `E'${body.replaceAll("\\", "\\\\")}'` : `'${body}'`;
}

function roleOptions(before: RoleAttributes, after: RoleAttributes, password: string): string[] {
  const options = ROLE_FLAGS.filter(([key]) => after[key] !== before[key]).map(([key, keyword]) => (after[key] ? keyword : `NO${keyword}`));
  if (after.connectionLimit !== before.connectionLimit) {
    if (!Number.isInteger(after.connectionLimit) || after.connectionLimit < -1) throw new Error("Connection limit must be an integer of -1 or more.");
    options.push(`CONNECTION LIMIT ${after.connectionLimit}`);
  }
  if (after.validUntil !== before.validUntil) options.push(`VALID UNTIL ${quoteLiteral(after.validUntil ?? "infinity")}`);
  if (password) options.push(`PASSWORD ${quoteLiteral(password)}`);
  return options;
}

export function createRoleSql(name: string, attributes: RoleAttributes, password = ""): string {
  const options = roleOptions(ROLE_DEFAULTS, attributes, password);
  return `CREATE ROLE ${quoteIdent(name)}${options.length ? ` WITH ${options.join(" ")}` : ""};`;
}

/** Only changed attributes are emitted; null when nothing changed. */
export function alterRoleSql(name: string, before: RoleAttributes, after: RoleAttributes, password = ""): string | null {
  const options = roleOptions(before, after, password);
  return options.length ? `ALTER ROLE ${quoteIdent(name)} WITH ${options.join(" ")};` : null;
}

export function dropRoleSql(name: string): string {
  return `DROP ROLE ${quoteIdent(name)};`;
}

/** Minimal GRANT/REVOKE statements, one per (object, grant|revoke) with privileges in canonical order. */
export function privilegeStatements(role: string, changes: PrivilegeChange[]): string[] {
  const groups = new Map<string, { change: PrivilegeChange; privileges: Set<string> }>();
  for (const change of changes) {
    if (!SCOPE_PRIVILEGES[change.scope]?.includes(change.privilege)) throw new Error(`Unsupported privilege ${change.privilege} on ${change.scope}.`);
    const key = [change.grant, change.scope, change.schema ?? "", change.name].join("\0");
    if (!groups.has(key)) groups.set(key, { change, privileges: new Set() });
    groups.get(key).privileges.add(change.privilege);
  }
  return [...groups.values()].map(({ change, privileges }) => {
    const list = SCOPE_PRIVILEGES[change.scope].filter((privilege) => privileges.has(privilege)).join(", ");
    const target = change.scope === "TABLE" ? `${quoteIdent(change.schema)}.${quoteIdent(change.name)}` : `${change.scope} ${quoteIdent(change.name)}`;
    return change.grant ? `GRANT ${list} ON ${target} TO ${quoteIdent(role)};` : `REVOKE ${list} ON ${target} FROM ${quoteIdent(role)};`;
  });
}

export function formatDuration(seconds: number | null): string {
  if (seconds == null || !Number.isFinite(seconds)) return "";
  const total = Math.max(0, Math.floor(seconds));
  const pad = (value: number) => String(value).padStart(2, "0");
  if (total < 60) return `${total}s`;
  if (total < 3600) return `${Math.floor(total / 60)}m ${pad(total % 60)}s`;
  if (total < 86400) return `${Math.floor(total / 3600)}h ${pad(Math.floor(total / 60) % 60)}m`;
  return `${Math.floor(total / 86400)}d ${Math.floor(total / 3600) % 24}h`;
}

/* ---------- shared UI helpers ---------- */

const esc = (value: unknown): string => String(value ?? "")
  .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));
const NONE = '<span class="admin-none">—</span>';
const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

/* ---------- Process list (ADM-02) ---------- */

interface ProcessRow {
  pid: number;
  usename: string | null;
  application_name: string | null;
  client_addr: string | null;
  backend_type: string | null;
  state: string | null;
  wait_event_type: string | null;
  wait_event: string | null;
  xact_start: string | null;
  query_start: string | null;
  state_change: string | null;
  duration_seconds: number | null;
  query: string | null;
  datname: string | null;
  is_self: boolean;
  can_signal: boolean;
}

type ProcessColumn = "pid" | "usename" | "application_name" | "client_addr" | "datname" | "backend_type" | "state" | "wait" | "duration_seconds" | "query";
const PROCESS_COLUMNS: Array<[ProcessColumn, string]> = [
  ["pid", "PID"], ["usename", "User"], ["application_name", "Application"], ["client_addr", "Client"], ["datname", "Database"],
  ["backend_type", "Backend"], ["state", "State"], ["wait", "Wait"], ["duration_seconds", "Duration"], ["query", "Query"]
];
const CANCEL_EFFECT = "Cancel query stops the statement that is running now (pg_cancel_backend). The session stays connected and can run queries again; a surrounding transaction block is aborted and must be rolled back by its client.";
const TERMINATE_EFFECT = "Terminate session disconnects the client (pg_terminate_backend) and rolls back its open transaction. The application has to reconnect.";
const SIGNAL_RULES = "Allowed for superusers, for sessions of a role whose privileges you have (including your own), and for members of pg_signal_backend. Only superusers can signal superuser sessions.";
const SELF_TIP = "This is Quarry's own monitoring session.";

function processValue(row: ProcessRow, key: ProcessColumn): string | number {
  if (key === "wait") return [row.wait_event_type, row.wait_event].filter(Boolean).join(": ");
  if (key === "duration_seconds") return row.duration_seconds ?? -1;
  if (key === "pid") return row.pid;
  return row[key] ?? "";
}

function stateTone(state: string | null): string {
  if (state === "active") return "active";
  return state?.startsWith("idle in transaction") ? "warn" : "muted";
}

const oneLine = (text: string | null, max: number) => (text ?? "").replace(/\s+/g, " ").trim().slice(0, max);

export function createProcessPanel(root: HTMLElement, ctx: FeatureContext): FeaturePanel {
  let rows: ProcessRow[] = [];
  let sort: { key: ProcessColumn; dir: 1 | -1 } | null = null;
  let filter = "";
  let includeIdle = true;
  let includeSystem = false;
  let intervalMs = 5000;
  let selectedPid: number | null = null;
  let detailOpen = true;
  let loadError = "";
  let actionError = "";
  let loading = false;
  let seq = 0;
  let timer: ReturnType<typeof setInterval> | undefined;
  let connectionKey: string | null = null;

  root.classList.add("admin-panel", "admin-processes");
  root.innerHTML = `
    <header class="admin-head">
      <div class="admin-title"><h2>Processes</h2><span class="admin-meta" data-ref="count"></span><span class="admin-status" data-ref="status" role="status"></span></div>
      <div class="admin-tools">
        <div class="search-wrap inline"><span data-icon>${ctx.icon("search")}</span><input type="search" data-ref="search" placeholder="Filter user, app, query, PID" aria-label="Filter sessions"></div>
        <label class="admin-check"><input type="checkbox" data-ref="idle" checked>Show idle</label>
        <label class="admin-check"><input type="checkbox" data-ref="system">System backends</label>
        <select data-ref="interval" aria-label="Auto refresh" title="Auto refresh">
          <option value="0">Auto-refresh off</option><option value="2000">Every 2s</option><option value="5000" selected>Every 5s</option><option value="10000">Every 10s</option>
        </select>
        <button type="button" class="tool-button" data-action="refresh"><span data-icon>${ctx.icon("refresh")}</span>Refresh</button>
      </div>
    </header>
    <div class="admin-scroll" data-ref="scroll" tabindex="0" aria-label="Sessions. Arrow keys select, Enter shows details, Delete cancels the query.">
      <table class="admin-table admin-process-table" data-ref="table"></table>
    </div>
    <section class="admin-detail" data-ref="detail" aria-label="Session details" hidden></section>`;
  const ref = (name: string) => root.querySelector<HTMLElement>(`[data-ref="${name}"]`);
  const [countEl, statusEl, table, detail, scroller] = ["count", "status", "table", "detail", "scroll"].map(ref);
  const refreshButton = root.querySelector<HTMLElement>('[data-action="refresh"]');

  function visibleRows(): ProcessRow[] {
    const needle = filter.trim().toLowerCase();
    const list = rows.filter((row) => !needle || [row.pid, row.usename, row.application_name, row.query]
      .some((value) => String(value ?? "").toLowerCase().includes(needle)));
    return list.sort((a, b) => {
      if (!sort) {
        return Number(b.state === "active") - Number(a.state === "active")
          || (b.duration_seconds ?? -1) - (a.duration_seconds ?? -1) || a.pid - b.pid;
      }
      const x = processValue(a, sort.key);
      const y = processValue(b, sort.key);
      return (typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y))) * sort.dir || a.pid - b.pid;
    });
  }

  function cell(row: ProcessRow, key: ProcessColumn): string {
    if (key === "pid") return `<td class="mono">${row.pid}${row.is_self ? ` <span class="admin-tag" title="${SELF_TIP}">this panel</span>` : ""}</td>`;
    if (key === "state") return `<td><span class="admin-pill ${stateTone(row.state)}">${esc(row.state ?? "—")}</span></td>`;
    if (key === "duration_seconds") return `<td class="mono num${(row.duration_seconds ?? 0) > 60 ? " long" : ""}">${formatDuration(row.duration_seconds) || NONE}</td>`;
    if (key === "query") return `<td class="mono query">${esc(oneLine(row.query, 400)) || NONE}</td>`;
    const value = String(processValue(row, key));
    return `<td class="${key === "client_addr" ? "mono" : ""}" title="${esc(value)}">${esc(value) || NONE}</td>`;
  }

  function renderTable(): void {
    const list = visibleRows();
    const columns = PROCESS_COLUMNS.filter(([key]) => key !== "backend_type" || includeSystem);
    const active = rows.filter((row) => row.state === "active").length;
    countEl.textContent = ctx.connected() ? `${plural(rows.length, "session")} · ${active} active${list.length < rows.length ? ` · ${list.length} shown` : ""}` : "";
    statusEl.textContent = loadError;
    const header = columns.map(([key, label]) => {
      const dir = sort?.key === key ? sort.dir : 0;
      const ariaSort = dir === 1 ? "ascending" : dir === -1 ? "descending" : "none";
      return `<th class="${key === "query" ? "query" : ""}${dir ? " sorted" : ""}" aria-sort="${ariaSort}"><button type="button" data-sort="${key}">${label}<span class="admin-sort">${dir === 1 ? "↑" : dir === -1 ? "↓" : ""}</span></button></th>`;
    }).join("");
    const empty = !ctx.connected() ? "Connect to a database to see its sessions." : loading && !rows.length ? "Loading sessions…" : "No sessions match.";
    const body = list.map((row) => `<tr class="admin-row${row.pid === selectedPid ? " selected" : ""}" data-pid="${row.pid}">${columns.map(([key]) => cell(row, key)).join("")}</tr>`).join("")
      || `<tr><td class="admin-empty" colspan="${columns.length}">${empty}</td></tr>`;
    table.innerHTML = `<thead><tr>${header}</tr></thead><tbody>${body}</tbody>`;
    renderDetail();
  }

  function renderDetail(): void {
    const row = rows.find((item) => item.pid === selectedPid);
    detail.hidden = !row || !detailOpen;
    if (detail.hidden) return;
    const locked = row.is_self ? " disabled" : "";
    const tip = row.is_self ? SELF_TIP : "";
    const who = [row.usename, row.application_name, row.datname, row.client_addr].filter(Boolean).map(esc).join(" · ");
    detail.innerHTML = `
      <div class="admin-detail-head">
        <strong class="mono">PID ${row.pid}</strong>
        <span class="admin-pill ${stateTone(row.state)}">${esc(row.state ?? row.backend_type ?? "—")}</span>
        <span class="admin-meta">${who}</span>
        <span class="admin-spacer"></span>
        <button type="button" class="tool-button" data-action="copy"${row.query ? "" : " disabled"}><span data-icon>${ctx.icon("copy")}</span>Copy</button>
        <button type="button" class="tool-button" data-action="open-sql"${row.query ? "" : " disabled"}><span data-icon>${ctx.icon("play")}</span>Open in SQL editor</button>
        <span class="admin-tip" title="${tip}"><button type="button" class="tool-button" data-action="cancel"${locked}>Cancel query</button></span>
        <span class="admin-tip" title="${tip}"><button type="button" class="danger-button" data-action="terminate"${locked}>Terminate session</button></span>
        <button type="button" class="icon-button" data-action="close-detail" aria-label="Close details" title="Close (Enter reopens)"><span data-icon>${ctx.icon("x")}</span></button>
      </div>
      <pre class="admin-query">${esc(row.query || "No query text.")}</pre>
      <dl class="admin-effects">
        <dt>PostgreSQL</dt><dd>${CANCEL_EFFECT}</dd>
        <dt></dt><dd>${TERMINATE_EFFECT}</dd>
        <dt>Permission</dt><dd>${SIGNAL_RULES}${row.can_signal ? "" : ' <span class="admin-warn">Your role probably cannot signal this session; the server will say why.</span>'}</dd>
      </dl>
      ${actionError ? `<p class="admin-error" role="alert">${esc(actionError)}</p>` : ""}`;
  }

  function select(pid: number, open: boolean): void {
    if (pid !== selectedPid) actionError = "";
    selectedPid = pid;
    if (open) detailOpen = true;
    renderTable();
    table.querySelector("tr.selected")?.scrollIntoView({ block: "nearest" });
  }

  async function load(): Promise<void> {
    if (!ctx.connected()) {
      rows = [];
      loadError = "";
      renderTable();
      return;
    }
    const id = ++seq;
    loading = true;
    refreshButton.classList.add("loading");
    try {
      const data = await ctx.api<ProcessRow[]>("/api/admin/processes", { includeIdle, includeSystem });
      if (id !== seq) return;
      rows = data;
      loadError = "";
    } catch (error) {
      if (id !== seq) return;
      loadError = errorText(error);
    } finally {
      if (id === seq) {
        loading = false;
        refreshButton.classList.remove("loading");
      }
    }
    renderTable();
  }

  function schedule(): void {
    clearInterval(timer);
    timer = intervalMs > 0 ? setInterval(() => { if (!loading) void load(); }, intervalMs) : undefined;
  }

  async function signal(kind: "cancel" | "terminate"): Promise<void> {
    const row = rows.find((item) => item.pid === selectedPid);
    if (!row || row.is_self) return;
    const cancel = kind === "cancel";
    const confirmed = await ctx.confirm({
      title: cancel ? `Cancel the query on PID ${row.pid}?` : `Terminate session PID ${row.pid}?`,
      message: `${cancel ? CANCEL_EFFECT : TERMINATE_EFFECT}\n\nPID ${row.pid} · ${row.usename ?? "unknown user"}${row.application_name ? ` · ${row.application_name}` : ""}\n${oneLine(row.query, 240) || "(no query text)"}`,
      confirmLabel: cancel ? "Cancel query" : "Terminate session",
      danger: !cancel
    });
    if (!confirmed) return;
    try {
      const result = await ctx.api<{ signalled: boolean }>(`/api/admin/${kind}-backend`, { pid: row.pid });
      actionError = "";
      ctx.toast(result.signalled
        ? `${cancel ? "Cancel" : "Terminate"} signal sent to PID ${row.pid}.`
        : `PID ${row.pid} was not signalled; the session may have already ended.`, result.signalled ? "ok" : "error");
    } catch (error) {
      actionError = errorText(error);
      ctx.toast(actionError, "error");
    }
    await load();
  }

  root.addEventListener("click", (event) => {
    const target = event.target as HTMLElement;
    const sortKey = target.closest<HTMLElement>("[data-sort]")?.dataset.sort as ProcessColumn | undefined;
    if (sortKey) {
      sort = sort?.key !== sortKey ? { key: sortKey, dir: 1 } : sort.dir === 1 ? { key: sortKey, dir: -1 } : null;
      renderTable();
      return;
    }
    const row = rows.find((item) => item.pid === selectedPid);
    const action = target.closest<HTMLElement>("[data-action]")?.dataset.action;
    if (action === "refresh") void load();
    else if (action === "copy" && row?.query) navigator.clipboard.writeText(row.query).then(() => ctx.toast("Query copied."), (error) => ctx.toast(errorText(error), "error"));
    else if (action === "open-sql" && row?.query) ctx.openSql(row.query, `PID ${row.pid}`);
    else if (action === "cancel" || action === "terminate") void signal(action);
    else if (action === "close-detail") {
      detailOpen = false;
      renderDetail();
      scroller.focus();
    } else {
      const tr = target.closest<HTMLElement>("tr[data-pid]");
      if (tr) select(Number(tr.dataset.pid), true);
    }
  });

  root.addEventListener("keydown", (event) => {
    if ((event.target as HTMLElement).closest("input, select, textarea, button") || event.metaKey || event.ctrlKey || event.altKey) return;
    const list = visibleRows();
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      const index = list.findIndex((row) => row.pid === selectedPid);
      const next = list[index < 0 ? 0 : Math.max(0, Math.min(list.length - 1, index + (event.key === "ArrowDown" ? 1 : -1)))];
      if (next) select(next.pid, false);
    } else if (event.key === "Enter" && selectedPid !== null) {
      detailOpen = true;
      renderDetail();
    } else if ((event.key === "Delete" || event.key === "Backspace") && selectedPid !== null) {
      void signal("cancel");
    } else {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
  });

  root.addEventListener("input", (event) => {
    const target = event.target as HTMLInputElement;
    if (target.dataset.ref === "search") {
      filter = target.value;
      renderTable();
    }
  });

  root.addEventListener("change", (event) => {
    const target = event.target as HTMLInputElement;
    if (target.dataset.ref === "idle") includeIdle = target.checked;
    else if (target.dataset.ref === "system") includeSystem = target.checked;
    else if (target.dataset.ref === "interval") {
      intervalMs = Number(target.value);
      schedule();
      return;
    } else return;
    void load();
  });

  renderTable();
  return {
    async refresh() {
      const key = ctx.connectionKey();
      if (key !== connectionKey) {
        connectionKey = key;
        rows = [];
        selectedPid = null;
        actionError = "";
      }
      schedule();
      await load();
    },
    pause() {
      clearInterval(timer);
      timer = undefined;
    },
    destroy() {
      clearInterval(timer);
      seq++;
      root.replaceChildren();
      root.classList.remove("admin-panel", "admin-processes");
    }
  };
}

/* ---------- Roles & privileges (ADM-01) ---------- */

interface RoleInfo {
  rolname: string;
  rolsuper: boolean;
  rolinherit: boolean;
  rolcreaterole: boolean;
  rolcreatedb: boolean;
  rolcanlogin: boolean;
  rolreplication: boolean;
  rolbypassrls: boolean;
  rolconnlimit: number;
  rolvaliduntil: string | null;
  member_of: string[];
}

interface RolesResponse {
  current_user: string;
  is_superuser: boolean;
  can_create_role: boolean;
  roles: RoleInfo[];
}

interface PrivilegeSet {
  name: string;
  /** Explicit ACL entries for the role: what GRANT/REVOKE toggles. */
  direct: Record<string, boolean>;
  /** Includes membership, PUBLIC, ownership and superuser. */
  effective: Record<string, boolean>;
}

interface PrivilegesResponse {
  role: string;
  database: PrivilegeSet;
  schema: PrivilegeSet;
  tables: Array<PrivilegeSet & { kind: string }>;
}

type CellTarget = Omit<PrivilegeChange, "grant">;

const KIND_LABELS: Record<string, string> = { r: "table", p: "partitioned", v: "view", m: "materialized view", f: "foreign table" };

function attributesOf(role: RoleInfo): RoleAttributes {
  return {
    login: role.rolcanlogin, superuser: role.rolsuper, createdb: role.rolcreatedb, createrole: role.rolcreaterole,
    inherit: role.rolinherit, replication: role.rolreplication, bypassrls: role.rolbypassrls,
    connectionLimit: role.rolconnlimit, validUntil: role.rolvaliduntil
  };
}

function toLocalInput(iso: string | null): string {
  const date = iso ? new Date(iso) : null;
  if (!date || Number.isNaN(date.getTime())) return "";
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

function readAttribute(input: HTMLInputElement, attributes: RoleAttributes, key: string): RoleAttributes {
  if (key === "connectionLimit") return { ...attributes, connectionLimit: input.value === "" ? -1 : Number(input.value) };
  if (key === "validUntil") {
    const date = new Date(input.value);
    return { ...attributes, validUntil: input.value && !Number.isNaN(date.getTime()) ? date.toISOString() : null };
  }
  return { ...attributes, [key]: input.checked };
}

function roleBadges(role: RoleInfo): string {
  const badges: Array<[boolean, string, string]> = [
    [role.rolsuper, "Superuser", "super"], [role.rolcanlogin, "Login", "login"], [role.rolcreatedb, "CreateDB", ""], [role.rolcreaterole, "CreateRole", ""]
  ];
  return badges.filter(([on]) => on).map(([, label, tone]) => `<span class="admin-badge ${tone}">${label}</span>`).join("");
}

const blankNewRole = () => ({ name: "", password: "", attributes: { ...ROLE_DEFAULTS, login: true } });

export function createRolesPanel(root: HTMLElement, ctx: FeatureContext): FeaturePanel {
  let data: RolesResponse | null = null;
  let loadError = "";
  let filter = "";
  let selected: string | null = null;
  let creating = false;
  let newRole = blankNewRole();
  let draft: RoleAttributes | null = null;
  let password = "";
  let schema: string | null = null;
  let privileges: PrivilegesResponse | null = null;
  let privilegeError = "";
  let privilegeLoading = false;
  let serverError = "";
  let busy = false;
  let rolesSeq = 0;
  let privilegeSeq = 0;
  let connectionKey: string | null = null;
  const pending = new Map<string, PrivilegeChange>();

  root.classList.add("admin-panel", "admin-roles");
  root.innerHTML = `
    <header class="admin-head">
      <div class="admin-title"><h2>Roles</h2><span class="admin-meta" data-ref="whoami"></span></div>
      <div class="admin-tools"><button type="button" class="tool-button" data-action="refresh"><span data-icon>${ctx.icon("refresh")}</span>Refresh</button></div>
      <p class="admin-notice" data-ref="notice" hidden></p>
    </header>
    <div class="admin-roles-body">
      <aside class="admin-role-list" aria-label="Roles">
        <div class="admin-list-tools">
          <div class="search-wrap inline"><span data-icon>${ctx.icon("search")}</span><input type="search" data-ref="search" placeholder="Filter roles" aria-label="Filter roles"></div>
          <button type="button" class="tool-button" data-action="new-role"><span data-icon>${ctx.icon("plus")}</span>New role</button>
        </div>
        <ul class="admin-role-items" data-ref="list"></ul>
      </aside>
      <section class="admin-role-detail" data-ref="detail"></section>
    </div>`;
  const ref = (name: string) => root.querySelector<HTMLElement>(`[data-ref="${name}"]`);
  const [whoami, notice, list, detail] = ["whoami", "notice", "list", "detail"].map(ref);
  const refreshButton = root.querySelector<HTMLElement>('[data-action="refresh"]');

  const currentRole = (): RoleInfo | undefined => (creating ? undefined : data?.roles.find((role) => role.rolname === selected));

  function attributeChangeCount(): number {
    const role = currentRole();
    if (!role || !draft) return 0;
    const before = attributesOf(role);
    return (Object.keys(before) as Array<keyof RoleAttributes>).filter((key) => before[key] !== draft[key]).length + (password ? 1 : 0);
  }
  const pendingCount = () => (creating ? Number(Boolean(newRole.name || newRole.password)) : attributeChangeCount() + pending.size);

  function resetEdits(): void {
    pending.clear();
    const role = currentRole();
    draft = role ? attributesOf(role) : null;
    password = "";
    serverError = "";
  }

  /* privilege cells */

  function cellTarget(scope: PrivilegeScope, index: number, privilege: string): { target: CellTarget; set: PrivilegeSet } {
    if (scope === "DATABASE") return { target: { scope, name: privileges.database.name, privilege }, set: privileges.database };
    if (scope === "SCHEMA") return { target: { scope, name: privileges.schema.name, privilege }, set: privileges.schema };
    const set = privileges.tables[index];
    return { target: { scope, schema: privileges.schema.name, name: set.name, privilege }, set };
  }
  const keyOf = (target: CellTarget) => [target.scope, target.schema ?? "", target.name, target.privilege].join("\0");

  function cellState(scope: PrivilegeScope, index: number, privilege: string) {
    const { target, set } = cellTarget(scope, index, privilege);
    const current = Boolean(set.direct[privilege]);
    const value = pending.get(keyOf(target))?.grant ?? current;
    return { value, current, changed: value !== current, inherited: !current && Boolean(set.effective[privilege]) };
  }

  function setCell(scope: PrivilegeScope, index: number, privilege: string, value: boolean): void {
    const { target } = cellTarget(scope, index, privilege);
    if (value === cellState(scope, index, privilege).current) pending.delete(keyOf(target));
    else pending.set(keyOf(target), { ...target, grant: value });
  }

  /** Turns every cell on unless all already are, in which case turns them off. */
  function toggleCells(cells: Array<[PrivilegeScope, number, string]>): void {
    const next = !cells.every(([scope, index, privilege]) => cellState(scope, index, privilege).value);
    for (const [scope, index, privilege] of cells) setCell(scope, index, privilege, next);
  }

  function prunePending(): void {
    for (const [key, change] of pending) {
      const set = change.scope === "DATABASE" ? privileges.database
        : change.schema === undefined ? (change.name === privileges.schema.name ? privileges.schema : null)
          : change.schema === privileges.schema.name ? privileges.tables.find((table) => table.name === change.name) : null;
      if (set && Boolean(set.direct[change.privilege]) === change.grant) pending.delete(key);
    }
  }

  function checkbox(scope: PrivilegeScope, index: number, privilege: string, label: string): { html: string; classes: string; title: string } {
    const state = cellState(scope, index, privilege);
    const title = state.changed ? `Will ${state.value ? "GRANT" : "REVOKE"} ${privilege}`
      : state.inherited ? `${privilege} is held through membership, PUBLIC, ownership or superuser, not a direct grant` : "";
    return {
      html: `<input type="checkbox" data-scope="${scope}" data-index="${index}" data-priv="${privilege}" aria-label="${esc(label)}"${state.value ? " checked" : ""}>`,
      classes: `${state.changed ? " pending" : ""}${state.inherited ? " inherited" : ""}`,
      title: esc(title)
    };
  }

  function scopeStrip(scope: "DATABASE" | "SCHEMA", label: string, set: PrivilegeSet, names: readonly string[]): string {
    const boxes = names.map((privilege) => {
      const box = checkbox(scope, 0, privilege, `${privilege} on ${label} ${set.name}`);
      return `<label class="admin-check admin-cellbox${box.classes}" title="${box.title}">${box.html}${privilege}</label>`;
    }).join("");
    return `<div class="admin-scope"><span class="admin-scope-label">${label} <b>${esc(set.name)}</b></span>${boxes}</div>`;
  }

  function matrixHtml(): string {
    if (!privileges.tables.length) return `<p class="admin-none">No tables or views in ${esc(privileges.schema.name)}.</p>`;
    const header = TABLE_PRIVILEGES.map((privilege) => `<th class="admin-priv"><label class="admin-check" title="Toggle ${privilege} on every table"><input type="checkbox" data-col="${privilege}">${privilege}</label></th>`).join("");
    const body = privileges.tables.map((table, index) => {
      const cells = TABLE_PRIVILEGES.map((privilege) => {
        const box = checkbox("TABLE", index, privilege, `${privilege} on ${table.name}`);
        return `<td class="admin-cell${box.classes}" title="${box.title}">${box.html}</td>`;
      }).join("");
      return `<tr class="admin-row" data-table="${index}"><td class="admin-table-name" title="Click to toggle every privilege on ${esc(table.name)}"><span>${esc(table.name)}</span><span class="admin-kind">${KIND_LABELS[table.kind] ?? esc(table.kind)}</span></td>${cells}</tr>`;
    }).join("");
    return `<div class="admin-matrix"><table class="admin-table"><thead><tr><th>Table</th>${header}</tr></thead><tbody>${body}</tbody></table></div>`;
  }

  function renderPrivileges(): void {
    const section = detail.querySelector<HTMLElement>('[data-ref="privileges"]');
    if (!section) return;
    const active = document.activeElement instanceof HTMLElement && section.contains(document.activeElement) ? document.activeElement : null;
    const focus = active?.dataset.priv ? `[data-scope="${active.dataset.scope}"][data-index="${active.dataset.index}"][data-priv="${active.dataset.priv}"]`
      : active?.dataset.col ? `[data-col="${active.dataset.col}"]` : active?.dataset.ref === "schema" ? '[data-ref="schema"]' : null;
    const schemas = ctx.schemas();
    const options = schemas.map((name) => `<option value="${esc(name)}"${name === schema ? " selected" : ""}>${esc(name)}</option>`).join("");
    const body = privilegeError ? `<p class="admin-error">${esc(privilegeError)}</p>`
      : !privileges ? `<p class="admin-none">${!schemas.length ? "No schemas in this database." : privilegeLoading ? "Loading privileges…" : ""}</p>`
        : scopeStrip("DATABASE", "Database", privileges.database, DATABASE_PRIVILEGES) + scopeStrip("SCHEMA", "Schema", privileges.schema, SCHEMA_PRIVILEGES) + matrixHtml();
    section.innerHTML = `
      <div class="admin-section-head">
        <h4>Privileges</h4>
        <label class="admin-inline-field">Schema<select data-ref="schema"${schemas.length ? "" : " disabled"}>${options}</select></label>
        <span class="admin-legend"><i class="admin-swatch pending"></i>Pending <i class="admin-swatch inherited"></i>Held indirectly</span>
      </div>${body}`;
    section.classList.toggle("is-loading", privilegeLoading);
    section.querySelectorAll<HTMLInputElement>("input[data-col]").forEach((input) => {
      const values = privileges.tables.map((_, index) => cellState("TABLE", index, input.dataset.col).value);
      input.checked = values.every(Boolean);
      input.indeterminate = !input.checked && values.some(Boolean);
    });
    if (focus) section.querySelector<HTMLElement>(focus)?.focus();
  }

  /* layout */

  function attributeFields(after: RoleAttributes, before: RoleAttributes, field: "attr" | "new"): string {
    const flags = ROLE_FLAGS.map(([key, , label]) => `<label class="admin-check${after[key] !== before[key] ? " pending" : ""}"><input type="checkbox" data-${field}="${key}"${after[key] ? " checked" : ""}>${label}</label>`).join("");
    return `<div class="admin-flags">${flags}</div>
      <label class="admin-field${after.connectionLimit !== before.connectionLimit ? " pending" : ""}">Connection limit<input type="number" min="-1" step="1" data-${field}="connectionLimit" value="${after.connectionLimit}"><small>-1 = unlimited</small></label>
      <label class="admin-field${after.validUntil !== before.validUntil ? " pending" : ""}">Valid until<input type="datetime-local" data-${field}="validUntil" value="${toLocalInput(after.validUntil)}"><small>Empty = never expires</small></label>`;
  }

  function renderFooter(): void {
    const footer = detail.querySelector<HTMLElement>('[data-ref="footer"]');
    if (!footer) return;
    const error = serverError ? `<p class="admin-error" role="alert">${esc(serverError)}</p>` : "";
    if (creating) {
      footer.innerHTML = `${error}<span class="admin-spacer"></span>
        <button type="button" class="tool-button" data-action="cancel-new">Cancel</button>
        <button type="button" class="primary-button" data-action="create-role"${newRole.name.trim() && !busy ? "" : " disabled"}>Review &amp; create</button>`;
      return;
    }
    const count = pendingCount();
    footer.classList.toggle("has-pending", count > 0);
    footer.innerHTML = `${error}
      <span class="admin-pending-count">${count ? `${plural(count, "pending change")}` : "No pending changes"}</span>
      <span class="admin-spacer"></span>
      <button type="button" class="tool-button" data-action="discard"${count && !busy ? "" : " disabled"}>Discard</button>
      <button type="button" class="primary-button" data-action="apply"${count && !busy ? "" : " disabled"}>Review &amp; apply</button>`;
  }

  function renderDetail(): void {
    if (creating) {
      detail.innerHTML = `
        <div class="admin-detail-scroll">
          <div class="admin-role-head"><h3>New role</h3></div>
          <section class="admin-section">
            <div class="admin-attr-grid">
              <label class="admin-field">Name<input type="text" data-new="name" value="${esc(newRole.name)}" autocomplete="off" spellcheck="false" placeholder="report_reader"></label>
              <label class="admin-field">Password<input type="password" data-new="password" value="${esc(newRole.password)}" autocomplete="new-password" placeholder="Optional"></label>
              ${attributeFields(newRole.attributes, newRole.attributes, "new")}
            </div>
          </section>
        </div>
        <footer class="admin-footer" data-ref="footer"></footer>`;
      renderFooter();
      return;
    }
    const role = currentRole();
    if (!role || !draft) {
      detail.innerHTML = `<p class="admin-placeholder">${data ? "Select a role to review its attributes and privileges." : ""}</p>`;
      return;
    }
    const isYou = role.rolname === data.current_user;
    const memberships = role.member_of.map((name) => `<span class="admin-chip">${esc(name)}</span>`).join("") || '<span class="admin-none">No memberships</span>';
    detail.innerHTML = `
      <div class="admin-detail-scroll">
        <div class="admin-role-head">
          <h3>${esc(role.rolname)}</h3>${isYou ? '<span class="admin-tag">you</span>' : ""}<span class="admin-badges">${roleBadges(role)}</span>
          <span class="admin-spacer"></span>
          <span class="admin-tip" title="${isYou ? "You can't drop the role you are connected as." : ""}"><button type="button" class="tool-button admin-danger-text" data-action="drop-role"${isYou ? " disabled" : ""}><span data-icon>${ctx.icon("trash")}</span>Drop role</button></span>
        </div>
        <section class="admin-section">
          <h4>Attributes</h4>
          <div class="admin-attr-grid">
            ${attributeFields(draft, attributesOf(role), "attr")}
            <label class="admin-field${password ? " pending" : ""}">New password<input type="password" data-attr="password" value="${esc(password)}" autocomplete="new-password" placeholder="Unchanged"></label>
          </div>
          <div class="admin-chips"><span class="admin-chip-label">Member of</span>${memberships}</div>
        </section>
        <section class="admin-section" data-ref="privileges"></section>
      </div>
      <footer class="admin-footer" data-ref="footer"></footer>`;
    renderPrivileges();
    renderFooter();
  }

  function renderList(): void {
    const needle = filter.trim().toLowerCase();
    const roles = (data?.roles ?? []).filter((role) => role.rolname.toLowerCase().includes(needle));
    const empty = !ctx.connected() ? "Not connected." : loadError ? esc(loadError) : data ? "No roles match." : "Loading roles…";
    list.innerHTML = roles.map((role) => `
      <li><button type="button" class="admin-role-item${role.rolname === selected && !creating ? " selected" : ""}" data-role="${esc(role.rolname)}">
        <span class="admin-role-name">${esc(role.rolname)}${role.rolname === data.current_user ? ' <span class="admin-tag">you</span>' : ""}</span>
        <span class="admin-badges">${roleBadges(role)}</span>
      </button></li>`).join("") || `<li class="admin-empty">${empty}</li>`;
  }

  function render(): void {
    whoami.innerHTML = data ? `Connected as <b>${esc(data.current_user)}</b> · ${data.is_superuser ? "superuser" : data.can_create_role ? "CREATEROLE" : "no role-management privileges"}` : "";
    notice.hidden = !data || data.can_create_role;
    notice.textContent = notice.hidden ? "" : `${data.current_user} has neither SUPERUSER nor CREATEROLE, so creating, altering or dropping roles will likely fail. Grants still work on objects you own or hold WITH GRANT OPTION. If the server rejects a change, your edits and its message stay here.`;
    renderList();
    renderDetail();
  }

  /* data */

  async function loadRoles(): Promise<void> {
    if (!ctx.connected()) {
      data = null;
      render();
      return;
    }
    const id = ++rolesSeq;
    refreshButton.classList.add("loading");
    try {
      const result = await ctx.api<RolesResponse>("/api/admin/roles", {});
      if (id !== rolesSeq) return;
      data = result;
      loadError = "";
      const role = currentRole();
      if (!role && !creating) {
        selected = null;
        resetEdits();
      } else if (role && !draft) draft = attributesOf(role);
    } catch (error) {
      if (id !== rolesSeq) return;
      loadError = errorText(error);
    } finally {
      if (id === rolesSeq) refreshButton.classList.remove("loading");
    }
    render();
  }

  async function loadPrivileges(): Promise<void> {
    const id = ++privilegeSeq;
    privilegeError = "";
    if (privileges && (privileges.role !== selected || privileges.schema.name !== schema)) privileges = null;
    if (!currentRole() || !schema || !ctx.connected()) {
      privilegeLoading = false;
      renderPrivileges();
      return;
    }
    privilegeLoading = true;
    renderPrivileges();
    try {
      const result = await ctx.api<PrivilegesResponse>("/api/admin/privileges", { role: selected, schema });
      if (id !== privilegeSeq) return;
      privileges = result;
      prunePending();
    } catch (error) {
      if (id !== privilegeSeq) return;
      privilegeError = errorText(error);
    }
    privilegeLoading = false;
    renderPrivileges();
    renderFooter();
  }

  async function reload(): Promise<void> {
    const schemas = ctx.schemas();
    const preferred = ctx.selectedSchema();
    if (!schema || !schemas.includes(schema)) schema = preferred && schemas.includes(preferred) ? preferred : schemas[0] ?? null;
    await loadRoles();
    await loadPrivileges();
  }

  /* actions */

  async function switchTo(name: string | null, toCreate: boolean): Promise<void> {
    const count = pendingCount();
    if (count && !(await ctx.confirm({
      title: "Discard pending changes?",
      message: `${plural(count, "unapplied change")}${creating ? " in the new role form" : ` for ${selected}`} will be lost.`,
      confirmLabel: "Discard changes",
      danger: true
    }))) return;
    creating = toCreate;
    selected = name;
    newRole = blankNewRole();
    resetEdits();
    render();
    await loadPrivileges();
  }

  async function submit(request: ApplySqlRequest, onApplied: () => void): Promise<void> {
    busy = true;
    renderFooter();
    try {
      // false = the user cancelled the review; keep every edit as it is.
      if (!(await ctx.applySql(request))) return;
      onApplied();
      ctx.toast(`${request.title}: done.`);
      await loadRoles();
      await loadPrivileges();
    } catch (error) {
      serverError = errorText(error);
    } finally {
      busy = false;
      renderFooter();
    }
  }

  async function applyChanges(): Promise<void> {
    const role = currentRole();
    if (!role || !draft || busy) return;
    const changes = [...pending.values()];
    let statements: string[];
    try {
      statements = [alterRoleSql(role.rolname, attributesOf(role), draft, password), ...privilegeStatements(role.rolname, changes)].filter(Boolean);
    } catch (error) {
      serverError = errorText(error);
      renderFooter();
      return;
    }
    const targets = [...new Set(changes.map((change) => (change.scope === "TABLE" ? `${change.schema}.${change.name}` : `${change.scope.toLowerCase()} ${change.name}`)))];
    if (attributeChangeCount()) targets.unshift("attributes");
    const subtitle = `Role ${role.rolname} · ${targets.slice(0, 4).join(", ")}${targets.length > 4 ? ` +${targets.length - 4} more` : ""}`;
    await submit({ title: "Apply role changes", subtitle, statements }, () => {
      pending.clear();
      draft = null;
      password = "";
      serverError = "";
    });
  }

  async function createRole(): Promise<void> {
    const name = newRole.name.trim();
    let statement: string;
    try {
      statement = createRoleSql(name, newRole.attributes, newRole.password);
    } catch (error) {
      serverError = errorText(error);
      renderFooter();
      return;
    }
    await submit({ title: "Create role", subtitle: name, statements: [statement] }, () => {
      creating = false;
      selected = name;
      newRole = blankNewRole();
      resetEdits();
    });
  }

  async function dropRole(): Promise<void> {
    const role = currentRole();
    if (!role || role.rolname === data.current_user) return;
    const confirmed = await ctx.confirm({
      title: `Drop role ${role.rolname}?`,
      message: `DROP ROLE permanently removes ${role.rolname}${pendingCount() ? " and discards its pending changes" : ""}. PostgreSQL refuses while the role still owns objects or holds privileges anywhere in the cluster; the server message will name them.`,
      confirmLabel: "Review DROP ROLE",
      danger: true
    });
    if (!confirmed) return;
    await submit({ title: "Drop role", subtitle: role.rolname, statements: [dropRoleSql(role.rolname)], destructive: true }, () => {
      selected = null;
      resetEdits();
    });
  }

  root.addEventListener("click", (event) => {
    const target = event.target as HTMLElement;
    const roleName = target.closest<HTMLElement>("[data-role]")?.dataset.role;
    if (roleName !== undefined) {
      if (roleName !== selected || creating) void switchTo(roleName, false);
      return;
    }
    const action = target.closest<HTMLElement>("[data-action]")?.dataset.action;
    if (action === "refresh") void reload();
    else if (action === "new-role") void switchTo(null, true);
    else if (action === "cancel-new") void switchTo(null, false);
    else if (action === "create-role") void createRole();
    else if (action === "drop-role") void dropRole();
    else if (action === "apply") void applyChanges();
    else if (action === "discard") {
      resetEdits();
      renderDetail();
    } else if (target.tagName !== "INPUT") {
      const cellInput = target.closest("td.admin-cell")?.querySelector<HTMLInputElement>("input");
      const row = target.closest<HTMLElement>("td.admin-table-name")?.parentElement;
      if (cellInput) cellInput.click();
      else if (row?.dataset.table) {
        toggleCells(TABLE_PRIVILEGES.map((privilege): [PrivilegeScope, number, string] => ["TABLE", Number(row.dataset.table), privilege]));
        renderPrivileges();
        renderFooter();
      }
    }
  });

  root.addEventListener("input", (event) => {
    const input = event.target as HTMLInputElement;
    const { ref: name, attr, priv, col, scope } = input.dataset;
    if (name === "search") {
      filter = input.value;
      renderList();
    } else if (name === "schema") {
      schema = input.value;
      void loadPrivileges();
    } else if (attr && draft) {
      if (attr === "password") password = input.value;
      else draft = readAttribute(input, draft, attr);
      const before = attributesOf(currentRole());
      input.closest("label")?.classList.toggle("pending", attr === "password" ? Boolean(password) : draft[attr] !== before[attr]);
      renderFooter();
    } else if (input.dataset.new) {
      const key = input.dataset.new;
      newRole = key === "name" || key === "password" ? { ...newRole, [key]: input.value } : { ...newRole, attributes: readAttribute(input, newRole.attributes, key) };
      renderFooter();
    } else if (priv && scope && privileges) {
      setCell(scope as PrivilegeScope, Number(input.dataset.index), priv, input.checked);
      renderPrivileges();
      renderFooter();
    } else if (col && privileges) {
      toggleCells(privileges.tables.map((_, index): [PrivilegeScope, number, string] => ["TABLE", index, col]));
      renderPrivileges();
      renderFooter();
    }
  });

  render();
  return {
    async refresh() {
      const key = ctx.connectionKey();
      if (key !== connectionKey) {
        connectionKey = key;
        data = null;
        selected = null;
        creating = false;
        privileges = null;
        schema = null;
        resetEdits();
      }
      await reload();
    },
    destroy() {
      rolesSeq++;
      privilegeSeq++;
      root.replaceChildren();
      root.classList.remove("admin-panel", "admin-roles");
    }
  };
}
