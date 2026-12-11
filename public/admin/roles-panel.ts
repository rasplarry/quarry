import type { ApplySqlRequest, FeatureContext, FeaturePanel } from "../feature-context";
import {
  COLUMN_PRIVILEGES, DATABASE_PRIVILEGES, FUNCTION_PRIVILEGES, PG16, ROLE_DEFAULTS, ROLE_FLAGS, SCHEMA_PRIVILEGES, SCOPE_PRIVILEGES,
  SEQUENCE_PRIVILEGES, alterRoleSql, createRoleSql, dropRoleSql, membershipStatements, privilegeStatements, renameRoleSql,
  scramSha256Verifier, tablePrivileges,
  type Membership, type PrivilegeChange, type PrivilegeScope, type RoleAttributes
} from "./role-sql";
import { errorText, esc, plural } from "./shared";

/* ---------- Roles & privileges (ADM-01) ---------- */

interface MembershipInfo extends Membership {
  role: string;
}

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
  memberships: MembershipInfo[];
}

interface RolesResponse {
  current_user: string;
  is_superuser: boolean;
  can_create_role: boolean;
  server_version_num: number;
  /** Every role including predefined pg_* roles. */
  role_names: string[];
  roles: RoleInfo[];
}

interface PrivilegeSet {
  name: string;
  /** Explicit ACL entries for the role: what GRANT/REVOKE toggles. */
  direct: Record<string, boolean>;
  /** Includes membership, PUBLIC, ownership and superuser. */
  effective: Record<string, boolean>;
}

interface TableSet extends PrivilegeSet {
  kind: string;
  columns: PrivilegeSet[];
}

interface FunctionSet extends PrivilegeSet {
  args: string;
  kind: string;
}

interface PrivilegesResponse {
  role: string;
  server_version_num: number;
  database: PrivilegeSet;
  schema: PrivilegeSet;
  tables: TableSet[];
  sequences: PrivilegeSet[];
  functions: FunctionSet[];
}

type ObjectTarget = Omit<PrivilegeChange, "grant" | "privilege">;
type ListScope = "TABLE" | "SEQUENCE" | "FUNCTION";
type Cell = [PrivilegeScope, string, string];

const KIND_LABELS: Record<string, string> = { r: "table", p: "partitioned", v: "view", m: "materialized view", f: "foreign table" };
const ROUTINE_LABELS: Record<string, string> = { p: "procedure", a: "aggregate", w: "window" };
const MEMBERSHIP_OPTIONS: Array<[keyof Membership, string, string]> = [
  ["admin", "Admin", "Can grant and revoke membership in this role for other roles"],
  ["inherit", "Inherit", "Uses the role's privileges without SET ROLE"],
  ["set", "Set", "Can SET ROLE to this role"]
];

function attributesOf(role: RoleInfo): RoleAttributes {
  return {
    login: role.rolcanlogin, superuser: role.rolsuper, createdb: role.rolcreatedb, createrole: role.rolcreaterole,
    inherit: role.rolinherit, replication: role.rolreplication, bypassrls: role.rolbypassrls,
    connectionLimit: role.rolconnlimit, validUntil: role.rolvaliduntil
  };
}

const membershipsOf = (role: RoleInfo): Record<string, Membership> =>
  Object.fromEntries(role.memberships.map(({ role: group, admin, inherit, set }) => [group, { admin, inherit, set }]));
const sameMembership = (a?: Membership, b?: Membership) =>
  (a && b ? a.admin === b.admin && a.inherit === b.inherit && a.set === b.set : a === b);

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

const objectKey = (target: ObjectTarget) => [target.scope, target.schema ?? "", target.table ?? "", target.name, target.args ?? ""].join("\0");
const keyOf = (target: Omit<PrivilegeChange, "grant">) => `${objectKey(target)}\0${target.privilege}`;

function changeLabel(change: PrivilegeChange): string {
  if (change.scope === "DATABASE" || change.scope === "SCHEMA") return `${change.scope.toLowerCase()} ${change.name}`;
  if (change.scope === "COLUMN") return `${change.schema}.${change.table}(${change.name})`;
  return `${change.schema}.${change.name}${change.scope === "FUNCTION" ? `(${change.args})` : ""}`;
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
  let nameDraft = "";
  let memberDraft: Record<string, Membership> = {};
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
  const expanded = new Set<string>();
  const openGroups = new Set(["tables"]);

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
  const version = () => data?.server_version_num ?? 0;

  function membershipChangeCount(role: RoleInfo): number {
    const base = membershipsOf(role);
    return [...new Set([...Object.keys(base), ...Object.keys(memberDraft)])].filter((group) => !sameMembership(base[group], memberDraft[group])).length;
  }

  function attributeChangeCount(): number {
    const role = currentRole();
    if (!role || !draft) return 0;
    const before = attributesOf(role);
    return (Object.keys(before) as Array<keyof RoleAttributes>).filter((key) => before[key] !== draft[key]).length
      + (password ? 1 : 0) + (nameDraft.trim() !== role.rolname ? 1 : 0);
  }
  const pendingCount = () => {
    if (creating) return Number(Boolean(newRole.name || newRole.password));
    const role = currentRole();
    return role ? attributeChangeCount() + membershipChangeCount(role) + pending.size : 0;
  };

  function resetEdits(): void {
    pending.clear();
    const role = currentRole();
    draft = role ? attributesOf(role) : null;
    nameDraft = role?.rolname ?? "";
    memberDraft = role ? membershipsOf(role) : {};
    password = "";
    serverError = "";
  }

  /* privilege cells: scope + index ("3" for list rows, "3.5" for column 5 of table 3) */

  function entryOf(scope: PrivilegeScope, index: string): { set: PrivilegeSet; target: ObjectTarget } | null {
    const schemaName = privileges.schema.name;
    if (scope === "DATABASE") return { set: privileges.database, target: { scope, name: privileges.database.name } };
    if (scope === "SCHEMA") return { set: privileges.schema, target: { scope, name: schemaName } };
    if (scope === "COLUMN") {
      const [t, c] = index.split(".").map(Number);
      const table = privileges.tables[t];
      const set = table?.columns[c];
      return set ? { set, target: { scope, schema: schemaName, table: table.name, name: set.name } } : null;
    }
    if (scope === "FUNCTION") {
      const set = privileges.functions[Number(index)];
      return set ? { set, target: { scope, schema: schemaName, name: set.name, args: set.args, routine: set.kind === "p" ? "PROCEDURE" : "FUNCTION" } } : null;
    }
    const set = (scope === "TABLE" ? privileges.tables : privileges.sequences)[Number(index)];
    return set ? { set, target: { scope, schema: schemaName, name: set.name } } : null;
  }

  function* entries(): Generator<[PrivilegeScope, string]> {
    yield ["DATABASE", "0"];
    yield ["SCHEMA", "0"];
    for (const [t, table] of privileges.tables.entries()) {
      yield ["TABLE", String(t)];
      for (const c of table.columns.keys()) yield ["COLUMN", `${t}.${c}`];
    }
    for (const index of privileges.sequences.keys()) yield ["SEQUENCE", String(index)];
    for (const index of privileges.functions.keys()) yield ["FUNCTION", String(index)];
  }

  const scopeNames = (scope: PrivilegeScope): readonly string[] =>
    (scope === "TABLE" ? tablePrivileges(privileges.server_version_num) : SCOPE_PRIVILEGES[scope]);
  const listOf = (scope: ListScope): PrivilegeSet[] => (scope === "TABLE" ? privileges.tables : scope === "SEQUENCE" ? privileges.sequences : privileges.functions);

  function cellState(scope: PrivilegeScope, index: string, privilege: string) {
    const { target, set } = entryOf(scope, index);
    const current = Boolean(set.direct[privilege]);
    const value = pending.get(keyOf({ ...target, privilege }))?.grant ?? current;
    return { value, current, changed: value !== current, inherited: !current && Boolean(set.effective[privilege]) };
  }

  function setCell(scope: PrivilegeScope, index: string, privilege: string, value: boolean): void {
    const { target } = entryOf(scope, index);
    const key = keyOf({ ...target, privilege });
    if (value === cellState(scope, index, privilege).current) pending.delete(key);
    else pending.set(key, { ...target, privilege, grant: value });
  }

  /** Turns every cell on unless all already are, in which case turns them off. */
  function toggleCells(cells: Cell[]): void {
    const next = !cells.every(([scope, index, privilege]) => cellState(scope, index, privilege).value);
    for (const [scope, index, privilege] of cells) setCell(scope, index, privilege, next);
  }

  /** Drops pending changes the reloaded ACLs already satisfy. Changes for other schemas stay. */
  function prunePending(): void {
    const sets = new Map<string, PrivilegeSet>();
    for (const [scope, index] of entries()) {
      const entry = entryOf(scope, index);
      sets.set(objectKey(entry.target), entry.set);
    }
    for (const [key, change] of pending) {
      const set = sets.get(objectKey(change));
      if (set && Boolean(set.direct[change.privilege]) === change.grant) pending.delete(key);
    }
  }

  function checkbox(scope: PrivilegeScope, index: string, privilege: string, label: string): { html: string; classes: string; title: string } {
    const state = cellState(scope, index, privilege);
    const title = state.changed ? `Will ${state.value ? "GRANT" : "REVOKE"} ${privilege}`
      : state.inherited ? `${privilege} is held through ${scope === "COLUMN" ? "a table-level grant, " : ""}membership, PUBLIC, ownership or superuser, not a direct grant` : "";
    return {
      html: `<input type="checkbox" data-scope="${scope}" data-index="${index}" data-priv="${privilege}" aria-label="${esc(label)}"${state.value ? " checked" : ""}>`,
      classes: `${state.changed ? " pending" : ""}${state.inherited ? " inherited" : ""}`,
      title: esc(title)
    };
  }

  function cellHtml(scope: PrivilegeScope, index: string, privilege: string, label: string): string {
    const box = checkbox(scope, index, privilege, label);
    return `<td class="admin-cell${box.classes}" title="${box.title}">${box.html}</td>`;
  }

  function scopeStrip(scope: "DATABASE" | "SCHEMA", label: string, set: PrivilegeSet, names: readonly string[]): string {
    const boxes = names.map((privilege) => {
      const box = checkbox(scope, "0", privilege, `${privilege} on ${label} ${set.name}`);
      return `<label class="admin-check admin-cellbox${box.classes}" title="${box.title}">${box.html}${privilege}</label>`;
    }).join("");
    return `<div class="admin-scope"><span class="admin-scope-label">${label} <b>${esc(set.name)}</b></span>${boxes}</div>`;
  }

  function columnRows(t: number, names: readonly string[]): string {
    const table = privileges.tables[t];
    if (!expanded.has(table.name)) return "";
    const rows = table.columns.map((column, c) => {
      const cells = names.map((privilege) => ((COLUMN_PRIVILEGES as readonly string[]).includes(privilege)
        ? cellHtml("COLUMN", `${t}.${c}`, privilege, `${privilege} on column ${column.name} of ${table.name}`)
        : '<td class="admin-cell-na"></td>')).join("");
      return `<tr class="admin-row admin-col-row" data-scope="COLUMN" data-index="${t}.${c}"><td class="admin-table-name" title="Click to toggle every column privilege on ${esc(column.name)}"><span>${esc(column.name)}</span></td>${cells}</tr>`;
    }).join("");
    return rows || `<tr class="admin-col-row"><td class="admin-none" colspan="${names.length + 1}">No columns.</td></tr>`;
  }

  function rowName(scope: ListScope, index: number): string {
    if (scope === "SEQUENCE") return `<span>${esc(privileges.sequences[index].name)}</span>`;
    if (scope === "FUNCTION") {
      const fn = privileges.functions[index];
      return `<span>${esc(fn.name)}</span><span class="admin-kind mono">(${esc(fn.args)})</span>${ROUTINE_LABELS[fn.kind] ? `<span class="admin-kind">${ROUTINE_LABELS[fn.kind]}</span>` : ""}`;
    }
    const table = privileges.tables[index];
    const open = expanded.has(table.name);
    const columnGrants = table.columns.filter((column) => Object.values(column.direct).some(Boolean)).length;
    return `<button type="button" class="admin-expand" data-expand="${index}" aria-expanded="${open}" aria-label="${open ? "Hide" : "Show"} column privileges of ${esc(table.name)}" title="Column privileges">${ctx.icon(open ? "chevronDown" : "chevronRight")}</button>`
      + `<span>${esc(table.name)}</span><span class="admin-kind">${KIND_LABELS[table.kind] ?? esc(table.kind)}</span>`
      + (columnGrants ? `<span class="admin-kind">· ${plural(columnGrants, "column grant")}</span>` : "");
  }

  function matrixHtml(scope: ListScope, heading: string, names: readonly string[]): string {
    const sets = listOf(scope);
    if (!sets.length) return `<p class="admin-none">None in ${esc(privileges.schema.name)}.</p>`;
    const header = names.map((privilege) => `<th class="admin-priv"><label class="admin-check" title="Toggle ${privilege} on every row"><input type="checkbox" data-all="${scope}" data-priv-all="${privilege}">${privilege}</label></th>`).join("");
    const body = sets.map((set, index) => {
      const cells = names.map((privilege) => cellHtml(scope, String(index), privilege, `${privilege} on ${set.name}`)).join("");
      return `<tr class="admin-row" data-scope="${scope}" data-index="${index}"><td class="admin-table-name" title="Click to toggle every privilege on ${esc(set.name)}">${rowName(scope, index)}</td>${cells}</tr>${scope === "TABLE" ? columnRows(index, names) : ""}`;
    }).join("");
    return `<div class="admin-matrix"><table class="admin-table"><thead><tr><th>${heading}</th>${header}</tr></thead><tbody>${body}</tbody></table></div>`;
  }

  function groupHtml(key: string, title: string, scopes: PrivilegeScope[], count: number, body: string): string {
    const waiting = [...pending.values()].filter((change) => scopes.includes(change.scope) && change.schema === privileges.schema.name).length;
    return `<details class="admin-group" data-group="${key}"${openGroups.has(key) ? " open" : ""}>
      <summary><span class="admin-group-title">${title}</span><span class="admin-meta">${count}</span>${waiting ? `<span class="admin-group-pending">${plural(waiting, "pending change")}</span>` : ""}</summary>
      ${body}</details>`;
  }

  function privilegesBody(): string {
    const tableNames = tablePrivileges(privileges.server_version_num);
    return scopeStrip("DATABASE", "Database", privileges.database, DATABASE_PRIVILEGES)
      + scopeStrip("SCHEMA", "Schema", privileges.schema, SCHEMA_PRIVILEGES)
      + groupHtml("tables", "Tables &amp; views", ["TABLE", "COLUMN"], privileges.tables.length, matrixHtml("TABLE", "Table", tableNames))
      + groupHtml("sequences", "Sequences", ["SEQUENCE"], privileges.sequences.length, matrixHtml("SEQUENCE", "Sequence", SEQUENCE_PRIVILEGES))
      + groupHtml("functions", "Functions &amp; procedures", ["FUNCTION"], privileges.functions.length,
        `<p class="admin-hint">EXECUTE is granted to PUBLIC by default, so revoking it from one role does not block it while PUBLIC keeps it.</p>${matrixHtml("FUNCTION", "Function", FUNCTION_PRIVILEGES)}`);
  }

  function focusSelector(active: HTMLElement | null): string | null {
    const attrs = active?.dataset;
    if (attrs?.priv) return `[data-scope="${attrs.scope}"][data-index="${attrs.index}"][data-priv="${attrs.priv}"]`;
    if (attrs?.all) return `[data-all="${attrs.all}"][data-priv-all="${attrs.privAll}"]`;
    if (attrs?.expand) return `[data-expand="${attrs.expand}"]`;
    return attrs?.ref === "schema" ? '[data-ref="schema"]' : null;
  }

  function renderPrivileges(): void {
    const section = detail.querySelector<HTMLElement>('[data-ref="privileges"]');
    if (!section) return;
    const active = document.activeElement instanceof HTMLElement && section.contains(document.activeElement) ? document.activeElement : null;
    const focus = focusSelector(active);
    const schemas = ctx.schemas();
    const options = schemas.map((name) => `<option value="${esc(name)}"${name === schema ? " selected" : ""}>${esc(name)}</option>`).join("");
    const body = privilegeError ? `<p class="admin-error">${esc(privilegeError)}</p>`
      : !privileges ? `<p class="admin-none">${!schemas.length ? "No schemas in this database." : privilegeLoading ? "Loading privileges…" : ""}</p>`
        : privilegesBody();
    section.innerHTML = `
      <div class="admin-section-head">
        <h4>Privileges</h4>
        <label class="admin-inline-field">Schema<select data-ref="schema"${schemas.length ? "" : " disabled"}>${options}</select></label>
        <span class="admin-legend"><i class="admin-swatch pending"></i>Pending <i class="admin-swatch inherited"></i>Held indirectly</span>
      </div>${body}`;
    section.classList.toggle("is-loading", privilegeLoading);
    section.querySelectorAll<HTMLInputElement>("input[data-all]").forEach((input) => {
      const scope = input.dataset.all as ListScope;
      const values = listOf(scope).map((_, index) => cellState(scope, String(index), input.dataset.privAll).value);
      input.checked = values.every(Boolean);
      input.indeterminate = !input.checked && values.some(Boolean);
    });
    if (focus) section.querySelector<HTMLElement>(focus)?.focus();
  }

  /* memberships */

  function renderMembers(): void {
    const section = detail.querySelector<HTMLElement>('[data-ref="members"]');
    const role = currentRole();
    if (!section || !role) return;
    const base = membershipsOf(role);
    const options = version() >= PG16 ? MEMBERSHIP_OPTIONS : MEMBERSHIP_OPTIONS.slice(0, 1);
    const groups = [...new Set([...Object.keys(base), ...Object.keys(memberDraft)])].sort();
    const rows = groups.map((group) => {
      const was = base[group];
      const next = memberDraft[group];
      const state = !next ? "removed" : !was ? "added" : "";
      const cells = options.map(([key, label, tip]) => {
        const changed = was && next && was[key] !== next[key];
        return `<td class="admin-cell${changed ? " pending" : ""}" title="${changed ? `Will set ${label.toUpperCase()} ${next[key] ? "TRUE" : "FALSE"}` : tip}"><input type="checkbox" data-member="${esc(group)}" data-opt="${key}" aria-label="${label} option on membership in ${esc(group)}"${(next ?? was)[key] ? " checked" : ""}${next ? "" : " disabled"}></td>`;
      }).join("");
      const action = next
        ? `<button type="button" class="icon-button" data-action="remove-member" data-member="${esc(group)}" aria-label="Revoke membership in ${esc(group)}" title="Revoke membership"><span data-icon>${ctx.icon("x")}</span></button>`
        : `<button type="button" class="tool-button" data-action="restore-member" data-member="${esc(group)}">Undo</button>`;
      return `<tr class="admin-row admin-member${state ? ` ${state}` : ""}"><td class="admin-table-name"><span>${esc(group)}</span>${state ? `<span class="admin-tag">${state === "added" ? "will grant" : "will revoke"}</span>` : ""}</td>${cells}<td class="admin-member-action">${action}</td></tr>`;
    }).join("");
    const candidates = (data.role_names ?? []).filter((name) => name !== role.rolname && !memberDraft[name]);
    const optionList = (names: string[]) => names.map((name) => `<option value="${esc(name)}">${esc(name)}</option>`).join("");
    const predefined = candidates.filter((name) => name.startsWith("pg_"));
    const header = options.map(([, label, tip]) => `<th class="admin-priv" title="${tip}">${label.toUpperCase()}</th>`).join("");
    section.innerHTML = `
      <div class="admin-section-head">
        <h4>Member of</h4>
        <label class="admin-inline-field">Add<select data-ref="add-member" aria-label="Grant membership in a role">
          <option value="">Grant membership in…</option>${optionList(candidates.filter((name) => !name.startsWith("pg_")))}
          ${predefined.length ? `<optgroup label="Predefined roles">${optionList(predefined)}</optgroup>` : ""}
        </select></label>
        ${version() >= PG16 ? "" : '<span class="admin-hint">Before PostgreSQL 16 inheritance follows this role\'s Inherit attribute.</span>'}
      </div>
      ${rows ? `<div class="admin-matrix admin-members"><table class="admin-table"><thead><tr><th>Role</th>${header}<th></th></tr></thead><tbody>${rows}</tbody></table></div>`
        : '<p class="admin-none">Not a member of any role.</p>'}`;
  }

  function setMembership(group: string, next: Membership | null): void {
    const { [group]: _dropped, ...rest } = memberDraft;
    memberDraft = next ? { ...rest, [group]: next } : rest;
    renderMembers();
    renderFooter();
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

  const PASSWORD_NOTE = "<small>Hashed here to a SCRAM-SHA-256 verifier; the plain text is never sent</small>";

  function renderDetail(): void {
    if (creating) {
      detail.innerHTML = `
        <div class="admin-detail-scroll">
          <div class="admin-role-head"><h3>New role</h3></div>
          <section class="admin-section">
            <div class="admin-attr-grid">
              <label class="admin-field">Name<input type="text" data-new="name" value="${esc(newRole.name)}" autocomplete="off" spellcheck="false" placeholder="report_reader"></label>
              <label class="admin-field">Password<input type="password" data-new="password" value="${esc(newRole.password)}" autocomplete="new-password" placeholder="Optional">${PASSWORD_NOTE}</label>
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
            <label class="admin-field${nameDraft.trim() !== role.rolname ? " pending" : ""}" title="${isYou ? "PostgreSQL can't rename the role this session is connected as." : ""}">Name<input type="text" data-attr="name" value="${esc(nameDraft)}" autocomplete="off" spellcheck="false"${isYou ? " disabled" : ""}><small>Renaming runs last</small></label>
            ${attributeFields(draft, attributesOf(role), "attr")}
            <label class="admin-field${password ? " pending" : ""}">New password<input type="password" data-attr="password" value="${esc(password)}" autocomplete="new-password" placeholder="Unchanged">${PASSWORD_NOTE}</label>
          </div>
        </section>
        <section class="admin-section" data-ref="members"></section>
        <section class="admin-section" data-ref="privileges"></section>
      </div>
      <footer class="admin-footer" data-ref="footer"></footer>`;
    renderMembers();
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
      } else if (role && !draft) resetEdits();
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
    if (privileges && (privileges.role !== selected || privileges.schema.name !== schema)) {
      privileges = null;
      expanded.clear();
    }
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

  /** Builds statements before the review; a build error (bad input, hashing) shows in the footer instead. */
  async function build(task: () => Promise<string[]>): Promise<string[] | null> {
    try {
      return await task();
    } catch (error) {
      serverError = errorText(error);
      renderFooter();
      return null;
    }
  }

  async function applyChanges(): Promise<void> {
    const role = currentRole();
    if (!role || !draft || busy) return;
    const changes = [...pending.values()];
    const newName = nameDraft.trim();
    const memberCount = membershipChangeCount(role);
    const statements = await build(async () => {
      if (!newName) throw new Error("Role name cannot be empty.");
      const verifier = password ? await scramSha256Verifier(password) : "";
      return [
        alterRoleSql(role.rolname, attributesOf(role), draft, verifier),
        ...privilegeStatements(role.rolname, changes),
        ...membershipStatements(role.rolname, membershipsOf(role), memberDraft, version()),
        // Last, so every earlier statement can still name the role as it is now.
        newName !== role.rolname ? renameRoleSql(role.rolname, newName) : null
      ].filter(Boolean);
    });
    if (!statements) return;
    const targets = [...new Set(changes.map(changeLabel))];
    if (memberCount) targets.unshift(plural(memberCount, "membership"));
    if (attributeChangeCount()) targets.unshift(newName !== role.rolname ? `rename to ${newName}` : "attributes");
    const subtitle = `Role ${role.rolname} · ${targets.slice(0, 4).join(", ")}${targets.length > 4 ? ` +${targets.length - 4} more` : ""}`;
    await submit({ title: "Apply role changes", subtitle, statements }, () => {
      pending.clear();
      draft = null;
      password = "";
      serverError = "";
      selected = newName;
    });
  }

  async function createRole(): Promise<void> {
    const name = newRole.name.trim();
    const statements = await build(async () => [createRoleSql(name, newRole.attributes, newRole.password ? await scramSha256Verifier(newRole.password) : "")]);
    if (!statements) return;
    await submit({ title: "Create role", subtitle: name, statements }, () => {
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

  function toggleRow(row: HTMLElement): void {
    const scope = row.dataset.scope as PrivilegeScope;
    toggleCells(scopeNames(scope).map((privilege): Cell => [scope, row.dataset.index, privilege]));
    renderPrivileges();
    renderFooter();
  }

  root.addEventListener("click", (event) => {
    const target = event.target as HTMLElement;
    const roleName = target.closest<HTMLElement>("[data-role]")?.dataset.role;
    if (roleName !== undefined) {
      if (roleName !== selected || creating) void switchTo(roleName, false);
      return;
    }
    const expand = target.closest<HTMLElement>("[data-expand]")?.dataset.expand;
    if (expand !== undefined && privileges) {
      const name = privileges.tables[Number(expand)]?.name;
      if (expanded.has(name)) expanded.delete(name);
      else expanded.add(name);
      renderPrivileges();
      return;
    }
    const actionEl = target.closest<HTMLElement>("[data-action]");
    const action = actionEl?.dataset.action;
    if (action === "refresh") void reload();
    else if (action === "new-role") void switchTo(null, true);
    else if (action === "cancel-new") void switchTo(null, false);
    else if (action === "create-role") void createRole();
    else if (action === "drop-role") void dropRole();
    else if (action === "apply") void applyChanges();
    else if (action === "remove-member") setMembership(actionEl.dataset.member, null);
    else if (action === "restore-member") setMembership(actionEl.dataset.member, membershipsOf(currentRole())[actionEl.dataset.member]);
    else if (action === "discard") {
      resetEdits();
      renderDetail();
    } else if (target.tagName !== "INPUT") {
      const cellInput = target.closest("td.admin-cell")?.querySelector<HTMLInputElement>("input:not(:disabled)");
      const row = target.closest<HTMLElement>("td.admin-table-name")?.parentElement;
      if (cellInput) cellInput.click();
      else if (row?.dataset.scope && privileges) toggleRow(row);
    }
  });

  root.addEventListener("input", (event) => {
    const input = event.target as HTMLInputElement;
    const { ref: name, attr, priv, scope, all, privAll, member, opt } = input.dataset;
    if (name === "search") {
      filter = input.value;
      renderList();
    } else if (name === "schema") {
      schema = input.value;
      void loadPrivileges();
    } else if (name === "add-member") {
      if (input.value) setMembership(input.value, { admin: false, inherit: draft?.inherit ?? true, set: true });
    } else if (attr && draft) {
      const role = currentRole();
      if (attr === "password") password = input.value;
      else if (attr === "name") nameDraft = input.value;
      else draft = readAttribute(input, draft, attr);
      const changed = attr === "password" ? Boolean(password) : attr === "name" ? nameDraft.trim() !== role.rolname : draft[attr] !== attributesOf(role)[attr];
      input.closest("label")?.classList.toggle("pending", changed);
      renderFooter();
    } else if (input.dataset.new) {
      const key = input.dataset.new;
      newRole = key === "name" || key === "password" ? { ...newRole, [key]: input.value } : { ...newRole, attributes: readAttribute(input, newRole.attributes, key) };
      renderFooter();
    } else if (member && opt && memberDraft[member]) {
      setMembership(member, { ...memberDraft[member], [opt]: input.checked });
    } else if (priv && scope && privileges) {
      setCell(scope as PrivilegeScope, input.dataset.index, priv, input.checked);
      renderPrivileges();
      renderFooter();
    } else if (all && privAll && privileges) {
      const listScope = all as ListScope;
      toggleCells(listOf(listScope).map((_, index): Cell => [listScope, String(index), privAll]));
      renderPrivileges();
      renderFooter();
    }
  });

  // <details> toggle does not bubble; remember which privilege groups are open across re-renders.
  root.addEventListener("toggle", (event) => {
    const group = event.target instanceof HTMLDetailsElement ? event.target.dataset.group : undefined;
    if (!group) return;
    if ((event.target as HTMLDetailsElement).open) openGroups.add(group);
    else openGroups.delete(group);
  }, true);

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
