import type { FeatureContext, FeaturePanel } from "../feature-context";
import { NONE, errorText, esc, plural } from "./shared";

export function formatDuration(seconds: number | null): string {
  if (seconds == null || !Number.isFinite(seconds)) return "";
  const total = Math.max(0, Math.floor(seconds));
  const pad = (value: number) => String(value).padStart(2, "0");
  if (total < 60) return `${total}s`;
  if (total < 3600) return `${Math.floor(total / 60)}m ${pad(total % 60)}s`;
  if (total < 86400) return `${Math.floor(total / 3600)}h ${pad(Math.floor(total / 60) % 60)}m`;
  return `${Math.floor(total / 86400)}d ${Math.floor(total / 3600) % 24}h`;
}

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
