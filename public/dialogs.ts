import { analyzeSql, analyzeStatement, tokenizeSql, type StatementAnalysis } from "./sql-statements";

/** Promise-based dialogs shared by the workspace: change review, confirmations and query variables. */

type IconLookup = (name: string) => string;
let iconFor: IconLookup = () => "";

export function setDialogIcons(lookup: IconLookup): void { iconFor = lookup; }

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function iconButton(name: string, label: string): HTMLButtonElement {
  const button = element("button", "icon-button dialog-close");
  button.type = "button";
  button.setAttribute("aria-label", label);
  button.innerHTML = iconFor(name);
  return button;
}

/** Opens a modal and resolves once it closes. `build` wires the content and returns the value getter. */
function openModal<T>(className: string, build: (dialog: HTMLDialogElement, finish: (value: T) => void) => void, cancelValue: T): Promise<T> {
  return new Promise((resolve) => {
    const dialog = element("dialog", `quarry-modal ${className}`);
    let settled = false;
    const finish = (value: T) => {
      if (settled) return;
      settled = true;
      resolve(value);
      if (dialog.open) dialog.close();
      dialog.remove();
    };
    dialog.addEventListener("cancel", (event) => { event.preventDefault(); finish(cancelValue); });
    dialog.addEventListener("close", () => finish(cancelValue));
    build(dialog, finish);
    document.body.append(dialog);
    dialog.showModal();
    dialog.querySelector<HTMLElement>("[data-autofocus]")?.focus();
  });
}

function header(title: string, subtitle: string, icon: string, tone = ""): HTMLElement {
  const head = element("div", "dialog-header");
  const mark = element("span", `modal-mark ${tone}`);
  mark.innerHTML = iconFor(icon);
  const text = element("div", "grow");
  text.append(element("h2", "", title));
  if (subtitle) text.append(element("p", "", subtitle));
  head.append(mark, text, iconButton("x", "Close"));
  return head;
}

export interface ConfirmOptions {
  title: string;
  message: string;
  detail?: string;
  confirmLabel?: string;
  danger?: boolean;
}

export function confirmDialog(options: ConfirmOptions): Promise<boolean> {
  return openModal<boolean>("confirm-modal", (dialog, finish) => {
    const card = element("form", "dialog-card compact");
    card.method = "dialog";
    card.append(header(options.title, "", options.danger ? "trash" : "info", options.danger ? "danger" : ""));
    card.append(element("p", "modal-message", options.message));
    if (options.detail) card.append(element("pre", "modal-sql", options.detail));
    const actions = element("div", "dialog-actions");
    const cancel = element("button", "tool-button", "Cancel");
    cancel.type = "button";
    const confirm = element("button", options.danger ? "danger-button" : "primary-button", options.confirmLabel || "Continue");
    confirm.type = "submit";
    (options.danger ? cancel : confirm).dataset.autofocus = "";
    actions.append(element("span", "grow"), cancel, confirm);
    card.append(actions);
    cancel.addEventListener("click", () => finish(false));
    card.querySelector(".dialog-close")?.addEventListener("click", () => finish(false));
    card.addEventListener("submit", (event) => { event.preventDefault(); finish(true); });
    dialog.append(card);
  }, false);
}

export interface ReviewConnection {
  name: string;
  database?: string;
  tag?: string;
  color?: string;
  policyLabel?: string;
}

export interface ReviewOptions {
  title: string;
  subtitle?: string;
  connection?: ReviewConnection | null;
  statements: Array<string | StatementAnalysis>;
  /** Why this review appeared: safe-mode policy, unbounded writes... */
  reasons?: string[];
  /** none: plain review. warn: highlighted warning. confirm: requires re-authentication. */
  level?: "none" | "warn" | "confirm";
  destructive?: boolean;
  confirmLabel?: string;
  /** For level=confirm: returns true when the typed secret re-authenticates the user. */
  verify?: (secret: string) => boolean;
  verifyLabel?: string;
  verifyHint?: string;
  footnote?: string;
}

const kindLabels: Record<string, string> = { read: "Read", write: "Write", ddl: "Schema", session: "Session", empty: "" };

/** First object a statement acts on, for the review list (display only). */
export function statementTarget(text: string): string {
  const tokens = tokenizeSql(text).filter((token) => token.type !== "comment");
  const skip = new Set(["ONLY", "FROM", "INTO", "TABLE", "VIEW", "MATERIALIZED", "INDEX", "SEQUENCE", "FUNCTION", "PROCEDURE", "SCHEMA", "TYPE", "IF", "EXISTS", "NOT", "OR", "REPLACE", "UNIQUE", "CONCURRENTLY", "TEMP", "TEMPORARY", "UNLOGGED", "ROLE", "USER", "DATABASE", "TRIGGER", "ON", "CONSTRAINT", "EXTENSION", "DOMAIN", "COLUMN", "ALL", "PRIVILEGES"]);
  const commandWords = new Set(["SELECT", "INSERT", "UPDATE", "DELETE", "ALTER", "CREATE", "DROP", "TRUNCATE", "COMMENT", "GRANT", "REVOKE", "REFRESH", "MERGE", "COPY", "REINDEX", "VACUUM", "ANALYZE", "CLUSTER"]);
  let index = tokens.findIndex((token) => token.type === "word" && commandWords.has(token.text.toUpperCase()));
  if (index < 0) return "";
  const command = tokens[index].text.toUpperCase();
  if (command === "SELECT") {
    const from = tokens.findIndex((token, at) => at > index && token.depth === tokens[index].depth && token.text.toUpperCase() === "FROM");
    if (from < 0) return "";
    index = from;
  }
  index++;
  while (tokens[index] && tokens[index].type === "word" && skip.has(tokens[index].text.toUpperCase())) index++;
  const parts: string[] = [];
  while (tokens[index] && (tokens[index].type === "word" || tokens[index].type === "ident")) {
    parts.push(tokens[index].type === "ident" ? tokens[index].text.slice(1, -1).replaceAll('""', '"') : tokens[index].text);
    if (tokens[index + 1]?.text !== ".") break;
    index += 2;
  }
  return parts.join(".");
}

function statementRow(statement: StatementAnalysis, index: number, total: number): HTMLElement {
  const row = element("li", `review-statement kind-${statement.kind}${statement.unbounded.length ? " unbounded" : ""}`);
  const meta = element("div", "review-statement-meta");
  if (total > 1) meta.append(element("span", "review-index", String(index + 1)));
  meta.append(element("strong", "review-command", statement.command || "SQL"));
  const target = statementTarget(statement.text);
  if (target) meta.append(element("span", "review-target", target));
  meta.append(element("span", "grow"));
  if (kindLabels[statement.kind]) meta.append(element("span", `review-pill ${statement.kind}`, kindLabels[statement.kind]));
  if (statement.unbounded.length) meta.append(element("span", "review-pill danger", "No WHERE · all rows"));
  else if (statement.destructive) meta.append(element("span", "review-pill danger", "Destructive"));
  row.append(meta, element("pre", "review-sql", statement.text));
  return row;
}

const reviewListLimit = 100;

/** Shows the exact statements that are about to run. Resolves true when the user approves. */
export function reviewDialog(options: ReviewOptions): Promise<boolean> {
  const statements = options.statements.map((statement) => (typeof statement === "string" ? analyzeStatement(statement) : statement));
  const level = options.level || "none";
  const danger = Boolean(options.destructive || statements.some((statement) => statement.destructive));
  return openModal<boolean>(`review-modal level-${level}${danger ? " is-danger" : ""}`, (dialog, finish) => {
    const card = element("form", "dialog-card review-card");
    card.method = "dialog";
    const count = statements.length;
    card.append(header(options.title, options.subtitle || `${count} statement${count === 1 ? "" : "s"} will run${count > 1 ? " in order" : ""}.`, level === "confirm" ? "lock" : danger ? "alert" : "check", level === "confirm" ? "confirm" : danger || level === "warn" ? "warn" : ""));

    if (options.connection) {
      const chip = element("div", "review-connection");
      const dot = element("span", "status-dot");
      if (options.connection.color) dot.style.background = options.connection.color;
      chip.append(dot, element("strong", "", options.connection.name));
      if (options.connection.database) chip.append(element("span", "muted", options.connection.database));
      if (options.connection.tag) chip.append(element("span", "review-tag", options.connection.tag));
      if (options.connection.policyLabel) chip.append(element("span", "review-policy", options.connection.policyLabel));
      card.append(chip);
    }

    for (const reason of options.reasons || []) {
      const banner = element("div", `review-banner ${/WHERE|every row/i.test(reason) ? "danger" : "warn"}`);
      const icon = element("span");
      icon.innerHTML = iconFor("alert");
      banner.append(icon, element("span", "", reason));
      card.append(banner);
    }

    const list = element("ol", "review-list");
    // Only plain reads past the first rows are folded away: every statement that can change something is always listed.
    const foldable = (statement: StatementAnalysis, index: number) => index >= reviewListLimit
      && (statement.kind === "read" || statement.kind === "empty")
      && !statement.destructive && !statement.unbounded.length
      && analyzeSql(statement.text).length <= 1;
    const folded = statements.flatMap((statement, index) => (foldable(statement, index) ? [index] : []));
    const foldedSet = new Set(folded);
    statements.forEach((statement, index) => { if (!foldedSet.has(index)) list.append(statementRow(statement, index, count)); });
    if (folded.length) {
      const more = element("li", "review-more", `${folded.length.toLocaleString()} more read-only statement${folded.length === 1 ? "" : "s"} hidden. `);
      const expand = element("button", "link-button", "Show all");
      expand.type = "button";
      expand.addEventListener("click", () => {
        more.remove();
        list.replaceChildren(...statements.map((statement, index) => statementRow(statement, index, count)));
      });
      more.append(expand);
      list.append(more);
    }
    card.append(list);

    const tools = element("div", "review-tools");
    const copy = element("button", "tool-button", "Copy SQL");
    copy.type = "button";
    copy.insertAdjacentHTML("afterbegin", iconFor("copy"));
    copy.addEventListener("click", async () => {
      await navigator.clipboard?.writeText(statements.map((statement) => statement.text.replace(/;\s*$/, "")).join(";\n\n") + ";").catch(() => {});
      copy.lastChild!.textContent = "Copied";
    });
    tools.append(copy);
    if (options.footnote) tools.append(element("span", "review-footnote", options.footnote));
    card.append(tools);

    let secret: HTMLInputElement | null = null;
    let secretHint: HTMLElement | null = null;
    if (level === "confirm" && options.verify) {
      const box = element("label", "review-auth");
      box.append(element("span", "", options.verifyLabel || "Password"));
      secret = element("input");
      secret.type = "password";
      secret.autocomplete = "off";
      secret.dataset.autofocus = "";
      box.append(secret);
      secretHint = element("small", "field-hint", options.verifyHint || "");
      box.append(secretHint);
      card.append(box);
      secret.addEventListener("input", () => secret?.classList.remove("input-error"));
    }

    const actions = element("div", "dialog-actions");
    const cancel = element("button", "tool-button", "Cancel");
    cancel.type = "button";
    const confirm = element("button", danger ? "danger-button" : "primary-button", options.confirmLabel || (count === 1 ? "Run" : `Run ${count} statements`));
    confirm.type = "submit";
    actions.append(element("span", "dialog-shortcut", "⌘↩ to confirm · Esc to cancel"), element("span", "grow"), cancel, confirm);
    card.append(actions);
    if (!secret) (danger ? cancel : confirm).dataset.autofocus = "";

    cancel.addEventListener("click", () => finish(false));
    card.querySelector(".dialog-close")?.addEventListener("click", () => finish(false));
    card.addEventListener("keydown", (event) => {
      if ((event.metaKey || event.ctrlKey) && event.key === "Enter") { event.preventDefault(); card.requestSubmit(); }
    });
    card.addEventListener("submit", (event) => {
      event.preventDefault();
      if (secret && options.verify && !options.verify(secret.value)) {
        secret.classList.add("input-error");
        secret.select();
        if (secretHint) secretHint.textContent = "That does not match. Nothing was run.";
        return;
      }
      finish(true);
    });
    dialog.append(card);
  }, false);
}

export interface VariablesOptions {
  names: string[];
  /** Last used values, keyed by variable name. null = SQL NULL. */
  previous?: Record<string, string | null>;
  statementCount?: number;
}

/** Asks for query variable values. Resolves null when cancelled: nothing should run. */
export function variablesDialog(options: VariablesOptions): Promise<Record<string, string | null> | null> {
  return openModal<Record<string, string | null> | null>("variables-modal", (dialog, finish) => {
    const card = element("form", "dialog-card compact");
    card.method = "dialog";
    const count = options.names.length;
    card.append(header("Query variables", `${count} variable${count === 1 ? "" : "s"}. Values are sent as bound parameters, never pasted into SQL.`, "terminal"));
    const grid = element("div", "variables-grid");
    const inputs = new Map<string, { input: HTMLInputElement; isNull: HTMLInputElement }>();
    options.names.forEach((name, index) => {
      const previous = options.previous?.[name];
      const label = element("label", "variable-name", `:${name}`);
      const input = element("input");
      input.type = "text";
      input.spellcheck = false;
      input.placeholder = "Value";
      input.value = typeof previous === "string" ? previous : "";
      const nullLabel = element("label", "variable-null");
      const isNull = element("input");
      isNull.type = "checkbox";
      isNull.checked = previous === null;
      input.disabled = isNull.checked;
      nullLabel.append(isNull, document.createTextNode("NULL"));
      isNull.addEventListener("change", () => { input.disabled = isNull.checked; if (!isNull.checked) input.focus(); });
      const id = `quarry-variable-${index}`;
      input.id = id;
      label.htmlFor = id;
      if (index === 0) input.dataset.autofocus = "";
      grid.append(label, input, nullLabel);
      inputs.set(name, { input, isNull });
    });
    card.append(grid);
    card.append(element("p", "field-hint", "Text, numbers and dates are typed by PostgreSQL from context. Check NULL for SQL NULL; an empty box is an empty string."));
    const actions = element("div", "dialog-actions");
    const cancel = element("button", "tool-button", "Cancel");
    cancel.type = "button";
    const run = element("button", "primary-button", "Run");
    run.type = "submit";
    run.insertAdjacentHTML("afterbegin", iconFor("play"));
    actions.append(element("span", "grow"), cancel, run);
    card.append(actions);
    cancel.addEventListener("click", () => finish(null));
    card.querySelector(".dialog-close")?.addEventListener("click", () => finish(null));
    card.addEventListener("submit", (event) => {
      event.preventDefault();
      const values: Record<string, string | null> = {};
      for (const [name, field] of inputs) values[name] = field.isNull.checked ? null : field.input.value;
      finish(values);
    });
    dialog.append(card);
  }, null);
}

export interface FormField {
  name: string;
  label: string;
  value?: string;
  placeholder?: string;
  hint?: string;
  /** Suggestions shown in a datalist. */
  options?: string[];
  required?: boolean;
}

export interface FormOptions {
  title: string;
  subtitle?: string;
  icon?: string;
  fields: FormField[];
  confirmLabel?: string;
}

/** Small labelled form. Resolves the trimmed values, or null when cancelled. */
export function formDialog(options: FormOptions): Promise<Record<string, string> | null> {
  return openModal<Record<string, string> | null>("form-modal", (dialog, finish) => {
    const card = element("form", "dialog-card compact");
    card.method = "dialog";
    card.append(header(options.title, options.subtitle || "", options.icon || "info"));
    const inputs = new Map<string, HTMLInputElement>();
    options.fields.forEach((field, index) => {
      const label = element("label", "", field.label);
      const input = element("input");
      input.value = field.value || "";
      input.placeholder = field.placeholder || "";
      input.required = Boolean(field.required);
      input.spellcheck = false;
      if (field.options?.length) {
        const list = element("datalist");
        list.id = `quarry-form-${field.name}-${Date.now()}`;
        list.append(...field.options.map((value) => Object.assign(element("option"), { value })));
        input.setAttribute("list", list.id);
        label.append(list);
      }
      if (index === 0) input.dataset.autofocus = "";
      label.append(input);
      if (field.hint) label.append(element("span", "field-hint", field.hint));
      card.append(label);
      inputs.set(field.name, input);
    });
    const actions = element("div", "dialog-actions");
    const cancel = element("button", "tool-button", "Cancel");
    cancel.type = "button";
    const save = element("button", "primary-button", options.confirmLabel || "Save");
    save.type = "submit";
    actions.append(element("span", "grow"), cancel, save);
    card.append(actions);
    cancel.addEventListener("click", () => finish(null));
    card.querySelector(".dialog-close")?.addEventListener("click", () => finish(null));
    card.addEventListener("submit", (event) => {
      event.preventDefault();
      if (!card.reportValidity()) return;
      finish(Object.fromEntries([...inputs].map(([name, input]) => [name, input.value.trim()])));
    });
    dialog.append(card);
  }, null);
}
