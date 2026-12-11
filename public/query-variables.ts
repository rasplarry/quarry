import { tokenizeSql } from "./sql-statements";

/** `:name`, `${name}` or `{{name}}`. Variables inside literals, quoted identifiers and comments are ignored. */
export type VariableSyntax = "colon" | "dollar-brace" | "mustache";

export const variableSyntaxLabels: Record<VariableSyntax, string> = {
  "colon": ":name",
  "dollar-brace": "${name}",
  "mustache": "{{name}}"
};

const patterns: Record<VariableSyntax, RegExp> = {
  // Not a `::cast`, not `word:x`, not an array slice like `[1:n]`.
  "colon": /(?<![:\p{L}\p{N}_\]])(?<!\d):([\p{L}_][\p{L}\p{N}_]*)/gu,
  "dollar-brace": /\$\{\s*([\p{L}_][\p{L}\p{N}_]*)\s*\}/gu,
  "mustache": /\{\{\s*([\p{L}_][\p{L}\p{N}_]*)\s*\}\}/gu
};

interface VariableMatch { name: string; start: number; end: number; }

function codeRegions(sql: string): Array<[number, number]> {
  const regions: Array<[number, number]> = [];
  let cursor = 0;
  for (const token of tokenizeSql(sql)) {
    if (!["string", "ident", "dollar", "comment"].includes(token.type)) continue;
    if (token.start > cursor) regions.push([cursor, token.start]);
    cursor = token.end;
  }
  if (cursor < sql.length) regions.push([cursor, sql.length]);
  return regions;
}

function matches(sql: string, syntax: VariableSyntax): VariableMatch[] {
  const found: VariableMatch[] = [];
  const pattern = patterns[syntax] || patterns.colon;
  for (const [start, end] of codeRegions(sql)) {
    const code = sql.slice(start, end);
    for (const match of code.matchAll(pattern)) {
      found.push({ name: match[1], start: start + match.index, end: start + match.index + match[0].length });
    }
  }
  return found;
}

/** Unique variable names in order of first use. */
export function findVariables(sql: string, syntax: VariableSyntax = "colon"): string[] {
  return [...new Set(matches(sql, syntax).map((match) => match.name))];
}

export interface BoundStatement { sql: string; params: Array<string | null>; }

/**
 * Replaces variables with PostgreSQL placeholders. A variable used several times
 * binds once, so every use receives the same value. Values are sent as driver
 * parameters, never spliced into the SQL text.
 */
export function bindVariables(sql: string, values: Record<string, string | null>, syntax: VariableSyntax = "colon"): BoundStatement {
  const found = matches(sql, syntax);
  if (!found.length) return { sql, params: [] };
  const existing = tokenizeSql(sql).filter((token) => token.type === "param").map((token) => Number(token.text.slice(1)));
  let next = existing.length ? Math.max(...existing) : 0;
  const slots = new Map<string, number>();
  const params: Array<string | null> = [];
  let output = "";
  let cursor = 0;
  for (const match of found) {
    if (!Object.hasOwn(values, match.name)) throw new Error(`No value for variable ${match.name}.`);
    if (!slots.has(match.name)) {
      slots.set(match.name, ++next);
      params[next - 1] = values[match.name];
    }
    output += `${sql.slice(cursor, match.start)}$${slots.get(match.name)}`;
    cursor = match.end;
  }
  output += sql.slice(cursor);
  // Existing positional parameters have no value here; keep their slots explicit.
  for (let index = 0; index < params.length; index++) if (params[index] === undefined) params[index] = null;
  return { sql: output, params };
}
