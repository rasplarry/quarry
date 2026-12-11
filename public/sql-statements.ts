/** PostgreSQL lexing, statement boundaries and execution-safety analysis. */

export type SqlTokenType = "word" | "string" | "ident" | "dollar" | "comment" | "param" | "number" | "punct";

export interface SqlToken {
  type: SqlTokenType;
  text: string;
  start: number;
  end: number;
  /** Parenthesis depth at which the token appears. */
  depth: number;
}

const wordStart = /[A-Za-z_\u0080-￿]/;
const wordChar = /[\w$\u0080-￿]/;

/** Splits SQL into tokens. Unterminated literals and comments run to the end of the input. */
export function tokenizeSql(sql: string): SqlToken[] {
  const tokens: SqlToken[] = [];
  let depth = 0;
  let i = 0;
  const push = (type: SqlTokenType, start: number, end: number, tokenDepth = depth) => {
    tokens.push({ type, text: sql.slice(start, end), start, end, depth: tokenDepth });
  };
  while (i < sql.length) {
    const char = sql[i], next = sql[i + 1];
    const start = i;
    if (/\s/.test(char)) { i++; continue; }
    if (char === "-" && next === "-") {
      // PostgreSQL ends a line comment at either \n or \r.
      let end = i + 2;
      while (end < sql.length && sql[end] !== "\n" && sql[end] !== "\r") end++;
      i = end;
      push("comment", start, i);
      continue;
    }
    if (char === "/" && next === "*") {
      let nested = 1;
      i += 2;
      while (i < sql.length && nested) {
        if (sql[i] === "/" && sql[i + 1] === "*") { nested++; i += 2; }
        else if (sql[i] === "*" && sql[i + 1] === "/") { nested--; i += 2; }
        else i++;
      }
      push("comment", start, i);
      continue;
    }
    if (char === "'" || char === '"') {
      const escaped = char === "'" && /[eE]/.test(sql[i - 1] || "") && !wordChar.test(sql[i - 2] || "");
      i++;
      while (i < sql.length) {
        if (escaped && sql[i] === "\\") { i += 2; continue; }
        if (sql[i] === char && sql[i + 1] === char) { i += 2; continue; }
        if (sql[i] === char) { i++; break; }
        i++;
      }
      push(char === "'" ? "string" : "ident", start, i);
      continue;
    }
    if (char === "$" && !wordChar.test(sql[i - 1] || "")) {
      const tag = sql.slice(i).match(/^\$(?:[A-Za-z_][A-Za-z0-9_]*)?\$/)?.[0];
      if (tag) {
        const close = sql.indexOf(tag, i + tag.length);
        i = close < 0 ? sql.length : close + tag.length;
        push("dollar", start, i);
        continue;
      }
      const param = sql.slice(i).match(/^\$\d+/)?.[0];
      if (param) { i += param.length; push("param", start, i); continue; }
    }
    if (wordStart.test(char)) {
      i++;
      while (i < sql.length && wordChar.test(sql[i])) i++;
      push("word", start, i);
      continue;
    }
    if (/\d/.test(char) || (char === "." && /\d/.test(next || ""))) {
      i++;
      while (i < sql.length && /[\d.eE_]/.test(sql[i])) i++;
      push("number", start, i);
      continue;
    }
    if (char === "(") { push("punct", start, ++i, depth); depth++; continue; }
    if (char === ")") { depth = Math.max(0, depth - 1); push("punct", start, ++i, depth); continue; }
    if (char === ":" && next === ":") { i += 2; push("punct", start, i); continue; }
    i++;
    push("punct", start, i);
  }
  return tokens;
}

export interface StatementRange {
  /** Offset just after the previous separator. */
  start: number;
  /** Offset of this statement's `;` (or the input length). */
  end: number;
  /** Offset of the first non-space character of `text`. */
  textStart: number;
  text: string;
  /** False for statements that only contain comments. */
  hasCode: boolean;
}

/**
 * Statement boundaries. Semicolons in literals, comments, dollar bodies, BEGIN ATOMIC bodies and
 * the BEGIN … END body of a CREATE TRIGGER (SQLite, MySQL) do not split.
 * ponytail: MySQL compound bodies with END IF / END LOOP inside are not tracked; run those one at a time.
 */
export function statementRanges(sql: string): StatementRange[] {
  const ranges: StatementRange[] = [];
  let start = 0;
  let hasCode = false;
  let atomicDepth = 0;
  let caseDepth = 0;
  let previousWord = "";
  let firstWord = "";
  let trigger = false;
  const append = (end: number) => {
    const raw = sql.slice(start, end);
    const text = raw.trim();
    if (text) ranges.push({ start, end, textStart: start + raw.length - raw.trimStart().length, text, hasCode });
    start = end + 1;
    hasCode = false;
    firstWord = "";
    trigger = false;
  };
  for (const token of tokenizeSql(sql)) {
    if (token.type === "punct" && token.text === ";" && !atomicDepth) {
      append(token.start);
      previousWord = "";
      continue;
    }
    if (token.type !== "comment") hasCode = true;
    if (token.type === "word") {
      const word = token.text.toUpperCase();
      if (!firstWord) firstWord = word;
      else if (firstWord === "CREATE" && word === "TRIGGER") trigger = true;
      if (trigger ? word === "BEGIN" : word === "ATOMIC" && previousWord === "BEGIN") atomicDepth++;
      else if (atomicDepth && word === "CASE") caseDepth++;
      else if (atomicDepth && word === "END") {
        if (caseDepth) caseDepth--; else atomicDepth--;
      }
      previousWord = word;
    } else if (token.type !== "comment") previousWord = "";
  }
  append(sql.length);
  return ranges;
}

export function splitSqlStatements(sql: string): string[] { return statementRanges(sql).map(({ text }) => text); }

export function statementAtCursor(sql: string, cursor: number): string {
  return statementRangeAtCursor(sql, cursor)?.text || "";
}

export function statementRangeAtCursor(sql: string, cursor: number): StatementRange | undefined {
  const ranges = statementRanges(sql);
  return ranges.find(({ end }) => cursor <= end) || ranges.at(-1);
}

export type StatementKind = "read" | "write" | "ddl" | "session" | "empty";

export interface StatementAnalysis {
  text: string;
  textStart: number;
  /** Leading command keyword, e.g. SELECT, UPDATE, CREATE. For WITH queries, the main command. */
  command: string;
  kind: StatementKind;
  /** DROP, TRUNCATE and unbounded UPDATE/DELETE. */
  destructive: boolean;
  /** UPDATE/DELETE commands (top-level or inside data-modifying CTEs) that have no WHERE of their own. */
  unbounded: string[];
}

const readCommands = new Set(["SELECT", "VALUES", "TABLE", "SHOW", "FETCH"]);
const writeCommands = new Set(["INSERT", "UPDATE", "DELETE", "MERGE", "COPY", "CALL", "DO", "LOCK", "UPSERT"]);
const sessionCommands = new Set(["BEGIN", "START", "COMMIT", "END", "ROLLBACK", "ABORT", "SAVEPOINT", "RELEASE", "SET", "RESET", "DISCARD", "DEALLOCATE", "PREPARE", "EXECUTE", "DECLARE", "CLOSE", "MOVE", "LISTEN", "UNLISTEN", "NOTIFY", "LOAD", "CHECKPOINT"]);

function codeTokens(text: string): SqlToken[] {
  return tokenizeSql(text).filter((token) => token.type !== "comment");
}

const upper = (token?: SqlToken) => (token?.type === "word" ? token.text.toUpperCase() : "");

/** Index of the main command after a WITH preamble, or 0. */
function mainCommandIndex(tokens: SqlToken[]): number {
  if (upper(tokens[0]) !== "WITH") return 0;
  let i = 1;
  if (upper(tokens[i]) === "RECURSIVE") i++;
  while (i < tokens.length) {
    // name [ (columns) ] AS [ NOT ] [ MATERIALIZED ] ( body )
    i++;
    if (tokens[i]?.text === "(" && tokens[i].depth === 0) i = closingIndex(tokens, i) + 1;
    if (upper(tokens[i]) !== "AS") return i;
    i++;
    if (upper(tokens[i]) === "NOT") i++;
    if (upper(tokens[i]) === "MATERIALIZED") i++;
    if (tokens[i]?.text !== "(") return i;
    i = closingIndex(tokens, i) + 1;
    // SEARCH / CYCLE clauses are rare; skip words until a comma or the main command.
    if (tokens[i]?.text === ",") { i++; continue; }
    return i;
  }
  return tokens.length;
}

function closingIndex(tokens: SqlToken[], openIndex: number): number {
  const depth = tokens[openIndex].depth;
  for (let i = openIndex + 1; i < tokens.length; i++) {
    if (tokens[i].text === ")" && tokens[i].depth === depth) return i;
  }
  return tokens.length - 1;
}

/** Whether the UPDATE/DELETE at `index` has a WHERE at its own nesting level. */
function hasOwnWhere(tokens: SqlToken[], index: number): boolean {
  const depth = tokens[index].depth;
  for (let i = index + 1; i < tokens.length; i++) {
    const token = tokens[i];
    if (token.depth < depth || (token.text === ")" && token.depth === depth - 1)) return false;
    if (token.depth === depth && upper(token) === "WHERE") return true;
  }
  return false;
}

/** UPDATE/DELETE that start a command: the main command, or the first token inside parentheses (CTE bodies). */
function unboundedCommands(tokens: SqlToken[], mainIndex: number): string[] {
  const found: string[] = [];
  tokens.forEach((token, index) => {
    const word = upper(token);
    if (word !== "UPDATE" && word !== "DELETE") return;
    const startsCommand = index === mainIndex || tokens[index - 1]?.text === "(";
    if (startsCommand && !hasOwnWhere(tokens, index)) found.push(word);
  });
  return found;
}

export function analyzeStatement(text: string, textStart = 0): StatementAnalysis {
  const tokens = codeTokens(text);
  const base = { text, textStart, unbounded: [] as string[], destructive: false };
  if (!tokens.length) return { ...base, command: "", kind: "empty" };
  const mainIndex = mainCommandIndex(tokens);
  let command = upper(tokens[mainIndex]) || upper(tokens[0]);
  const unbounded = unboundedCommands(tokens, mainIndex);
  let kind: StatementKind;
  if (command === "EXPLAIN") {
    const analyze = tokens.some((token) => upper(token) === "ANALYZE" || upper(token) === "ANALYSE");
    const inner = tokens.slice(1).find((token) => token.depth === 0 && token.type === "word" && !["ANALYZE", "ANALYSE", "VERBOSE"].includes(upper(token)));
    const innerKind = inner ? analyzeStatement(text.slice(inner.start), textStart + inner.start).kind : "read";
    kind = analyze && innerKind !== "read" ? innerKind : "read";
  } else if (readCommands.has(command)) {
    const selectInto = command === "SELECT" && tokens.some((token) => token.depth === 0 && upper(token) === "INTO");
    const modifyingCte = mainIndex > 0 && tokens.slice(0, mainIndex).some((token, index) => (
      ["INSERT", "UPDATE", "DELETE", "MERGE"].includes(upper(token)) && tokens[index - 1]?.text === "("
    ));
    kind = selectInto || modifyingCte ? "write" : "read";
  } else if (command === "COPY") {
    kind = tokens.some((token) => token.depth === 0 && upper(token) === "FROM") ? "write" : "read";
  } else if (writeCommands.has(command)) kind = "write";
  else if (sessionCommands.has(command)) kind = "session";
  else kind = "ddl";
  if (!command) command = tokens[0].text.toUpperCase();
  const destructive = unbounded.length > 0 || ["DROP", "TRUNCATE"].includes(command);
  return { ...base, command, kind, destructive, unbounded };
}

export function analyzeSql(sql: string): StatementAnalysis[] {
  return statementRanges(sql)
    .map((range) => analyzeStatement(range.text, range.textStart))
    .filter((statement) => statement.kind !== "empty");
}

export type SafeModePolicy = "silent" | "warn-all" | "warn-write" | "confirm-all" | "confirm-write";

export const safeModeLabels: Record<SafeModePolicy, string> = {
  "silent": "Silent",
  "warn-all": "Warn before every query",
  "warn-write": "Warn before writes",
  "confirm-all": "Re-authenticate every query",
  "confirm-write": "Re-authenticate writes"
};

export const safeModeRank: Record<SafeModePolicy, number> = {
  "silent": 0, "warn-write": 1, "warn-all": 2, "confirm-write": 3, "confirm-all": 4
};

export interface SafetyDecision {
  /** none: run silently. warn: show a confirmation. confirm: require re-authentication. */
  level: "none" | "warn" | "confirm";
  statements: StatementAnalysis[];
  unbounded: StatementAnalysis[];
  reasons: string[];
}

export function normalizeSafeMode(value: unknown): SafeModePolicy {
  return Object.hasOwn(safeModeLabels, String(value)) ? value as SafeModePolicy : "silent";
}

/** Decides how much friction a set of statements needs under a connection policy. */
export function evaluateSafety(statements: StatementAnalysis[], policyValue: unknown, options: { warnUnbounded?: boolean } = {}): SafetyDecision {
  const policy = normalizeSafeMode(policyValue);
  const nonRead = statements.filter((statement) => statement.kind !== "read" && statement.kind !== "session");
  const unbounded = options.warnUnbounded === false ? [] : statements.filter((statement) => statement.unbounded.length);
  const reasons: string[] = [];
  let level: SafetyDecision["level"] = "none";
  const scoped = policy.endsWith("-all") ? statements : nonRead;
  if (policy !== "silent" && scoped.length) {
    level = policy.startsWith("confirm") ? "confirm" : "warn";
    reasons.push(`${safeModeLabels[policy]} is on for this connection.`);
  }
  if (unbounded.length) {
    if (level === "none") level = "warn";
    reasons.push(`${unbounded.length === 1 ? "A statement" : `${unbounded.length} statements`} will ${unbounded.flatMap((statement) => statement.unbounded).map((word) => word.toLowerCase()).filter((word, index, all) => all.indexOf(word) === index).join("/")} every row: no WHERE clause.`);
  }
  return { level, statements, unbounded, reasons };
}
