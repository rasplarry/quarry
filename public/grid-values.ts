/** Keep display, editing and export semantics consistent, especially for NULL. */
export function valueText(value: unknown, pretty = true): string {
  if (value === null || value === undefined) return "NULL";
  if (value instanceof Date) return value.toISOString();
  return typeof value === "object" ? JSON.stringify(value, null, pretty ? 2 : 0) : String(value);
}

export function sameValue(left: unknown, right: unknown): boolean {
  return Object.is(left, right) || (typeof left === "object" && typeof right === "object"
    && JSON.stringify(left) === JSON.stringify(right));
}

export function parseCellInput(input: string, original: unknown, type = ""): unknown {
  // Opening and leaving an editor must never coerce NULL, booleans or numbers.
  const originalText = original == null ? "" : valueText(original);
  if (input === originalText) return original;
  if (/^(json|jsonb)$/i.test(type) || (original !== null && typeof original === "object")) {
    try { return JSON.parse(input); } catch { throw new Error("Enter valid JSON or choose Set NULL."); }
  }
  return input;
}

export function rowsForExport(fields: { name: string }[], rows: Record<string, unknown>[]) {
  return rows.map((row) => Object.fromEntries(fields.map(({ name }) => [name, row[name]])));
}

export function rowMatches(fields: { name: string }[], row: Record<string, unknown>, query: string) {
  const needle = query.trim().toLocaleLowerCase();
  return !needle || fields.some(({ name }) => valueText(row[name]).toLocaleLowerCase().includes(needle));
}

export function parseCsvRows(source: string): Record<string, string>[] {
  source = source.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let row: string[] = [], cell = "", quoted = false, closedQuote = false;
  for (let i = 0; i < source.length; i++) {
    const char = source[i];
    if (quoted) {
      if (char === '"' && source[i + 1] === '"') { cell += '"'; i++; }
      else if (char === '"') { quoted = false; closedQuote = true; }
      else cell += char;
    } else if (char === ',') {
      row.push(cell); cell = ""; closedQuote = false;
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && source[i + 1] === '\n') i++;
      if (row.length || cell || closedQuote) { row.push(cell); rows.push(row); }
      row = []; cell = ""; closedQuote = false;
    } else if (char === '"' && cell === "" && !closedQuote) quoted = true;
    else {
      if (closedQuote || char === '"') throw new Error("CSV has unexpected text next to a quoted value.");
      cell += char;
    }
  }
  if (quoted) throw new Error("CSV contains an unclosed quoted value.");
  if (row.length || cell || closedQuote) { row.push(cell); rows.push(row); }
  const nonEmpty = rows;
  if (!nonEmpty.length) return [];
  const headers = nonEmpty[0].map((value) => value.replace(/^\uFEFF/, "").trim());
  if (headers.some((header) => !header) || new Set(headers).size !== headers.length) throw new Error("CSV headers must be non-empty and unique.");
  return nonEmpty.slice(1).map((row) => {
    if (row.length !== headers.length) throw new Error("Every CSV row must have the same number of columns as the header.");
    return Object.fromEntries(headers.map((header, index) => [header, row[index]]));
  });
}
