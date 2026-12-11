/** One search for objects, saved queries and commands (Cmd/Ctrl+P, Cmd/Ctrl+K). */

export interface QuickItem {
  id: string;
  section: string;
  label: string;
  detail?: string;
  icon: string;
  keys?: string;
  /** Extra searchable text that is not displayed, e.g. keywords. */
  keywords?: string;
  disabled?: boolean;
  /** Shown on the right of the selected row, e.g. "Open". */
  action?: string;
  run(options: { newTab: boolean }): void;
}

export interface FuzzyMatch { score: number; indexes: number[]; }

/** Subsequence match favouring prefixes, word starts and contiguous runs. Case-insensitive. */
export function fuzzyMatch(query: string, text: string): FuzzyMatch | null {
  const needle = query.toLowerCase().replace(/\s+/g, "");
  if (!needle) return { score: 0, indexes: [] };
  const haystack = text.toLowerCase();
  const direct = haystack.indexOf(needle);
  if (direct >= 0) {
    const boundary = direct === 0 || /[\s._\-/:(]/.test(haystack[direct - 1]);
    return { score: 1000 - direct + (boundary ? 300 : 0) + (direct === 0 ? 200 : 0) - text.length, indexes: [...needle].map((_, index) => direct + index) };
  }
  const indexes: number[] = [];
  let score = 0, from = 0, previous = -2;
  for (const char of needle) {
    const at = haystack.indexOf(char, from);
    if (at < 0) return null;
    const boundary = at === 0 || /[\s._\-/:(]/.test(haystack[at - 1]);
    score += (at === previous + 1 ? 15 : 0) + (boundary ? 10 : 0) - Math.min(at - from, 10);
    indexes.push(at);
    previous = at;
    from = at + 1;
  }
  return { score: score - text.length / 10, indexes };
}

export interface QuickOpenOptions {
  dialog: HTMLDialogElement;
  input: HTMLInputElement;
  list: HTMLElement;
  items: () => QuickItem[];
  icon: (name: string) => string;
  sectionOrder: string[];
  initialQuery?: string;
  placeholder?: string;
  /** Limit per section when the query is empty. */
  emptyLimit?: number;
}

interface Ranked { item: QuickItem; match: FuzzyMatch; }

function highlighted(text: string, indexes: number[]): DocumentFragment {
  const fragment = document.createDocumentFragment();
  const marks = new Set(indexes);
  let buffer = "";
  let marking = false;
  const flush = () => {
    if (!buffer) return;
    if (marking) { const mark = document.createElement("mark"); mark.textContent = buffer; fragment.append(mark); }
    else fragment.append(document.createTextNode(buffer));
    buffer = "";
  };
  [...text].forEach((char, index) => {
    const isMark = marks.has(index);
    if (isMark !== marking) { flush(); marking = isMark; }
    buffer += char;
  });
  flush();
  return fragment;
}

export function openQuickOpen(options: QuickOpenOptions): void {
  const { dialog, input, list } = options;
  if (dialog.open) { input.select(); return; }
  const all = options.items();
  let ranked: Ranked[] = [];
  let selected = 0;

  const rank = () => {
    const raw = input.value;
    const commandsOnly = raw.startsWith(">");
    const query = (commandsOnly ? raw.slice(1) : raw).trim();
    const pool = commandsOnly ? all.filter((item) => item.section === "Commands") : all;
    const sectionIndex = (item: QuickItem) => { const at = options.sectionOrder.indexOf(item.section); return at < 0 ? 99 : at; };
    if (!query) {
      const counts = new Map<string, number>();
      const limit = commandsOnly ? 999 : options.emptyLimit ?? 8;
      ranked = pool
        .filter((item) => { const count = counts.get(item.section) || 0; counts.set(item.section, count + 1); return count < limit; })
        .map((item) => ({ item, match: { score: 0, indexes: [] } }))
        .sort((a, b) => sectionIndex(a.item) - sectionIndex(b.item));
    } else {
      ranked = pool
        .map((item) => {
          const label = fuzzyMatch(query, item.label);
          const extra = fuzzyMatch(query, `${item.detail || ""} ${item.keywords || ""}`);
          const match = label && (!extra || label.score >= extra.score - 50) ? label : extra ? { score: extra.score - 80, indexes: [] } : null;
          return match ? { item, match } : null;
        })
        .filter((entry): entry is Ranked => Boolean(entry))
        .sort((a, b) => b.match.score - a.match.score || sectionIndex(a.item) - sectionIndex(b.item))
        .slice(0, 80);
      // Group by section but keep each section in score order, sections ordered by their best hit.
      const best = new Map<string, number>();
      ranked.forEach((entry, index) => { if (!best.has(entry.item.section)) best.set(entry.item.section, index); });
      ranked.sort((a, b) => (best.get(a.item.section)! - best.get(b.item.section)!));
    }
    selected = Math.min(selected, Math.max(0, ranked.length - 1));
    if (ranked[selected]?.item.disabled) selected = Math.max(0, ranked.findIndex((entry) => !entry.item.disabled));
    render();
  };

  const run = (index: number, newTab: boolean) => {
    const entry = ranked[index];
    if (!entry || entry.item.disabled) return;
    dialog.close();
    entry.item.run({ newTab });
  };

  const render = () => {
    list.replaceChildren();
    if (!ranked.length) {
      const empty = document.createElement("p");
      empty.className = "empty-state";
      empty.textContent = input.value.trim() ? "Nothing matches. Try part of a table, query or command name." : "Connect to search database objects.";
      list.append(empty);
      return;
    }
    let section = "";
    ranked.forEach(({ item, match }, index) => {
      if (item.section !== section) {
        section = item.section;
        const heading = document.createElement("div");
        heading.className = "quick-section";
        heading.textContent = section;
        list.append(heading);
      }
      const row = document.createElement("button");
      row.type = "button";
      row.className = `command-item quick-item${index === selected ? " selected" : ""}`;
      row.disabled = Boolean(item.disabled);
      row.dataset.index = String(index);
      row.setAttribute("role", "option");
      row.setAttribute("aria-selected", String(index === selected));
      const icon = document.createElement("span");
      icon.className = "quick-icon";
      icon.innerHTML = options.icon(item.icon);
      const text = document.createElement("span");
      text.className = "quick-text";
      const label = document.createElement("span");
      label.className = "quick-label";
      label.append(highlighted(item.label, match.indexes));
      text.append(label);
      if (item.detail) {
        const detail = document.createElement("span");
        detail.className = "quick-detail";
        detail.textContent = item.detail;
        text.append(detail);
      }
      row.append(icon, text);
      if (item.keys) {
        const keys = document.createElement("kbd");
        keys.textContent = item.keys;
        row.append(keys);
      } else if (item.action) {
        const hint = document.createElement("span");
        hint.className = "quick-hint";
        hint.textContent = index === selected ? `${item.action} ↵` : "";
        row.append(hint);
      }
      row.addEventListener("mousemove", () => { if (selected !== index) { selected = index; updateSelection(); } });
      row.addEventListener("click", (event) => run(index, event.metaKey || event.ctrlKey));
      list.append(row);
    });
    updateSelection();
  };

  const updateSelection = () => {
    list.querySelectorAll<HTMLElement>(".quick-item").forEach((row) => {
      const active = Number(row.dataset.index) === selected;
      row.classList.toggle("selected", active);
      row.setAttribute("aria-selected", String(active));
      const hint = row.querySelector(".quick-hint");
      const entry = ranked[Number(row.dataset.index)];
      if (hint && entry) hint.textContent = active ? `${entry.item.action} ↵` : "";
      if (active) row.scrollIntoView({ block: "nearest" });
    });
  };

  const move = (delta: number) => {
    if (!ranked.length) return;
    let next = selected;
    for (let step = 0; step < ranked.length; step++) {
      next = (next + delta + ranked.length) % ranked.length;
      if (!ranked[next].item.disabled) break;
    }
    selected = next;
    updateSelection();
  };

  const onKey = (event: KeyboardEvent) => {
    if (event.isComposing) return;
    if (event.key === "ArrowDown" || (event.ctrlKey && event.key === "n")) { event.preventDefault(); move(1); }
    else if (event.key === "ArrowUp" || (event.ctrlKey && event.key === "p")) { event.preventDefault(); move(-1); }
    else if (event.key === "Enter") { event.preventDefault(); run(selected, event.metaKey || event.ctrlKey); }
  };
  const onInput = () => { selected = 0; rank(); };
  const cleanup = () => {
    input.removeEventListener("keydown", onKey);
    input.removeEventListener("input", onInput);
    dialog.removeEventListener("close", cleanup);
  };
  input.addEventListener("keydown", onKey);
  input.addEventListener("input", onInput);
  dialog.addEventListener("close", cleanup);

  input.value = options.initialQuery || "";
  if (options.placeholder) input.placeholder = options.placeholder;
  rank();
  dialog.showModal();
  input.focus();
  input.setSelectionRange(input.value.length, input.value.length);
}
