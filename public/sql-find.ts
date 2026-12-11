/**
 * Find and replace for the SQL editor (Cmd+F, Option+Cmd+F). The editor is a
 * plain textarea, so matches are painted on a mirror layer behind it.
 */

export interface FindOptions {
  matchCase: boolean;
  wholeWord: boolean;
  regex: boolean;
}

export interface TextMatch {
  start: number;
  end: number;
}

const maxMatches = 10000;

/** The search pattern, or null when the regular expression does not compile. */
export function findPattern(query: string, options: FindOptions, global = false): RegExp | null {
  let source = options.regex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (options.wholeWord) source = `(?<![\\p{L}\\p{N}_])(?:${source})(?![\\p{L}\\p{N}_])`;
  try {
    return new RegExp(source, `${global ? "g" : ""}${options.matchCase ? "u" : "iu"}`);
  } catch {
    return null;
  }
}

/** Every non-empty match in order; null when the pattern is invalid. */
export function findMatches(text: string, query: string, options: FindOptions): TextMatch[] | null {
  if (!query) return [];
  const pattern = findPattern(query, options, true);
  if (!pattern) return null;
  const matches: TextMatch[] = [];
  for (let match = pattern.exec(text); match && matches.length < maxMatches; match = pattern.exec(text)) {
    if (match[0] === "") { pattern.lastIndex++; continue; }
    matches.push({ start: match.index, end: match.index + match[0].length });
  }
  return matches;
}

/** The replacement text for one match; regex mode expands $1-style groups. */
export function replacementFor(matched: string, query: string, replacement: string, options: FindOptions): string {
  if (!options.regex) return replacement;
  const pattern = findPattern(query, options);
  return pattern ? matched.replace(pattern, replacement) : replacement;
}

/** Index of the first match at or after the caret, wrapping to the first one. */
export function matchIndexFrom(matches: TextMatch[], caret: number): number {
  if (!matches.length) return -1;
  const index = matches.findIndex((match) => match.start >= caret);
  return index === -1 ? 0 : index;
}

interface FindElements {
  editor: HTMLTextAreaElement;
  layer: HTMLElement;
  bar: HTMLElement;
  input: HTMLInputElement;
  replaceInput: HTMLInputElement;
  replaceRow: HTMLElement;
  replaceToggle: HTMLButtonElement;
  count: HTMLElement;
  toggles: Record<keyof FindOptions, HTMLButtonElement>;
  prev: HTMLButtonElement;
  next: HTMLButtonElement;
  replaceOne: HTMLButtonElement;
  replaceAll: HTMLButtonElement;
  close: HTMLButtonElement;
}

export interface SqlFind {
  open(replace?: boolean): void;
  close(): void;
  isOpen(): boolean;
  refresh(): void;
}

export function attachSqlFind(el: FindElements): SqlFind {
  const options: FindOptions = { matchCase: false, wholeWord: false, regex: false };
  let matches: TextMatch[] = [];
  let current = -1;

  const isOpen = () => !el.bar.hidden;

  function paint() {
    el.layer.replaceChildren();
    if (!isOpen() || !matches.length) return;
    const text = el.editor.value;
    let cursor = 0;
    const nodes: Node[] = [];
    matches.forEach((match, index) => {
      nodes.push(document.createTextNode(text.slice(cursor, match.start)));
      const mark = document.createElement("mark");
      mark.className = index === current ? "current" : "";
      mark.textContent = text.slice(match.start, match.end);
      nodes.push(mark);
      cursor = match.end;
    });
    // A trailing newline keeps the mirror as tall as the textarea's last line.
    nodes.push(document.createTextNode(`${text.slice(cursor)}\n`));
    el.layer.append(...nodes);
    syncScroll();
  }

  function syncScroll() {
    el.layer.scrollTop = el.editor.scrollTop;
    el.layer.scrollLeft = el.editor.scrollLeft;
  }

  function updateCount(found: TextMatch[] | null) {
    el.input.classList.toggle("invalid", found === null);
    el.count.textContent = found === null ? "Invalid pattern"
      : !el.input.value ? ""
        : matches.length ? `${current + 1} of ${matches.length}${matches.length >= maxMatches ? "+" : ""}` : "No results";
    for (const button of [el.prev, el.next, el.replaceOne, el.replaceAll]) button.disabled = !matches.length;
  }

  function search(caret = el.editor.selectionStart) {
    const found = findMatches(el.editor.value, el.input.value, options);
    matches = found || [];
    current = matchIndexFrom(matches, caret);
    updateCount(found);
    paint();
  }

  function reveal() {
    const match = matches[current];
    if (!match) return;
    el.editor.setSelectionRange(match.start, match.end);
    const mark = el.layer.querySelector<HTMLElement>("mark.current");
    if (!mark) return;
    const top = mark.offsetTop;
    const view = el.editor.clientHeight;
    if (top < el.editor.scrollTop || top + mark.offsetHeight > el.editor.scrollTop + view) {
      el.editor.scrollTop = Math.max(0, top - view / 3);
    }
    syncScroll();
  }

  function step(direction: 1 | -1) {
    if (!matches.length) return;
    current = (current + direction + matches.length) % matches.length;
    updateCount(matches);
    paint();
    reveal();
  }

  function replaceText(start: number, end: number, text: string) {
    el.editor.setRangeText(text, start, end, "end");
    el.editor.dispatchEvent(new Event("input", { bubbles: true }));
  }

  function replaceCurrent() {
    const match = matches[current];
    if (!match) return;
    const matched = el.editor.value.slice(match.start, match.end);
    const next = replacementFor(matched, el.input.value, el.replaceInput.value, options);
    replaceText(match.start, match.end, next);
    search(match.start + next.length);
    reveal();
  }

  function replaceEvery() {
    if (!matches.length) return;
    const text = el.editor.value;
    let result = "";
    let cursor = 0;
    for (const match of matches) {
      result += text.slice(cursor, match.start) + replacementFor(text.slice(match.start, match.end), el.input.value, el.replaceInput.value, options);
      cursor = match.end;
    }
    const count = matches.length;
    replaceText(0, text.length, result + text.slice(cursor));
    search(0);
    el.count.textContent = `Replaced ${count}`;
  }

  function setReplace(show: boolean) {
    el.replaceRow.hidden = !show;
    el.replaceToggle.setAttribute("aria-expanded", String(show));
    el.bar.classList.toggle("with-replace", show);
  }

  function open(replace = false) {
    el.bar.hidden = false;
    if (replace) setReplace(true);
    const selected = el.editor.value.slice(el.editor.selectionStart, el.editor.selectionEnd);
    if (selected && !selected.includes("\n")) el.input.value = selected;
    search(el.editor.selectionStart);
    (replace && el.input.value ? el.replaceInput : el.input).focus();
    (replace && el.input.value ? el.replaceInput : el.input).select();
  }

  function close() {
    el.bar.hidden = true;
    el.layer.replaceChildren();
    const match = matches[current];
    el.editor.focus();
    if (match) el.editor.setSelectionRange(match.start, match.end);
  }

  el.input.addEventListener("input", () => { search(el.editor.selectionStart); reveal(); });
  for (const [key, button] of Object.entries(el.toggles) as [keyof FindOptions, HTMLButtonElement][]) {
    button.addEventListener("click", () => {
      options[key] = !options[key];
      button.setAttribute("aria-pressed", String(options[key]));
      search(el.editor.selectionStart);
    });
  }
  el.prev.addEventListener("click", () => step(-1));
  el.next.addEventListener("click", () => step(1));
  el.replaceOne.addEventListener("click", replaceCurrent);
  el.replaceAll.addEventListener("click", replaceEvery);
  el.close.addEventListener("click", close);
  el.replaceToggle.addEventListener("click", () => {
    const show = el.replaceRow.hidden !== false;
    setReplace(show);
    (show ? el.replaceInput : el.input).focus();
  });
  el.bar.addEventListener("keydown", (event) => {
    event.stopPropagation();
    const mod = event.metaKey || event.ctrlKey;
    if (event.key === "Escape") { event.preventDefault(); close(); }
    else if (event.key === "Enter" && event.target === el.replaceInput) { event.preventDefault(); if (mod) replaceEvery(); else replaceCurrent(); }
    else if (event.key === "Enter") { event.preventDefault(); step(event.shiftKey ? -1 : 1); }
    else if (mod && event.key.toLowerCase() === "g") { event.preventDefault(); step(event.shiftKey ? -1 : 1); }
    else if (mod && event.key.toLowerCase() === "f") { event.preventDefault(); if (event.altKey) setReplace(true); el.input.focus(); el.input.select(); }
  });
  el.editor.addEventListener("input", () => { if (isOpen()) search(el.editor.selectionStart); });
  el.editor.addEventListener("scroll", syncScroll);

  return { open, close, isOpen, refresh: () => { if (isOpen()) search(el.editor.selectionStart); } };
}
