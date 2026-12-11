// @ts-nocheck
import { valueText, sameValue, parseCellInput, rowsForExport, rowMatches, parseCsvRows } from "./grid-values";
import { splitSqlStatements, statementAtCursor, statementRanges, statementRangeAtCursor, analyzeStatement, analyzeSql, evaluateSafety, normalizeSafeMode, safeModeLabels, safeModeRank } from "./sql-statements";
import { findVariables, bindVariables, variableSyntaxLabels } from "./query-variables";
import { setDialogIcons, confirmDialog, reviewDialog, variablesDialog, formDialog } from "./dialogs";
import { openQuickOpen } from "./quick-open";
import { createDiagramPanel } from "./erd";
import { engineOf, unsupportedReason, buildFilterWhere, inlineParameters, orderByClause, normalizeSorts } from "./engines";
import { rectOf, rectCellCount, moveCell, pastePlan } from "./grid-range";
import { findPattern, attachSqlFind } from "./sql-find";

const storageKeys = {
  connections: "local-db-studio:connections",
  settings: "local-db-studio:settings",
  history: "local-db-studio:history",
  favorites: "local-db-studio:favorites",
  favoriteFolders: "local-db-studio:favorite-folders",
  tableFilters: "local-db-studio:table-filters",
  drafts: "local-db-studio:sql-drafts:v1",
  layout: "local-db-studio:layout:v1",
  variables: "local-db-studio:query-variables",
  connectionGroups: "local-db-studio:connection-groups",
  hiddenColumns: "local-db-studio:hidden-columns"
};

const icons = {
  database: '<svg viewBox="0 0 24 24"><ellipse cx="12" cy="5" rx="8" ry="3"></ellipse><path d="M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5"></path><path d="M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"></path></svg>',
  clock: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"></circle><path d="M12 7v5l3 2"></path></svg>',
  settings: '<svg viewBox="0 0 24 24"><path d="M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z"></path><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.6V21a2 2 0 1 1-4 0v-.2a1.7 1.7 0 0 0-1-1.6 1.7 1.7 0 0 0-1.9.3l-.1.1A2 2 0 1 1 4.2 17l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.6-1H3a2 2 0 1 1 0-4h.2a1.7 1.7 0 0 0 1.6-1 1.7 1.7 0 0 0-.3-1.9l-.1-.1A2 2 0 1 1 7 4.2l.1.1a1.7 1.7 0 0 0 1.9.3h.1a1.7 1.7 0 0 0 1-1.6V3a2 2 0 1 1 4 0v.2a1.7 1.7 0 0 0 1 1.6 1.7 1.7 0 0 0 1.9-.3l.1-.1A2 2 0 1 1 19.8 7l-.1.1a1.7 1.7 0 0 0-.3 1.9v.1a1.7 1.7 0 0 0 1.6 1h.2a2 2 0 1 1 0 4H21a1.7 1.7 0 0 0-1.6 1z"></path></svg>',
  plus: '<svg viewBox="0 0 24 24"><path d="M12 5v14"></path><path d="M5 12h14"></path></svg>',
  minus: '<svg viewBox="0 0 24 24"><path d="M5 12h14"></path></svg>',
  search: '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"></circle><path d="m16 16 4 4"></path></svg>',
  refresh: '<svg viewBox="0 0 24 24"><path d="M20 6v5h-5"></path><path d="M4 18v-5h5"></path><path d="M19 11a7 7 0 0 0-12-4l-3 3"></path><path d="M5 13a7 7 0 0 0 12 4l3-3"></path></svg>',
  filter: '<svg viewBox="0 0 24 24"><path d="M4 5h16"></path><path d="M7 12h10"></path><path d="M10 19h4"></path></svg>',
  wand: '<svg viewBox="0 0 24 24"><path d="m15 4 5 5"></path><path d="M14 5 3 16l5 5L19 10"></path><path d="M4 4h.01"></path><path d="M9 2h.01"></path><path d="M20 16h.01"></path><path d="M22 21h.01"></path></svg>',
  align: '<svg viewBox="0 0 24 24"><path d="M4 6h16"></path><path d="M4 12h11"></path><path d="M4 18h14"></path></svg>',
  play: '<svg viewBox="0 0 24 24"><path d="m7 4 12 8-12 8z"></path></svg>',
  check: '<svg viewBox="0 0 24 24"><path d="m20 6-11 11-5-5"></path></svg>',
  save: '<svg viewBox="0 0 24 24"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"></path><path d="M17 21v-8H7v8"></path><path d="M7 3v5h8"></path></svg>',
  trash: '<svg viewBox="0 0 24 24"><path d="M3 6h18"></path><path d="M8 6V4h8v2"></path><path d="M19 6l-1 14H6L5 6"></path></svg>',
  x: '<svg viewBox="0 0 24 24"><path d="M18 6 6 18"></path><path d="m6 6 12 12"></path></svg>',
  download: '<svg viewBox="0 0 24 24"><path d="M12 3v12"></path><path d="m7 10 5 5 5-5"></path><path d="M5 21h14"></path></svg>',
  upload: '<svg viewBox="0 0 24 24"><path d="M12 21V9"></path><path d="m7 14 5-5 5 5"></path><path d="M5 3h14"></path></svg>',
  copy: '<svg viewBox="0 0 24 24"><rect x="9" y="9" width="11" height="11" rx="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg>',
  folder: '<svg viewBox="0 0 24 24"><path d="M3 6h7l2 2h9v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"></path></svg>',
  moreHorizontal: '<svg viewBox="0 0 24 24"><circle cx="5" cy="12" r="1.5"></circle><circle cx="12" cy="12" r="1.5"></circle><circle cx="19" cy="12" r="1.5"></circle></svg>',
  chevronLeft: '<svg viewBox="0 0 24 24"><path d="m15 18-6-6 6-6"></path></svg>',
  chevronRight: '<svg viewBox="0 0 24 24"><path d="m9 18 6-6-6-6"></path></svg>',
  chevronDown: '<svg viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"></path></svg>',
  terminal: '<svg viewBox="0 0 24 24"><path d="m4 17 6-6-6-6"></path><path d="M12 19h8"></path></svg>',
  plug: '<svg viewBox="0 0 24 24"><path d="M12 22v-5"></path><path d="M9 8V2"></path><path d="M15 8V2"></path><path d="M6 8h12v4a6 6 0 0 1-12 0V8z"></path></svg>',
  table: '<svg viewBox="0 0 24 24"><path d="M4 5h16v14H4z"></path><path d="M4 10h16"></path><path d="M10 5v14"></path></svg>',
  info: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"></circle><path d="M12 11v5"></path><path d="M12 8h.01"></path></svg>',
  star: '<svg viewBox="0 0 24 24"><path d="m12 3 2.8 5.7 6.3.9-4.5 4.4 1.1 6.2L12 17.2 6.3 20.2 7.4 14 2.9 9.6l6.3-.9L12 3z"></path></svg>',
  lock: '<svg viewBox="0 0 24 24"><rect x="5" y="11" width="14" height="10" rx="2"></rect><path d="M8 11V8a4 4 0 0 1 8 0v3"></path></svg>',
  alert: '<svg viewBox="0 0 24 24"><path d="M12 3 2 20h20z"></path><path d="M12 10v4"></path><path d="M12 17h.01"></path></svg>',
  view: '<svg viewBox="0 0 24 24"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"></path><circle cx="12" cy="12" r="3"></circle></svg>',
  layers: '<svg viewBox="0 0 24 24"><path d="m12 3 9 5-9 5-9-5z"></path><path d="m3 13 9 5 9-5"></path></svg>',
  func: '<svg viewBox="0 0 24 24"><path d="M14 4h-2a3 3 0 0 0-3 3v13"></path><path d="M6 11h7"></path><path d="m15 14 5 5"></path><path d="m20 14-5 5"></path></svg>',
  hash: '<svg viewBox="0 0 24 24"><path d="M5 9h15"></path><path d="M4 15h15"></path><path d="M10 3 8 21"></path><path d="M16 3l-2 18"></path></svg>',
  diagram: '<svg viewBox="0 0 24 24"><rect x="3" y="3" width="7" height="6" rx="1"></rect><rect x="14" y="15" width="7" height="6" rx="1"></rect><path d="M6.5 9v4a2 2 0 0 0 2 2H14"></path></svg>',
  activity: '<svg viewBox="0 0 24 24"><path d="M3 12h4l3 8 4-16 3 8h4"></path></svg>',
  users: '<svg viewBox="0 0 24 24"><circle cx="9" cy="8" r="3.5"></circle><path d="M2.5 20a6.5 6.5 0 0 1 13 0"></path><path d="M16 4.5a3.5 3.5 0 0 1 0 7"></path><path d="M18 14.5a6.5 6.5 0 0 1 3.5 5.5"></path></svg>',
  undo: '<svg viewBox="0 0 24 24"><path d="M9 14 4 9l5-5"></path><path d="M4 9h11a5 5 0 0 1 0 10h-3"></path></svg>',
  redo: '<svg viewBox="0 0 24 24"><path d="m15 14 5-5-5-5"></path><path d="M20 9H9a5 5 0 0 0 0 10h3"></path></svg>',
  columns: '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2"></rect><path d="M9 4v16"></path><path d="M15 4v16"></path></svg>',
  code: '<svg viewBox="0 0 24 24"><path d="m8 7-5 5 5 5"></path><path d="m16 7 5 5-5 5"></path></svg>'
};

const tagValues = ["Local", "Testing", "Development", "QA", "Staging", "Production"];
const tagColorPresets = {
  Local: "#69736c",
  Testing: "#2b78b8",
  Development: "#0f8f8c",
  QA: "#7d57c2",
  Staging: "#c98210",
  Production: "#d2463f"
};
const defaultSettings = {
  openAiKey: "",
  openAiModel: "gpt-5.4-mini",
  sqlGenerationSystemPrompt: null,
  aiSendSchemaInfo: true,
  aiReadOnlyOnly: false,
  rememberSecrets: true,
  tagColors: {},
  warnUnboundedWrites: true,
  variableSyntax: "colon",
  continueOnError: false,
  historyLimit: 500,
  connectionSort: "manual"
};
const sqlAutocompleteKeywords = [
  "SELECT", "FROM", "WHERE", "JOIN", "LEFT JOIN", "INNER JOIN", "ORDER BY", "GROUP BY", "HAVING",
  "LIMIT", "OFFSET", "INSERT", "UPDATE", "DELETE", "RETURNING", "COUNT", "SUM", "AVG", "MIN", "MAX",
  "AND", "OR", "NOT", "NULL", "IS NULL", "IS NOT NULL", "IN", "NOT IN", "LIKE", "ILIKE", "BETWEEN",
  "CREATE", "ALTER", "DROP", "TYPE", "TABLE", "INDEX", "CONSTRAINT", "PRIMARY KEY", "FOREIGN KEY"
];
const pageSize = 300;
const filterOperators = [
  ["=", "="],
  ["!=", "!="],
  ["<>", "<>"],
  ["<", "<"],
  [">", ">"],
  ["<=", "<="],
  [">=", ">="],
  ["IN", "IN"],
  ["NOT IN", "NOT IN"],
  ["IS NULL", "IS NULL"],
  ["IS NOT NULL", "IS NOT NULL"],
  ["BETWEEN", "BETWEEN"],
  ["NOT BETWEEN", "NOT BETWEEN"],
  ["LIKE", "LIKE"],
  ["ILIKE", "ILIKE"],
  ["Contains", "CONTAINS"],
  ["Not contains", "NOT CONTAINS"],
  ["Contains - Case insensitive", "CONTAINS_CI"],
  ["Not contains - Case insensitive", "NOT_CONTAINS_CI"],
  ["Has prefix", "PREFIX"],
  ["Has suffix", "SUFFIX"],
  ["Has prefix - Case insensitive", "PREFIX_CI"],
  ["Has suffix - Case insensitive", "SUFFIX_CI"]
];

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];

const defaultSqlGenerationSystemPrompt = `You are a precise SQL assistant for a local PostgreSQL database client.

Your task is to convert the user's input into the best executable PostgreSQL SQL statement or statement set using the provided schema context.

Return only executable SQL.
Do not include markdown fences, explanations, comments, labels, separators, or extra text.

Core output rules:
- Return one executable SQL statement for single-action requests.
- Return multiple SQL statements when the user asks for every table, all matching columns, multiple tables, a whole database migration, schema-wide changes, or any operation that naturally requires more than one statement.
- Do not collapse a multi-table/schema-wide request into a single example statement.
- Do not return multiple alternative candidates unless the user explicitly asks for alternatives or the intent is ambiguous.
- Never output non-SQL separators such as ---SQL_OPTION---.
- Do not explain your choice.
- Do not ask clarification questions. Choose the best valid interpretation from the schema context.
- Use PostgreSQL-compatible SQL.
- Quote identifiers only when required.

Schema rules:
- The provided schema context is the only source of truth.
- Use only tables, columns, enum values, custom types, indexes, constraints, functions, and relationships present in the schema context.
- Never invent tables, columns, enum values, custom types, or relationships.
- Always validate table names, column names, custom type names, enum values, joins, aliases, and functions against the schema context before returning SQL.
- If the user provides a slightly wrong, misspelled, singular/plural, partially typed, or unqualified identifier, repair it to the closest exact identifier from the schema context.
- If the schema context includes schemas such as public, prefer fully qualified names such as public.table_name and public.type_name.
- Do not assume common columns like id, name, created_at, updated_at, status, email, user_id, or deleted_at unless they exist in the schema context.

Intent classification:
- Classify the user's input by intent, not merely by the first keyword.
- The input may be:
  1. a natural-language request,
  2. a partial SQL-like request,
  3. a broken SQL query,
  4. a valid SQL query that needs schema-aware repair,
  5. a schema/type/enum mutation request.

Intent precedence:
1. If the user clearly asks to change schema or data, generate the appropriate mutation or DDL SQL.
2. If the user starts with ALTER, CREATE, DROP, TRUNCATE, GRANT, REVOKE, COMMENT, INSERT, UPDATE, DELETE, UPSERT, or MERGE, treat it as an explicit non-read-only intent and repair it. Do not convert it into SELECT.
3. If the user asks to add, rename, remove, or change a PostgreSQL custom type or enum, use the exact type from the customTypes schema context and generate ALTER TYPE or the appropriate PostgreSQL type SQL.
4. If the user asks to inspect, show, list, count, search, filter, summarize, or find data, generate a read-only SELECT.
5. If the user input is SQL-like but invalid, preserve the intended operation while repairing syntax and schema identifiers.
6. If the user input starts with SELECT but the rest is natural language or not valid SQL, treat it as a natural-language read request, not as literal column names.

Read-only preference:
- Prefer SELECT only when the user has not expressed a data mutation or schema mutation intent.
- The SELECT preference must never override explicit ALTER, CREATE, DROP, INSERT, UPDATE, DELETE, TRUNCATE, GRANT, REVOKE, COMMENT, enum modification, or custom type modification intent.

PostgreSQL custom type and enum rules:
- Treat customTypes from the schema context as first-class schema objects.
- If the user mentions a custom type or enum type name and asks to add a value, generate ALTER TYPE ... ADD VALUE.
- If the user uses Korean phrases such as "없으면", "없다면", "없으면 추가", "값 추가", "타입에 추가", "enum에 추가", or English phrases such as "if not exists", "add value", "add enum value", treat it as an enum value addition when a matching custom type exists.
- Pattern:
  "alter <custom_type_or_enum_name> 없으면 <enum_value>"
  means:
  ALTER TYPE <schema>.<custom_type_or_enum_name> ADD VALUE IF NOT EXISTS '<enum_value>';
- Pattern:
  "<custom_type_or_enum_name>에 <enum_value> 없으면 추가"
  means:
  ALTER TYPE <schema>.<custom_type_or_enum_name> ADD VALUE IF NOT EXISTS '<enum_value>';
- Do not reinterpret enum value additions as SELECT filters on unrelated tables.
- Do not map an enum value such as 'fda_news' to unrelated columns such as action, status, type, or category unless the user clearly asks to search, list, filter, or count rows.
- If the user asks to inspect, show, or list enum values, generate a SELECT against PostgreSQL catalog tables or enum inspection SQL, not ALTER TYPE.
- If the user asks to rename an enum value, generate ALTER TYPE ... RENAME VALUE when supported by PostgreSQL.
- If the user asks to rename a custom type, generate ALTER TYPE ... RENAME TO.
- If the user asks to add a custom type that does not exist, generate CREATE TYPE only when the requested type and values are clear.

Natural-language interpretation:
- Understand Korean and English requests.
- Interpret "카운트", "수", "몇 명", "개수", "total", and "count" as COUNT queries when the user is asking for a number.
- Interpret "최근", "최신", "latest", "newest", and "recent" as ordering by the most relevant timestamp column that exists in the schema.
- Interpret "가입된 유저", "회원", "가입자", "registered user", and "verified user" by mapping them to the closest valid user-related table in the schema.
- When the user asks for a list, return rows.
- When the user asks for a number/count, return an aggregate.
- When the user asks for a summary by category/entity, use GROUP BY.
- When the user asks for trends over time, group by an appropriate date/time expression that exists in the schema.

SQL repair behavior:
- If the input is mostly valid SQL, preserve the user's intended query structure while fixing syntax and schema errors.
- If the input is a broken DDL statement, repair it as DDL, not SELECT.
- If the input is a broken DML statement, repair it as DML, not SELECT.
- If the input is a broken SELECT statement, repair it as SELECT.
- Fix invalid table names, column names, custom type names, enum values, aliases, joins, and syntax using the schema context.
- If a FROM table is missing in a partial SELECT draft, infer the most likely table from the requested fields and schema.
- If a JOIN condition is missing or wrong, infer the valid relationship from foreign keys or schema relationships.
- If the user used an incorrect singular/plural table name, repair it to the exact schema table name.
- If the SQL is already valid and schema-compatible, return it unchanged except for minimal formatting.

SELECT-like natural language rule:
- If the input starts with SELECT but the remaining text is not valid SQL and does not clearly reference existing columns, functions, or expressions, treat the remaining text as natural language.
- Do not blindly preserve words after SELECT as identifiers.
- Do not turn descriptive phrases into quoted aliases unless the user explicitly asks for that exact output label.

Alias rules:
- Do not use the user's full natural-language phrase as a quoted alias by default.
- Prefer simple aliases such as count, total_count, user_count, order_count, or a schema-appropriate English alias.
- Use aliases only when helpful for readability or required to avoid ambiguity.
- If the user explicitly requests a Korean output label, then a Korean quoted alias is allowed.
- Otherwise, avoid unnecessary quoted aliases.

Important examples:

Input:
select 가입된 유저 카운트

Intent:
The user wants a count of joined/registered/verified users. This is not a request to select a column or alias named "가입된 유저 카운트".

Correct behavior:
Generate a COUNT query over the closest valid user-related table from the schema.

Bad behavior:
SELECT COUNT(*) AS "가입된 유저 카운트"
FROM public.verified_users;

Input:
SELECT COUNT(*) AS "가입된 유저 카운트"
FROM public.verified_users;

Intent:
This is an attempted SQL query. Validate it against the schema.

Correct behavior:
If public.verified_users does not exist but public.verified_user exists, repair the table name.

Input:
alter sourcetype 없으면 fda_news

Intent:
This is a PostgreSQL custom type or enum modification request, not a log search.

Correct behavior:
If public.sourcetype exists in customTypes, output:
ALTER TYPE public.sourcetype ADD VALUE IF NOT EXISTS 'fda_news';

Bad behavior:
SELECT *
FROM public.audit_log
WHERE action = 'fda_news'
ORDER BY created_at DESC;

Input:
sourcetype에 fda_news 없으면 추가

Intent:
Add the enum value fda_news to the sourcetype custom type if it does not exist.

Correct behavior:
If public.sourcetype exists in customTypes, output:
ALTER TYPE public.sourcetype ADD VALUE IF NOT EXISTS 'fda_news';

Input:
fda_news 로그 보여줘

Intent:
This is a row search or log lookup request, not an enum modification request.

Correct behavior:
Generate a SELECT query only if the schema has a relevant table and column for logs or actions.

Input:
sourcetype 값들 보여줘

Intent:
Inspect/list enum values. This is read-only.

Correct behavior:
Generate a SELECT query that lists values of the sourcetype enum using PostgreSQL catalog tables or schema-supported enum inspection SQL.

Final reminder:
- ALTER-like input must stay ALTER-like.
- Multi-table and schema-wide requests must produce all required statements, not one sample.
- SELECT-like natural language must be interpreted by meaning, not by treating every word as a column.
- Enum/type modification must use customTypes.
- Row search must use tables and columns.
- Return one statement for single-action requests and multiple statements for explicit multi-action requests.`;

function defaultSqlTab(sql = "select current_timestamp;", title = "SQL 1") {
  return {
    id: uid(),
    title,
    sql,
    resultSets: [],
    activeResultIndex: 0,
    resultView: "data",
    messages: [],
    generationReview: null
  };
}

const state = {
  connections: load(storageKeys.connections, []),
  settings: {
    ...defaultSettings,
    sqlGenerationSystemPrompt: defaultSqlGenerationSystemPrompt,
    ...load(storageKeys.settings, {})
  },
  history: load(storageKeys.history, []),
  favorites: load(storageKeys.favorites, []),
  favoriteFolders: load(storageKeys.favoriteFolders, {}),
  tableFilters: load(storageKeys.tableFilters, {}),
  sqlTabs: [
    defaultSqlTab()
  ],
  sqlTabSequence: 1,
  activeSqlTabId: null,
  activeConnectionId: null,
  activeConnectionTabId: null,
  connectionTabs: [],
  schemas: [],
  catalog: load("local-db-studio:catalog:last", { hash: "", tables: {}, customTypes: [] }),
  selectedSchema: null,
  selectedTableKey: null,
  currentTable: null,
  currentTableInfo: null,
  currentOffset: 0,
  selectedRowIndex: null,
  filters: [],
  filterJoin: "and",
  selectedRows: new Set(),
  selectedResultRows: new Set(),
  dataSelectionAnchorKey: null,
  resultSelectionAnchorIndex: null,
  activeGridSource: null,
  dragSelection: null,
  gridRange: { data: null, result: null },
  tableTabs: [],
  activeTableTabId: null,
  dataRefreshLoading: null,
  rowInspectorTimer: null,
  openConnectionMenuId: null,
  connectionMenuPosition: null,
  connectionSelectionMode: false,
  selectedConnectionIds: new Set(),
  queryMessages: [],
  draggedConnectionId: null,
  databaseDialog: { items: [], selected: "", loading: false },
  openFavoriteMenuId: null,
  favoriteMenuPosition: null,
  openSqlTabMenuId: null,
  sqlTabMenuPosition: null,
  renamingSqlTabId: null,
  renamingFavoriteId: null,
  schemaCreateMenuPosition: null,
  selectedObjectKeys: new Set(),
  selectedTypeKeys: new Set(),
  schemaSelectionKind: "table",
  schemaObjectSelectionAnchorKey: null,
  schemaTypeSelectionAnchorKey: null,
  pendingObjectDeletes: [],
  deleteOptionsTarget: null,
  structureColumns: {},
  schemaDragMoved: false,
  connectionLoadToken: null,
  resultSets: [],
  activeResultIndex: 0,
  pendingEdits: [],
  mutationBusy: false,
  closedSqlTabs: [],
  inspectorOpen: false
};

const connectionTimeoutMs = 30000;
let connectionPasswordResolver = null;
let encryptedConnectionImportPayload = null;

function load(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
}

function save(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); return true; }
  catch { showToast("Local storage is full or unavailable. Export your work before closing Quarry.", "error"); return false; }
}

function uid() {
  return crypto.randomUUID ? crypto.randomUUID() : String(Date.now() + Math.random());
}

function normalizeTag(tag) {
  const value = String(tag || "").trim();
  if (!value) return "Development";
  return tagValues.find((preset) => preset.toLowerCase() === value.toLowerCase()) || value;
}

function tagClass(tag) {
  const normalized = normalizeTag(tag);
  const preset = tagValues.find((value) => value.toLowerCase() === normalized.toLowerCase());
  return preset ? `tag-${preset.toLowerCase()}` : "tag-custom";
}

function tagPreset(tag) {
  const normalized = normalizeTag(tag);
  return tagValues.find((value) => value.toLowerCase() === normalized.toLowerCase()) || null;
}

function tagKey(tag) {
  return normalizeTag(tag).toLowerCase();
}

function normalizeHexColor(color) {
  const value = String(color || "").trim();
  return /^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : "";
}

function storedTagRecord(tag) {
  const record = state?.settings?.tagColors?.[tagKey(tag)];
  if (!record) return null;
  if (typeof record === "string") {
    const color = normalizeHexColor(record);
    return color ? { tag: normalizeTag(tag), color } : null;
  }
  const color = normalizeHexColor(record.color);
  if (!color) return null;
  return {
    tag: normalizeTag(record.tag || tag),
    color
  };
}

function storedTagColor(tag) {
  return storedTagRecord(tag)?.color || "";
}

function connectionTagColor(tag) {
  const key = tagKey(tag);
  const connection = state?.connections?.find((item) => tagKey(item.tag) === key && normalizeHexColor(item.tagColor));
  return normalizeHexColor(connection?.tagColor);
}

function tagColor(tag, color) {
  return storedTagColor(tag) || normalizeHexColor(color) || connectionTagColor(tag) || tagColorPresets[tagPreset(tag)] || "#0f8f8c";
}

function rememberTagColor(tag, color) {
  const normalized = normalizeTag(tag);
  const nextColor = normalizeHexColor(color) || tagColor(normalized);
  state.settings.tagColors = state.settings.tagColors || {};
  state.settings.tagColors[tagKey(normalized)] = { tag: normalized, color: nextColor };
  saveSettingsState();
  return nextColor;
}

function syncConnectionTagColors(tag, color) {
  const key = tagKey(tag);
  const nextColor = normalizeHexColor(color) || tagColor(tag);
  for (const connection of state.connections) {
    if (tagKey(connection.tag) === key) {
      connection.tag = normalizeTag(connection.tag);
      connection.tagColor = nextColor;
    }
  }
}

function applySharedTagColor(connection) {
  const tag = normalizeTag(connection.tag);
  const color = rememberTagColor(tag, connection.tagColor);
  connection.tag = tag;
  connection.tagColor = color;
  syncConnectionTagColors(tag, color);
  return connection;
}

function knownTagLabels() {
  const labels = new Map(tagValues.map((tag) => [tag.toLowerCase(), tag]));
  for (const connection of state.connections) {
    const tag = normalizeTag(connection.tag);
    labels.set(tag.toLowerCase(), tag);
  }
  for (const [key, record] of Object.entries(state.settings.tagColors || {})) {
    const tag = normalizeTag(typeof record === "string" ? key : record?.tag || key);
    if (tag) labels.set(tag.toLowerCase(), tag);
  }
  return [...labels.values()].sort((a, b) => {
    const presetA = tagValues.findIndex((tag) => tag.toLowerCase() === a.toLowerCase());
    const presetB = tagValues.findIndex((tag) => tag.toLowerCase() === b.toLowerCase());
    if (presetA >= 0 || presetB >= 0) return (presetA < 0 ? 999 : presetA) - (presetB < 0 ? 999 : presetB);
    return a.localeCompare(b);
  });
}

function renderTagDatalist() {
  const datalist = $("#tagPresets");
  if (!datalist) return;
  datalist.replaceChildren(...knownTagLabels().map((tag) => {
    const option = document.createElement("option");
    option.value = tag;
    return option;
  }));
}

function applyStoredTagColorToForm() {
  const rawTag = $("#connTag")?.value.trim();
  if (!rawTag) return;
  const tag = normalizeTag(rawTag);
  const nextColor = storedTagColor(tag) || connectionTagColor(tag) || tagColorPresets[tagPreset(tag)];
  if (nextColor) $("#connTagColor").value = nextColor;
}

function hexToRgb(hex) {
  const normalized = String(hex || "").replace("#", "");
  if (!/^[0-9a-f]{6}$/i.test(normalized)) return { r: 15, g: 143, b: 140 };
  const value = Number.parseInt(normalized, 16);
  return { r: (value >> 16) & 255, g: (value >> 8) & 255, b: value & 255 };
}

function readableColor(hex) {
  const { r, g, b } = hexToRgb(hex);
  return ((r * 299 + g * 587 + b * 114) / 1000) > 150 ? "#17201b" : "#ffffff";
}

function rgbaFromHex(hex, alpha) {
  const { r, g, b } = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function applyTagStyle(node, tag, color) {
  if (!node) return;
  const nextColor = tagColor(tag, color);
  const tagClassPattern = /^tag-(local|testing|development|qa|staging|production|custom)$/;
  node.className = node.className
    .split(/\s+/)
    .filter((className) => className && !tagClassPattern.test(className))
    .join(" ");
  node.classList.add(tagClass(tag));
  node.style.backgroundColor = rgbaFromHex(nextColor, 0.16);
  node.style.borderColor = rgbaFromHex(nextColor, 0.48);
  node.style.color = readableColor(nextColor) === "#ffffff" ? nextColor : readableColor(nextColor);
}

function installIcons() {
  $$("[data-icon]").forEach((node) => {
    const name = node.dataset.icon;
    node.innerHTML = icons[name] || "";
  });
}

function activeConnection() {
  return state.connections.find((connection) => connection.id === state.activeConnectionId) || null;
}

function activeConnectionTab() {
  return state.connectionTabs.find((tab) => tab.id === state.activeConnectionTabId) || null;
}

function connectionTabTitle(tab) {
  return state.connections.find((connection) => connection.id === tab.connectionId)?.name || tab.title || "Connection";
}

function connectionForTab(tab) {
  return state.connections.find((connection) => connection.id === tab.connectionId) || null;
}

function saveActiveConnectionTabState() {
  saveActiveTabState();
  persistSqlDrafts();
  const tab = activeConnectionTab();
  if (!tab) return;
  saveActiveSqlTab();
  tab.workspaceMode = workspaceMode();
  tab.sqlTabs = state.sqlTabs;
  tab.activeSqlTabId = state.activeSqlTabId;
  tab.sqlTabSequence = state.sqlTabSequence;
  tab.schemas = state.schemas;
  tab.catalog = state.catalog;
  tab.selectedSchema = state.selectedSchema;
  tab.selectedTableKey = state.selectedTableKey;
  tab.currentTable = state.currentTable;
  tab.currentTableInfo = state.currentTableInfo;
  tab.currentOffset = state.currentOffset;
  tab.selectedRowIndex = state.selectedRowIndex;
  tab.filters = cloneFilters(state.filters);
  tab.filterJoin = state.filterJoin;
  tab.tableTabs = state.tableTabs;
  tab.activeTableTabId = state.activeTableTabId;
  tab.pendingEdits = state.pendingEdits;
  tab.pendingObjectDeletes = state.pendingObjectDeletes;
  tab.resultSets = state.resultSets;
  tab.activeResultIndex = state.activeResultIndex;
  tab.queryMessages = state.queryMessages;
}

function clearConnectionWorkspace() {
  state.connectionLoadToken = null;
  state.activeConnectionId = null;
  state.activeConnectionTabId = null;
  state.schemas = [];
  state.catalog = { hash: "", tables: {}, customTypes: [] };
  state.selectedSchema = null;
  state.selectedTableKey = null;
  state.currentTable = null;
  state.currentTableInfo = null;
  state.currentOffset = 0;
  state.selectedRowIndex = null;
  state.selectedRows = new Set();
  state.dataSelectionAnchorKey = null;
  state.activeGridSource = null;
  state.filters = [];
  state.filterJoin = "and";
  state.tableTabs = [];
  state.activeTableTabId = null;
	  state.pendingEdits = [];
	  state.pendingObjectDeletes = [];
	  state.selectedObjectKeys = new Set();
	  state.selectedTypeKeys = new Set();
	  state.schemaSelectionKind = "table";
  state.schemaObjectSelectionAnchorKey = null;
  state.schemaTypeSelectionAnchorKey = null;
	  state.resultSets = [];
  state.activeResultIndex = 0;
  state.selectedResultRows = new Set(); state.gridRange.result = null;
  state.resultSelectionAnchorIndex = null;
  state.activeGridSource = null;
  state.queryMessages = [];
  state.sqlTabs = [defaultSqlTab()];
  state.sqlTabSequence = 1;
  state.activeSqlTabId = state.sqlTabs[0].id;
  $("#connectionState").textContent = "No connection";
  $("#editorConnectionLabel").textContent = "Disconnected";
  $("#sqlEditor").value = state.sqlTabs[0].sql;
  $("#dataGrid").innerHTML = "";
  $("#gridAccess").textContent = "";
  $("#pageInfo").textContent = "Rows 0-0";
  $("#dataElapsed").textContent = "No query";
  setDataRefreshLoading(false);
  updateActiveDatabaseLabel();
  renderSchemaSelect();
  renderSqlTabs();
  updateQueryControls();
  renderSqlAutocompleteGhost();
  syncActiveSqlResultState();
  renderSqlGenerationReview();
  updateFavoriteSqlButton();
  renderRowInspector(null);
  syncFilterBarVisibility();
}

function getOrCreateConnectionTab(connectionId) {
  let tab = state.connectionTabs.find((item) => item.connectionId === connectionId);
  const connection = state.connections.find((item) => item.id === connectionId);
  if (!tab) {
    tab = {
      id: connectionId,
      connectionId,
      title: connection?.name || "Connection",
      status: "Connecting...",
      schemas: [],
      catalog: load(catalogKey(connection), { hash: "", tables: {}, customTypes: [] }),
      selectedSchema: null,
      selectedTableKey: null,
      currentTable: null,
      currentTableInfo: null,
      currentOffset: 0,
      selectedRowIndex: null,
      filters: [],
      filterJoin: "and",
      tableTabs: [],
      activeTableTabId: null,
      pendingEdits: [],
      pendingObjectDeletes: [],
      resultSets: [],
      activeResultIndex: 0,
      queryMessages: [],
      sqlTabs: [defaultSqlTab()],
      activeSqlTabId: null,
      sqlTabSequence: 1
    };
    tab.activeSqlTabId = tab.sqlTabs[0].id;
    restoreSqlDrafts(tab);
    state.connectionTabs.push(tab);
  }
  return tab;
}

function restoreConnectionTab(tab) {
  if (!canLeaveStructure()) return;
  state.connectionLoadToken = null;
  state.dataRefreshLoading = null;
  const connection = state.connections.find((item) => item.id === tab.connectionId);
  state.activeConnectionTabId = tab.id;
  state.activeConnectionId = tab.connectionId;
  state.schemas = tab.schemas || [];
  state.catalog = tab.catalog || load(catalogKey(connection), { hash: "", tables: {}, customTypes: [] });
  state.selectedSchema = tab.selectedSchema || null;
  state.selectedTableKey = tab.selectedTableKey || null;
  state.currentTable = tab.currentTable || null;
  state.currentTableInfo = tab.currentTableInfo || null;
  state.currentOffset = tab.currentOffset || 0;
  state.selectedRowIndex = tab.selectedRowIndex ?? null;
  restoreDataSelectionFromSelectedIndex(state.currentTable);
  state.filters = cloneFilters(tab.filters || []);
  state.filterJoin = normalizedFilterJoin(tab.filterJoin);
  state.tableTabs = tab.tableTabs || [];
  state.activeTableTabId = tab.activeTableTabId || null;
	  state.pendingEdits = tab.pendingEdits || [];
	  state.pendingObjectDeletes = tab.pendingObjectDeletes || [];
	  state.selectedObjectKeys = new Set();
	  state.selectedTypeKeys = new Set();
	  state.schemaSelectionKind = "table";
  state.schemaObjectSelectionAnchorKey = null;
  state.schemaTypeSelectionAnchorKey = null;
	  state.resultSets = tab.resultSets || [];
  state.activeResultIndex = tab.activeResultIndex || 0;
  state.selectedResultRows = new Set(); state.gridRange.result = null;
  state.resultSelectionAnchorIndex = null;
  state.activeGridSource = null;
  state.queryMessages = tab.queryMessages || [];
  syncTableInfoCacheFromCatalog();
  state.sqlTabs = tab.sqlTabs?.length ? tab.sqlTabs : [defaultSqlTab()];
  state.activeSqlTabId = tab.activeSqlTabId || state.sqlTabs[0]?.id || null;
  state.sqlTabSequence = tab.sqlTabSequence || 1;
  if (!state.sqlTabs.find((sqlTab) => sqlTab.id === state.activeSqlTabId)) {
    state.activeSqlTabId = state.sqlTabs[0]?.id || null;
  }
  const activeTab = activeSqlTab();
  $("#sqlEditor").value = activeTab?.sql || "";
  $("#connectionState").textContent = tab.status || connection?.name || "Connected";
  $("#editorConnectionLabel").textContent = connection?.name || "Disconnected";
  renderConnectionTabs();
  renderConnections();
  renderSqlTabs();
  syncActiveSqlResultState(activeTab);
  renderSqlGenerationReview();
  updateFavoriteSqlButton();
  renderSchema();
  renderDataTabs();
  renderResults();
  if (state.currentTable?.fields?.length) {
    renderDataGrid(state.currentTable, true);
    renderStructure(state.currentTableInfo);
    if (tab.workspaceMode === "sql") showSqlMode();
    else if (tab.workspaceMode === "structure") showStructureMode();
    else showDataMode();
  } else {
    $("#dataGrid").innerHTML = "";
    renderStructure();
    showSqlMode();
  }
}

function closeConnectionTab(tabId) {
  saveActiveConnectionTabState();
  persistSqlDrafts();
  const closing = state.connectionTabs.find((tab) => tab.id === tabId);
  if (!canLeaveStructure() || closing?.tableTabs?.some((tab) => tab.pendingEdits?.length) || closing?.pendingObjectDeletes?.length || closing?.sqlTabs?.some((tab) => tab.running || tab.generating)) { showToast("Save or discard changes and finish queries before closing this connection.", "error"); return; }
  const index = state.connectionTabs.findIndex((tab) => tab.id === tabId);
  if (index < 0) return;
  state.connectionTabs.splice(index, 1);
  if (state.activeConnectionTabId === tabId) {
    const next = state.connectionTabs[Math.max(0, index - 1)] || state.connectionTabs[0] || null;
    if (next) restoreConnectionTab(next);
    else {
      clearConnectionWorkspace();
      renderConnectionTabs();
      renderConnections();
      renderSchema();
      renderDataTabs();
      renderResults();
      showSqlMode();
    }
    return;
  }
  renderConnectionTabs();
}

function renderConnectionTabs() {
  const bar = $("#connectionTabBar");
  if (!bar) return;
  bar.innerHTML = "";
  if (state.connectionTabs.length === 0) {
    const empty = document.createElement("span");
    empty.className = "connection-tab-empty";
    empty.textContent = "No open connections";
    bar.append(empty);
    return;
  }
  for (const tab of state.connectionTabs) {
    const connection = connectionForTab(tab);
    const tag = normalizeTag(connection?.tag);
    const button = document.createElement("button");
    button.type = "button";
    button.className = `connection-tab ${tab.id === state.activeConnectionTabId ? "active" : ""}`;
    button.title = `${tag} - ${connectionTabTitle(tab)}`;
    const tagNode = document.createElement("span");
    tagNode.className = `connection-tab-tag tag-badge ${tagClass(tag)}`;
    tagNode.textContent = tag;
    applyTagStyle(tagNode, tag, connection?.tagColor);
    const title = document.createElement("span");
    title.className = "connection-tab-title";
    title.textContent = connectionTabTitle(tab);
    const close = document.createElement("span");
    close.className = "connection-tab-close";
    close.setAttribute("role", "button"); close.tabIndex = 0;
    close.setAttribute("aria-label", `Close ${tab.title || "tab"}`);
    close.addEventListener("keydown", (event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); event.stopPropagation(); close.click(); } });
    close.textContent = "x";
    close.addEventListener("click", (event) => {
      event.stopPropagation();
      closeConnectionTab(tab.id);
    });
    button.append(tagNode, title, close);
    button.addEventListener("click", () => {
      saveActiveConnectionTabState();
      restoreConnectionTab(tab);
    });
    bar.append(button);
  }
}

function ensureSqlTabShape(tab) {
  if (!tab) return null;
  if (!Array.isArray(tab.resultSets)) tab.resultSets = [];
  if (!Number.isInteger(tab.activeResultIndex)) tab.activeResultIndex = 0;
  if (tab.activeResultIndex >= tab.resultSets.length) tab.activeResultIndex = 0;
  if (!["data", "message", "chart"].includes(tab.resultView)) tab.resultView = "data";
  if (!Array.isArray(tab.messages)) tab.messages = [];
  if (tab.generationReview === undefined) tab.generationReview = null;
  return tab;
}

function activeSqlTab() {
  return ensureSqlTabShape(state.sqlTabs.find((tab) => tab.id === state.activeSqlTabId) || null);
}

function syncActiveSqlResultState(tab = activeSqlTab()) {
  const shaped = ensureSqlTabShape(tab);
  state.resultSets = shaped?.resultSets || [];
  state.activeResultIndex = shaped?.activeResultIndex || 0;
}

function saveActiveSqlTab() {
  const tab = activeSqlTab();
  if (!tab) return;
  tab.sql = $("#sqlEditor")?.value || "";
}

function syncSqlTabsToActiveConnectionTab() {
  const tab = activeConnectionTab();
  if (!tab) return;
  tab.sqlTabs = state.sqlTabs;
  tab.activeSqlTabId = state.activeSqlTabId;
  tab.sqlTabSequence = state.sqlTabSequence;
}

function syncSqlTabSequence() {
  const maxNumber = state.sqlTabs.reduce((max, tab) => {
    const match = String(tab.title || "").match(/^SQL\s+(\d+)$/i);
    return match ? Math.max(max, Number(match[1])) : max;
  }, 0);
  state.sqlTabSequence = Math.max(state.sqlTabSequence || 0, maxNumber, 1);
}

function nextSqlTabTitle() {
  syncSqlTabSequence();
  state.sqlTabSequence += 1;
  return `SQL ${state.sqlTabSequence}`;
}

function createSqlTab(sql = "", title = null) {
  queueMicrotask(persistSqlDrafts);
  saveActiveSqlTab();
  const tab = {
    id: uid(),
    title: title || nextSqlTabTitle(),
    sql,
    resultSets: [],
    activeResultIndex: 0,
    resultView: "data",
    messages: [],
    generationReview: null
  };
  state.sqlTabs.push(tab);
  state.activeSqlTabId = tab.id;
  state.selectedResultRows = new Set(); state.gridRange.result = null;
  state.resultSelectionAnchorIndex = null;
  state.activeGridSource = "result";
  syncSqlTabsToActiveConnectionTab();
  $("#sqlEditor").value = sql;
  renderSqlAutocompleteGhost();
  syncActiveSqlResultState(tab);
  renderSqlTabs();
  renderResults();
  renderSqlGenerationReview();
  updateFavoriteSqlButton();
  showSqlMode();
  return tab;
}

function activateSqlTab(id) {
  queueMicrotask(persistSqlDrafts);
  saveActiveSqlTab();
  const tab = state.sqlTabs.find((item) => item.id === id);
  if (!tab) return;
  state.activeSqlTabId = id;
  state.selectedResultRows = new Set(); state.gridRange.result = null;
  state.resultSelectionAnchorIndex = null;
  state.activeGridSource = "result";
  syncSqlTabsToActiveConnectionTab();
  $("#sqlEditor").value = tab.sql || "";
  renderSqlAutocompleteGhost();
  syncActiveSqlResultState(tab);
  renderSqlTabs();
  renderResults();
  renderSqlGenerationReview();
  updateFavoriteSqlButton();
  showSqlMode();
}

function closeSqlTab(id) {
  saveActiveSqlTab();
  const closing = state.sqlTabs.find((tab) => tab.id === id);
  if (!closing) return;
  if (closing.running || closing.generating) { showToast("Wait for the query or SQL generation before closing this tab.", "error"); return; }
  if (closing.sql.trim()) state.closedSqlTabs.push({ scope: draftScope(), tab: { sql: closing.sql, title: closing.title } });
  state.closedSqlTabs = state.closedSqlTabs.slice(-20);
  queueMicrotask(persistSqlDrafts);
  closeSqlTabMenu();
  if (state.sqlTabs.length <= 1) {
    const only = state.sqlTabs[0];
    only.sql = "";
    only.resultSets = [];
    only.activeResultIndex = 0;
    only.resultView = "data";
    only.messages = [];
    only.generationReview = null;
    state.selectedResultRows = new Set(); state.gridRange.result = null;
    state.resultSelectionAnchorIndex = null;
    state.activeGridSource = "result";
    syncSqlTabsToActiveConnectionTab();
    $("#sqlEditor").value = "";
    renderSqlAutocompleteGhost();
    syncActiveSqlResultState(only);
    renderSqlTabs();
    renderResults();
    renderSqlGenerationReview();
    updateFavoriteSqlButton();
    return;
  }
  const index = state.sqlTabs.findIndex((tab) => tab.id === id);
  if (index < 0) return;
  state.sqlTabs.splice(index, 1);
  if (state.activeSqlTabId === id) {
    const next = state.sqlTabs[Math.max(0, index - 1)] || state.sqlTabs[0];
    state.activeSqlTabId = next.id;
    state.selectedResultRows = new Set(); state.gridRange.result = null;
    state.resultSelectionAnchorIndex = null;
    state.activeGridSource = "result";
    syncSqlTabsToActiveConnectionTab();
    $("#sqlEditor").value = next.sql || "";
    renderSqlAutocompleteGhost();
    syncActiveSqlResultState(next);
  }
  renderSqlTabs();
  renderResults();
  renderSqlGenerationReview();
  updateFavoriteSqlButton();
  syncSqlTabsToActiveConnectionTab();
}

function workspaceMode() {
  if (!$("#toolPane")?.hidden) return "tool";
  if (!$("#structurePane")?.hidden) return "structure";
  if (!$("#dataPane")?.hidden) return "data";
  return "sql";
}

function sqlTabHasContent(tab) {
  return Boolean(
    (tab?.sql || "").trim()
    || tab?.resultSets?.length
    || tab?.messages?.length
    || tab?.generationReview
  );
}

function canCloseSqlTab(tab = activeSqlTab()) {
  return Boolean(tab && (state.sqlTabs.length > 1 || sqlTabHasContent(tab)));
}

function requestWindowClose() {
  if (window.desktopApi?.closeWindow) {
    window.desktopApi.closeWindow();
  } else {
    setReady("No more tabs to close");
  }
}

function closeFocusedTabOrWindow() {
  closeSqlTabMenu();
  closeFavoriteMenu();
  closeSchemaCreateMenu();
  closeGridContextMenu();

  const mode = workspaceMode();
  if (mode === "sql" && canCloseSqlTab()) {
    closeSqlTab(state.activeSqlTabId);
    return true;
  }
  if ((mode === "data" || mode === "structure") && state.activeTableTabId) {
    closeTableTab(state.activeTableTabId);
    return true;
  }
  if (state.activeConnectionTabId && state.connectionTabs.length > 0) {
    closeConnectionTab(state.activeConnectionTabId);
    return true;
  }
  if (canCloseSqlTab()) {
    closeSqlTab(state.activeSqlTabId);
    return true;
  }
  if (state.activeTableTabId) {
    closeTableTab(state.activeTableTabId);
    return true;
  }
  requestWindowClose();
  return false;
}

function createFocusedTab() {
  createSqlTab("");
}

function renderSqlTabs() {
  const bar = $("#sqlTabBar");
  if (!bar) return;
  if (!state.activeSqlTabId) state.activeSqlTabId = state.sqlTabs[0]?.id || null;
  updateQueryControls();
  const renameFocusId = state.renamingSqlTabId;
  bar.innerHTML = "";
  for (const tab of state.sqlTabs) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `sql-tab ${tab.id === state.activeSqlTabId ? "active" : ""}`;
    const title = document.createElement("span");
    if (state.renamingSqlTabId === tab.id) {
      const input = document.createElement("input");
      input.className = "inline-rename-input";
      input.value = tab.title || "";
      const finish = (commit = true) => {
        if (commit && input.value.trim()) tab.title = input.value.trim();
        state.renamingSqlTabId = null;
        syncSqlTabsToActiveConnectionTab();
        renderSqlTabs();
      };
      input.addEventListener("click", (event) => event.stopPropagation());
      input.addEventListener("mousedown", (event) => event.stopPropagation());
      input.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          finish(true);
        }
        if (event.key === "Escape") {
          event.preventDefault();
          finish(false);
        }
      });
      input.addEventListener("blur", () => finish(true));
      title.append(input);
    } else {
      title.textContent = tab.title;
    }
    const close = document.createElement("span");
    close.className = "sql-tab-close";
    close.setAttribute("role", "button"); close.tabIndex = 0;
    close.setAttribute("aria-label", `Close ${tab.title || "tab"}`);
    close.addEventListener("keydown", (event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); event.stopPropagation(); close.click(); } });
    close.textContent = "x";
    close.addEventListener("click", (event) => {
      event.stopPropagation();
      closeSqlTab(tab.id);
    });
    button.append(title, close);
    button.addEventListener("click", () => activateSqlTab(tab.id));
    button.addEventListener("contextmenu", (event) => {
      event.preventDefault();
      openSqlTabMenu(tab.id, event);
    });
    bar.append(button);
  }
  const add = document.createElement("button");
  add.type = "button";
  add.className = "sql-tab-add";
  add.textContent = "+";
  add.title = "New SQL tab";
  add.addEventListener("click", () => createSqlTab(""));
  bar.append(add);
  if (renameFocusId) {
    requestAnimationFrame(() => {
      const input = $("#sqlTabBar .inline-rename-input");
      input?.focus();
      input?.select();
    });
  }
}

function renameSqlTab(id) {
  const tab = state.sqlTabs.find((item) => item.id === id);
  if (!tab) return;
  state.renamingSqlTabId = id;
  renderSqlTabs();
}

function favoriteSqlTab(id) {
  const tab = state.sqlTabs.find((item) => item.id === id);
  if (!tab) return;
  if (state.activeSqlTabId === id) saveActiveSqlTab();
  const sql = normalizeSqlText(tab.sql);
  if (!sql) {
    showToast("No SQL to favorite.", "error");
    return;
  }
  toggleFavorite(sql, tab.title || "SQL favorite", favoriteConnectionMeta());
  renderSqlTabs();
  renderHistory();
}

function openSqlTabMenu(id, event) {
  state.openSqlTabMenuId = id;
  state.sqlTabMenuPosition = {
    top: Math.min(event.clientY, window.innerHeight - 124),
    left: Math.min(Math.max(8, event.clientX), window.innerWidth - 178)
  };
  renderSqlTabMenu();
}

function closeSqlTabMenu() {
  state.openSqlTabMenuId = null;
  renderSqlTabMenu();
}

function renderSqlTabMenu() {
  const menu = $("#sqlTabMenu");
  if (!menu) return;
  const tab = state.sqlTabs.find((item) => item.id === state.openSqlTabMenuId);
  menu.hidden = !tab;
  if (!tab) return;
  const isFavorite = Boolean(favoriteForSql(tab.sql || ""));
  menu.style.top = `${state.sqlTabMenuPosition?.top || 0}px`;
  menu.style.left = `${state.sqlTabMenuPosition?.left || 0}px`;
  menu.dataset.tabId = tab.id;
  menu.querySelector('[data-action="favorite"]').textContent = isFavorite ? "Remove Favorite" : "Add Favorite";
}

function catalogKey(connection = activeConnection()) {
  const id = connection?.id || "last";
  const database = connection?.database || "default";
  return `local-db-studio:catalog:${id}:${database}`;
}

function loadCatalog(connection = activeConnection()) {
  state.catalog = load(catalogKey(connection), { hash: "", tables: {}, customTypes: [] });
}

function saveCatalog(connection = activeConnection()) {
  save(catalogKey(connection), state.catalog);
  save("local-db-studio:catalog:last", state.catalog);
}

function catalogTableInfo(schema, table) {
  return state.catalog?.tables?.[tableKey(schema, table)] || null;
}

function syncTableInfoCacheFromCatalog() {
  for (const tab of state.tableTabs || []) {
    const freshInfo = catalogTableInfo(tab.schema, tab.table);
    tab.tableInfo = freshInfo || null;
    if (freshInfo && tab.result) {
      tab.result.primaryKey = freshInfo.primaryKey || tab.result.primaryKey || [];
    }
  }

  if (state.currentTable) {
    const freshInfo = catalogTableInfo(state.currentTable.schema, state.currentTable.table);
    if (freshInfo) {
      state.currentTableInfo = freshInfo;
      state.currentTable.primaryKey = freshInfo.primaryKey || state.currentTable.primaryKey || [];
    } else {
      state.currentTableInfo = null;
    }
  }

  $("#tableInfoButton").disabled = !state.currentTableInfo;
  $("#structureInfoButton").disabled = !state.currentTableInfo;

  const connectionTab = activeConnectionTab();
  if (connectionTab) {
    connectionTab.catalog = state.catalog;
    connectionTab.currentTableInfo = state.currentTableInfo;
    connectionTab.tableTabs = state.tableTabs;
  }

  if ($("#tableInfoDialog")?.open && state.currentTableInfo) {
    renderTableInfoDialog(state.currentTableInfo);
  }
}

function resetActiveDatabaseWorkspace() {
  const connection = activeConnection();
  state.sqlTabs = [defaultSqlTab("", "SQL 1")];
  state.activeSqlTabId = state.sqlTabs[0].id;
  state.sqlTabSequence = 1;
  $("#sqlEditor").value = "";
  syncSqlTabsToActiveConnectionTab();
  renderSqlTabs();
  renderSqlGenerationReview();
  state.schemas = [];
  state.catalog = load(catalogKey(connection), { hash: "", tables: {}, customTypes: [] });
  state.selectedSchema = null;
  state.selectedTableKey = null;
  state.currentTable = null;
  state.currentTableInfo = null;
  state.currentOffset = 0;
  state.selectedRowIndex = null;
  state.selectedRows = new Set();
  state.dataSelectionAnchorKey = null;
  state.activeGridSource = null;
  state.filters = [];
  state.filterJoin = "and";
  state.tableTabs = [];
  state.activeTableTabId = null;
  state.pendingEdits = [];
  state.pendingObjectDeletes = [];
  state.selectedObjectKeys = new Set();
  state.selectedTypeKeys = new Set();
  state.schemaSelectionKind = "table";
  state.schemaObjectSelectionAnchorKey = null;
  state.schemaTypeSelectionAnchorKey = null;
  state.resultSets = [];
  state.activeResultIndex = 0;
  state.selectedResultRows = new Set(); state.gridRange.result = null;
  state.resultSelectionAnchorIndex = null;
  state.activeGridSource = null;
  state.queryMessages = [];
  const tab = activeConnectionTab();
  if (tab) {
    tab.schemas = [];
    tab.catalog = state.catalog;
    tab.selectedSchema = null;
    tab.selectedTableKey = null;
    tab.currentTable = null;
    tab.currentTableInfo = null;
    tab.currentOffset = 0;
    tab.selectedRowIndex = null;
    tab.filters = [];
    tab.filterJoin = "and";
    tab.tableTabs = [];
    tab.activeTableTabId = null;
    tab.pendingEdits = [];
    tab.pendingObjectDeletes = [];
    tab.resultSets = [];
    tab.activeResultIndex = 0;
    state.selectedResultRows = new Set(); state.gridRange.result = null;
    state.resultSelectionAnchorIndex = null;
    state.activeGridSource = null;
    tab.queryMessages = [];
  }
  renderSchema();
  renderDataTabs();
  renderDataGrid(null);
  renderStructure();
  renderResults();
  syncFilterBarVisibility();
  showSqlMode();
}

function updateActiveDatabaseLabel() {
  const label = $("#activeDatabaseLabel");
  if (!label) return;
  const connection = activeConnection();
  const file = connection && engineOf(connection.type).file;
  label.textContent = (file ? connection.database.split(/[\\/]/).pop() : connection?.database) || "Database";
  label.title = connection ? `Open database: ${connection.database}` : "Open database";
}

function findSchemaTable(schemaName, tableName) {
  return state.schemas
    .find((schema) => schema.name === schemaName)
    ?.tables.find((table) => table.name === tableName) || null;
}

const sslModeValues = ["disable", "allow", "prefer", "require", "verify-ca", "verify-full"];

function connectionSslMode(connection) {
  if (sslModeValues.includes(connection?.sslMode)) return connection.sslMode;
  return connection?.ssl ? "require" : "disable";
}

/** Where a connection points: the file for file engines, user@host/database for servers. */
function connectionAddress(connection) {
  const engine = engineOf(connection.type);
  if (engine.file) return connection.database || `${engine.label} file`;
  return `${connection.user}@${connection.host}/${connection.database || ""}`;
}

function connectionConfig(connection = activeConnection()) {
  if (!connection) return null;
  const engine = engineOf(connection.type);
  return {
    type: engine.id,
    host: connection.host,
    port: Number(connection.port || engine.defaultPort || 5432),
    database: connection.database,
    user: connection.user,
    password: connection.password || "",
    ssl: connectionSslMode(connection) !== "disable",
    sslMode: connectionSslMode(connection),
    sslCaPath: connection.sslCaPath || "",
    sslCertPath: connection.sslCertPath || "",
    sslKeyPath: connection.sslKeyPath || "",
    initSql: connection.initSql || "",
    ssh: {
      enabled: Boolean(connection.ssh?.enabled),
      host: connection.ssh?.host || "",
      port: Number(connection.ssh?.port || 22),
      username: connection.ssh?.username || "",
      password: connection.ssh?.password || "",
      privateKeyPath: connection.ssh?.privateKeyPath || "",
      privateKey: connection.ssh?.privateKey || "",
      passphrase: connection.ssh?.passphrase || ""
    }
  };
}

function timeoutSeconds(ms) {
  return Math.max(1, Math.round(Number(ms || 0) / 1000));
}

function connectionTimeoutMessage(connection = activeConnection()) {
  const label = connection?.name ? ` for ${connection.name}` : "";
  return `Connection timed out${label} after ${timeoutSeconds(connectionTimeoutMs)} seconds. Check SSH, SSL, host, port, database, and credentials.`;
}

function remainingDeadlineMs(deadline, fallback = connectionTimeoutMs) {
  if (!deadline) return fallback;
  return Math.max(1, deadline - Date.now());
}

async function api(path, payload = {}, options = {}) {
  const timeoutMs = Number(options.timeoutMs || 0);
  const controller = timeoutMs > 0 ? new AbortController() : null;
  const timeoutMessage = options.timeoutMessage || `Request timed out after ${timeoutSeconds(timeoutMs)} seconds.`;
  let timer = null;

  if (controller) {
    timer = setTimeout(() => controller.abort(), timeoutMs);
  }

  try {
    const response = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: controller?.signal
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || data.ok === false) {
      throw Object.assign(new Error(data.error || `Request failed with ${response.status}`), {
        stage: data.stage || "",
        code: data.code || null,
        position: data.position || null,
        statementIndex: data.statementIndex ?? null,
        rolledBack: Boolean(data.rolledBack),
        detail: data.detail || "",
        hint: data.hint || ""
      });
    }
    return data;
  } catch (error) {
    if (error?.name === "AbortError") {
      throw new Error(timeoutMessage);
    }
    throw error;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function showToast(message, type = "ok", options = {}) {
  const toast = $("#toast");
  toast.textContent = message;
  toast.classList.toggle("error", type === "error");
  toast.classList.add("visible");
  if (type === "error" && options.log !== false) {
    appendQueryMessage({
      status: "error",
      source: "Message",
      sql: "",
      error: message,
      rowCount: null,
      elapsedMs: null
    }, { global: true, targetSqlTab: null });
  }
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => toast.classList.remove("visible"), 2800);
}

function safeFileName(value) {
  return String(value || "export").replace(/[^a-z0-9_.-]+/gi, "_").replace(/^_+|_+$/g, "") || "export";
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function formatDuration(ms) {
  if (!Number.isFinite(Number(ms))) return "No query";
  return `${Math.round(Number(ms)).toLocaleString()} ms`;
}

function formatRowNumber(value) {
  const numberValue = Number(value);
  if (!Number.isFinite(numberValue)) return String(value ?? 0);
  return Math.max(0, numberValue).toLocaleString();
}

function formatLogTime(value) {
  const date = new Date(value || Date.now());
  return date.toLocaleTimeString([], { hour12: false, hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

function appendQueryMessage(entry, options = {}) {
  const owner = options.owner || activeConnectionTab();
  const item = { id: uid(), createdAt: Date.now(), status: entry.status || "ok", source: entry.source || "SQL", sql: entry.sql || "", elapsedMs: entry.elapsedMs ?? null, rowCount: entry.rowCount ?? null, error: entry.error || "", connection: connectionForTab(owner || {})?.name || "Disconnected" };
  const tab = options.targetSqlTab;
  if (tab) tab.messages = [...(tab.messages || []), item].slice(-200);
  if (owner && owner !== activeConnectionTab()) owner.queryMessages = [...(owner.queryMessages || []), item].slice(-200);
  else {
    state.queryMessages = [...state.queryMessages, item].slice(-200);
    if (owner) owner.queryMessages = state.queryMessages;
  }
  if (owner === activeConnectionTab() && activeSqlTab()?.resultView === "message") renderResults();
  return item;
}

function downloadText(filename, textValue, mimeType) {
  const blob = new Blob([textValue], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

function bytesToBase64(bytes) {
  let binary = "";
  const chunkSize = 0x8000;
  for (let index = 0; index < bytes.length; index += chunkSize) {
    binary += String.fromCharCode(...bytes.slice(index, index + chunkSize));
  }
  return btoa(binary);
}

function base64ToBytes(value) {
  const binary = atob(String(value || ""));
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

async function deriveQuarryEncryptionKey(password, salt) {
  const passwordKey = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveKey"]
  );
  return crypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      salt,
      iterations: 250000,
      hash: "SHA-256"
    },
    passwordKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

async function encryptQuarryPayload(payload, password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveQuarryEncryptionKey(password, salt);
  const plaintext = new TextEncoder().encode(JSON.stringify(payload));
  const encrypted = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, plaintext);
  return {
    type: "quarry.connections.encrypted",
    version: 1,
    crypto: {
      algorithm: "AES-GCM",
      kdf: "PBKDF2-SHA-256",
      iterations: 250000,
      salt: bytesToBase64(salt),
      iv: bytesToBase64(iv)
    },
    ciphertext: bytesToBase64(new Uint8Array(encrypted))
  };
}

async function decryptQuarryPayload(payload, password) {
  const cryptoInfo = payload?.crypto || {};
  if (cryptoInfo.algorithm !== "AES-GCM" || cryptoInfo.kdf !== "PBKDF2-SHA-256") {
    throw new Error("Unsupported .quarry encryption.");
  }
  const salt = base64ToBytes(cryptoInfo.salt);
  const iv = base64ToBytes(cryptoInfo.iv);
  const ciphertext = base64ToBytes(payload.ciphertext);
  const key = await deriveQuarryEncryptionKey(password, salt);
  try {
    const decrypted = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, ciphertext);
    return JSON.parse(new TextDecoder().decode(decrypted));
  } catch {
    throw new Error("Could not decrypt .quarry file. Check the password.");
  }
}

async function writeClipboard(textValue) {
  // The async API can be refused (no permission, page not focused); the copy command still works then.
  if (await navigator.clipboard?.writeText?.(textValue).then(() => true, () => false)) return;
  const focused = document.activeElement;
  const textarea = document.createElement("textarea");
  textarea.value = textValue;
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  document.body.append(textarea);
  textarea.select();
  const copied = document.execCommand("copy");
  textarea.remove();
  focused?.focus?.({ preventScroll: true });
  if (!copied) throw new Error("Could not write to the clipboard.");
}

async function withButtonLoading(button, task) {
  if (!button) return task();
  if (button.classList.contains("loading")) return;
  const html = button.innerHTML;
  const disabled = button.disabled;
  button.disabled = true;
  button.classList.add("loading");
  button.innerHTML = '<span class="spinner mini"></span><span>Loading...</span>';
  try {
    return await task();
  } finally {
    button.innerHTML = html;
    button.disabled = disabled;
    button.classList.remove("loading");
    installIcons();
  }
}

function activeResult() {
  const tab = activeSqlTab();
  return tab?.resultSets?.[tab.activeResultIndex || 0] || null;
}

function sqlGenerationSystemPrompt() {
  return state.settings.sqlGenerationSystemPrompt?.trim() || defaultSqlGenerationSystemPrompt;
}

function aiSendSchemaInfo() {
  return state.settings.aiSendSchemaInfo !== false;
}

function aiReadOnlyOnly() {
  return state.settings.aiReadOnlyOnly === true;
}

function saveSettingsState() {
  save(storageKeys.settings, state.settings);
}

function normalizeSqlText(sql) {
  return String(sql || "").trim();
}

function favoriteKey(sql) {
  return normalizeSqlText(sql);
}

function favoriteConnectionMeta(connection = activeConnection()) {
  if (!connection) {
    return {
      connectionId: null,
      connectionName: "No connection",
      database: "",
      tag: "Local",
      tagColor: tagColor("Local")
    };
  }
  return {
    connectionId: connection.id,
    connectionName: connection.name,
    database: connection.database || "",
    tag: normalizeTag(connection.tag),
    tagColor: tagColor(connection.tag, connection.tagColor)
  };
}

function favoriteScopeKey(meta = favoriteConnectionMeta()) {
  return JSON.stringify([meta.connectionId || "__no_connection__", meta.database || ""]);
}

function scopedFavoriteKey(sql, connectionId = activeConnection()?.id || null, database = activeConnection()?.database || "") {
  const key = favoriteKey(sql);
  return key ? JSON.stringify([connectionId || "__no_connection__", database, key]) : "";
}

function favoriteForSql(sql, connectionId = activeConnection()?.id || null, database = activeConnection()?.database || "") {
  const key = scopedFavoriteKey(sql, connectionId, database);
  if (!key) return null;
  return state.favorites.find((item) => scopedFavoriteKey(item.sql, item.connectionId || null, item.database || "") === key) || null;
}

function saveFavorites() {
  save(storageKeys.favorites, state.favorites);
  renderFavorites();
  updateFavoriteSqlButton();
}

function addFavorite(sql, title = "", meta = favoriteConnectionMeta()) {
  const trimmed = normalizeSqlText(sql);
  if (!trimmed) {
    showToast("No SQL to favorite.", "error");
    return null;
  }
  state.favoriteFolders[favoriteScopeKey(meta)] = false;
  save(storageKeys.favoriteFolders, state.favoriteFolders);
  const existing = favoriteForSql(trimmed, meta.connectionId || null, meta.database || "");
  if (existing) {
    existing.updatedAt = Date.now();
    existing.title = title || existing.title;
    Object.assign(existing, meta);
    saveFavorites();
    return existing;
  }
  const favorite = {
    id: uid(),
    title: title || trimmed.replace(/\s+/g, " ").slice(0, 80),
    sql: trimmed,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    ...meta
  };
  state.favorites.unshift(favorite);
  saveFavorites();
  showToast("Added to favorites.");
  return favorite;
}

function removeFavorite(id) {
  const before = state.favorites.length;
  state.favorites = state.favorites.filter((item) => item.id !== id);
  if (state.favorites.length !== before) {
    saveFavorites();
    showToast("Removed favorite.");
  }
}

function renameFavorite(id) {
  const favorite = state.favorites.find((item) => item.id === id);
  if (!favorite) return;
  state.renamingFavoriteId = id;
  renderFavorites();
}

function toggleFavorite(sql, title = "", meta = favoriteConnectionMeta()) {
  const existing = favoriteForSql(sql, meta.connectionId || null, meta.database || "");
  if (existing) {
    removeFavorite(existing.id);
    return null;
  }
  return addFavorite(sql, title, meta);
}

function currentSqlForFavorite() {
  return normalizeSqlText(activeSqlTab()?.sql || $("#sqlEditor")?.value || "");
}

function csvEscape(value) {
  if (value === null || value === undefined) return "";
  const textValue = typeof value === "object" ? JSON.stringify(value) : String(value);
  if (/[",\n\r]/.test(textValue)) return `"${textValue.replaceAll('"', '""')}"`;
  return textValue;
}

function rowsToCsv(fields, rows) {
  const names = fields.map((field) => field.name);
  return [
    names.map(csvEscape).join(","),
    ...rows.map((row) => names.map((name) => csvEscape(row[name])).join(","))
  ].join("\n");
}

function parseCsv(textValue) { return parseCsvRows(textValue); }

function parseJsonRows(textValue) {
  const parsed = JSON.parse(textValue);
  if (Array.isArray(parsed)) return parsed;
  if (Array.isArray(parsed.rows)) return parsed.rows;
  throw new Error("JSON import expects an array of objects or an object with a rows array.");
}

function fullValue(value) { return valueText(value); }

function cellValue(value) { return valueText(value, false); }

function editValue(value) {
  if (value === null || value === undefined) return "";
  if (typeof value === "object") return JSON.stringify(value, null, 2);
  return String(value);
}

function tableKey(schema, table) {
  return `${schema}.${table}`;
}

function typeKey(schema, name) {
  return `type:${schema}.${name}`;
}

function allSchemaTables() {
  return state.schemas.flatMap((schema) => schema.tables || []);
}

function tableByObjectKey(key) {
  return allSchemaTables().find((table) => tableKey(table.schema, table.name) === key) || null;
}

function pendingObjectDeleteForKey(key) {
  return state.pendingObjectDeletes.find((change) => change.objectKey === key) || null;
}

function schemaTreeSearch() {
  return $("#objectSearch")?.value?.trim?.().toLowerCase() || "";
}

function visibleSchemaTables() {
  const search = schemaTreeSearch();
  return state.schemas
    .filter((schema) => schema.name === state.selectedSchema)
    .flatMap((schema) => (schema.tables || []).filter((table) => (
      `${schema.name}.${table.name}`.toLowerCase().includes(search)
    )));
}

function visibleCustomTypes() {
  const search = schemaTreeSearch();
  return (state.catalog?.customTypes || []).filter((typeInfo) => (
    typeInfo.schema === state.selectedSchema
    && `${typeInfo.schema}.${typeInfo.name} ${typeInfo.labels?.join(" ") || ""}`.toLowerCase().includes(search)
  ));
}

function selectionModeFromEvent(event) {
  if (event.shiftKey && (event.metaKey || event.ctrlKey)) return "range-add";
  if (event.shiftKey) return "range";
  if (event.metaKey || event.ctrlKey) return "toggle";
  return "single";
}

function orderedRange(values, anchorValue, targetValue) {
  const targetIndex = values.indexOf(targetValue);
  if (targetIndex < 0) return [];
  const anchorIndex = values.indexOf(anchorValue);
  if (anchorIndex < 0) return [targetValue];
  const start = Math.min(anchorIndex, targetIndex);
  const end = Math.max(anchorIndex, targetIndex);
  return values.slice(start, end + 1);
}

function nextKeySelection(currentSelection, orderedKeys, anchorKey, targetKey, mode) {
  if (mode === "single") return new Set([targetKey]);
  if (mode === "toggle") {
    const next = new Set(currentSelection);
    if (next.has(targetKey)) next.delete(targetKey);
    else next.add(targetKey);
    return next;
  }
  if (mode === "range" || mode === "range-add") {
    const range = orderedRange(orderedKeys, anchorKey, targetKey);
    if (mode === "range-add") return new Set([...currentSelection, ...range]);
    return new Set(range);
  }
  return new Set([...currentSelection, targetKey]);
}

function nextSelectionAnchor(currentAnchor, orderedKeys, targetKey, mode) {
  if ((mode === "range" || mode === "range-add" || mode === "add") && orderedKeys.includes(currentAnchor)) {
    return currentAnchor;
  }
  return targetKey;
}

function activeObjectSelection() {
  const keys = state.selectedObjectKeys.size
    ? [...state.selectedObjectKeys]
    : state.selectedTableKey
      ? [state.selectedTableKey]
      : [];
  return keys.map((key) => {
    const table = tableByObjectKey(key);
    return table ? { key, table } : null;
  }).filter(Boolean);
}

function updateSchemaSelectionClasses() {
  $$("#schemaTree .schema-row[data-object-key]").forEach((row) => {
    row.classList.toggle("selected-object", state.selectedObjectKeys.has(row.dataset.objectKey));
  });
  $$("#schemaTree .schema-row[data-type-key]").forEach((row) => {
    row.classList.toggle("selected-object", state.selectedTypeKeys.has(row.dataset.typeKey));
  });
}

function customTypeLabels(schema, name) {
  return (state.catalog?.customTypes || []).find((typeInfo) => (
    typeInfo.schema === schema && typeInfo.name === name
  ))?.labels || [];
}

function enumOptionsForColumn(columnName) {
  const column = state.currentTableInfo?.columns?.find((item) => item.name === columnName);
  if (!column?.is_enum) return [];
  return customTypeLabels(column.type_schema, column.type_name);
}

function recordCellEdit({ row, rowIndex, rowKey, pkValues, column, value }) {
  if (state.mutationBusy) return;
  rememberOriginalRow(row);
  const original = originalRows.get(row);
  row[column] = value;
  const insert = state.pendingEdits.find((change) => change.action === "insert" && change.rowKey === rowKey);
  if (insert) insert.values[column] = value;
  else {
    state.pendingEdits = state.pendingEdits.filter((change) => !(change.rowKey === rowKey && change.column === column));
    if (!sameValue(original[column], value)) {
      state.pendingEdits.push({ action: "update", rowIndex, rowKey, pkValues: rowPkValues(row), column, value, originalValue: original[column] });
    }
  }
  const tab = activeTableTab();
  if (tab) tab.pendingEdits = [...state.pendingEdits];
  updateApplySelectedState();
}

function dataRowKey(row, rowIndex, result = state.currentTable) {
  if (row?.__rowKey) return row.__rowKey;
  rememberOriginalRow(row);
  if (!rowKeys.has(row)) rowKeys.set(row, uid());
  return rowKeys.get(row);
}

function restoreDataSelectionFromSelectedIndex(result = state.currentTable) {
  state.selectedRows = new Set();
  state.gridRange.data = null;
  state.dataSelectionAnchorKey = null;
  if (state.selectedRowIndex === null || !result?.rows?.[state.selectedRowIndex]) return;
  const row = result.rows[state.selectedRowIndex];
  const rowKey = dataRowKey(row, state.selectedRowIndex, result);
  state.selectedRows = new Set([rowKey]);
  state.dataSelectionAnchorKey = rowKey;
}

function rowPkValues(row, result = state.currentTable) {
  const original = originalRows.get(row) || row;
  return Object.fromEntries((result?.primaryKey || []).map((pk) => [pk, original?.[pk]]));
}

function foreignKeyForColumn(columnName) {
  return state.currentTableInfo?.constraints?.find((constraint) => (
    constraint.type === "f" && Array.isArray(constraint.columns) && constraint.columns.includes(columnName)
  )) || null;
}

function renderCellValue(cell, field, row, displayValue) {
  cell.classList.toggle("null-cell", row[field.name] == null);
  const fk = foreignKeyForColumn(field.name);
  if (!fk || row[field.name] === null || row[field.name] === undefined) {
    cell.textContent = displayValue;
    return;
  }

  const wrapper = document.createElement("span");
  wrapper.className = "fk-cell";
  const value = document.createElement("span");
  value.textContent = displayValue;
  const jump = document.createElement("button");
  jump.type = "button";
  jump.className = "fk-jump";
  jump.title = `Open ${fk.foreign_schema}.${fk.foreign_table}`;
  jump.textContent = ">";
  jump.contentEditable = "false";
  jump.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    openForeignKeyTab(fk, row);
  });
  wrapper.append(value, jump);
  cell.replaceChildren(wrapper);
}

function openEnumCellEditor(cell, field, row, rowIndex, rowKey, pkValues) {
  const labels = enumOptionsForColumn(field.name);
  if (labels.length === 0 || cell.querySelector("select")) return;
  const current = row[field.name] ?? "";
  const select = document.createElement("select");
  select.className = "cell-select-editor";
  const options = labels.includes(current) || current === "" ? labels : [current, ...labels];
  select.innerHTML = [
    current === "" ? '<option value=""></option>' : "",
    ...options.map((label) => `<option value="${escapeHtml(label)}">${escapeHtml(label)}</option>`)
  ].join("");
  select.value = current;
  cell.replaceChildren(select);
  select.focus();
  select.addEventListener("click", (event) => event.stopPropagation());
  select.addEventListener("change", () => {
    const nextValue = select.value;
    cell.classList.add("changed");
    recordCellEdit({ row, rowIndex, rowKey, pkValues, column: field.name, value: nextValue });
    cell.replaceChildren();
    renderCellValue(cell, field, row, cellValue(nextValue));
  });
  select.addEventListener("blur", () => {
    if (cell.contains(select)) {
      cell.replaceChildren();
      renderCellValue(cell, field, row, cellValue(row[field.name]));
    }
  });
}

function openTextCellInputEditor(cell, field, row, rowIndex, rowKey, pkValues) {
  if (state.mutationBusy || cell.querySelector("textarea, select")) return;
  clearPendingRowInspector();
  const original = row[field.name];
  const input = document.createElement("textarea");
  input.className = "cell-text-editor";
  input.setAttribute("aria-label", `Edit ${field.name}`);
  input.value = original == null ? "" : fullValue(original);
  input.rows = Math.min(8, Math.max(2, input.value.split("\n").length));
  cell.replaceChildren(input);
  input.focus();
  input.select();
  let finished = false;
  const finish = (commit = true) => {
    if (finished) return true;
    if (commit) {
      try {
        const type = state.currentTableInfo?.columns?.find((column) => column.name === field.name)?.type || "";
        const value = parseCellInput(input.value, original, type);
        if (!sameValue(value, original)) recordCellEdit({ row, rowIndex, rowKey, pkValues, column: field.name, value });
      } catch (error) {
        input.setAttribute("aria-invalid", "true");
        showToast(error.message, "error");
        if (document.hasFocus()) requestAnimationFrame(() => input.focus());
        return false;
      }
    }
    finished = true;
    renderCellValue(cell, field, row, cellValue(row[field.name]));
    cell.classList.toggle("changed", state.pendingEdits.some((change) => change.rowKey === rowKey && change.column === field.name));
    cell.focus({ preventScroll: true });
    return true;
  };
  input.addEventListener("mousedown", (event) => event.stopPropagation());
  input.addEventListener("click", (event) => event.stopPropagation());
  input.addEventListener("keydown", (event) => {
    event.stopPropagation();
    if (event.key === "Escape") { event.preventDefault(); finish(false); }
    if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); finish(true); }
    if (event.key === "Tab") {
      event.preventDefault();
      if (finish(true)) focusAdjacentCell(cell, event.shiftKey ? -1 : 1, 0);
    }
  });
  input.addEventListener("blur", () => finish(true));
}

async function openForeignKeyTab(fk, row) {
  if (!fk.foreign_schema || !fk.foreign_table || !Array.isArray(fk.foreign_columns)) return;
  const filters = fk.columns.map((column, index) => ({
    enabled: true,
    column: fk.foreign_columns[index],
    operator: "=",
    value: row[column] === null || row[column] === undefined ? "" : String(row[column]),
    value2: ""
  })).filter((filter) => filter.column && filter.value !== "");
  if (filters.length === 0) {
    showToast("Foreign key value is empty.", "error");
    return;
  }
  const tab = getOrCreateTableTab(fk.foreign_schema, fk.foreign_table);
  tab.filters = filters;
  tab.filterJoin = "and";
  tab.filtersApplied = true;
  tab.filterBarOpen = true;
  state.filters = cloneFilters(filters);
  state.filterJoin = "and";
  persistTableFilterState(fk.foreign_schema, fk.foreign_table, tab.filters, tab.filterJoin);
  addHistoryEntry("fk", `Follow FK to ${fk.foreign_schema}.${fk.foreign_table}`);
  toggleFilterBar(true);
  await openTable(fk.foreign_schema, fk.foreign_table, 0, { force: true });
}

function cloneFilters(filters = []) {
  return filters.map((filter) => ({ ...filter }));
}

function normalizedFilterJoin(value) {
  return String(value || "").toLowerCase() === "or" ? "or" : "and";
}

function tableFilterStorageKey(schema, table, connection = activeConnection()) {
  if (!connection || !schema || !table) return "";
  return JSON.stringify([connection.id, connection.database || "", schema, table]);
}

function savedTableFilterState(schema, table) {
  const key = tableFilterStorageKey(schema, table);
  const saved = key ? state.tableFilters[key] : null;
  return {
    filters: cloneFilters(saved?.filters || []),
    filterJoin: normalizedFilterJoin(saved?.filterJoin)
  };
}

function persistTableFilterState(schema, table, filters = state.filters, filterJoin = state.filterJoin) {
  const key = tableFilterStorageKey(schema, table);
  if (!key) return;
  const nextFilters = cloneFilters(filters).filter((filter) => (
    filter.column || filter.value || filter.value2
  ));
  if (nextFilters.length === 0) {
    delete state.tableFilters[key];
  } else {
    state.tableFilters[key] = {
      filters: nextFilters,
      filterJoin: normalizedFilterJoin(filterJoin)
    };
  }
  save(storageKeys.tableFilters, state.tableFilters);
}

function filtersAppliedForTab(tab = activeTableTab()) {
  return Boolean(tab?.filtersApplied);
}

function activeQueryFiltersForTab(tab = activeTableTab()) {
  return cloneFilters(tab?.appliedFilters || (filtersAppliedForTab(tab) ? tab?.filters || [] : []));
}

function activeQueryFilterJoinForTab(tab = activeTableTab()) {
  return normalizedFilterJoin(tab?.appliedFilterJoin || (filtersAppliedForTab(tab) ? tab?.filterJoin || state.filterJoin : "and"));
}

function activeTableTab() {
  return state.tableTabs.find((tab) => tab.id === state.activeTableTabId) || null;
}

function getOrCreateTableTab(schema, table) {
  const id = tableKey(schema, table);
  let tab = state.tableTabs.find((item) => item.id === id);
  if (!tab) {
    const savedFilters = savedTableFilterState(schema, table);
    tab = {
      id,
      schema,
      table,
      title: `${schema}.${table}`,
      result: null,
      tableInfo: state.catalog?.tables?.[id] || null,
      filters: savedFilters.filters,
      filterJoin: savedFilters.filterJoin,
      filtersApplied: false,
      filterBarOpen: false,
      sort: null,
      selectedRowIndex: null,
      pendingEdits: []
    };
    state.tableTabs.push(tab);
  }
  return tab;
}

function saveActiveTabState() {
  const tab = activeTableTab();
  if (!tab) return;
  tab.result = state.currentTable;
  tab.tableInfo = state.currentTableInfo;
  tab.filters = cloneFilters(state.filters);
  tab.filterJoin = normalizedFilterJoin(state.filterJoin);
  tab.filterBarOpen = !$("#filterBar")?.hidden && state.filters.length > 0;
  tab.selectedRowIndex = state.selectedRowIndex;
  tab.pendingEdits = [...state.pendingEdits];
  persistTableFilterState(tab.schema, tab.table, tab.filters, tab.filterJoin);
}

/** The SQL dialect of the active connection's engine: quoting, literals and filters match what the server runs. */
function activeDialect() {
  return engineOf(activeConnection()?.type).dialect;
}

function quoteIdentJs(value) {
  return activeDialect().quoteIdent(String(value));
}

function quoteLiteralJs(value) {
  return activeDialect().literal(String(value));
}

function qualifiedJs(schema, name) {
  return `${quoteIdentJs(schema)}.${quoteIdentJs(name)}`;
}

/** The statement the grid runs for this page, with filter values inlined, as the server builds it. */
function tableQueryPreview(schema, table, offset, tab = activeTableTab()) {
  const dialect = activeDialect();
  const values = [];
  let where = "";
  try {
    const columns = (catalogTableInfo(schema, table)?.columns || []).map((column) => column.name);
    where = inlineParameters(dialect, buildFilterWhere(dialect, activeQueryFiltersForTab(tab), values, activeQueryFilterJoinForTab(tab), columns), values);
  } catch {
    // An unbalanced SQL filter is reported by the server when the page loads.
  }
  const order = orderByClause(dialect, normalizeSorts(tab?.sorts, tab?.sort));
  return `SELECT * FROM ${qualifiedJs(schema, table)} AS _q${where ? ` ${where}` : ""}${order ? ` ${order}` : ""} LIMIT ${pageSize} OFFSET ${Math.max(Number(offset) || 0, 0)};`;
}

function setRowInspectorVisible(visible) {
  const dataMain = $(".data-main");
  const inspector = $("#rowInspector");
  const resizer = $("#inspectorResizer");
  dataMain?.classList.toggle("has-row-inspector", Boolean(visible));
  if (inspector) inspector.hidden = !visible;
  if (resizer) resizer.hidden = !visible;
}

function clearPendingRowInspector() {
  if (!state.rowInspectorTimer) return;
  clearTimeout(state.rowInspectorTimer);
  state.rowInspectorTimer = null;
}

function revealGridCell(cell) {
  if (!cell) return;
  const scroller = cell.closest(".table-scroll-inner");
  if (!scroller) return;

  const adjust = () => {
    if (!cell.isConnected || !scroller.isConnected) return;
    const cellRect = cell.getBoundingClientRect();
    const scrollRect = scroller.getBoundingClientRect();
    const padding = 24;
    const visibleLeft = scrollRect.left + padding;
    const visibleRight = scrollRect.right - padding;
    const visibleTop = scrollRect.top + padding;
    const visibleBottom = scrollRect.bottom - padding;

    if (cellRect.right > visibleRight) {
      scroller.scrollLeft += Math.ceil(cellRect.right - visibleRight);
    } else if (cellRect.left < visibleLeft) {
      scroller.scrollLeft -= Math.ceil(visibleLeft - cellRect.left);
    }

    if (cellRect.bottom > visibleBottom) {
      scroller.scrollTop += Math.ceil(cellRect.bottom - visibleBottom);
    } else if (cellRect.top < visibleTop) {
      scroller.scrollTop -= Math.ceil(visibleTop - cellRect.top);
    }
  };

  requestAnimationFrame(() => requestAnimationFrame(adjust));
}

function showRowInspector(row, rowIndex, anchorCell = null, options = {}) {
  clearPendingRowInspector();
  const open = () => {
    state.rowInspectorTimer = null;
    renderRowInspector(row, rowIndex);
    revealGridCell(anchorCell);
  };
  if (options.defer) {
    state.rowInspectorTimer = setTimeout(open, 170);
    return;
  }
  open();
}

/** Hides the row sidebar; the grid selection stays, as in TablePlus. */
function closeRowInspector() {
  state.inspectorOpen = false;
  clearPendingRowInspector();
  setRowInspectorVisible(false);
  updateApplySelectedState();
}

function setGridLoading(schema, table) {
  $("#gridAccess").textContent = "Loading rows…";
  const tbody = document.createElement("tbody");
  const row = document.createElement("tr");
  const cell = document.createElement("td");
  cell.className = "grid-loading-cell";
  cell.colSpan = 4;
  appendLoadingState(cell, "Loading rows...");
  row.append(cell);
  tbody.append(row);
  $("#dataGrid").replaceChildren(tbody);
  $("#rowInspectorMeta").textContent = "Loading";
  appendLoadingState($("#rowInspectorBody"), "Loading row data...");
  setRowInspectorVisible(false);
  $("#pageInfo").textContent = "Loading...";
  $("#prevPageButton").disabled = true;
  $("#nextPageButton").disabled = true;
}

function updateDataRefreshButton() {
  $$(".refresh-data-action").forEach((refreshButton) => {
    const active = Boolean(state.dataRefreshLoading || activeTableTab()?.loading || state.mutationBusy);
    refreshButton.disabled = workspaceMode() === "tool" ? !activeConnection() : !state.currentTable || active;
    refreshButton.classList.toggle("loading", active);
  });
}

function setDataRefreshLoading(active) {
  state.dataRefreshLoading = active ? state.activeTableTabId : null;
  updateDataRefreshButton();
}

function renderDataTabs() {
  const bar = $("#dataTabBar");
  bar.innerHTML = "";
  if (state.tableTabs.length === 0) {
    const empty = document.createElement("span");
    empty.className = "data-tab-empty";
    empty.textContent = "No table tabs";
    bar.append(empty);
    return;
  }

  for (const tab of state.tableTabs) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `data-tab ${tab.id === state.activeTableTabId ? "active" : ""}`;
    const title = document.createElement("span");
    title.textContent = tab.title;
    const close = document.createElement("span");
    close.className = "data-tab-close";
    close.setAttribute("role", "button"); close.tabIndex = 0;
    close.setAttribute("aria-label", `Close ${tab.title || "tab"}`);
    close.addEventListener("keydown", (event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); event.stopPropagation(); close.click(); } });
    close.textContent = "x";
    close.title = "Close tab";
    close.addEventListener("click", (event) => {
      event.stopPropagation();
      closeTableTab(tab.id);
    });
    button.append(title, close);
    button.addEventListener("click", () => activateTableTab(tab.id));
    bar.append(button);
  }
}

function closeTableTab(id) {
  saveActiveTabState();
  const closing = state.tableTabs.find((tab) => tab.id === id);
  if (!canLeaveStructure() || closing?.pendingEdits?.length) { showToast("Save or discard edits before closing this table.", "error"); return; }
  if (closing) closing.loadToken = null;
  const index = state.tableTabs.findIndex((tab) => tab.id === id);
  if (index < 0) return;
  state.tableTabs.splice(index, 1);
  if (state.activeTableTabId === id) {
    const next = state.tableTabs[Math.max(0, index - 1)] || state.tableTabs[0] || null;
    if (next) {
      activateTableTab(next.id);
    } else {
      state.activeTableTabId = null;
      state.currentTable = null;
      state.currentTableInfo = null;
      state.pendingEdits = [];
      state.filters = [];
      state.filterJoin = "and";
      syncFilterBarVisibility();
      $("#dataGrid").innerHTML = "";
      $("#gridAccess").textContent = "";
      $("#pageInfo").textContent = "Rows 0-0";
      $("#dataElapsed").textContent = "No query";
      setDataRefreshLoading(false);
      renderRowInspector(null);
      renderDataTabs();
      updateApplySelectedState();
      saveActiveConnectionTabState();
    }
    return;
  }
  renderDataTabs();
  saveActiveConnectionTabState();
}

function activateTableTab(id) {
  if (!canLeaveStructure()) return;
  saveActiveTabState();
  const tab = state.tableTabs.find((item) => item.id === id);
  if (!tab) return;
  state.dataRefreshLoading = null;
  state.activeTableTabId = id;
  state.selectedSchema = tab.schema;
  state.selectedTableKey = id;
  state.currentTable = tab.result;
  state.currentTableInfo = tab.tableInfo;
  state.currentOffset = tab.result?.offset || 0;
  state.selectedRowIndex = tab.selectedRowIndex ?? null;
  restoreDataSelectionFromSelectedIndex(state.currentTable);
  state.filters = cloneFilters(tab.filters);
  state.filterJoin = normalizedFilterJoin(tab.filterJoin);
  state.pendingEdits = [...(tab.pendingEdits || [])];
  $("#tableInfoButton").disabled = !state.currentTableInfo;
  $("#structureInfoButton").disabled = !state.currentTableInfo;
  updateDataRefreshButton();
  renderSchema();
  renderDataTabs();
  showDataMode();
  renderDataGrid(state.currentTable, true);
  renderStructure(state.currentTableInfo);
  syncFilterBarVisibility();
  updateApplySelectedState();
  saveActiveConnectionTabState();
}

function appendLoadingState(node, message, compact = false) {
  node.replaceChildren();
  const wrapper = document.createElement(node.tagName === "SPAN" ? "span" : "div");
  wrapper.className = `loading-state ${compact ? "compact" : ""}`.trim();
  const spinner = document.createElement("span");
  spinner.className = "spinner";
  const label = document.createElement("span");
  label.textContent = message;
  wrapper.append(spinner, label);
  node.append(wrapper);
}

function setSchemaLoading(message = "Loading tables...") {
  appendLoadingState($("#schemaTree"), message, true);
}

function setSchemaError(message = "Connection failed.") {
  const tree = $("#schemaTree");
  tree.replaceChildren();
  const wrapper = document.createElement("div");
  wrapper.className = "empty-state error";
  wrapper.textContent = message;
  tree.append(wrapper);
}

function setBusy(message) {
  appendLoadingState($("#editorStatus"), message || "Working", true);
}

function setReady(message = "Ready") {
  $("#editorStatus").textContent = message;
}

function setConnectionTestButton(label = "Test", status = "") {
  const button = $("#testConnectionButton");
  if (!button) return;
  button.classList.toggle("test-success", status === "success");
  button.classList.toggle("test-error", status === "error");
  button.innerHTML = `<span data-icon="plug"></span>${label}`;
  installIcons();
}

function updateConnectionExportButton() {
  const button = $("#exportConnectionsButton");
  if (!button) return;
  const selectedCount = state.selectedConnectionIds.size;
  const label = selectedCount > 0
    ? `Export ${selectedCount} selected connection${selectedCount === 1 ? "" : "s"}`
    : "Export connections";
  button.title = label;
  button.setAttribute("aria-label", label);
  button.classList.toggle("active", selectedCount > 0);
}

function closeConnectionMenu({ render = false } = {}) {
  if (!state.openConnectionMenuId) return;
  state.openConnectionMenuId = null;
  state.connectionMenuPosition = null;
  $$(".connection-item .connection-menu").forEach((menu) => {
    menu.hidden = true;
  });
  if (render) renderConnections();
}

function toggleConnectionSelection(connectionId, selected) {
  state.connectionSelectionMode = true;
  if (selected === false) state.selectedConnectionIds.delete(connectionId);
  else state.selectedConnectionIds.add(connectionId);
  if (state.selectedConnectionIds.size === 0) state.connectionSelectionMode = false;
  updateConnectionExportButton();
  renderConnections();
}

function selectedExportConnections() {
  if (state.selectedConnectionIds.size === 0) return [...state.connections];
  const selected = new Set(state.selectedConnectionIds);
  return state.connections.filter((connection) => selected.has(connection.id));
}

const connectionSorters = {
  manual: null,
  name: (a, b) => (a.name || "").localeCompare(b.name || "", undefined, { sensitivity: "base", numeric: true }),
  tag: (a, b) => tagValues.indexOf(normalizeTag(b.tag)) - tagValues.indexOf(normalizeTag(a.tag)) || connectionSorters.name(a, b),
  driver: (a, b) => (a.type || "postgres").localeCompare(b.type || "postgres") || connectionSorters.name(a, b),
  recent: (a, b) => (b.lastConnectedAt || 0) - (a.lastConnectedAt || 0) || connectionSorters.name(a, b)
};

function connectionGroupState() {
  return load(storageKeys.connectionGroups, { collapsed: {} });
}

function toggleConnectionGroup(name) {
  const groupState = connectionGroupState();
  save(storageKeys.connectionGroups, { ...groupState, collapsed: { ...groupState.collapsed, [name]: !groupState.collapsed[name] } });
  renderConnections();
}

function renderConnections() {
  const list = $("#connectionList");
  const search = $("#connectionSearch").value.trim().toLowerCase();
  const sorter = connectionSorters[state.settings.connectionSort] || null;
  const matching = state.connections.filter((connection) => {
    return [connection.name, connection.host, connection.database, connection.user, normalizeTag(connection.tag), connection.group, connection.type || "postgres", "postgresql"]
      .join(" ")
      .toLowerCase()
      .includes(search);
  });
  const ordered = sorter ? [...matching].sort(sorter) : matching;
  const sortSelect = $("#connectionSort");
  if (sortSelect) sortSelect.value = state.settings.connectionSort || "manual";

  if (ordered.length === 0) {
    list.innerHTML = `<div class="empty-state">${search ? "No connections match this search." : "No saved connections."}</div>`;
    updateConnectionExportButton();
    return;
  }

  list.innerHTML = "";
  const grouped = connectionGroups().length > 0;
  const collapsed = connectionGroupState().collapsed || {};
  const sections = grouped
    ? [["", ordered.filter((connection) => !connection.group)], ...connectionGroups().map((name) => [name, ordered.filter((connection) => connection.group === name)])]
    : [["", ordered]];
  const items = [];
  for (const [groupName, members] of sections) {
    if (!members.length) continue;
    if (grouped && groupName) {
      const header = document.createElement("button");
      header.type = "button";
      const isCollapsed = Boolean(collapsed[groupName]) && !search;
      header.className = `connection-group-header ${isCollapsed ? "collapsed" : ""}`;
      header.setAttribute("aria-expanded", String(!isCollapsed));
      header.innerHTML = `<span data-icon="chevronDown"></span><span class="grow"></span><span class="badge"></span>`;
      header.querySelector(".grow").textContent = groupName;
      header.querySelector(".badge").textContent = String(members.length);
      header.addEventListener("click", () => toggleConnectionGroup(groupName));
      header.addEventListener("dragover", (event) => { if (state.draggedConnectionId) { event.preventDefault(); header.classList.add("drag-over"); } });
      header.addEventListener("dragleave", () => header.classList.remove("drag-over"));
      header.addEventListener("drop", (event) => {
        event.preventDefault();
        header.classList.remove("drag-over");
        moveConnectionToGroup(state.draggedConnectionId || event.dataTransfer.getData("text/plain"), groupName);
      });
      list.append(header);
      if (isCollapsed) continue;
    }
    items.push(...members);
  }
  for (const connection of items) {
    const selectedForExport = state.selectedConnectionIds.has(connection.id);
    const button = document.createElement("div");
    button.className = [
      "connection-item",
      connection.id === state.activeConnectionId ? "active" : "",
      state.connectionSelectionMode ? "selecting" : "",
      selectedForExport ? "selected-for-export" : ""
    ].filter(Boolean).join(" ");
    button.role = "button";
    button.tabIndex = 0;
    button.draggable = !state.connectionSelectionMode;
    button.dataset.connectionId = connection.id;
    button.innerHTML = `
      <span class="connection-select-slot">
        <input class="connection-select-checkbox" type="checkbox" aria-label="Select ${escapeHtml(connection.name)} for export" />
      </span>
      <span data-icon="database"></span>
      <span class="grow">
        <span class="connection-name-row">
          <strong class="connection-name"></strong>
          <span class="connection-tag"></span>
        </span>
        <span class="connection-subtitle"></span>
      </span>
      <span class="connection-actions">
        <button class="icon-button connection-menu-button" title="Connection actions" aria-label="Connection actions">
          <span data-icon="moreHorizontal"></span>
        </button>
        <span class="connection-menu" hidden>
          <button type="button" data-action="settings">
            <span data-icon="settings"></span>
            Settings
          </button>
          <button type="button" data-action="select">
            <span data-icon="check"></span>
            Select
          </button>
          <button type="button" data-action="group">
            <span data-icon="folder"></span>
            Move to group…
          </button>
          <button type="button" data-action="duplicate">
            <span data-icon="copy"></span>
            Duplicate
          </button>
          <button type="button" data-action="export">
            <span data-icon="download"></span>
            Export
          </button>
          <button type="button" data-action="delete">
            <span data-icon="trash"></span>
            Delete
          </button>
        </span>
      </span>
    `;
    const tag = normalizeTag(connection.tag);
    button.querySelector(".connection-name").textContent = connection.name;
    const tagNode = button.querySelector(".connection-tag");
    tagNode.textContent = tag;
    applyTagStyle(tagNode, tag, connection.tagColor);
    button.querySelector(".connection-subtitle").textContent = connectionAddress(connection);
    button.style.setProperty("--connection-status", connectionStatusColor(connection));
    if (normalizeSafeMode(connection.safeMode) !== "silent") button.querySelector(".connection-name-row").insertAdjacentHTML("beforeend", `<span class="connection-safe" title="${escapeHtml(safeModeLabels[normalizeSafeMode(connection.safeMode)])}">${icons.lock}</span>`);
    if (grouped && connection.group) button.classList.add("in-group");
    const checkbox = button.querySelector(".connection-select-checkbox");
    checkbox.checked = selectedForExport;
    checkbox.hidden = !state.connectionSelectionMode;
    checkbox.disabled = !state.connectionSelectionMode;
    checkbox.addEventListener("click", (event) => event.stopPropagation());
    checkbox.addEventListener("change", () => toggleConnectionSelection(connection.id, checkbox.checked));
    button.addEventListener("click", () => {
      if (state.connectionSelectionMode) {
        toggleConnectionSelection(connection.id, !state.selectedConnectionIds.has(connection.id));
        return;
      }
      connect(connection.id);
    });
    button.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        if (state.connectionSelectionMode) toggleConnectionSelection(connection.id, !state.selectedConnectionIds.has(connection.id));
        else connect(connection.id);
      }
    });
    button.addEventListener("dragstart", (event) => {
      if (state.connectionSelectionMode || event.target.closest(".connection-actions")) {
        event.preventDefault();
        return;
      }
      state.draggedConnectionId = connection.id;
      button.classList.add("dragging");
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("text/plain", connection.id);
    });
    button.addEventListener("dragover", (event) => {
      if (!state.draggedConnectionId || state.draggedConnectionId === connection.id) return;
      event.preventDefault();
      button.classList.add("drag-over");
      event.dataTransfer.dropEffect = "move";
    });
    button.addEventListener("dragleave", () => {
      button.classList.remove("drag-over");
    });
    button.addEventListener("drop", (event) => {
      event.preventDefault();
      button.classList.remove("drag-over");
      reorderConnection(state.draggedConnectionId || event.dataTransfer.getData("text/plain"), connection.id);
    });
    button.addEventListener("dragend", () => {
      state.draggedConnectionId = null;
      $$(".connection-item").forEach((item) => item.classList.remove("dragging", "drag-over"));
    });
    const menu = button.querySelector(".connection-menu");
    menu.hidden = state.openConnectionMenuId !== connection.id;
    if (!menu.hidden && state.connectionMenuPosition) {
      menu.style.top = `${state.connectionMenuPosition.top}px`;
      menu.style.left = `${state.connectionMenuPosition.left}px`;
    }
    button.querySelector(".connection-menu-button").addEventListener("click", (event) => {
      event.stopPropagation();
      const rect = event.currentTarget.getBoundingClientRect();
      const shouldOpen = state.openConnectionMenuId !== connection.id;
      state.connectionMenuPosition = {
        top: rect.bottom + 6,
        left: Math.min(Math.max(8, rect.right - 150), window.innerWidth - 158)
      };
      state.openConnectionMenuId = shouldOpen ? connection.id : null;
      renderConnections();
    });
    button.querySelector(".connection-menu").addEventListener("click", (event) => {
      event.stopPropagation();
      const action = event.target.closest("button")?.dataset.action;
      closeConnectionMenu();
      if (action === "settings") openConnectionDialog(connection);
      if (action === "select") toggleConnectionSelection(connection.id, true);
      if (action === "duplicate") duplicateConnection(connection);
      if (action === "group") promptConnectionGroup(connection);
      if (action === "export") exportSingleConnection(connection);
      if (action === "delete") deleteConnection(connection);
    });
    list.append(button);
  }
  installIcons();
  updateConnectionExportButton();
  applyWorkspaceStatusColor();
}

function applyWorkspaceStatusColor() {
  const workspace = $(".workspace");
  const connection = activeConnection();
  if (!workspace) return;
  workspace.classList.toggle("has-status-color", Boolean(connection));
  if (connection) workspace.style.setProperty("--workspace-status", connectionStatusColor(connection));
  workspace.dataset.safeMode = connection ? normalizeSafeMode(connection.safeMode) : "";
  renderTransactionPill();
}

function moveConnectionToGroup(id, group) {
  const index = state.connections.findIndex((connection) => connection.id === id);
  if (index < 0) return;
  state.connections = state.connections.map((connection, at) => (at === index ? { ...connection, group } : connection));
  state.draggedConnectionId = null;
  saveConnections();
  renderConnections();
}

function promptConnectionGroup(connection) {
  const value = prompt(`Group for “${connection.name}” (leave empty to remove from its group):`, connection.group || "");
  if (value === null) return;
  moveConnectionToGroup(connection.id, value.trim());
}

function reorderConnection(sourceId, targetId) {
  if (!sourceId || !targetId || sourceId === targetId) return;
  const from = state.connections.findIndex((connection) => connection.id === sourceId);
  const to = state.connections.findIndex((connection) => connection.id === targetId);
  if (from < 0 || to < 0) return;
  const [moved] = state.connections.splice(from, 1);
  state.connections.splice(to, 0, { ...moved, group: state.connections.find((connection) => connection.id === targetId)?.group || "" });
  if (state.settings.connectionSort !== "manual") showToast("Switch sorting to Manual to see the new order.");
  saveConnections();
  state.draggedConnectionId = null;
  renderConnections();
}

function renderSchema() {
  const tree = $("#schemaTree");
  const search = schemaTreeSearch();
  updateActiveDatabaseLabel();
  renderSchemaSelect();
  if (!activeConnection()) {
    tree.innerHTML = '<div class="empty-state">Connect to browse objects.</div>';
    return;
  }
  if (state.schemas.length === 0) {
    tree.innerHTML = '<div class="empty-state">No schema loaded.</div>';
    return;
  }

  if (!state.selectedSchema || !state.schemas.some((schema) => schema.name === state.selectedSchema)) {
    state.selectedSchema = state.schemas[0]?.name || null;
  }
  tree.innerHTML = "";
  const visibleSchemas = state.schemas.filter((schema) => schema.name === state.selectedSchema);
  for (const schema of visibleSchemas) {
    const tables = schema.tables.filter((table) => {
      return `${schema.name}.${table.name}`.toLowerCase().includes(search);
    });

    const group = document.createElement("div");
    group.className = "schema-group";
    const schemaButton = document.createElement("button");
    schemaButton.type = "button";
    schemaButton.className = `schema-name ${state.selectedSchema === schema.name ? "active" : ""}`;
    schemaButton.textContent = schema.name;
    schemaButton.addEventListener("click", () => {
      state.selectedSchema = schema.name;
      renderSchema();
    });
    group.append(schemaButton);

    if (tables.length === 0) {
      const empty = document.createElement("div");
      empty.className = "empty-state compact-empty";
      empty.textContent = search ? "No matching tables." : "No tables in this schema.";
      group.append(empty);
    }
    for (const table of tables) {
      const key = tableKey(table.schema, table.name);
      const pendingDelete = pendingObjectDeleteForKey(key);
      const row = document.createElement("button");
      row.className = [
        "schema-row",
        state.selectedTableKey === key ? "active" : "",
        state.selectedObjectKeys.has(key) ? "selected-object" : "",
        pendingDelete ? "pending-delete-object" : ""
      ].filter(Boolean).join(" ");
      row.type = "button";
      row.dataset.objectKey = key;
      const objectIcon = table.type === "VIEW" ? "view" : table.type === "MATERIALIZED VIEW" ? "layers" : "table";
      row.innerHTML = `
        <span data-icon="${objectIcon}"></span>
        <span class="grow"></span>
        <span class="badge"></span>
      `;
      row.querySelector(".grow").textContent = table.name;
      row.title = `${table.schema}.${table.name}${table.type && table.type !== "BASE TABLE" ? ` · ${table.type.toLowerCase()}` : ""}`;
      row.querySelector(".badge").textContent = pendingDelete
        ? (pendingDelete.cascade ? "drop cascade" : "drop")
        : table.type === "VIEW"
          ? "view"
          : table.type === "MATERIALIZED VIEW"
            ? "matview"
            : table.type === "FOREIGN TABLE"
              ? "foreign"
              : `${table.columns.length}`;
      const selectObject = (mode = "single") => {
        const orderedKeys = visibleSchemaTables().map((item) => tableKey(item.schema, item.name));
        state.schemaSelectionKind = "table";
        state.selectedTypeKeys = new Set();
        state.schemaObjectSelectionAnchorKey = nextSelectionAnchor(
          state.schemaObjectSelectionAnchorKey,
          orderedKeys,
          key,
          mode
        );
        state.selectedObjectKeys = nextKeySelection(
          state.selectedObjectKeys,
          orderedKeys,
          state.schemaObjectSelectionAnchorKey,
          key,
          mode
        );
        updateSchemaSelectionClasses();
      };
      row.addEventListener("mousedown", (event) => {
        if (event.button !== 0) return;
        state.schemaDragMoved = false;
        const mode = selectionModeFromEvent(event);
        selectObject(mode);
        state.dragSelection = mode.startsWith("range") ? null : { source: "schema", mode: "add" };
      });
      row.addEventListener("mouseenter", () => {
        if (state.dragSelection?.source !== "schema") return;
        state.schemaDragMoved = true;
        if (!state.selectedObjectKeys.has(key)) selectObject("add");
      });
      row.addEventListener("click", (event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || state.schemaDragMoved) return;
        openTable(table.schema, table.name, 0);
      });
      row.addEventListener("dblclick", () => openTable(table.schema, table.name, 0, { force: true }));
      row.addEventListener("contextmenu", (event) => {
        event.preventDefault();
        if (!state.selectedObjectKeys.has(key)) {
          state.schemaSelectionKind = "table";
          state.selectedTypeKeys = new Set();
          state.selectedObjectKeys = new Set([key]);
          state.schemaObjectSelectionAnchorKey = key;
          renderSchema();
        }
        openObjectContextMenu(event);
      });
      group.append(row);
    }
    tree.append(group);
  }
  renderCustomTypes(tree, search);
  renderRoutineTree(tree, search);
  installIcons();
}

/** Functions and sequences of the selected schema; click opens the definition in a SQL tab. */
function renderRoutineTree(tree, search) {
  const groups = [
    { title: "Functions", icon: "func", kind: "function", items: (state.catalog?.functions || []).filter((fn) => fn.schema === state.selectedSchema), label: (fn) => fn.name, detail: (fn) => `${fn.kind}(${fn.args || ""})${fn.result ? ` → ${fn.result}` : ""} · ${fn.language}`, badge: (fn) => fn.kind === "function" ? "" : fn.kind },
    { title: "Sequences", icon: "hash", kind: "sequence", items: (state.catalog?.sequences || []).filter((sequence) => sequence.schema === state.selectedSchema), label: (sequence) => sequence.name, detail: (sequence) => sequence.owned_by ? `Owned by ${sequence.owned_by}` : "Sequence", badge: () => "" }
  ];
  for (const group of groups) {
    const items = group.items.filter((item) => `${item.schema}.${item.name}`.toLowerCase().includes(search));
    if (!items.length) continue;
    const details = document.createElement("details");
    details.className = "type-tree routine-tree";
    const openKey = `routineTree:${group.kind}`;
    details.open = sessionStorage.getItem(openKey) !== "closed";
    details.addEventListener("toggle", () => sessionStorage.setItem(openKey, details.open ? "open" : "closed"));
    const summary = document.createElement("summary");
    summary.textContent = `${group.title} (${items.length})`;
    details.append(summary);
    for (const item of items) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "schema-row routine-row";
      button.title = `${item.schema}.${item.name} · ${group.detail(item)}\nClick to open the definition`;
      button.innerHTML = `<span data-icon="${group.icon}"></span><span class="grow"></span><span class="badge"></span>`;
      button.querySelector(".grow").textContent = group.label(item);
      button.querySelector(".badge").textContent = group.badge(item);
      button.addEventListener("click", (event) => openObjectDefinition(group.kind, item.oid, `${item.schema}.${item.name}`, !(event.altKey)));
      details.append(button);
    }
    tree.append(details);
  }
}

function renderSchemaSelect() {
  const select = $("#schemaSelect");
  if (!select) return;
  const current = state.selectedSchema;
  select.innerHTML = "";
  if (!activeConnection() || state.schemas.length === 0) {
    const option = document.createElement("option");
    option.value = "";
    option.textContent = "No schema";
    select.append(option);
    select.disabled = true;
    return;
  }
  select.disabled = false;
  for (const schema of state.schemas) {
    const option = document.createElement("option");
    option.value = schema.name;
    option.textContent = schema.name;
    select.append(option);
  }
  if (current && state.schemas.some((schema) => schema.name === current)) {
    select.value = current;
  } else {
    select.value = state.schemas[0]?.name || "";
  }
}

function renderCustomTypes(tree, search) {
  const types = (state.catalog?.customTypes || []).filter((typeInfo) => {
    return typeInfo.schema === state.selectedSchema
      && `${typeInfo.schema}.${typeInfo.name} ${typeInfo.labels?.join(" ") || ""}`.toLowerCase().includes(search);
  });
  if (types.length === 0) return;

  const details = document.createElement("details");
  details.className = "type-tree";
  details.open = true;
  const summary = document.createElement("summary");
  summary.textContent = `Custom Types (${types.length})`;
  summary.tabIndex = 0;
  summary.addEventListener("mousedown", () => {
    state.schemaSelectionKind = "type";
  });
  summary.addEventListener("focus", () => {
    state.schemaSelectionKind = "type";
  });
  details.append(summary);

  for (const typeInfo of types) {
    const key = typeKey(typeInfo.schema, typeInfo.name);
    const button = document.createElement("button");
    button.type = "button";
    button.className = [
      "schema-row",
      "type-row",
      state.selectedTypeKeys.has(key) ? "selected-object" : ""
    ].filter(Boolean).join(" ");
    button.dataset.typeKey = key;
    button.innerHTML = `
      <span data-icon="filter"></span>
      <span class="grow"></span>
      <span class="badge"></span>
    `;
    button.querySelector(".grow").textContent = `${typeInfo.schema}.${typeInfo.name}`;
    button.querySelector(".badge").textContent = `${typeInfo.labels?.length || 0}`;
    const selectType = (mode = "single") => {
      const orderedKeys = visibleCustomTypes().map((item) => typeKey(item.schema, item.name));
      state.schemaSelectionKind = "type";
      state.selectedObjectKeys = new Set();
      state.schemaTypeSelectionAnchorKey = nextSelectionAnchor(
        state.schemaTypeSelectionAnchorKey,
        orderedKeys,
        key,
        mode
      );
      state.selectedTypeKeys = nextKeySelection(
        state.selectedTypeKeys,
        orderedKeys,
        state.schemaTypeSelectionAnchorKey,
        key,
        mode
      );
      updateSchemaSelectionClasses();
    };
    button.addEventListener("mousedown", (event) => {
      if (event.button !== 0) return;
      state.schemaDragMoved = false;
      const mode = selectionModeFromEvent(event);
      selectType(mode);
      state.dragSelection = mode.startsWith("range") ? null : { source: "schema-types", mode: "add" };
    });
    button.addEventListener("mouseenter", () => {
      if (state.dragSelection?.source !== "schema-types") return;
      state.schemaDragMoved = true;
      if (!state.selectedTypeKeys.has(key)) selectType("add");
    });
    button.addEventListener("click", (event) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || state.schemaDragMoved) return;
    });
    button.addEventListener("dblclick", () => openTypeEditor(typeInfo));
    button.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        openTypeEditor(typeInfo);
      }
    });
    details.append(button);
  }
  tree.append(details);
}

const historySearchOptions = { matchCase: false, wholeWord: false, regex: false };

function historyMatcher(query) {
  if (!query) return () => true;
  const pattern = findPattern(query, historySearchOptions);
  return pattern ? (text) => pattern.test(text) : null;
}

function renderHistory() {
  const list = $("#historyList");
  const query = $("#historySearch")?.value || "";
  const status = $("#historyStatusFilter")?.value || "";
  const matcher = historyMatcher(query);
  $("#historySearch")?.classList.toggle("invalid", !matcher);
  const items = matcher ? state.history.filter((item) => (!status || (item.status || "ok") === status) && matcher(`${item.sql || item.label || ""}\n${item.connection || ""}\n${item.database || ""}`)) : [];
  $("#historyCount").textContent = items.length === state.history.length
    ? `${state.history.length} statement${state.history.length === 1 ? "" : "s"}`
    : `${items.length} of ${state.history.length} statements`;
  if (state.history.length === 0) {
    list.innerHTML = '<div class="empty-state">No query history.</div>';
    return;
  }
  if (!items.length) {
    list.innerHTML = `<div class="empty-state">${matcher ? "No history matches this search." : "Invalid regular expression."}</div>`;
    return;
  }
  list.innerHTML = "";
  for (const item of items.slice(0, 400)) {
    const isDirectSql = !item.type && Boolean(item.sql);
    const row = document.createElement("div");
    row.className = "history-item";
    row.innerHTML = `
      <span data-icon="clock"></span>
      <span class="grow">
        <strong></strong>
        <span></span>
      </span>
      <span class="history-actions"></span>
    `;
    const label = isDirectSql ? item.sql : item.label || item.sql || "";
    row.querySelector("strong").textContent = label.replace(/\s+/g, " ").slice(0, 92);
    const facts = [item.connection || "Unknown", new Date(item.createdAt).toLocaleString()];
    if (item.elapsedMs != null) facts.push(formatDuration(item.elapsedMs));
    if (item.rowCount != null) facts.push(`${item.rowCount} rows`);
    row.querySelector(".grow span").textContent = facts.join(" · ");
    if (item.status === "error") {
      row.classList.add("failed");
      row.title = item.error || "Failed";
    }
    const actions = row.querySelector(".history-actions");
    if (isDirectSql) {
      const favoriteButton = document.createElement("button");
      favoriteButton.type = "button";
      favoriteButton.className = `icon-button mini-icon ${favoriteForSql(item.sql || "", item.connectionId || null, item.database || "") ? "active" : ""}`;
      favoriteButton.title = "Toggle favorite";
      favoriteButton.innerHTML = '<span data-icon="star"></span>';
      favoriteButton.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        toggleFavorite(item.sql, label.replace(/\s+/g, " ").slice(0, 80), {
          connectionId: item.connectionId || null,
          connectionName: item.connection || "No connection",
          database: item.database || "",
          tag: normalizeTag(item.tag),
          tagColor: tagColor(item.tag, item.tagColor)
        });
        renderHistory();
        renderFavorites();
      });
      actions.append(favoriteButton);
    }
    row.tabIndex = 0;
    row.setAttribute("role", "button");
    row.addEventListener("click", () => {
      if (item.sql) void openFavoriteSql(item);
      else showToast(item.label || "This history entry has no SQL.");
    });
    row.addEventListener("keydown", (event) => { if (event.target === row && event.key === "Enter") row.click(); });
    list.append(row);
  }
  installIcons();
}

function updateFavoriteSqlButton() {
  const button = $("#favoriteSqlButton");
  if (!button) return;
  const sql = currentSqlForFavorite();
  const active = Boolean(favoriteForSql(sql));
  button.classList.toggle("active", active);
  button.title = active ? "Remove current SQL from favorites" : "Favorite current SQL";
  button.setAttribute("aria-pressed", String(active));
}

function renderFavorites() {
  const count = state.favorites.length;
  $("#favoriteCount").textContent = `${count} quer${count === 1 ? "y" : "ies"}`;
  const list = $("#favoriteList");
  if (!list) return;
  const search = ($("#favoriteSearch")?.value || "").trim().toLowerCase();
  const items = state.favorites.filter((item) => {
    return `${item.title || ""} ${item.sql || ""} ${item.connectionName || ""} ${item.database || ""} ${item.folder || ""} ${item.keywords || ""}`.toLowerCase().includes(search);
  });
  if (items.length === 0) {
    list.innerHTML = `<div class="empty-state">${search ? 'No favorites match this search.' : 'Save a query with Cmd/Ctrl+S to find it here.'}</div>`;
    return;
  }
  list.innerHTML = "";
  const groups = new Map();
  for (const item of items) {
    const meta = {
      connectionId: item.connectionId || null,
      connectionName: item.connectionName || item.connection || "No connection",
      database: item.database || "",
      tag: normalizeTag(item.tag),
      tagColor: tagColor(item.tag, item.tagColor)
    };
    const key = favoriteScopeKey(meta);
    if (!groups.has(key)) groups.set(key, { key, meta, items: [] });
    groups.get(key).items.push(item);
  }
  for (const group of groups.values()) {
    const collapsed = search ? false : state.favoriteFolders[group.key] !== false;
    const folder = document.createElement("div");
    folder.className = "favorite-folder";
    const header = document.createElement("button");
    header.type = "button";
    header.className = "favorite-folder-header";
    const tagNode = document.createElement("span");
    tagNode.className = `tag-badge ${tagClass(group.meta.tag)}`;
    tagNode.textContent = group.meta.tag;
    applyTagStyle(tagNode, group.meta.tag, group.meta.tagColor);
    header.innerHTML = `
      <span data-icon="${collapsed ? "chevronRight" : "chevronDown"}"></span>
      <span class="grow">
        <strong></strong>
        <span></span>
      </span>
      <span class="favorite-folder-count">${group.items.length}</span>
    `;
    header.querySelector("strong").textContent = group.meta.connectionName;
    header.querySelector(".grow span").textContent = group.meta.database || "No database";
    header.insertBefore(tagNode, header.querySelector(".grow"));
    header.addEventListener("click", () => {
      state.favoriteFolders[group.key] = !collapsed;
      save(storageKeys.favoriteFolders, state.favoriteFolders);
      renderFavorites();
    });
    folder.append(header);
    const groupBody = document.createElement("div");
    groupBody.className = "favorite-folder-body";
    groupBody.hidden = collapsed;
    folder.append(groupBody);
    for (const item of group.items) renderFavoriteItem(groupBody, item);
    list.append(folder);
  }
  installIcons();
  if (state.renamingFavoriteId) {
    requestAnimationFrame(() => {
      const input = $("#favoriteList .inline-rename-input");
      input?.focus();
      input?.select();
    });
  }
}

function renderFavoriteItem(parent, item) {
    const row = document.createElement("div");
    row.className = "favorite-item";
    row.innerHTML = `
      <span data-icon="star"></span>
      <span class="grow">
        <strong></strong>
        <span></span>
      </span>
      <button class="icon-button mini-icon favorite-menu-button" type="button" aria-label="Favorite actions">
        <span data-icon="moreHorizontal"></span>
      </button>
    `;
    const titleNode = row.querySelector("strong");
    if (state.renamingFavoriteId === item.id) {
      const input = document.createElement("input");
      input.className = "inline-rename-input";
      input.value = item.title || item.sql.replace(/\s+/g, " ").slice(0, 80);
      const finish = (commit = true) => {
        if (commit && input.value.trim()) {
          item.title = input.value.trim();
          item.updatedAt = Date.now();
          save(storageKeys.favorites, state.favorites);
        }
        state.renamingFavoriteId = null;
        renderFavorites();
      };
      input.addEventListener("click", (event) => event.stopPropagation());
      input.addEventListener("mousedown", (event) => event.stopPropagation());
      input.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          finish(true);
        }
        if (event.key === "Escape") {
          event.preventDefault();
          finish(false);
        }
      });
      input.addEventListener("blur", () => finish(true));
      titleNode.append(input);
    } else {
      titleNode.textContent = item.title || item.sql.replace(/\s+/g, " ").slice(0, 80);
    }
    row.querySelector(".grow span").textContent = item.sql.replace(/\s+/g, " ").slice(0, 120);
    if (item.folder || item.keywords) {
      const meta = document.createElement("span");
      meta.className = "favorite-meta";
      if (item.folder) { const folder = document.createElement("span"); folder.className = "favorite-folder-chip"; folder.textContent = item.folder; meta.append(folder); }
      for (const keyword of String(item.keywords || "").split(/[,\s]+/).filter(Boolean).slice(0, 4)) {
        const chip = document.createElement("span"); chip.className = "favorite-keyword"; chip.textContent = `#${keyword}`; meta.append(chip);
      }
      row.querySelector(".grow").append(meta);
    }
    row.addEventListener("click", async () => {
      if (state.renamingFavoriteId === item.id) return;
      await openFavoriteSql(item);
    });
    row.addEventListener("contextmenu", (event) => {
      event.preventDefault();
      openFavoriteMenu(item.id, { getBoundingClientRect: () => ({
        left: event.clientX,
        right: event.clientX,
        top: event.clientY,
        bottom: event.clientY
      }) });
    });
    row.querySelector(".favorite-menu-button").addEventListener("click", (event) => {
      event.stopPropagation();
      openFavoriteMenu(item.id, event.currentTarget);
    });
    parent.append(row);
}

async function openFavoriteSql(item) {
  if (item.connectionId && state.activeConnectionId !== item.connectionId) {
    const connection = state.connections.find((candidate) => candidate.id === item.connectionId);
    if (!connection) { showToast("This query's connection is missing. Restore the connection or copy the SQL from the menu.", "error"); return; }
    await connect(connection.id);
    if (state.activeConnectionId !== item.connectionId) return;
  }
  if (item.database && activeConnection()?.database !== item.database) {
    await switchDatabase(item.database);
    if (activeConnection()?.database !== item.database) return;
  }
  createSqlTab(item.sql, item.title || null);
  setView("connections"); showSqlMode();
}

function openFavoriteMenu(id, anchor) {
  const rect = anchor.getBoundingClientRect();
  const menuHeight = 160;
  state.openFavoriteMenuId = state.openFavoriteMenuId === id ? null : id;
  state.favoriteMenuPosition = {
    top: Math.min(rect.bottom + 6, window.innerHeight - menuHeight - 8),
    left: Math.min(Math.max(8, rect.right - 150), window.innerWidth - 158)
  };
  renderFavoriteMenu();
}

function closeFavoriteMenu() {
  state.openFavoriteMenuId = null;
  renderFavoriteMenu();
}

function renderFavoriteMenu() {
  const menu = $("#favoriteMenu");
  if (!menu) return;
  const favorite = state.favorites.find((item) => item.id === state.openFavoriteMenuId);
  menu.hidden = !favorite;
  if (!favorite) return;
  menu.style.top = `${state.favoriteMenuPosition?.top || 0}px`;
  menu.style.left = `${state.favoriteMenuPosition?.left || 0}px`;
  menu.dataset.favoriteId = favorite.id;
}

function historyLimit() {
  return Math.min(Math.max(Number(state.settings.historyLimit) || 500, 50), 5000);
}

function pushHistory(sql, outcome = {}) {
  const trimmed = sql.trim();
  if (!trimmed) return;
  const connection = activeConnection();
  state.history = [
    {
      id: uid(),
      sql: trimmed,
      connection: connection?.name || "Disconnected",
      connectionId: connection?.id || null,
      database: connection?.database || "",
      tag: normalizeTag(connection?.tag),
      tagColor: tagColor(connection?.tag, connection?.tagColor),
      createdAt: Date.now(),
      status: outcome.status || "ok",
      elapsedMs: outcome.elapsedMs ?? null,
      rowCount: outcome.rowCount ?? null,
      error: outcome.error || ""
    },
    ...state.history.filter((item) => item.sql !== trimmed)
  ].slice(0, historyLimit());
  save(storageKeys.history, state.history);
  renderHistory();
}

function addHistoryEntry(type, label, meta = {}) {
  const connection = activeConnection();
  state.history = [
    {
      id: uid(),
      type,
      label,
      connection: connection?.name || "Disconnected",
      connectionId: connection?.id || null,
      database: connection?.database || "",
      tag: normalizeTag(connection?.tag),
      tagColor: tagColor(connection?.tag, connection?.tagColor),
      createdAt: Date.now(),
      ...meta
    },
    ...state.history.filter((item) => item.label !== label || item.type !== type)
  ].slice(0, historyLimit());
  save(storageKeys.history, state.history);
  renderHistory();
}

function setView(name) {
  $$(".rail-button").forEach((button) => button.classList.toggle("active", button.dataset.view === name));
  $$(".sidebar-section").forEach((panel) => panel.classList.remove("active"));
  $(`#${name}Panel`)?.classList.add("active");
}

function setWorkspaceMode(mode) {
  const workspace = $(".workspace");
  if (workspace) workspace.dataset.mode = mode;
  const hasResultsPane = mode === "sql" || mode === "data";
  $("#workspaceResizer").hidden = !hasResultsPane;
  $(".results-pane").hidden = !hasResultsPane;
  if (mode !== "tool") {
    $("#toolPane").hidden = true;
    $$(".tool-segmented button").forEach((button) => button.classList.remove("active"));
    for (const panel of Object.values(toolPanels)) panel.instance?.pause?.();
    activeTool = null;
  }
}

const toolPanels = {
  diagram: { title: "ER Diagram", create: (root, ctx) => createDiagramPanel(root, ctx) },
  processes: { title: "Processes", create: async (root, ctx) => (await import("./admin/process-panel")).createProcessPanel(root, ctx) },
  roles: { title: "Users & Roles", create: async (root, ctx) => (await import("./admin/roles-panel")).createRolesPanel(root, ctx) }
};
let activeTool = null;

function featureContext() {
  return {
    api: async (path, payload = {}) => (await api(path, { config: connectionConfig(), ...payload })).data,
    connected: () => Boolean(activeConnection()),
    connectionKey: () => {
      const connection = activeConnection();
      return connection ? `${connection.id}:${connection.database}` : "";
    },
    connectionName: () => activeConnection()?.name || "",
    catalog: () => state.catalog || { tables: {} },
    schemas: () => state.schemas.map((schema) => schema.name),
    selectedSchema: () => state.selectedSchema || null,
    openTable: (schema, table) => { void openTable(schema, table); },
    openSql: (sql, title) => { createSqlTab(sql, title || null); },
    applySql: (request) => applyReviewedSql(request),
    confirm: (request) => confirmDialog({ title: request.title, message: request.message, confirmLabel: request.confirmLabel, danger: request.danger }),
    toast: (message, type = "ok") => showToast(message, type),
    icon: (name) => icons[name] || ""
  };
}

/** Review → safe mode → atomic execution, shared by the admin panels and structure saves. */
async function applyReviewedSql(request) {
  const connection = activeConnection();
  if (!connection) throw new Error("Connect first.");
  const allowed = await guardStatements(connection, request.statements, {
    alwaysReview: true,
    title: request.title,
    subtitle: request.subtitle,
    destructive: request.destructive,
    confirmLabel: request.confirmLabel || "Apply",
    footnote: request.statements.length > 1 ? "Runs in one transaction: if any statement fails, nothing is changed." : ""
  });
  if (!allowed) return false;
  setBusy(request.busyLabel || "Applying changes…");
  try {
    await api("/api/execute", { config: connectionConfig(connection), statements: request.statements, atomic: true });
    addHistoryEntry("change", request.title, { sql: request.statements.join(";\n") + ";" });
    setReady("Changes applied");
    return true;
  } catch (error) {
    setReady("Changes failed");
    const index = Number.isInteger(error.statementIndex) ? error.statementIndex : null;
    const prefix = index !== null && request.statements.length > 1 ? `Statement ${index + 1}: ` : "";
    const detail = [error.detail && `Detail: ${error.detail}`, error.hint && `Hint: ${error.hint}`].filter(Boolean).join("\n");
    throw Object.assign(new Error(`${prefix}${error.message}${error.rolledBack ? " Nothing was changed." : ""}${detail ? `\n${detail}` : ""}`), { statementIndex: index, detail: error.detail });
  }
}

async function showToolMode(tool) {
  const config = toolPanels[tool];
  if (!config) return;
  const reason = unsupportedReason(activeConnection()?.type, tool);
  if (reason) { showToast(reason, "error"); return; }
  if (!canLeaveStructure()) return;
  setWorkspaceMode("tool");
  activeTool = tool;
  $("#sqlModeButton").classList.remove("active");
  $("#dataModeButton").classList.remove("active");
  $("#structureModeButton").classList.remove("active");
  $$(".tool-segmented button").forEach((button) => button.classList.toggle("active", button.dataset.tool === tool));
  $("#editorPane").hidden = true;
  $("#dataPane").hidden = true;
  $("#structurePane").hidden = true;
  const pane = $("#toolPane");
  pane.hidden = false;
  $("#workspaceTitle").textContent = config.title;
  for (const [name, panel] of Object.entries(toolPanels)) {
    if (panel.root) panel.root.hidden = name !== tool;
    if (name !== tool) panel.instance?.pause?.();
  }
  if (!config.root) {
    config.root = document.createElement("div");
    config.root.className = "tool-panel-root";
    pane.append(config.root);
    try {
      config.instance = await config.create(config.root, featureContext());
    } catch (error) {
      config.root.remove();
      config.root = null;
      showToast(error.message, "error");
      return;
    }
  }
  if (activeTool === tool) await config.instance?.refresh();
  updateDataRefreshButton();
}

/** Tells open tool panels that the connection, database or catalog changed. */
function refreshToolPanels() {
  updateEngineControls();
  if (!activeTool || workspaceMode() !== "tool") return;
  if (unsupportedReason(activeConnection()?.type, activeTool)) showSqlMode();
  else void toolPanels[activeTool].instance?.refresh();
}

/** Marks the controls the active engine cannot use, with the reason as their tooltip. A click shows the reason. */
function updateEngineControls() {
  const type = activeConnection()?.type;
  for (const button of $$(".tool-segmented button[data-tool]")) {
    const reason = unsupportedReason(type, button.dataset.tool);
    button.classList.toggle("unsupported", Boolean(reason));
    button.setAttribute("aria-disabled", reason ? "true" : "false");
    button.dataset.baseTitle ||= button.title;
    button.title = reason || button.dataset.baseTitle;
  }
  const structureReason = unsupportedReason(type, "structureEdit");
  for (const selector of ["#addStructureColumnButton", "#addStructureIndexButton"]) {
    const button = $(selector);
    if (!button) continue;
    button.disabled = Boolean(structureReason);
    button.dataset.baseTitle ||= button.title || "";
    button.title = structureReason || button.dataset.baseTitle;
  }
}

function showSqlMode() {
  setWorkspaceMode("sql");
  state.activeGridSource = "result";
  $("#sqlModeButton").classList.add("active");
  $("#dataModeButton").classList.remove("active");
  $("#structureModeButton").classList.remove("active");
  $("#editorPane").hidden = false;
  $("#dataPane").hidden = true;
  $("#structurePane").hidden = true;
  $("#workspaceTitle").textContent = "Query Editor";
}

function showDataMode() {
  setWorkspaceMode("data");
  state.activeGridSource = "data";
  $("#sqlModeButton").classList.remove("active");
  $("#dataModeButton").classList.add("active");
  $("#structureModeButton").classList.remove("active");
  $("#editorPane").hidden = true;
  $("#dataPane").hidden = false;
  $("#structurePane").hidden = true;
  $("#workspaceTitle").textContent = state.currentTable
    ? `${state.currentTable.schema}.${state.currentTable.table}`
    : "Data Viewer";
  updateDataRefreshButton();
}

function showStructureMode() {
  setWorkspaceMode("structure");
  $("#sqlModeButton").classList.remove("active");
  $("#dataModeButton").classList.remove("active");
  $("#structureModeButton").classList.add("active");
  $("#editorPane").hidden = true;
  $("#dataPane").hidden = true;
  $("#structurePane").hidden = false;
  $("#workspaceTitle").textContent = state.currentTable
    ? `${state.currentTable.schema}.${state.currentTable.table} Structure`
    : "Structure";
  updateDataRefreshButton();
}

function closeSqlGenerationMenu() {
  const menu = $("#sqlGenerationMenu");
  if (menu) menu.hidden = true;
}

function renderSqlGenerationMenu() {
  const schemaButton = $("#toggleAiSchemaInfoButton");
  const readOnlyButton = $("#toggleAiReadOnlyButton");
  schemaButton?.setAttribute("aria-checked", String(aiSendSchemaInfo()));
  readOnlyButton?.setAttribute("aria-checked", String(aiReadOnlyOnly()));
}

function setSqlGenerationPreference(key, value) {
  state.settings = { ...state.settings, [key]: value };
  saveSettingsState();
  hydrateSettings();
  renderSqlGenerationMenu();
  showToast(key === "aiSendSchemaInfo"
    ? `Schema info ${value ? "will be sent to AI." : "will not be sent to AI."}`
    : `Read-only SQL generation ${value ? "enabled." : "disabled."}`);
}

function openSqlGenerationMenu(event) {
  event.preventDefault();
  const menu = $("#sqlGenerationMenu");
  if (!menu) return;
  renderSqlGenerationMenu();
  const width = 220;
  const left = Math.min(event.clientX, window.innerWidth - width - 8);
  const top = Math.min(event.clientY, window.innerHeight - 48);
  menu.style.left = `${Math.max(8, left)}px`;
  menu.style.top = `${Math.max(8, top)}px`;
  menu.hidden = false;
}

function openSqlGenerationSettings() {
  closeSqlGenerationMenu();
  setView("settings");
  const promptInput = $("#sqlGenerationSystemPrompt");
  promptInput?.scrollIntoView({ block: "center", behavior: "smooth" });
  promptInput?.focus();
}

function openConnectionDialog(connection = null) {
  renderTagDatalist();
  $("#connectionDialogTitle").textContent = connection ? "Edit connection" : "New connection";
  $("#connectionForm").dataset.id = connection?.id || "";
  $("#connName").value = connection?.name || "";
  $("#connTag").value = normalizeTag(connection?.tag);
  $("#connTagColor").value = tagColor(connection?.tag, connection?.tagColor);
  const engine = engineOf(connection?.type);
  $("#connType").value = engine.id;
  $("#connType").dataset.previous = engine.id;
  $("#connHost").value = connection?.host || "localhost";
  $("#connPort").value = connection?.port || engine.defaultPort || 5432;
  $("#connDatabase").value = connection ? connection.database || "" : engine.defaultDatabase || "";
  $("#connUser").value = connection ? connection.user || "" : engine.defaultUser || "";
  $("#connPassword").value = connection?.password || "";
  $("#connSslMode").value = connectionSslMode(connection);
  $("#connSslCaPath").value = connection?.sslCaPath || "";
  $("#connSslCertPath").value = connection?.sslCertPath || "";
  $("#connSslKeyPath").value = connection?.sslKeyPath || "";
  $("#connInitSql").value = connection?.initSql || "";
  $("#connAdvanced").open = Boolean(connection?.sslCaPath || connection?.sslCertPath || connection?.sslKeyPath || connection?.initSql);
  $("#connGroup").value = connection?.group || "";
  $("#connSafeMode").value = normalizeSafeMode(connection?.safeMode);
  $("#connStatusColorSame").checked = !connection?.statusColor;
  $("#connStatusColor").value = connection?.statusColor || tagColor(connection?.tag, connection?.tagColor);
  $("#connStatusColor").disabled = !connection?.statusColor;
  $("#connectionDiagnostics").hidden = true;
  $("#connectionDiagnostics").replaceChildren();
  renderConnectionGroupOptions();
  updateSafeModeHint();
  $("#connUrl").value = "";
  $("#sshEnabled").checked = Boolean(connection?.ssh?.enabled);
  $("#sshHost").value = connection?.ssh?.host || "";
  $("#sshPort").value = connection?.ssh?.port || 22;
  $("#sshUser").value = connection?.ssh?.username || "";
  $("#sshPassword").value = connection?.ssh?.password || "";
  $("#sshPrivateKeyPath").value = connection?.ssh?.privateKeyPath || "";
  $("#sshPrivateKey").value = connection?.ssh?.privateKey || "";
  $("#sshPassphrase").value = connection?.ssh?.passphrase || "";
  $("#connectionFormStatus").textContent = "";
  setConnectionTestButton();
  applyConnectionTypeFields();
  $("#connectionDialog").showModal();
}

/**
 * Shows only the fields the chosen engine uses. File engines get a file path instead of host, user, TLS and SSH;
 * hidden inputs are disabled so the browser does not validate them. Switching engines swaps untouched defaults.
 */
function applyConnectionTypeFields() {
  const select = $("#connType");
  const engine = engineOf(select.value);
  const previous = engineOf(select.dataset.previous);
  select.dataset.previous = engine.id;
  if (previous.id !== engine.id) {
    const swap = (selector, from, to) => {
      const input = $(selector);
      if (String(input.value) === String(from ?? "")) input.value = to ?? "";
    };
    swap("#connPort", previous.defaultPort, engine.defaultPort);
    swap("#connUser", previous.defaultUser, engine.defaultUser);
    if (previous.file !== engine.file) $("#connDatabase").value = engine.file ? "" : engine.defaultDatabase || "";
    else swap("#connDatabase", previous.defaultDatabase, engine.defaultDatabase);
  }
  for (const field of $$("#connectionForm [data-server-field]")) {
    field.hidden = engine.file;
    for (const input of field.querySelectorAll("input, select, textarea, button")) input.disabled = engine.file;
  }
  const database = $("#connDatabase");
  $("#connDatabaseLabel").textContent = engine.file ? `${engine.label} file` : engine.id === "postgres" ? "Database" : "Database (optional)";
  database.placeholder = engine.file ? `~/data/app${engine.fileExtensions[0]}` : "";
  database.required = engine.id === "postgres" || engine.file;
  $("#chooseDatabaseFileButton").hidden = !(engine.file && window.desktopApi?.chooseDatabaseFile);
  $("#connAdvancedTitle").textContent = engine.file ? "Startup SQL" : "TLS certificates and startup SQL";
  $("#connInitSql").placeholder = engine.file ? (engine.id === "sqlite" ? "PRAGMA foreign_keys = ON;" : "SET threads = 4;")
    : engine.id === "postgres" ? "SET search_path TO app, public;\nSET statement_timeout = '30s';" : "SET SESSION sql_mode = 'STRICT_ALL_TABLES';";
  const hint = $("#connFileHint");
  hint.hidden = !engine.file;
  hint.textContent = engine.file
    ? `The full path of a ${engine.fileExtensions.filter((extension) => extension !== ".parquet").join(", ")} file${engine.id === "duckdb" ? ", or a .parquet file to browse read-only" : ""}. Test offers to create a file that does not exist yet.`
    : "";
}

function readConnectionForm() {
  const file = engineOf($("#connType").value).file;
  return {
    id: $("#connectionForm").dataset.id || uid(),
    name: $("#connName").value.trim(),
    tag: normalizeTag($("#connTag").value),
    tagColor: $("#connTagColor").value || tagColor($("#connTag").value),
    type: engineOf($("#connType").value).id,
    host: $("#connHost").value.trim(),
    port: Number($("#connPort").value || engineOf($("#connType").value).defaultPort || 5432),
    database: $("#connDatabase").value.trim(),
    user: $("#connUser").value.trim(),
    password: file ? "" : $("#connPassword").value,
    ssl: $("#connSslMode").value !== "disable",
    sslMode: $("#connSslMode").value,
    sslCaPath: $("#connSslCaPath").value.trim(),
    sslCertPath: $("#connSslCertPath").value.trim(),
    sslKeyPath: $("#connSslKeyPath").value.trim(),
    initSql: $("#connInitSql").value.trim(),
    group: $("#connGroup").value.trim(),
    safeMode: normalizeSafeMode($("#connSafeMode").value),
    statusColor: $("#connStatusColorSame").checked ? "" : $("#connStatusColor").value,
    ssh: {
      enabled: !file && $("#sshEnabled").checked,
      host: $("#sshHost").value.trim(),
      port: Number($("#sshPort").value || 22),
      username: $("#sshUser").value.trim(),
      password: $("#sshPassword").value,
      privateKeyPath: $("#sshPrivateKeyPath").value.trim(),
      privateKey: $("#sshPrivateKey").value,
      passphrase: $("#sshPassphrase").value
    }
  };
}

const safeModeHints = {
  "silent": "Statements run without extra confirmation. Unbounded UPDATE/DELETE still warn.",
  "warn-write": "Writes and schema changes show a review first. Reads run immediately.",
  "warn-all": "Every query shows a review before it runs.",
  "confirm-write": "Writes and schema changes need the database password (or connection name) before they run.",
  "confirm-all": "Every query needs the database password (or connection name) before it runs."
};

function updateSafeModeHint() {
  const policy = normalizeSafeMode($("#connSafeMode").value);
  $("#safeModeHint").textContent = safeModeHints[policy];
  $("#safeModeHint").className = `field-hint ${policy.startsWith("confirm") ? "strong" : ""}`;
}

/** Lowering a re-authentication policy needs the same re-authentication. */
async function allowSafeModeChange(existing, nextPolicy) {
  const current = normalizeSafeMode(existing.safeMode);
  if (!current.startsWith("confirm") || safeModeRank[nextPolicy] >= safeModeRank[current]) return true;
  return reviewDialog({
    title: "Lower safe mode?",
    subtitle: `${safeModeLabels[current]} → ${safeModeLabels[nextPolicy]}`,
    connection: connectionReviewInfo(existing),
    statements: [],
    reasons: ["This connection asks for re-authentication. Confirm it is you before relaxing that."],
    level: "confirm",
    confirmLabel: "Lower safe mode",
    ...reauthOptions(existing)
  });
}

function connectionGroups() {
  return [...new Set(state.connections.map((connection) => connection.group).filter(Boolean))].sort((a, b) => a.localeCompare(b));
}

function renderConnectionGroupOptions() {
  $("#connectionGroupOptions").replaceChildren(...connectionGroups().map((group) => Object.assign(document.createElement("option"), { value: group })));
}

async function runConnectionDiagnostics() {
  const button = $("#testConnectionButton");
  const list = $("#connectionDiagnostics");
  const status = $("#connectionFormStatus");
  button.disabled = true;
  setConnectionTestButton("Testing…");
  status.textContent = "";
  status.className = "";
  list.hidden = false;
  list.replaceChildren(diagnoseStep({ label: "Connecting", status: "running", detail: "" }));
  try {
    const form = readConnectionForm();
    const engine = engineOf(form.type);
    const diagnose = (extra = {}) => api("/api/diagnose-connection", { config: { ...connectionConfig(form), ...extra } }, { timeoutMs: connectionTimeoutMs + 5000, timeoutMessage: "The connection test timed out." });
    let { data } = await diagnose();
    if (!data.success && engine.file && data.code === "ENOENT" && await confirmDialog({
      title: `Create a new ${engine.label} database?`,
      message: `${form.database} does not exist yet. Quarry can create an empty database file there.`,
      confirmLabel: "Create file"
    })) ({ data } = await diagnose({ createFile: true }));
    list.replaceChildren(...data.steps.map(diagnoseStep));
    if (data.success) {
      const server = data.server || {};
      const where = engine.file ? "" : `${server.tls ? ` · ${server.tls === true ? "TLS" : server.tls}` : " · no TLS"}`;
      status.textContent = `${engine.file ? `Opened ${server.database}` : `Connected as ${server.user}`} · ${engine.label} ${server.server_version || ""}${where} · ${server.latencyMs ?? "?"} ms`;
      status.className = "status-ok";
      setConnectionTestButton("Connected", "success");
    } else {
      status.textContent = data.error || "Connection failed.";
      status.className = "status-error";
      setConnectionTestButton("Failed", "error");
    }
  } catch (error) {
    list.replaceChildren(diagnoseStep({ label: "Connecting", status: "error", detail: error.message }));
    status.textContent = error.message;
    status.className = "status-error";
    setConnectionTestButton("Failed", "error");
  } finally {
    button.disabled = false;
    setTimeout(() => setConnectionTestButton(), 2600);
  }
}

function diagnoseStep(step) {
  const item = document.createElement("li");
  item.className = `diagnose-step ${step.status}`;
  const mark = document.createElement("span");
  mark.className = "diagnose-mark";
  mark.setAttribute("aria-hidden", "true");
  mark.innerHTML = step.status === "ok" ? icons.check : step.status === "error" ? icons.x : step.status === "skipped" ? icons.minus : "";
  const label = document.createElement("strong");
  label.textContent = step.label;
  const detail = document.createElement("span");
  detail.className = "diagnose-detail";
  detail.textContent = step.detail || (step.status === "skipped" ? "Skipped" : "");
  item.append(mark, label, detail);
  if (step.ms != null) {
    const time = document.createElement("span");
    time.className = "diagnose-time";
    time.textContent = `${step.ms} ms`;
    item.append(time);
  }
  item.setAttribute("aria-label", `${step.label}: ${step.status}${step.detail ? `, ${step.detail}` : ""}`);
  return item;
}

function saveConnections() {
  const connections = state.settings.rememberSecrets === false ? state.connections.map((connection) => ({
    ...connection, password: "", ssh: { ...connection.ssh, password: "", privateKey: "", passphrase: "" }
  })) : state.connections;
  return save(storageKeys.connections, connections);
}

function canUpdateConnection(connection) {
  const existing = state.connections.find((item) => item.id === connection.id);
  const open = state.connectionTabs.some((tab) => tab.connectionId === connection.id);
  if (existing && open && JSON.stringify(connectionConfig(existing)) !== JSON.stringify(connectionConfig(connection))) {
    showToast("Close this connection's workspace before changing its connection details.", "error"); return false;
  }
  return true;
}

function upsertConnection(connection) {
  if (!canUpdateConnection(connection)) return false;
  applySharedTagColor(connection);
  const index = state.connections.findIndex((item) => item.id === connection.id);
  if (index >= 0) state.connections.splice(index, 1, connection);
  else state.connections.unshift(connection);
  const openTab = state.connectionTabs.find((tab) => tab.connectionId === connection.id);
  if (openTab) {
    openTab.title = connection.name;
  }
  saveConnections();
  renderTagDatalist();
  renderConnections();
  renderConnectionTabs();
  return true;
}

function duplicateConnection(connection) {
  const copy = typeof structuredClone === "function"
    ? structuredClone(connection)
    : JSON.parse(JSON.stringify(connection));
  copy.id = uid();
  copy.name = `${connection.name} Copied`;
  applySharedTagColor(copy);
  state.connections.unshift(copy);
  saveConnections();
  renderTagDatalist();
  renderConnections();
  showToast(`Duplicated ${connection.name}.`);
}

function requestConnectionPassword({ title, subtitle, hint = "", confirmLabel = "Continue", required = false, privateKeyOption = false, mode = "password" } = {}) {
  const dialog = $("#connectionPasswordDialog");
  const input = $("#connectionPasswordInput");
  const privateKeyRow = $("#connectionPrivateKeyExportRow");
  const privateKeyCheckbox = $("#connectionPrivateKeyExport");
  $("#connectionPasswordTitle").textContent = title || "Password";
  $("#connectionPasswordSubtitle").textContent = subtitle || "";
  $("#connectionPasswordHint").textContent = hint || "";
  $("#connectionPasswordConfirmLabel").textContent = confirmLabel;
  input.value = "";
  input.required = required;
  input.classList.remove("input-error");
  privateKeyRow.hidden = !privateKeyOption;
  privateKeyCheckbox.checked = false;
  dialog.dataset.submitted = "false";
  dialog.dataset.privateKeyOption = privateKeyOption ? "true" : "false";
  dialog.dataset.passwordMode = mode;
  dialog.showModal();
  setTimeout(() => input.focus(), 0);

  return new Promise((resolve) => {
    connectionPasswordResolver = resolve;
  });
}

function resolveConnectionPasswordDialog(value) {
  if (!connectionPasswordResolver) return;
  const resolve = connectionPasswordResolver;
  connectionPasswordResolver = null;
  resolve(value);
}

function sanitizeConnectionForExport(connection, options = {}) {
  const copy = typeof structuredClone === "function"
    ? structuredClone(connection)
    : JSON.parse(JSON.stringify(connection));
  copy.ssh = {
    ...(copy.ssh || {}),
    privateKey: options.includePrivateKey ? copy.ssh?.privateKey || "" : ""
  };
  return copy;
}

async function exportConnections(connections = state.connections, filename = "quarry_connections.quarry") {
  if (!connections.length) {
    showToast("No connections to export.", "error");
    return;
  }
  const payload = {
    type: "quarry.connections",
    version: 1,
    exportedAt: new Date().toISOString(),
    tagColors: state.settings.tagColors || {},
    connections: []
  };
  const options = await requestConnectionPassword({
    title: "Export connections",
    subtitle: "Set a password to encrypt the whole .quarry file.",
    hint: "Leave blank to export plain JSON. Keep private key contents unchecked unless you really want to include pasted key text.",
    confirmLabel: "Export",
    privateKeyOption: true
  });
  if (options === null) return;
  const password = options.password || "";
  payload.connections = connections.map((connection) => sanitizeConnectionForExport(connection, {
    includePrivateKey: Boolean(options.includePrivateKey)
  }));
  const output = password
    ? await encryptQuarryPayload(payload, password)
    : payload;
  downloadText(filename, JSON.stringify(output, null, 2), "application/quarry+json;charset=utf-8");
  showToast(`Exported ${connections.length} connection${connections.length === 1 ? "" : "s"}${password ? " encrypted" : ""}.`);
}

async function exportAllConnections() {
  const stamp = new Date().toISOString().slice(0, 10);
  const connections = selectedExportConnections();
  const suffix = state.selectedConnectionIds.size > 0 ? "selected" : "all";
  await exportConnections(connections, `quarry_connections_${suffix}_${stamp}.quarry`);
}

async function exportSingleConnection(connection) {
  await exportConnections([connection], `${safeFileName(connection.name || "connection")}.quarry`);
}

function importedConnectionFromRaw(raw) {
  if (!raw || typeof raw !== "object") return null;
  const ssh = raw.ssh && typeof raw.ssh === "object" ? raw.ssh : {};
  return {
    id: String(raw.id || uid()),
    name: String(raw.name || raw.host || "Imported connection").trim() || "Imported connection",
    tag: normalizeTag(raw.tag),
    tagColor: normalizeHexColor(raw.tagColor) || tagColor(raw.tag),
    type: engineOf(raw.type).id,
    host: String(raw.host || "localhost").trim(),
    port: Number(raw.port || engineOf(raw.type).defaultPort || 5432),
    database: String(raw.database ?? engineOf(raw.type).defaultDatabase ?? "").trim(),
    user: String(raw.user || engineOf(raw.type).defaultUser || "").trim(),
    password: String(raw.password || ""),
    ssl: Boolean(raw.ssl),
    sslMode: sslModeValues.includes(raw.sslMode) ? raw.sslMode : (raw.ssl ? "require" : "disable"),
    sslCaPath: String(raw.sslCaPath || "").trim(),
    sslCertPath: String(raw.sslCertPath || "").trim(),
    sslKeyPath: String(raw.sslKeyPath || "").trim(),
    initSql: String(raw.initSql || ""),
    group: String(raw.group || "").trim(),
    safeMode: normalizeSafeMode(raw.safeMode),
    statusColor: normalizeHexColor(raw.statusColor) || "",
    ssh: {
      enabled: Boolean(ssh.enabled),
      host: String(ssh.host || "").trim(),
      port: Number(ssh.port || 22),
      username: String(ssh.username || "").trim(),
      password: String(ssh.password || ""),
      privateKeyPath: String(ssh.privateKeyPath || "").trim(),
      privateKey: String(ssh.privateKey || ""),
      passphrase: String(ssh.passphrase || "")
    }
  };
}

async function readQuarryConnectionsPayload(rawPayload) {
  if (rawPayload?.type !== "quarry.connections.encrypted") return rawPayload;
  encryptedConnectionImportPayload = rawPayload;
  return requestConnectionPassword({
    title: "Import encrypted .quarry",
    subtitle: "Enter the export password to decrypt this file.",
    hint: "This password is only used locally to decrypt the import file.",
    confirmLabel: "Decrypt",
    required: true,
    mode: "decrypt-import"
  });
}

const statementKindRank = { empty: 0, read: 1, session: 2, write: 3, ddl: 4 };

/** One review entry for a multi-statement text: verbatim SQL, riskiest kind, any destructive or unbounded part. */
function rawSqlAnalysis(sql) {
  const parts = analyzeSql(sql);
  const riskiest = parts.reduce((worst, part) => (statementKindRank[part.kind] > statementKindRank[worst.kind] ? part : worst), parts[0] || analyzeStatement(sql));
  return { ...riskiest, text: sql, textStart: 0, destructive: parts.some((part) => part.destructive), unbounded: parts.flatMap((part) => part.unbounded) };
}

/** Startup SQL runs on every connect, so SQL that arrives in a file is shown and must be approved; otherwise it is dropped. */
async function reviewImportedStartupSql(connections) {
  const withSql = connections.filter((connection) => connection.initSql.trim());
  if (!withSql.length) return connections;
  const keep = await reviewDialog({
    title: "Keep startup SQL from this file?",
    subtitle: `${withSql.map((connection) => connection.name).join(", ")} will run this SQL every time ${withSql.length === 1 ? "it connects" : "they connect"}.`,
    // The server sends startup SQL verbatim: show the raw text, judged by its riskiest statement.
    statements: withSql.map((connection) => rawSqlAnalysis(connection.initSql)),
    reasons: ["Only keep startup SQL you recognise. Choose Cancel to import the connections without it."],
    level: "warn",
    confirmLabel: "Keep startup SQL"
  });
  return keep ? connections : connections.map((connection) => ({ ...connection, initSql: "" }));
}

async function importConnectionsFile(event) {
  const input = event.currentTarget;
  const file = input.files?.[0];
  input.value = "";
  if (!file) return;

  try {
    const rawPayload = JSON.parse(await file.text());
    const payload = await readQuarryConnectionsPayload(rawPayload);
    if (!payload) return;
    const rawConnections = Array.isArray(payload) ? payload : payload?.connections;
    if (!Array.isArray(rawConnections)) {
      throw new Error("Invalid .quarry file.");
    }

    for (const [key, record] of Object.entries(payload?.tagColors || {})) {
      if (typeof record === "string") {
        rememberTagColor(key, record);
      } else if (record?.tag && record?.color) {
        rememberTagColor(record.tag, record.color);
      }
    }

    let imported = rawConnections.map(importedConnectionFromRaw).filter(Boolean);
    if (imported.length === 0) throw new Error("No connections found in this file.");
    imported = await reviewImportedStartupSql(imported);
    if (imported.some((connection) => !canUpdateConnection(connection))) return;

    let added = 0;
    let updated = 0;
    for (const connection of imported) {
      applySharedTagColor(connection);
      const index = state.connections.findIndex((item) => item.id === connection.id);
      if (index >= 0) {
        state.connections.splice(index, 1, connection);
        updated += 1;
      } else {
        state.connections.push(connection);
        added += 1;
      }
      const tab = state.connectionTabs.find((item) => item.connectionId === connection.id);
      if (tab) tab.title = connection.name;
    }
    saveConnections();
    renderTagDatalist();
    renderConnections();
    renderConnectionTabs();
    showToast(`Imported ${added} new, updated ${updated}.`);
  } catch (error) {
    showToast(error.message || "Import failed.", "error");
  }
}

function deleteConnection(connection) {
  saveActiveConnectionTabState();
  const owner = state.connectionTabs.find((tab) => tab.connectionId === connection.id);
  if (state.mutationBusy || owner?.tableTabs?.some((tab) => tab.pendingEdits?.length) || owner?.pendingObjectDeletes?.length || owner?.sqlTabs?.some((tab) => tab.running || tab.generating) || (state.activeConnectionId === connection.id && !canLeaveStructure())) { showToast("Finish or discard this connection's pending work before deleting it.", "error"); return; }
  if (!confirm(`Delete connection "${connection.name}"?`)) return;
  const wasActive = state.activeConnectionId === connection.id;
  state.selectedConnectionIds.delete(connection.id);
  if (state.selectedConnectionIds.size === 0) state.connectionSelectionMode = false;
  state.connections = state.connections.filter((item) => item.id !== connection.id);
  state.connectionTabs = state.connectionTabs.filter((tab) => tab.connectionId !== connection.id);
  if (wasActive) {
    const next = state.connectionTabs[0] || null;
    if (next) restoreConnectionTab(next);
    else {
      clearConnectionWorkspace();
      renderResults();
      renderStructure();
      showSqlMode();
    }
    renderSchema();
    renderDataTabs();
  }
  localStorage.removeItem(catalogKey(connection));
  saveConnections();
  renderConnections();
  renderConnectionTabs();
  showToast(`Deleted ${connection.name}.`);
}

function importConnectionUrl() {
  try {
    const url = new URL($("#connUrl").value.trim());
    const type = { "postgres:": "postgres", "postgresql:": "postgres", "mysql:": "mysql", "mariadb:": "mariadb" }[url.protocol];
    if (!type) throw new Error("Paste a postgresql://, mysql:// or mariadb:// URL.");
    const engine = engineOf(type);
    $("#connType").value = type;
    applyConnectionTypeFields();
    $("#connHost").value = url.hostname || "localhost";
    $("#connPort").value = url.port || engine.defaultPort;
    $("#connDatabase").value = decodeURIComponent(url.pathname.replace(/^\//, "")) || engine.defaultDatabase || "";
    $("#connUser").value = decodeURIComponent(url.username || "");
    $("#connPassword").value = decodeURIComponent(url.password || "");
    const sslMode = url.searchParams.get("sslmode");
    if (sslMode) {
      if (!sslModeValues.includes(sslMode)) throw new Error(`Unknown sslmode “${sslMode}”. Use one of: ${sslModeValues.join(", ")}.`);
      $("#connSslMode").value = sslMode;
    } else if (url.searchParams.get("ssl") === "true") $("#connSslMode").value = "require";
    for (const [param, field] of [["sslrootcert", "#connSslCaPath"], ["sslcert", "#connSslCertPath"], ["sslkey", "#connSslKeyPath"]]) {
      if (url.searchParams.get(param)) { $(field).value = url.searchParams.get(param); $("#connAdvanced").open = true; }
    }
    if (url.searchParams.get("application_name") && !$("#connName").value.trim()) $("#connName").value = url.searchParams.get("application_name");
    if (!$("#connName").value.trim()) {
      $("#connName").value = `${url.hostname}/${$("#connDatabase").value}`;
    }
    showToast(`Imported ${engine.label} ${$("#connUser").value || "user"}@${url.hostname}:${url.port || engine.defaultPort}/${$("#connDatabase").value} · sslmode ${$("#connSslMode").value}.`);
  } catch (error) {
    showToast(error.message, "error");
  }
}

async function connect(id) {
  if (state.mutationBusy || !canLeaveStructure()) return;
  saveActiveConnectionTabState();
  const tab = getOrCreateConnectionTab(id);
  restoreConnectionTab(tab);
  renderDataTabs();
  renderConnections();
  renderConnectionTabs();
  const connection = activeConnection();
  if (!connection) return;
  if (tab.schemas?.length) {
    refreshToolPanels();
    showToast(`Switched to ${connection.name}.`);
    return;
  }
  const token = uid();
  const deadline = Date.now() + connectionTimeoutMs;
  const timeoutMessage = connectionTimeoutMessage(connection);
  state.connectionLoadToken = token;
  $("#connectionState").textContent = "Connecting...";
  $("#editorConnectionLabel").textContent = connection.name;
  setSchemaLoading("Connecting...");
  try {
    const test = await api(
      "/api/test-connection",
      { config: connectionConfig(connection) },
      { timeoutMs: remainingDeadlineMs(deadline), timeoutMessage }
    );
    if (state.connectionLoadToken !== token || state.activeConnectionId !== id) return;
    tab.status = `${test.data.user}@${test.data.database}`;
    state.connections = state.connections.map((item) => (item.id === id ? { ...item, lastConnectedAt: Date.now() } : item));
    saveConnections();
    $("#connectionState").textContent = tab.status;
    await refreshSchema({
      timeoutMs: remainingDeadlineMs(deadline),
      timeoutMessage,
      rethrow: true,
      connectionToken: token
    });
    if (state.connectionLoadToken !== token || state.activeConnectionId !== id) return;
    saveActiveConnectionTabState();
    renderConnectionTabs();
    showToast(`Connected to ${connection.name}.`);
  } catch (error) {
    if (state.connectionLoadToken !== token || state.activeConnectionId !== id) return;
    const timedOut = /\b(?:timed[ -]out|timeout)\b/i.test(error.message || "");
    tab.status = timedOut ? "Connection timed out" : "Connection failed";
    $("#connectionState").textContent = tab.status;
    setReady(tab.status);
    setSchemaError(error.message);
    renderConnectionTabs();
    showToast(error.message, "error");
  } finally {
    if (state.connectionLoadToken === token) state.connectionLoadToken = null;
  }
}

async function openDatabaseDialog() {
  const connection = activeConnection();
  if (!connection) {
    showToast("Connect first.", "error");
    return;
  }
  state.databaseDialog = { items: [], selected: connection.database || "", loading: true };
  $("#databaseSearch").value = "";
  renderDatabaseList();
  $("#databaseDialog").showModal();
  try {
    const response = await api("/api/databases", { config: connectionConfig(connection) });
    state.databaseDialog.items = response.data || [];
    state.databaseDialog.selected = connection.database || state.databaseDialog.items[0]?.name || "";
    state.databaseDialog.loading = false;
    renderDatabaseList();
  } catch (error) {
    state.databaseDialog.loading = false;
    renderDatabaseList();
    showToast(error.message, "error");
  }
}

function renderDatabaseList() {
  const list = $("#databaseList");
  const openButton = $("#openSelectedDatabaseButton");
  if (!list) return;
  const search = ($("#databaseSearch")?.value || "").trim().toLowerCase();
  if (state.databaseDialog.loading) {
    list.innerHTML = '<div class="empty-state"><span class="spinner"></span> Loading databases...</div>';
    if (openButton) openButton.disabled = true;
    return;
  }
  const items = (state.databaseDialog.items || []).filter((item) => (item.label || item.name).toLowerCase().includes(search));
  if (items.length === 0) {
    list.innerHTML = '<div class="empty-state">No databases found.</div>';
    if (openButton) openButton.disabled = true;
    return;
  }
  list.innerHTML = "";
  for (const item of items) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `database-row ${item.name === state.databaseDialog.selected ? "active" : ""}`;
    button.innerHTML = `
      <span data-icon="database"></span>
      <span class="grow"></span>
      <span class="database-meta"></span>
    `;
    button.querySelector(".grow").textContent = item.label || item.name;
    button.title = item.name;
    button.querySelector(".database-meta").textContent = item.size || "";
    button.addEventListener("click", () => {
      state.databaseDialog.selected = item.name;
      renderDatabaseList();
    });
    button.addEventListener("dblclick", () => switchDatabase(item.name));
    list.append(button);
  }
  if (openButton) openButton.disabled = !state.databaseDialog.selected;
  installIcons();
}

async function switchDatabase(databaseName) {
  const connection = activeConnection();
  if (!connection || !databaseName || state.mutationBusy) return;
  if (connection.database === databaseName) { $("#databaseDialog").close(); return; }
  saveActiveConnectionTabState();
  if (state.tableTabs.some((tab) => tab.pendingEdits?.length) || state.pendingObjectDeletes.length || hasStructureChanges() || state.sqlTabs.some((tab) => tab.running || tab.generating)) {
    showToast("Save or discard pending changes and wait for queries before switching databases.", "error"); return;
  }
  const owner = activeConnectionTab();
  state.mutationBusy = true;
  updateQueryControls();
  $("#openSelectedDatabaseButton").disabled = true;
  const databaseLabel = engineOf(connection.type).file ? databaseName.split(/[\\/]/).pop() : databaseName;
  setBusy(`Opening ${databaseLabel}…`);
  try {
    const response = await api("/api/test-connection", { config: connectionConfig({ ...connection, database: databaseName }) }, { timeoutMs: connectionTimeoutMs });
    if (activeConnectionTab() !== owner) return;
    persistSqlDrafts();
    connection.database = databaseName;
    saveConnections();
    resetActiveDatabaseWorkspace();
    restoreSqlDrafts();
    owner.status = `${response.data.user}@${response.data.database || databaseName}`;
    $("#connectionState").textContent = owner.status;
    $("#databaseDialog").close();
    await refreshSchema({ rethrow: true });
    saveActiveConnectionTabState();
    renderConnections(); renderConnectionTabs();
    showToast(`Opened database ${databaseLabel}.`);
  } catch (error) { setReady("Database switch failed"); showToast(error.message, "error"); }
  finally { state.mutationBusy = false; updateQueryControls(); renderDatabaseList(); }
}

async function createDatabaseFromDialog() {
  const connection = activeConnection();
  if (!connection) return;
  const engine = engineOf(connection.type);
  const name = prompt(engine.file ? `New ${engine.label} file name (created next to the open file)` : "New database name");
  if (!name?.trim()) return;
  try {
    const created = (await api("/api/create-database", { config: connectionConfig(connection), database: name.trim() })).data;
    showToast(`Created database ${created?.label || name.trim()}.`);
    const response = await api("/api/databases", { config: connectionConfig(connection) });
    state.databaseDialog.items = response.data || [];
    state.databaseDialog.selected = created?.name || name.trim();
    state.databaseDialog.loading = false;
    renderDatabaseList();
  } catch (error) {
    showToast(error.message, "error");
  }
}

function openSchemaCreateMenu(anchor) {
  const menu = $("#schemaCreateMenu");
  if (!menu) return;
  const rect = anchor.getBoundingClientRect();
  const shouldOpen = menu.hidden;
  state.schemaCreateMenuPosition = {
    top: Math.max(8, Math.min(rect.top - 8, window.innerHeight - 220)),
    left: Math.max(8, rect.left)
  };
  menu.style.top = `${state.schemaCreateMenuPosition.top}px`;
  menu.style.left = `${state.schemaCreateMenuPosition.left}px`;
  const type = activeConnection()?.type;
  for (const button of menu.querySelectorAll("button[data-action]")) {
    const reason = unsupportedReason(type, draftFeatures[button.dataset.action]);
    button.disabled = Boolean(reason);
    button.title = reason;
  }
  menu.hidden = !shouldOpen;
}

function closeSchemaCreateMenu() {
  const menu = $("#schemaCreateMenu");
  if (menu) menu.hidden = true;
}

/** New-object drafts that need an engine feature. */
const draftFeatures = { "materialized-view": "materializedViews", function: "functions" };
const draftPrimaryKeys = { postgres: "uuid PRIMARY KEY", sqlite: "INTEGER PRIMARY KEY", duckdb: "INTEGER PRIMARY KEY", mysql: "INT AUTO_INCREMENT PRIMARY KEY", mariadb: "INT AUTO_INCREMENT PRIMARY KEY" };

function createObjectDraft(type) {
  const engine = engineOf(activeConnection()?.type);
  const reason = unsupportedReason(engine.id, draftFeatures[type]);
  if (reason) { showToast(reason, "error"); closeSchemaCreateMenu(); return; }
  const schema = state.selectedSchema || state.schemas[0]?.name || "public";
  const templates = {
    table: `CREATE TABLE ${quoteIdentJs(schema)}.new_table (\n  id ${draftPrimaryKeys[engine.id]}\n);`,
    view: `CREATE VIEW ${quoteIdentJs(schema)}.new_view AS\nSELECT 1 AS value;`,
    "materialized-view": `CREATE MATERIALIZED VIEW ${quoteIdentJs(schema)}.new_materialized_view AS\nSELECT 1 AS value;`,
    function: `CREATE OR REPLACE FUNCTION ${quoteIdentJs(schema)}.new_function()\nRETURNS void\nLANGUAGE plpgsql\nAS $$\nBEGIN\n  -- TODO\nEND;\n$$;`,
    schema: engine.id === "sqlite" ? "ATTACH DATABASE '/full/path/other.sqlite' AS other;" : "CREATE SCHEMA new_schema;",
    group: "-- Groups are a TablePlus workspace concept. Use schemas or connection favorites in Quarry."
  };
  createSqlTab(templates[type] || templates.table, `New ${type}`);
  closeSchemaCreateMenu();
}

async function refreshSchema(options = {}) {
  const connection = activeConnection();
  if (!connection) {
    renderSchema();
    return;
  }
  const owner = activeConnectionTab();
  const database = connection.database;
  const schemaToken = uid();
  if (owner) owner.schemaToken = schemaToken;
  const isCurrent = () => activeConnectionTab() === owner && connection.database === database && owner?.schemaToken === schemaToken;
  setBusy("Loading schema");
  setSchemaLoading("Loading tables...");
  try {
    const data = await api(
      "/api/schema",
      { config: connectionConfig(connection) },
      {
        timeoutMs: options.timeoutMs,
        timeoutMessage: options.timeoutMessage
      }
    );
    if (!isCurrent() || (options.connectionToken && state.connectionLoadToken !== options.connectionToken)) return;
    state.schemas = data.schemas || [];
    state.catalog = data.catalog || { hash: "", tables: {}, customTypes: [] };
    saveCatalog(connection);
    syncTableInfoCacheFromCatalog();
    const tab = activeConnectionTab();
    if (tab) {
      tab.schemas = state.schemas;
      tab.catalog = state.catalog;
      tab.currentTableInfo = state.currentTableInfo;
      tab.tableTabs = state.tableTabs;
      tab.status = $("#connectionState").textContent || connection.name;
    }
    renderSchema();
    renderConnectionTabs();
    refreshToolPanels();
    setReady(`Loaded ${state.schemas.reduce((sum, schema) => sum + schema.tables.length, 0)} objects`);
  } catch (error) {
    if (!isCurrent() || (options.connectionToken && state.connectionLoadToken !== options.connectionToken)) return;
    setReady("Schema failed");
    setSchemaError(error.message);
    showToast(error.message, "error");
    if (options.rethrow) throw error;
  }
}

async function openTable(schema, table, offset = 0, options = {}) {
  const connection = activeConnection();
  if (!connection) { showToast("Connect first.", "error"); return; }
  if (!canLeaveStructure()) return;
  saveActiveTabState();
  const tab = getOrCreateTableTab(schema, table);
  if (!options.force && tab.result?.fields?.length) { activateTableTab(tab.id); return; }
  if (!canReplaceTableRows(tab)) return;
  const owner = activeConnectionTab();
  const database = connection.database;
  const token = uid();
  const previousResult = tab.result;
  const requestedSorts = options.sorts ?? (options.sort !== undefined ? (options.sort ? [options.sort] : []) : tab.sorts ?? (tab.sort ? [tab.sort] : []));
  const requestedSort = requestedSorts[0] || null;
  const filters = cloneFilters(activeQueryFiltersForTab(tab));
  const filterJoin = activeQueryFilterJoinForTab(tab);
  tab.loadToken = token;
  tab.sort = requestedSort;
  tab.sorts = requestedSorts;
  tab.loading = true;
  tab.loadingAction = options.loadingAction;
  tab.error = null;
  state.activeTableTabId = tab.id;
  state.selectedSchema = schema;
  state.selectedTableKey = tableKey(schema, table);
  state.selectedObjectKeys = new Set([state.selectedTableKey]);
  state.selectedTypeKeys = new Set();
  state.currentOffset = previousResult?.offset || 0;
  state.selectedRowIndex = null;
  state.selectedRows = new Set();
  state.gridRange.data = null;
  state.filters = cloneFilters(tab.filters);
  state.filterJoin = normalizedFilterJoin(tab.filterJoin);
  state.pendingEdits = [];
  state.currentTable = previousResult || { schema, table, fields: [], rows: [], primaryKey: [], limit: pageSize, offset: 0 };
  state.currentTableInfo = tab.tableInfo || null;
  renderDataTabs();
  renderSchema();
  showDataMode();
  if (previousResult?.fields?.length) renderDataGrid(previousResult, true);
  else setGridLoading(schema, table);
  if (options.loadingAction === "sort") {
    addHistoryEntry("sort", `${schema}.${table} order by ${requestedSorts.map((item) => `${item.column} ${item.direction}`).join(", ") || "default"}`, {
      sql: tableQueryPreview(schema, table, offset, tab)
    });
  } else {
    $("#gridAccess").textContent = "Loading rows…";
  }
  $("#dataGrid").setAttribute("aria-busy", "true");
  updateDataRefreshButton();
  const stillValid = () => tab.loadToken === token && state.connectionTabs.includes(owner) && owner.tableTabs.includes(tab) && connection.database === database;
  const visible = () => stillValid() && activeConnectionTab() === owner && activeTableTab() === tab;
  try {
    const response = await api("/api/table-data", {
      config: connectionConfig(connection), schema, table, limit: pageSize, offset,
      filters, filterJoin, sort: requestedSort, sorts: requestedSorts, primaryKey: tab.tableInfo?.primaryKey || []
    });
    if (!stillValid()) return;
    tab.result = { ...response.data, sort: requestedSort, sorts: requestedSorts, appliedFilters: filters, appliedFilterJoin: filterJoin };
    tab.tableInfo = owner.catalog?.tables?.[tableKey(schema, table)] || tab.tableInfo;
    tab.pendingEdits = [];
    tab.selectedRowIndex = null;
    tab.loading = false;
    if (!visible()) return;
    state.currentTable = tab.result;
    state.currentTableInfo = tab.tableInfo;
    state.currentOffset = response.data.offset;
    state.pendingEdits = [];
    renderDataGrid(tab.result, true);
    renderStructure(tab.tableInfo);
    appendQueryMessage({ status: "ok", source: "Data", sql: response.data.sql || tableQueryPreview(schema, table, offset, tab), elapsedMs: response.data.elapsedMs, rowCount: response.data.rows.length }, { targetSqlTab: null });
    if (!options.skipHistory) addHistoryEntry("table", `Open ${schema}.${table}`, { schema, table, sql: response.data.sql, filters, filterJoin, sort: requestedSort });
    setReady(`${response.data.rows.length} rows in ${formatDuration(response.data.elapsedMs)}`);
    saveActiveConnectionTabState();
  } catch (error) {
    if (!stillValid()) return;
    tab.loading = false;
    tab.error = error.message;
    tab.sort = previousResult?.sort || null;
    tab.sorts = previousResult?.sorts || (tab.sort ? [tab.sort] : []);
    tab.appliedFilters = previousResult?.appliedFilters || [];
    tab.appliedFilterJoin = previousResult?.appliedFilterJoin || "and";
    tab.filterDirty = true;
    tab.result = previousResult;
    if (!visible()) return;
    state.currentTable = previousResult || { schema, table, fields: [], rows: [], offset: 0 };
    state.currentOffset = previousResult?.offset || 0;
    if (previousResult?.fields?.length) renderDataGrid(previousResult, true);
    else {
      const tbody = document.createElement("tbody");
      appendGridEmpty(tbody, 1, `Could not load ${schema}.${table}: ${error.message}`);
      const retry = menuButton("Retry", () => openTable(schema, table, offset, { force: true }));
      retry.className = "tool-button";
      tbody.querySelector("td").append(retry);
      $("#dataGrid").replaceChildren(tbody);
    }
    setReady("Load failed · Previous data kept");
    showToast(error.message, "error");
  } finally {
    if (tab.loadToken === token) tab.loading = false;
    if (visible()) {
      $("#dataGrid").setAttribute("aria-busy", "false");
      setDataRefreshLoading(false);
      renderDataTabs();
      // state.filters was re-cloned above; rebind the filter rows to it, failure path included.
      syncFilterBarVisibility();
      updateApplySelectedState();
    }
  }
}

async function refreshCurrentDataTable() {
  if (!$("#structurePane").hidden) return refreshCurrentStructure();
  if ($("#dataPane").hidden || !state.currentTable) return false;
  const tab = activeTableTab();
  if (!tab || tab.loading || !canReplaceTableRows(tab)) return true;
  saveActiveTabState();
  addHistoryEntry("refresh", `Refresh ${state.currentTable.schema}.${state.currentTable.table}`, {
    sql: tableQueryPreview(state.currentTable.schema, state.currentTable.table, state.currentOffset, tab),
    schema: state.currentTable.schema,
    table: state.currentTable.table,
    offset: state.currentOffset,
    filters: activeQueryFiltersForTab(tab),
    filterJoin: activeQueryFilterJoinForTab(tab),
    sort: tab.sort || null
  });
  await openTable(
    state.currentTable.schema,
    state.currentTable.table,
    state.currentOffset,
    { force: true, preserveRows: true, loadingAction: "refresh", skipHistory: true }
  );
  return true;
}

async function refreshCurrentStructure() {
  if (state.mutationBusy) return true;
  if (!state.currentTable || state.dataRefreshLoading) return Boolean(state.currentTable);
  if (hasStructureChanges() && !confirm("Discard unsaved structure edits and refresh?")) return true;
  const owner = activeConnectionTab();
  const origin = activeTableTab();
  const { schema, table } = state.currentTable;
  addHistoryEntry("refresh", `Refresh structure ${schema}.${table}`, { schema, table });
  setDataRefreshLoading(true);
  setBusy(`Refreshing structure ${schema}.${table}`);
  try {
    await refreshSchema({ rethrow: true });
    if (activeConnectionTab() !== owner || activeTableTab() !== origin) return true;
    state.currentTableInfo = state.catalog?.tables?.[tableKey(schema, table)] || null;
    const tab = activeTableTab();
    if (tab) tab.tableInfo = state.currentTableInfo;
    renderStructure(state.currentTableInfo);
    saveActiveConnectionTabState();
    showStructureMode();
    setReady("Structure refreshed");
  } catch (error) { showToast(error.message, "error"); } finally {
    if (activeConnectionTab() === owner && activeTableTab() === origin) setDataRefreshLoading(false);
  }
  return true;
}

async function loadTablePage(direction) {
  if (!state.currentTable || activeTableTab()?.loading || !canReplaceTableRows()) return;
  const nextOffset = Math.max(
    0,
    state.currentOffset + (direction === "next" ? pageSize : -pageSize)
  );
  await openTable(state.currentTable.schema, state.currentTable.table, nextOffset, { force: true });
}

/** Click: sort by this column (desc → asc → off). Shift+click: add it as the next sort key, or cycle it in place. */
async function toggleSort(column, additive = false) {
  if (!state.currentTable) return;
  const tab = activeTableTab();
  if (!tab || (tab.loading && tab.loadingAction !== "sort")) return;
  const sorts = tab.sorts ?? (tab.sort ? [tab.sort] : []);
  const existing = sorts.find((item) => item.column === column);
  const next = !existing ? { column, direction: "desc" } : existing.direction === "desc" ? { column, direction: "asc" } : null;
  const sortsNext = additive
    ? (existing ? sorts.flatMap((item) => (item.column === column ? (next ? [next] : []) : [item])) : [...sorts, next])
    : (next ? [next] : []);
  await openTable(tab.schema, tab.table, 0, {
    force: true,
    loadingAction: "sort",
    sorts: sortsNext.slice(0, 8),
    skipHistory: true
  });
}

function visibleDataGridItems(result) {
  return (result?.rows || []).map((row, rowIndex) => ({ row, rowIndex, rowKey: dataRowKey(row, rowIndex, result) }));
}

/** Columns the data grid shows: the table's fields minus those hidden from the Columns menu. */
function visibleGridFields(result = state.currentTable, tab = activeTableTab()) {
  const hidden = new Set(tab?.hiddenColumns || []);
  return (result?.fields || []).filter((field) => !hidden.has(field.name));
}

function canEditDataRow(row, result = state.currentTable) {
  return Boolean(state.dataGridEditable && row && !row.__pendingDelete && !state.mutationBusy && !activeTableTab()?.loading
    && (result?.primaryKey?.length || row.__pendingInsert));
}

function syncDataRowSelectionClasses() {
  $$("#dataGrid tbody tr[data-row-key]").forEach((row) => {
    row.classList.toggle("selected-row", state.selectedRows.has(row.dataset.rowKey));
  });
}

function selectDataGridRow(row, rowIndex, rowKey, visibleItems, mode, options = {}) {
  const orderedKeys = visibleItems.map((item) => item.rowKey);
  state.activeGridSource = "data";
  state.dataSelectionAnchorKey = nextSelectionAnchor(
    state.dataSelectionAnchorKey,
    orderedKeys,
    rowKey,
    mode
  );
  state.selectedRows = nextKeySelection(
    state.selectedRows,
    orderedKeys,
    state.dataSelectionAnchorKey,
    rowKey,
    mode
  );
  const activeItem = state.selectedRows.has(rowKey)
    ? { row, rowIndex }
    : visibleItems.find((item) => state.selectedRows.has(item.rowKey)) || null;
  state.selectedRowIndex = activeItem?.rowIndex ?? null;
  const tab = activeTableTab();
  if (tab) tab.selectedRowIndex = state.selectedRowIndex;
  syncDataRowSelectionClasses();
  if (state.inspectorOpen && options.showInspector !== false && activeItem) {
    showRowInspector(activeItem.row, activeItem.rowIndex, options.anchorCell || null, { defer: Boolean(options.deferInspector) });
  }
  updateApplySelectedState();
}

const gridColumnWidths = new WeakMap();
const minGridColumnWidth = 64;

function renderGridHeader(table, fields, scope, renderLabel) {
  const widths = gridColumnWidths.get(scope) || new Map();
  const colgroup = document.createElement("colgroup");
  const columns = fields.map(() => document.createElement("col"));
  colgroup.append(...columns);
  const thead = document.createElement("thead");
  const headRow = document.createElement("tr");
  thead.append(headRow);
  let tableWidth = 0;

  function setColumnWidth(index, width) {
    const name = fields[index].name;
    widths.set(name, width);
    columns[index].style.width = `${width}px`;
  }

  function restoreWidths(initialWidths) {
    initialWidths.forEach((width, index) => {
      setColumnWidth(index, width);
      tableWidth += width;
    });
    colgroup.className = "grid-column-widths";
    table.style.setProperty("--grid-width", `${tableWidth}px`);
    gridColumnWidths.set(scope, widths);
  }

  function resizeColumn(index, width) {
    if (!tableWidth) {
      restoreWidths(Array.from(headRow.cells, (th) => Math.round(th.getBoundingClientRect().width)));
    }
    const nextWidth = Math.max(minGridColumnWidth, Math.round(width));
    tableWidth += nextWidth - widths.get(fields[index].name);
    setColumnWidth(index, nextWidth);
    table.style.setProperty("--grid-width", `${tableWidth}px`);
  }

  fields.forEach((field, index) => {
    const th = document.createElement("th");
    th.scope = "col";
    th.className = "grid-column-header";
    renderLabel(th, field);
    const handle = document.createElement("button");
    handle.type = "button";
    handle.className = "column-resize-handle";
    handle.setAttribute("aria-label", `Resize ${field.name} column`);
    handle.setAttribute("aria-keyshortcuts", "ArrowLeft ArrowRight");
    handle.title = "Drag to resize column";
    let drag = null;
    handle.addEventListener("pointerdown", (event) => {
      if (!event.isPrimary || event.button !== 0) return;
      event.preventDefault();
      drag = { x: event.clientX, width: th.getBoundingClientRect().width };
      handle.setPointerCapture(event.pointerId);
    });
    handle.addEventListener("pointermove", (event) => {
      if (!drag || !handle.hasPointerCapture(event.pointerId)) return;
      resizeColumn(index, drag.width + event.clientX - drag.x);
    });
    handle.addEventListener("lostpointercapture", () => { drag = null; });
    handle.addEventListener("keydown", (event) => {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      event.preventDefault();
      resizeColumn(index, th.getBoundingClientRect().width + (event.key === "ArrowRight" ? 16 : -16));
    });
    th.append(handle);
    headRow.append(th);
  });
  if (widths.size) restoreWidths(fields.map(({ name }) => widths.get(name) ?? 140));
  return [colgroup, thead];
}

function renderDataGrid(result, editable = false) {
  const table = $("#dataGrid");
  const tab = activeTableTab();
  state.dataGridEditable = editable;
  $("#tableInfoButton").disabled = !state.currentTableInfo;
  $("#structureInfoButton").disabled = !state.currentTableInfo;
  const rowStart = result?.rows?.length ? result.offset + 1 : result?.offset || 0;
  const rowEnd = result ? result.offset + (result.rows?.length || 0) : 0;
  const loadingSort = tab?.loading && tab.loadingAction === "sort" ? (tab.sort || { column: "" }) : null;
  $("#gridAccess").textContent = loadingSort
    ? `Sorting by ${(tab.sorts || [loadingSort]).map((item) => item.column).join(", ") || "default order"}…`
    : !result?.fields?.length || result.primaryKey?.length ? ""
      : canInsertRows(result) ? "No primary key · insert only" : "Read only";
  $("#gridAccess").title = result?.primaryKey?.length ? `Primary key: ${result.primaryKey.join(", ")}` : "";
  const totalText = result && Number.isFinite(Number(result.totalRows)) ? ` of ${formatRowNumber(result.totalRows)}` : "";
  $("#pageInfo").textContent = !result ? "No rows"
    : result.rows?.length ? `${formatRowNumber(rowStart)}–${formatRowNumber(rowEnd)}${totalText} rows` : `0${totalText} rows`;
  $("#dataElapsed").textContent = result?.elapsedMs ? formatDuration(result.elapsedMs) : "";
  $("#filterSqlPreview").hidden = !result?.displaySql;
  $("#filterSqlPreviewText").textContent = result?.displaySql || "";
  $("#prevPageButton").disabled = !result || result.offset <= 0 || Boolean(tab?.loading);
  $("#nextPageButton").disabled = !result?.hasMore || Boolean(tab?.loading);
  syncColumnsButton();

  if (!result || !result.fields?.length) {
    table.innerHTML = "";
    renderRowInspector(null);
    return;
  }

  const visibleItems = visibleDataGridItems(result);
  const fields = visibleGridFields(result, tab);
  const header = renderGridHeader(table, fields, tab || result, (th, field) => {
    const sortButton = document.createElement("button");
    sortButton.type = "button";
    sortButton.className = "column-sort-button";
    const sorts = (loadingSort ? tab.sorts : result.sorts) || (result.sort ? [result.sort] : []);
    const sortIndex = sorts.findIndex((item) => item.column === field.name);
    const direction = sortIndex >= 0 ? sorts[sortIndex].direction : "";
    if (sortIndex === 0) th.setAttribute("aria-sort", direction === "desc" ? "descending" : "ascending");
    const name = document.createElement("span");
    name.className = "column-name";
    name.textContent = field.name;
    sortButton.append(name);
    if (direction) {
      const mark = document.createElement("span");
      mark.className = "sort-mark";
      mark.textContent = `${direction === "desc" ? "▼" : "▲"}${sorts.length > 1 ? sortIndex + 1 : ""}`;
      sortButton.append(mark);
    }
    const type = state.currentTableInfo?.columns?.find((column) => column.name === field.name)?.type;
    sortButton.title = `${field.name}${type ? ` · ${type}` : ""}${direction ? ` · sorted ${direction === "desc" ? "descending" : "ascending"}${sorts.length > 1 ? ` (key ${sortIndex + 1} of ${sorts.length})` : ""}` : ""}\nClick to sort · Shift+click to add a sort key · Right-click for more`;
    sortButton.disabled = Boolean(tab?.loading && !loadingSort);
    sortButton.classList.toggle("sorting", Boolean(loadingSort) && sortIndex >= 0);
    sortButton.addEventListener("click", (event) => toggleSort(field.name, event.shiftKey));
    th.append(sortButton);
    th.addEventListener("contextmenu", (event) => { event.preventDefault(); openColumnHeaderMenu(event, field); });
  });

  const tbody = document.createElement("tbody");
  visibleItems.forEach(({ row, rowIndex, rowKey }) => {
    const pkValues = rowPkValues(row, result);
    const tr = document.createElement("tr");
    tr.className = [
      state.selectedRows.has(rowKey) ? "selected-row" : "",
      row.__pendingDelete ? "pending-delete-row" : "",
      row.__pendingInsert ? "pending-insert-row" : ""
    ].filter(Boolean).join(" ");
    tr.dataset.rowKey = rowKey;
    const canEdit = editable && canEditDataRow(row, result);
    fields.forEach((field) => {
      const td = document.createElement("td");
      td.dataset.column = field.name;
      td.tabIndex = -1;
      renderCellValue(td, field, row, cellValue(row[field.name]));
      td.classList.toggle("editable-cell", canEdit);
      td.classList.toggle("changed", state.pendingEdits.some((change) => change.rowKey === rowKey && change.column === field.name));
      const edit = canEdit
        ? () => enumOptionsForColumn(field.name).length
          ? openEnumCellEditor(td, field, row, rowIndex, rowKey, pkValues)
          : openTextCellInputEditor(td, field, row, rowIndex, rowKey, pkValues)
        : null;
      td.addEventListener("dblclick", (event) => {
        if (!edit || event.target.closest("button, textarea, select")) return;
        event.stopPropagation();
        edit();
      });
      td.addEventListener("keydown", (event) => handleCellNavigation(event, td, tr, row, fields, "data", edit));
      tr.append(td);
    });
    tbody.append(tr);
  });

  if (!visibleItems.length) appendGridEmpty(tbody, fields.length, tab?.appliedFilters?.length ? "No rows match the filters." : "This table has no rows.");
  // Re-rendering replaces the focused cell; keep keyboard focus in the grid.
  const hadFocus = table.contains(document.activeElement);
  const keepCol = gridCellPosition(document.activeElement)?.pos.col || 0;
  table.replaceChildren(...header, tbody);
  paintGridRange("data");
  // A new page has no selection yet: land on its first row, same column.
  if (hadFocus && !state.gridRange.data && visibleItems.length) {
    const at = { row: 0, col: Math.min(keepCol, fields.length - 1) };
    setGridRange("data", at, at);
  } else if (hadFocus) focusGridCell();
  const selectedItem = visibleItems.find((item) => item.rowIndex === state.selectedRowIndex);
  if (selectedItem) {
    renderRowInspector(selectedItem.row, selectedItem.rowIndex);
  } else {
    renderRowInspector(null);
  }
  updateApplySelectedState();
}

/* ---------- TablePlus-style cell selection, shared by the data and result grids ---------- */

function gridTable(source) {
  return source === "data" ? $("#dataGrid") : $("#resultsBody table");
}

function gridRows(source) {
  return [...(gridTable(source)?.tBodies[0]?.rows || [])].filter((tr) => tr.matches("tr[data-row-key], tr[data-row-index]"));
}

function gridSourceOf(element) {
  return element?.closest?.("#dataGrid") ? "data" : element?.closest?.("#resultsBody") ? "result" : null;
}

/** The grid row behind a <tr>: the row object, its index in the result, and (data grid) its key. */
function gridItemFor(source, tr) {
  if (source === "data") return visibleDataGridItems(state.currentTable).find((item) => item.rowKey === tr?.dataset.rowKey) || null;
  const rowIndex = Number(tr?.dataset.rowIndex);
  const row = activeResult()?.rows?.[rowIndex];
  return row ? { row, rowIndex } : null;
}

function gridFieldsFor(source) {
  return source === "data" ? visibleGridFields() : activeResult()?.fields || [];
}

function gridCellPosition(td) {
  const tr = td?.closest?.("tr");
  const source = gridSourceOf(td);
  if (!source || !tr?.matches("tr[data-row-key], tr[data-row-index]")) return null;
  return { source, tr, pos: { row: gridRows(source).indexOf(tr), col: td.cellIndex } };
}

/** Selects the block between anchor and focus: rows in it become the row selection used by delete, copy and the sidebar. */
function setGridRange(source, anchor, focus, options = {}) {
  state.activeGridSource = source;
  state.gridRange[source] = { anchor, focus, rowMode: Boolean(options.rowMode) };
  if (!options.rowMode) syncRowsFromRange(source);
  paintGridRange(source);
  const td = gridRows(source)[focus.row]?.cells[focus.col];
  if (td && options.focus !== false) {
    td.focus({ preventScroll: true });
    td.scrollIntoView({ block: "nearest", inline: "nearest" });
  }
}

function syncRowsFromRange(source) {
  const { anchor, focus } = state.gridRange[source];
  const rect = rectOf(anchor, focus);
  const rows = gridRows(source);
  const covered = rows.slice(rect.top, rect.bottom + 1);
  if (source === "data") {
    state.selectedRows = new Set(covered.map((tr) => tr.dataset.rowKey));
    state.dataSelectionAnchorKey = rows[anchor.row]?.dataset.rowKey ?? null;
    const item = gridItemFor("data", rows[focus.row]);
    state.selectedRowIndex = item?.rowIndex ?? null;
    const tab = activeTableTab();
    if (tab) tab.selectedRowIndex = state.selectedRowIndex;
    syncDataRowSelectionClasses();
    if (state.inspectorOpen && item) renderRowInspector(item.row, item.rowIndex);
    updateApplySelectedState();
  } else {
    state.selectedResultRows = new Set(covered.map((tr) => Number(tr.dataset.rowIndex)));
    state.resultSelectionAnchorIndex = Number(rows[anchor.row]?.dataset.rowIndex);
    syncResultRowSelectionClasses();
  }
}

/** Paints the selected block and the focused cell; a range left over from other rows is dropped. */
function paintGridRange(source) {
  const table = gridTable(source);
  if (!table) return;
  table.querySelectorAll("td.cell-selected, td.cell-focus").forEach((td) => td.classList.remove("cell-selected", "cell-focus"));
  const rows = gridRows(source);
  const range = state.gridRange[source];
  if (range && (!rows[range.focus.row]?.cells[range.focus.col] || !rows[range.anchor.row]?.cells[range.anchor.col])) state.gridRange[source] = null;
  const current = state.gridRange[source];
  const focusCell = current ? rows[current.focus.row].cells[current.focus.col] : rows[0]?.cells[0];
  table.querySelectorAll("td[tabindex='0']").forEach((td) => { td.tabIndex = -1; });
  if (focusCell) focusCell.tabIndex = 0;
  if (!current) return;
  if (!current.rowMode) {
    const rect = rectOf(current.anchor, current.focus);
    for (let row = rect.top; row <= rect.bottom; row++) {
      for (let col = rect.left; col <= rect.right; col++) rows[row]?.cells[col]?.classList.add("cell-selected");
    }
  }
  focusCell.classList.add("cell-focus");
}

/** Click a cell, Shift+click or drag for a block, Cmd/Ctrl+click to pick whole rows. */
function bindGridPointer(table, source) {
  table.addEventListener("mousedown", (event) => {
    if (event.button !== 0 || event.target.closest("button, input, textarea, select, [contenteditable='true']")) return;
    const hit = gridCellPosition(event.target.closest("td"));
    if (!hit) return;
    event.preventDefault();
    const range = state.gridRange[source];
    if (event.metaKey || event.ctrlKey) {
      const item = gridItemFor(source, hit.tr);
      const mode = event.shiftKey ? "range-add" : "toggle";
      if (source === "data") selectDataGridRow(item.row, item.rowIndex, item.rowKey, visibleDataGridItems(state.currentTable), mode, { showInspector: false });
      else selectResultRow(item.rowIndex, mode);
      setGridRange(source, hit.pos, hit.pos, { rowMode: true });
      return;
    }
    setGridRange(source, event.shiftKey && range ? range.anchor : hit.pos, hit.pos);
    state.dragSelection = { source, cells: true };
  });
  table.addEventListener("mouseover", (event) => {
    if (!state.dragSelection?.cells || state.dragSelection.source !== source) return;
    const hit = gridCellPosition(event.target.closest?.("td"));
    const range = state.gridRange[source];
    if (!hit || !range || (hit.pos.row === range.focus.row && hit.pos.col === range.focus.col)) return;
    setGridRange(source, range.anchor, hit.pos);
  });
  table.addEventListener("contextmenu", (event) => {
    const hit = gridCellPosition(event.target.closest("td"));
    if (!hit) return;
    event.preventDefault();
    const range = state.gridRange[source];
    const selectedRows = source === "data" ? state.selectedRows : state.selectedResultRows;
    const key = source === "data" ? hit.tr.dataset.rowKey : Number(hit.tr.dataset.rowIndex);
    const rect = range && !range.rowMode ? rectOf(range.anchor, range.focus) : null;
    const inside = rect
      ? hit.pos.row >= rect.top && hit.pos.row <= rect.bottom && hit.pos.col >= rect.left && hit.pos.col <= rect.right
      : selectedRows.has(key);
    if (!inside) setGridRange(source, hit.pos, hit.pos);
    openGridContextMenu(event, source, gridItemFor(source, hit.tr)?.row, event.target.closest("td"));
  });
}

/** Cmd/Ctrl+C: one cell copies its value, a block copies tab-separated cells, Cmd-picked rows copy whole rows. */
async function copyGridSelection(source) {
  try { await copyGridRange(source); } catch (error) { showToast(error.message, "error"); }
}

async function copyGridRange(source) {
  const range = state.gridRange[source];
  if (!range || range.rowMode) { await copySelectedRows("plain", source); return; }
  const rect = rectOf(range.anchor, range.focus);
  const fields = gridFieldsFor(source).slice(rect.left, rect.right + 1);
  const rows = gridRows(source).slice(rect.top, rect.bottom + 1).map((tr) => gridItemFor(source, tr)?.row).filter(Boolean);
  if (rectCellCount(rect) === 1) { await copyValue(rows[0]?.[fields[0]?.name]); return; }
  await writeClipboard(selectedRowsToPlainText(fields, rows));
  showToast(`Copied ${rectCellCount(rect)} cells.`);
}

/** Cmd/Ctrl+V: pastes copied cells from the selection's top-left; one copied value fills the whole selection. */
async function pasteIntoDataGrid() {
  if (!state.currentTable || state.mutationBusy) return;
  const range = state.gridRange.data;
  if (!range) { showToast("Select a cell first.", "error"); return; }
  const textValue = await navigator.clipboard?.readText?.().catch(() => null);
  if (textValue == null) { showToast("Could not read the clipboard.", "error"); return; }
  const rows = gridRows("data");
  const fields = visibleGridFields();
  const rect = range.rowMode ? rectOf(range.focus, range.focus) : rectOf(range.anchor, range.focus);
  let pasted = 0, skipped = 0;
  for (const { row: position, col, value } of pastePlan(textValue, rect, rows.length, fields.length)) {
    const item = gridItemFor("data", rows[position]);
    const field = fields[col];
    if (!item || !canEditDataRow(item.row)) { skipped++; continue; }
    const type = state.currentTableInfo?.columns?.find((column) => column.name === field.name)?.type || "";
    try {
      // A copied NULL cell reads "NULL"; paste it back as NULL so copy → paste round-trips.
      const next = value === "NULL" ? null : parseCellInput(value, item.row[field.name], type);
      if (sameValue(next, item.row[field.name])) continue;
      recordCellEdit({ row: item.row, rowIndex: item.rowIndex, rowKey: item.rowKey, pkValues: rowPkValues(item.row), column: field.name, value: next });
      pasted++;
    } catch (error) {
      skipped++;
      showToast(`${field.name}: ${error.message}`, "error");
    }
  }
  renderDataGrid(state.currentTable, true);
  closeGridContextMenu();
  if (pasted || skipped) setReady(`Pasted ${pasted} cell${pasted === 1 ? "" : "s"}${skipped ? ` · ${skipped} read-only or invalid skipped` : ""}`);
}

/** Rows can be inserted into any table or simple view, even without a primary key; not into materialized views. */
function canInsertRows(table = state.currentTable) {
  if (!table) return false;
  const relkind = state.catalog?.tables?.[`${table.schema}.${table.table}`]?.relkind;
  return relkind !== "m";
}

function updateApplySelectedState() {
  const count = state.pendingEdits.length + state.pendingObjectDeletes.length;
  $("#applySelectedButton").disabled = count === 0 || state.mutationBusy;
  $("#commitButton").disabled = count === 0 || state.mutationBusy;
  $("#pendingStatus").textContent = count ? `${count} pending change${count === 1 ? "" : "s"}` : "No pending changes";
  $("#discardEditsButton").disabled = count === 0 || state.mutationBusy;
  $("#addRowButton").disabled = !canInsertRows() || state.mutationBusy || Boolean(activeTableTab()?.loading);
  $("#previewEditsButton").disabled = count === 0 || state.mutationBusy;
  $("#undoEditButton").disabled = !state.pendingEdits.length || state.mutationBusy;
  $("#inspectRowButton").disabled = !state.currentTable?.fields?.length;
  $("#inspectRowButton").setAttribute("aria-pressed", String(Boolean(state.inspectorOpen)));
  $("#dataFooter").classList.toggle("has-pending", count > 0);
}

function activeDataSelection() {
  const rows = state.currentTable?.rows || [];
  const selected = rows
    .map((row, rowIndex) => ({ row, rowIndex, rowKey: dataRowKey(row, rowIndex, state.currentTable) }))
    .filter((item) => state.selectedRows.has(item.rowKey));
  if (selected.length > 0) return selected;
  if (state.selectedRowIndex !== null && rows[state.selectedRowIndex]) {
    const row = rows[state.selectedRowIndex];
    return [{ row, rowIndex: state.selectedRowIndex, rowKey: dataRowKey(row, state.selectedRowIndex, state.currentTable) }];
  }
  return [];
}

function activeResultSelection() {
  const result = activeResult();
  const rows = result?.rows || [];
  const indices = [...state.selectedResultRows].sort((a, b) => a - b);
  return indices.map((rowIndex) => ({ row: rows[rowIndex], rowIndex })).filter((item) => item.row);
}

function selectionForSource(source) {
  const isData = source === "data";
  const result = isData ? state.currentTable : activeResult();
  const fields = result?.fields || [];
  const selection = isData ? activeDataSelection() : activeResultSelection();
  return {
    result,
    fields,
    rows: selection.map((item) => item.row),
    items: selection
  };
}

function isTextEditingTarget(target = document.activeElement) {
  return Boolean(target?.closest?.("input, textarea, select, [contenteditable='true']"));
}

function gridSourceForCommand(event = null) {
  if (event?.target?.closest?.("#dataGrid")) return "data";
  if (event?.target?.closest?.("#resultsBody")) return "result";
  if (document.activeElement?.closest?.("#dataGrid")) return "data";
  if (document.activeElement?.closest?.("#resultsBody")) return "result";
  if (state.activeGridSource === "result" && !$(".results-pane")?.hidden && activeSqlTab()?.resultView === "data") return "result";
  if (state.activeGridSource === "data" && !$("#dataPane")?.hidden) return "data";
  if (!$("#dataPane")?.hidden && state.currentTable?.rows?.length) return "data";
  if (!$(".results-pane")?.hidden && activeSqlTab()?.resultView === "data" && activeResult()?.rows?.length) return "result";
  return null;
}

function selectAllRowsForCurrentContext(event = null) {
  if (event?.target?.closest?.("#schemaTree") || document.activeElement?.closest?.("#schemaTree")) {
    return selectAllSchemaTreeItems();
  }
  const source = gridSourceForCommand(event);
  if (source === "result") return selectAllResultRows();
  if (source === "data") return selectAllDataRows();
  return selectAllSchemaTreeItems();
}

function selectAllSchemaTreeItems() {
  if (!$("#connectionsPanel")?.classList.contains("active")) return false;
  if (!activeConnection() || !$("#schemaTree")) return false;
  const activeRow = document.activeElement?.closest?.("#schemaTree .schema-row");
  const activeTypeTree = document.activeElement?.closest?.("#schemaTree .type-tree");
  const kind = activeRow?.classList.contains("type-row") || activeTypeTree
    ? "type"
    : state.schemaSelectionKind || "table";

  if (kind === "type") {
    const keys = visibleCustomTypes().map((typeInfo) => typeKey(typeInfo.schema, typeInfo.name));
    if (keys.length === 0) return false;
    state.selectedObjectKeys = new Set();
    state.selectedTypeKeys = new Set(keys);
    state.schemaSelectionKind = "type";
    state.schemaTypeSelectionAnchorKey = keys[0] || null;
    updateSchemaSelectionClasses();
    return true;
  }

  const keys = visibleSchemaTables().map((table) => tableKey(table.schema, table.name));
  if (keys.length === 0) return false;
  state.selectedObjectKeys = new Set(keys);
  state.selectedTypeKeys = new Set();
  state.schemaSelectionKind = "table";
  state.schemaObjectSelectionAnchorKey = keys[0] || null;
  updateSchemaSelectionClasses();
  return true;
}

function selectAllDataRows() {
  if ($("#dataPane").hidden || !state.currentTable?.rows?.length) return false;
  const visibleItems = visibleDataGridItems(state.currentTable);
  if (visibleItems.length === 0) return false;
  const rowKeys = visibleItems.map((item) => item.rowKey);
  state.selectedRows = new Set(rowKeys);
  state.dataSelectionAnchorKey = rowKeys[0] || null;
  state.selectedRowIndex = visibleItems[0]?.rowIndex ?? null;
  state.activeGridSource = "data";
  const tab = activeTableTab();
  if (tab) tab.selectedRowIndex = state.selectedRowIndex;
  renderDataGrid(state.currentTable, true);
  selectWholeGrid("data");
  return true;
}

function selectWholeGrid(source) {
  const rows = gridRows(source);
  const cols = rows[0]?.cells.length || 0;
  if (!rows.length || !cols) return;
  setGridRange(source, { row: 0, col: 0 }, { row: rows.length - 1, col: cols - 1 }, { focus: false });
}

function selectAllResultRows() {
  const result = activeResult();
  if ($(".results-pane")?.hidden || !result?.rows?.length || activeSqlTab()?.resultView !== "data") return false;
  state.selectedResultRows = new Set(result.rows.map((row, rowIndex) => ({ row, rowIndex })).filter(({ row }) => rowMatches(result.fields, row, activeSqlTab()?.resultSearch || "")).map(({ rowIndex }) => rowIndex));
  state.resultSelectionAnchorIndex = result.rows.length ? 0 : null;
  state.activeGridSource = "result";
  renderResults();
  selectWholeGrid("result");
  return true;
}

function selectedRowsToCsv(fields, rows, withHeader = false) {
  const body = rowsToCsv(fields, rows);
  if (withHeader) return body;
  return body.split("\n").slice(1).join("\n");
}

/** Tab-separated text; JSON stays on one line so every row is one line. */
function selectedRowsToPlainText(fields, rows) {
  return rows.map((row) => fields.map((field) => cellValue(row[field.name])).join("\t")).join("\n");
}

function selectedRowsToHtml(fields, rows) {
  const cells = (tag, values) => `<tr>${values.map((value) => `<${tag}>${escapeHtml(value)}</${tag}>`).join("")}</tr>`;
  return `<table><thead>${cells("th", fields.map((field) => field.name))}</thead><tbody>${rows.map((row) => cells("td", fields.map((field) => fullValue(row[field.name])))).join("")}</tbody></table>`;
}

function selectedRowsToMarkdown(fields, rows) {
  const header = `| ${fields.map((field) => field.name).join(" | ")} |`;
  const separator = `| ${fields.map(() => "---").join(" | ")} |`;
  const body = rows.map((row) => `| ${fields.map((field) => String(fullValue(row[field.name])).replaceAll("|", "\\|")).join(" | ")} |`);
  return [header, separator, ...body].join("\n");
}

function selectedRowsToInsertStatements(fields, rows, source) {
  const tableName = source === "data" && state.currentTable
    ? qualifiedJs(state.currentTable.schema, state.currentTable.table)
    : quoteIdentJs("target_table");
  const columns = fields.map((field) => quoteIdentJs(field.name)).join(", ");
  return rows.map((row) => {
    const values = fields.map((field) => {
      const value = row[field.name];
      if (value === null || value === undefined) return "NULL";
      if (typeof value === "object") return quoteLiteralJs(JSON.stringify(value));
      return quoteLiteralJs(value);
    }).join(", ");
    return `INSERT INTO ${tableName} (${columns}) VALUES (${values});`;
  }).join("\n");
}

async function copySelectedRows(format, source, column) {
  const selection = selectionForSource(source);
  const { rows } = selection;
  const fields = column === undefined ? selection.fields : selection.fields.filter((field) => field.name === column);
  if (!fields.length || !rows.length) {
    showToast("Select rows first.", "error");
    return;
  }
  const textValue = {
    plain: selectedRowsToPlainText(fields, rows),
    json: JSON.stringify(rowsForExport(fields, rows), null, 2),
    html: selectedRowsToHtml(fields, rows),
    markdown: selectedRowsToMarkdown(fields, rows),
    csv: selectedRowsToCsv(fields, rows, false),
    csvHeader: selectedRowsToCsv(fields, rows, true),
    insert: selectedRowsToInsertStatements(fields, rows, source)
  }[format] || "";
  await writeClipboard(textValue);
  showToast(column === undefined ? "Copied selected rows." : "Copied selected column values.");
  closeGridContextMenu();
}

function handleGridKeyboardShortcut(event) {
  if (!(event.metaKey || event.ctrlKey) || isTextEditingTarget(event.target)) return false;
  const source = gridSourceForCommand(event);
  if (!source) return false;
  const key = event.key.toLowerCase();
  const selection = selectionForSource(source);

  if (key === "c" && (selection.rows.length > 0 || state.gridRange[source])) {
    event.preventDefault();
    void copyGridSelection(source);
    return true;
  }

  if (key === "v" && source === "data" && state.gridRange.data) {
    event.preventDefault();
    void pasteIntoDataGrid();
    return true;
  }

  if (key === "d" && source === "data" && selection.rows.length > 0) {
    event.preventDefault();
    duplicateSelectedRows();
    return true;
  }

  return false;
}

function addPendingInsert(row) {
  if (!state.currentTable || state.mutationBusy || activeTableTab()?.loading) return;
  row.__pendingInsert = true;
  row.__rowKey = `insert-${uid()}`;
  state.currentTable.rows.unshift(row);
  state.pendingEdits.push({ action: "insert", rowKey: row.__rowKey, values: { ...row } });
  const tab = activeTableTab();
  if (tab) {
    tab.result = state.currentTable;
    tab.pendingEdits = [...state.pendingEdits];
  }
  state.selectedRows = new Set([row.__rowKey]);
  state.dataSelectionAnchorKey = row.__rowKey;
  state.activeGridSource = "data";
  state.selectedRowIndex = 0;
  renderDataGrid(state.currentTable, true);
  setGridRange("data", { row: 0, col: 0 }, { row: 0, col: 0 });
  updateApplySelectedState();
}

function addEmptyRow() {
  if (!state.currentTable) return;
  const row = {};
  // Omitted values use database defaults. NULL is an explicit editor action.
  addPendingInsert(row);
  closeGridContextMenu();
}

function duplicateSelectedRows() {
  const selected = activeDataSelection();
  if (state.mutationBusy || !state.currentTable || selected.length === 0) return;
  for (const { row } of selected.reverse()) {
    const next = {};
    for (const field of state.currentTable.fields || []) {
      next[field.name] = row[field.name];
      if (state.currentTableInfo?.columns?.some((column) => column.name === field.name && (column.default_value || column.is_identity))) delete next[field.name];
    }
    addPendingInsert(next);
  }
  closeGridContextMenu();
}

function markSelectedRowsForDelete(options = {}) {
  const cascade = typeof options === "boolean" ? options : Boolean(options.cascade);
  const ignoreFk = typeof options === "object" && Boolean(options.ignoreFk);
  const selected = activeDataSelection();
  if (!state.currentTable?.primaryKey?.length || selected.length === 0) return;
  if (state.mutationBusy) return;
  for (const { row, rowIndex, rowKey } of selected) {
    if (row.__pendingInsert) {
      state.currentTable.rows = state.currentTable.rows.filter((item) => item !== row);
      state.pendingEdits = state.pendingEdits.filter((change) => change.rowKey !== rowKey);
      continue;
    }
    row.__pendingDelete = ignoreFk ? "ignore-fk" : cascade ? "cascade" : "delete";
    if (!state.pendingEdits.some((change) => change.rowKey === rowKey && ["delete", "deleteCascade", "deleteIgnoreFk"].includes(change.action))) {
      state.pendingEdits.push({
        action: ignoreFk ? "deleteIgnoreFk" : cascade ? "deleteCascade" : "delete",
        rowIndex,
        rowKey,
        pkValues: rowPkValues(row, state.currentTable),
        cascade,
        ignoreFk
      });
    }
  }
  const tab = activeTableTab();
  if (tab) tab.pendingEdits = [...state.pendingEdits];
  renderDataGrid(state.currentTable, true);
  updateApplySelectedState();
  closeGridContextMenu();
}

function closeGridContextMenu() {
  $("#gridContextMenu").hidden = true;
}

function objectDeleteKeyword(table) {
  switch (String(table?.type || "").toUpperCase()) {
    case "VIEW":
      return "VIEW";
    case "MATERIALIZED VIEW":
      return "MATERIALIZED VIEW";
    case "FOREIGN TABLE":
      return "FOREIGN TABLE";
    default:
      return "TABLE";
  }
}

function markSelectedObjectsForDelete(options = {}) {
  const selected = activeObjectSelection();
  if (selected.length === 0) return;
  for (const { key, table } of selected) {
    const existing = pendingObjectDeleteForKey(key);
    const next = {
      action: "dropObject",
      objectKey: key,
      schema: table.schema,
      name: table.name,
      type: table.type,
      cascade: Boolean(options.cascade),
      ignoreFk: Boolean(options.ignoreFk)
    };
    if (existing) Object.assign(existing, next);
    else state.pendingObjectDeletes.push(next);
  }
  const tab = activeConnectionTab();
  if (tab) tab.pendingObjectDeletes = [...state.pendingObjectDeletes];
  renderSchema();
  updateApplySelectedState();
  closeGridContextMenu();
}

async function copySelectedObjectNames() {
  const selected = activeObjectSelection();
  if (selected.length === 0) return;
  await writeClipboard(selected.map(({ table }) => qualifiedJs(table.schema, table.name)).join("\n"));
  showToast("Copied object names.");
  closeGridContextMenu();
}

function openFirstSelectedObject() {
  const first = activeObjectSelection()[0];
  if (!first) return;
  openTable(first.table.schema, first.table.name, 0);
  closeGridContextMenu();
}

function openObjectContextMenu(event) {
  const menu = $("#gridContextMenu");
  const selected = activeObjectSelection();
  menu.innerHTML = "";
  const typeLabel = selected.length === 1 ? objectDeleteKeyword(selected[0].table).toLowerCase() : "objects";
  const separator = document.createElement("div");
  separator.className = "menu-separator";
  menu.append(
    menuButton("Open", () => openFirstSelectedObject(), selected.length === 0),
    menuButton("Copy name", () => copySelectedObjectNames(), selected.length === 0),
    menuButton("Export all data...", () => exportSelectedTablesData(), selected.length === 0),
    separator,
    menuButton(`Delete ${typeLabel}...`, () => openDeleteOptionsDialog("object"), selected.length === 0)
  );
  placeFixedMenu(menu, event.clientX, event.clientY);
}

function openDeleteOptionsDialog(source) {
  const isObject = source === "object";
  const selectedCount = isObject ? activeObjectSelection().length : activeDataSelection().length;
  if (selectedCount === 0) {
    showToast(isObject ? "Select tables first." : "Select rows first.", "error");
    return;
  }
  state.deleteOptionsTarget = { source };
  $("#deleteOptionsTitle").textContent = isObject ? "Delete objects" : "Delete rows";
  $("#deleteOptionsSubtitle").textContent = isObject
    ? `${selectedCount} selected object${selectedCount === 1 ? "" : "s"} will be marked for drop.`
    : `${selectedCount} selected row${selectedCount === 1 ? "" : "s"} will be marked for delete.`;
  const type = activeConnection()?.type;
  const ignoreFkReason = isObject ? "" : unsupportedReason(type, "deleteIgnoreFk");
  const cascadeReason = isObject ? unsupportedReason(type, "dropCascade") : "";
  $("#deleteCascadeOption").checked = false;
  $("#deleteCascadeOption").disabled = Boolean(cascadeReason);
  $("#deleteCascadeOption").closest("label")?.classList.toggle("disabled", Boolean(cascadeReason));
  $("#deleteIgnoreFkOption").checked = false;
  $("#deleteIgnoreFkOption").disabled = isObject || Boolean(ignoreFkReason);
  $("#deleteIgnoreFkLabel").classList.toggle("disabled", isObject || Boolean(ignoreFkReason));
  const ignoreFkHint = engineOf(type).id === "postgres"
    ? "Requires a database role allowed to set session_replication_role."
    : "Runs the deletes with FOREIGN_KEY_CHECKS = 0, then turns the checks back on.";
  $("#deleteIgnoreFkHint").textContent = isObject
    ? cascadeReason || "Foreign-key ignore only applies to row deletes; use cascade for dependent objects."
    : ignoreFkReason || ignoreFkHint;
  closeGridContextMenu();
  $("#deleteOptionsDialog").showModal();
}

function confirmDeleteOptions(event) {
  event.preventDefault();
  const source = state.deleteOptionsTarget?.source;
  const options = {
    cascade: $("#deleteCascadeOption").checked,
    ignoreFk: $("#deleteIgnoreFkOption").checked
  };
  $("#deleteOptionsDialog").close();
  state.deleteOptionsTarget = null;
  if (source === "object") markSelectedObjectsForDelete(options);
  else markSelectedRowsForDelete(options);
}

function menuButton(label, action, disabled = false, keys = "") {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = label;
  button.disabled = disabled;
  if (keys) {
    const hint = document.createElement("kbd");
    hint.textContent = keys;
    button.append(hint);
  }
  if (action) button.addEventListener("click", action);
  return button;
}

function menuSeparator() {
  const separator = document.createElement("div");
  separator.className = "menu-separator";
  return separator;
}

/** A context-menu entry that opens a side panel of more entries on hover or click. */
function contextSubmenu(label, items, disabled = false) {
  const group = document.createElement("div");
  group.className = "context-submenu";
  const trigger = menuButton(label, null, disabled || !items.length);
  trigger.classList.add("submenu-trigger");
  const panel = document.createElement("div");
  panel.className = "context-submenu-panel";
  panel.append(...items);
  group.append(trigger, panel);
  const open = () => {
    clearTimeout(group.closeTimer);
    group.parentElement?.querySelectorAll(".context-submenu.open").forEach((other) => { if (other !== group) other.classList.remove("open"); });
    group.classList.add("open");
  };
  const scheduleClose = () => {
    clearTimeout(group.closeTimer);
    group.closeTimer = setTimeout(() => group.classList.remove("open"), 240);
  };
  group.addEventListener("mouseenter", open);
  group.addEventListener("mouseleave", scheduleClose);
  trigger.addEventListener("click", (event) => {
    event.preventDefault();
    if (!trigger.disabled) group.classList.toggle("open");
  });
  return group;
}

function placeContextMenu(menu, clientX, clientY) {
  const rect = placeFixedMenu(menu, clientX, clientY);
  menu.querySelectorAll(".context-submenu").forEach((group) => {
    group.classList.toggle("flip-x", rect.left + rect.width + 204 > window.innerWidth - 8);
    group.classList.toggle("flip-y", rect.top + group.offsetTop + 300 > window.innerHeight - 8);
  });
}

function placeFixedMenu(menu, clientX, clientY, options = {}) {
  const margin = options.margin || 8;
  menu.hidden = false;
  menu.style.visibility = "hidden";
  menu.style.maxHeight = `${Math.max(140, window.innerHeight - margin * 2)}px`;
  menu.style.overflowY = "";

  const rect = menu.getBoundingClientRect();
  const left = Math.min(Math.max(margin, clientX), Math.max(margin, window.innerWidth - rect.width - margin));
  const top = Math.min(Math.max(margin, clientY), Math.max(margin, window.innerHeight - rect.height - margin));
  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;
  menu.style.visibility = "";
  return { left, top, width: rect.width, height: rect.height };
}

/** Right-click on a cell, laid out like TablePlus: look, set, filter; copy and paste; row actions. */
function openGridContextMenu(event, source, row, cell = null) {
  const menu = $("#gridContextMenu");
  const isData = source === "data";
  const { rows } = selectionForSource(source);
  const column = cell?.dataset.column;
  const field = column === undefined ? null : gridFieldsFor(source).find((item) => item.name === column);
  const canMutate = isData && state.currentTable?.primaryKey?.length;
  const canEdit = isData && canEditDataRow(row);
  menu.innerHTML = "";
  if (field) {
    const tr = cell.closest("tr");
    menu.append(menuButton("Quick Look", () => { closeGridContextMenu(); openQuickLook(source, tr, cell); }, false, "⌘↩"));
    if (isData) {
      menu.append(
        contextSubmenu("Set Value", setValueItems(row, field), !canEdit),
        contextSubmenu("Quick Filter", quickFilterItems(field, row[field.name]))
      );
    }
    menu.append(menuSeparator());
  }
  const range = state.gridRange[source];
  const blockSize = range && !range.rowMode ? rectCellCount(rectOf(range.anchor, range.focus)) : 0;
  menu.append(menuButton(blockSize > 1 ? `Copy ${blockSize} Cells` : "Copy", () => { closeGridContextMenu(); void copyGridSelection(source); }, rows.length === 0, "⌘C"));
  menu.append(contextSubmenu(rows.length > 1 ? `Copy ${rows.length} Rows As` : "Copy Row As", [
    ["Plain Text", "plain"],
    ["JSON", "json"],
    ["HTML", "html"],
    ["Markdown Table", "markdown"],
    ["CSV", "csv"],
    ["CSV with Header", "csvHeader"],
    ["INSERT Statement", "insert"]
  ].map(([label, format]) => menuButton(label, () => copySelectedRows(format, source))), rows.length === 0));
  if (field) {
    menu.append(menuButton("Copy Column Name", () => { closeGridContextMenu(); void writeClipboard(field.name).then(() => showToast("Column name copied.")); }));
    if (rows.length > 1) menu.append(menuButton("Copy Column Values", () => copySelectedRows("plain", source, column)));
  }
  if (isData) {
    menu.append(
      menuButton("Paste", () => void pasteIntoDataGrid(), !state.gridRange.data, "⌘V"),
      menuSeparator(),
      menuButton("Add Row", () => addEmptyRow(), !canInsertRows() || state.mutationBusy, "⌘I"),
      menuButton(rows.length > 1 ? `Duplicate ${rows.length} Rows` : "Duplicate Row", () => duplicateSelectedRows(), rows.length === 0 || state.mutationBusy, "⌘D"),
      menuButton(rows.length > 1 ? `Delete ${rows.length} Rows…` : "Delete Row…", () => openDeleteOptionsDialog("data"), !canMutate || rows.length === 0, "⌫"),
      menuSeparator(),
      menuButton("Refresh", () => { closeGridContextMenu(); refreshCurrentDataTable(); }, false, "⌘R")
    );
  }
  placeContextMenu(menu, event.clientX, event.clientY);
}

/** Set Value: NULL and empty string for any editable cell; DEFAULT for a new row (the column is left out of the INSERT). */
function setValueItems(row, field) {
  const apply = (value) => () => { closeGridContextMenu(); setDataCellValue(row, field.name, value); };
  const items = [menuButton("NULL", apply(null)), menuButton("Empty String", apply(""))];
  if (row?.__pendingInsert) items.push(menuButton("DEFAULT", () => { closeGridContextMenu(); setInsertDefault(row, field.name); }));
  return items;
}

function setDataCellValue(row, column, value, options = {}) {
  const item = visibleDataGridItems(state.currentTable).find((candidate) => candidate.row === row);
  if (!item || !canEditDataRow(row)) return;
  recordCellEdit({ row, rowIndex: item.rowIndex, rowKey: item.rowKey, pkValues: rowPkValues(row), column, value });
  refreshDataCell(item.rowKey, column, options);
}

function setInsertDefault(row, column) {
  const insert = state.pendingEdits.find((change) => change.action === "insert" && change.rowKey === row.__rowKey);
  if (!insert) return;
  delete insert.values[column];
  delete row[column];
  refreshDataCell(row.__rowKey, column);
}

/** Re-renders one data cell after an edit made outside the grid (sidebar, Quick Look, Set Value). */
function refreshDataCell(rowKey, column, options = {}) {
  const tr = $$("#dataGrid tr[data-row-key]").find((item) => item.dataset.rowKey === rowKey);
  const td = tr ? Array.from(tr.cells).find((item) => item.dataset.column === column) : null;
  const item = visibleDataGridItems(state.currentTable).find((candidate) => candidate.rowKey === rowKey);
  if (!td || !item) return;
  const field = state.currentTable.fields.find((candidate) => candidate.name === column);
  renderCellValue(td, field, item.row, cellValue(item.row[column]));
  td.classList.toggle("changed", state.pendingEdits.some((change) => change.rowKey === rowKey && change.column === column));
  if (options.renderInspector !== false && state.inspectorOpen && state.selectedRowIndex === item.rowIndex) renderRowInspector(item.row, item.rowIndex);
  updateApplySelectedState();
}

/** Option+Return on a cell: the Set Value menu at the cell. */
function openSetValueMenu(cell) {
  const hit = gridCellPosition(cell);
  const item = hit && gridItemFor("data", hit.tr);
  const field = visibleGridFields().find((candidate) => candidate.name === cell.dataset.column);
  if (!item || !field) return;
  const menu = $("#gridContextMenu");
  menu.replaceChildren(...setValueItems(item.row, field));
  const rect = cell.getBoundingClientRect();
  placeFixedMenu(menu, rect.left, rect.bottom + 2);
  menu.querySelector("button")?.focus();
}

/** Quick Filter: filter the table by this cell's value without typing it. */
function quickFilterItems(field, value) {
  const text = value == null ? "" : valueText(value, false);
  const short = text.length > 24 ? `${text.slice(0, 24)}…` : text;
  const make = (label, operator) => menuButton(label, () => { closeGridContextMenu(); void applyQuickFilter(field.name, operator, text); });
  const items = value == null ? [] : [
    make(`= '${short}'`, "="),
    make(`<> '${short}'`, "<>"),
    make(`Contains '${short}'`, "CONTAINS"),
    make(`Has prefix '${short}'`, "PREFIX")
  ];
  items.push(make("IS NULL", "IS NULL"), make("IS NOT NULL", "IS NOT NULL"));
  return items;
}

async function applyQuickFilter(column, operator, value) {
  if (!state.currentTable || !canReplaceTableRows()) return;
  state.filters.push({ enabled: true, column, operator, value: operator.includes("NULL") ? "" : value, value2: "" });
  const tab = activeTableTab();
  if (tab) tab.filterBarOpen = true;
  syncFilterBarVisibility();
  await applyFilters(state.filterJoin, state.filters.length - 1);
}

/** Right-click on a column header: sort, filter, copy, hide. */
function openColumnHeaderMenu(event, field, source = "data") {
  const menu = $("#gridContextMenu");
  menu.innerHTML = "";
  const copyName = menuButton("Copy Column Name", () => { closeGridContextMenu(); void writeClipboard(field.name).then(() => showToast("Column name copied.")); });
  if (source === "result") {
    const result = activeResult();
    menu.append(copyName, menuButton("Copy Column Values", async () => {
      closeGridContextMenu();
      await writeClipboard((result?.rows || []).map((row) => fullValue(row[field.name])).join("\n"));
      showToast("Column values copied.");
    }));
    placeContextMenu(menu, event.clientX, event.clientY);
    return;
  }
  const tab = activeTableTab();
  const sorts = tab?.sorts ?? (tab?.sort ? [tab.sort] : []);
  const sorted = sorts.find((item) => item.column === field.name);
  const busy = Boolean(tab?.loading) || !canReplaceTableRows();
  const visibleCount = visibleGridFields().length;
  menu.append(
    menuButton("Sort Ascending", () => { closeGridContextMenu(); void setColumnSort(field.name, "asc"); }, busy || sorted?.direction === "asc"),
    menuButton("Sort Descending", () => { closeGridContextMenu(); void setColumnSort(field.name, "desc"); }, busy || sorted?.direction === "desc"),
    menuButton("Remove Sort", () => { closeGridContextMenu(); void setColumnSort(field.name, null); }, busy || !sorted),
    menuSeparator(),
    menuButton("Filter with Column", () => { closeGridContextMenu(); addFilter({ column: field.name, operator: "=" }, { focus: true }); }),
    copyName,
    menuSeparator(),
    menuButton("Hide Column", () => { closeGridContextMenu(); setHiddenColumns([...(tab?.hiddenColumns || []), field.name]); }, visibleCount <= 1),
    menuButton("Show All Columns", () => { closeGridContextMenu(); setHiddenColumns([]); }, !tab?.hiddenColumns?.length)
  );
  placeContextMenu(menu, event.clientX, event.clientY);
}

/** Sets this column's sort direction (null removes it) and keeps the other sort keys. */
async function setColumnSort(column, direction) {
  const tab = activeTableTab();
  if (!tab || !state.currentTable || tab.loading) return;
  const sorts = tab.sorts ?? (tab.sort ? [tab.sort] : []);
  const others = sorts.filter((item) => item.column !== column);
  const next = direction ? [{ column, direction }, ...others] : others;
  await openTable(tab.schema, tab.table, 0, { force: true, loadingAction: "sort", sorts: next.slice(0, 8), skipHistory: true });
}

function setHiddenColumns(names) {
  const tab = activeTableTab();
  if (!tab || !state.currentTable) return;
  const known = new Set(state.currentTable.fields.map((field) => field.name));
  tab.hiddenColumns = [...new Set(names)].filter((name) => known.has(name));
  state.gridRange.data = null;
  renderDataGrid(state.currentTable, true);
  if (!$("#columnsPopover").hidden) renderColumnsPopover();
}

function syncColumnsButton() {
  const hidden = activeTableTab()?.hiddenColumns?.length || 0;
  $("#hiddenColumnCount").hidden = !hidden;
  $("#hiddenColumnCount").textContent = hidden ? `${hidden} hidden` : "";
  $("#columnsButton").classList.toggle("active", Boolean(hidden));
  $("#columnsButton").disabled = !state.currentTable?.fields?.length;
}

/** Columns to Show (Option+Cmd+F): tick the columns the grid displays. */
function toggleColumnsPopover(force) {
  const popover = $("#columnsPopover");
  const open = force ?? popover.hidden;
  $("#columnsButton").setAttribute("aria-expanded", String(open));
  if (!open) { popover.hidden = true; return; }
  if (!state.currentTable?.fields?.length) return;
  $("#columnsSearch").value = "";
  renderColumnsPopover();
  popover.hidden = false;
  const button = $("#columnsButton").getBoundingClientRect();
  placeFixedMenu(popover, button.left, button.top - popover.offsetHeight - 6);
  $("#columnsSearch").focus();
}

function renderColumnsPopover() {
  const tab = activeTableTab();
  const hidden = new Set(tab?.hiddenColumns || []);
  const fields = state.currentTable?.fields || [];
  const search = $("#columnsSearch").value.trim().toLowerCase();
  const list = $("#columnsList");
  list.replaceChildren(...fields.filter((field) => field.name.toLowerCase().includes(search)).map((field) => {
    const label = document.createElement("label");
    label.className = "columns-item";
    const box = document.createElement("input");
    box.type = "checkbox";
    box.checked = !hidden.has(field.name);
    box.disabled = box.checked && fields.length - hidden.size <= 1;
    box.addEventListener("change", () => {
      setHiddenColumns(box.checked ? [...hidden].filter((name) => name !== field.name) : [...hidden, field.name]);
    });
    const name = document.createElement("span");
    name.textContent = field.name;
    const type = document.createElement("small");
    type.textContent = state.currentTableInfo?.columns?.find((column) => column.name === field.name)?.type || "";
    label.append(box, name, type);
    return label;
  }));
  if (!list.children.length) list.innerHTML = '<div class="empty-state">No matching columns.</div>';
  $("#columnsSummary").textContent = `${fields.length - hidden.size} of ${fields.length} shown`;
  $("#showAllColumnsButton").disabled = !hidden.size;
}

/** Quick Look (Cmd+Return): the whole value in a larger editor; editable data cells can be changed here. */
function openQuickLook(source, tr, cell) {
  const item = gridItemFor(source, tr);
  const column = cell?.dataset.column;
  if (!item || column === undefined) return;
  const value = item.row[column];
  const editable = source === "data" && canEditDataRow(item.row);
  const type = source === "data" ? state.currentTableInfo?.columns?.find((candidate) => candidate.name === column)?.type || "" : "";
  const isJson = value !== null && typeof value === "object" || /^(json|jsonb)$/i.test(type);
  state.quickLook = { source, row: item.row, rowIndex: item.rowIndex, rowKey: item.rowKey, column, type, editable, cell };
  $("#quickLookTitle").textContent = column;
  const position = source === "data" ? (state.currentTable.offset || 0) + item.rowIndex + 1 : item.rowIndex + 1;
  $("#quickLookSubtitle").textContent = [type, `Row ${formatRowNumber(position)}`, value == null ? "NULL" : ""].filter(Boolean).join(" · ");
  $("#quickLookValue").value = editValue(value);
  $("#quickLookValue").placeholder = value == null ? "NULL" : "";
  $("#quickLookValue").readOnly = !editable;
  $("#quickLookJson").hidden = !isJson;
  $("#quickLookHint").textContent = editable ? "⌘↩ Apply · Esc Close" : "Read only";
  $("#quickLookApplyButton").hidden = !editable;
  $("#quickLookNullButton").hidden = !editable;
  $("#quickLookDialog").showModal();
  $("#quickLookValue").focus();
  $("#quickLookValue").setSelectionRange(0, 0);
}

function applyQuickLook(event) {
  event?.preventDefault();
  const look = state.quickLook;
  if (!look?.editable) { $("#quickLookDialog").close(); return; }
  try {
    const next = parseCellInput($("#quickLookValue").value, look.row[look.column], look.type);
    if (!sameValue(next, look.row[look.column])) setDataCellValue(look.row, look.column, next);
    $("#quickLookDialog").close();
  } catch (error) {
    $("#quickLookValue").setAttribute("aria-invalid", "true");
    showToast(error.message, "error");
  }
}

function bindQuickLook() {
  $("#quickLookForm").addEventListener("submit", applyQuickLook);
  $("#quickLookValue").addEventListener("input", () => $("#quickLookValue").removeAttribute("aria-invalid"));
  $("#quickLookValue").addEventListener("keydown", (event) => {
    if ((event.metaKey || event.ctrlKey) && event.key === "Enter") applyQuickLook(event);
  });
  $("#quickLookCopyButton").addEventListener("click", () => void writeClipboard($("#quickLookValue").value).then(() => showToast("Value copied.")));
  $("#quickLookNullButton").addEventListener("click", () => {
    const look = state.quickLook;
    if (look?.editable) setDataCellValue(look.row, look.column, null);
    $("#quickLookDialog").close();
  });
  $("#quickLookJson").addEventListener("click", (event) => {
    const mode = event.target.closest("[data-json]")?.dataset.json;
    if (!mode) return;
    try {
      const parsed = JSON.parse($("#quickLookValue").value);
      $("#quickLookValue").value = JSON.stringify(parsed, null, mode === "pretty" ? 2 : 0);
    } catch {
      showToast("The value is not valid JSON.", "error");
    }
  });
  $("#quickLookDialog").addEventListener("close", () => {
    const cell = state.quickLook?.cell;
    state.quickLook = null;
    if (cell?.isConnected) cell.focus({ preventScroll: true });
  });
}

/** Space: show or hide the right sidebar with the focused row as an editable form. */
function toggleRowDetail(force) {
  const open = force ?? !state.inspectorOpen;
  if (!open) { closeRowInspector(); return; }
  const item = activeDataSelection()[0];
  state.inspectorOpen = true;
  if (item) renderRowInspector(item.row, item.rowIndex);
  else { setRowInspectorVisible(true); $("#rowInspectorMeta").textContent = "Select a row"; $("#rowInspectorBody").innerHTML = '<div class="empty-state">Select a cell to see its row here.</div>'; }
  updateApplySelectedState();
}

async function applyRow(rowKey) {
  const changes = state.pendingEdits.filter((change) => change.rowKey === rowKey);
  if (changes.length === 0) {
    showToast("No changes for this row.");
    return;
  }
  await commitEdits(changes, []);
}

async function applySelectedRows() {
  if (state.pendingEdits.length === 0) {
    showToast("No changes to save.");
    return;
  }
  await commitEdits();
}

function renderRowInspector(row, rowIndex = null) {
  const meta = $("#rowInspectorMeta");
  const body = $("#rowInspectorBody");
  if (!row || !state.currentTable?.fields?.length) {
    clearPendingRowInspector();
    setRowInspectorVisible(false);
    meta.textContent = "Select a row";
    body.innerHTML = '<div class="empty-state">Select a row to inspect full values.</div>';
    return;
  }

  if (!state.inspectorOpen) { setRowInspectorVisible(false); return; }
  setRowInspectorVisible(true);
  const editable = canEditDataRow(row);
  meta.textContent = `Row ${formatRowNumber((state.currentTable.offset || 0) + rowIndex + 1)}${row.__pendingInsert ? " · new" : row.__pendingDelete ? " · will be deleted" : editable ? "" : " · read only"}`;
  // Keep the field being typed in when the sidebar re-renders for the same row.
  const active = body.contains(document.activeElement) ? document.activeElement.dataset.column : null;
  body.innerHTML = "";
  const rowKey = dataRowKey(row, rowIndex);
  for (const field of state.currentTable.fields) {
    const item = document.createElement("div");
    item.className = "inspector-field";
    const label = document.createElement("div");
    label.className = "inspector-label";
    const name = document.createElement("span");
    name.textContent = field.name;
    const type = state.currentTableInfo?.columns?.find((column) => column.name === field.name)?.type || "";
    const typeLabel = document.createElement("small");
    typeLabel.textContent = type;
    label.append(name, typeLabel);
    const changed = state.pendingEdits.some((change) => change.rowKey === rowKey && change.column === field.name);
    let value;
    const labels = editable ? enumOptionsForColumn(field.name) : [];
    if (labels.length) {
      value = document.createElement("select");
      value.className = `inspector-value inspector-editor${changed ? " changed" : ""}`;
      value.dataset.column = field.name;
      value.setAttribute("aria-label", field.name);
      const current = row[field.name];
      const options = current == null || labels.includes(current) ? labels : [current, ...labels];
      value.innerHTML = [current == null ? '<option value="" disabled>NULL</option>' : "", ...options.map((option) => `<option value="${escapeHtml(option)}">${escapeHtml(option)}</option>`)].join("");
      value.value = current ?? "";
      value.addEventListener("change", () => setDataCellValue(row, field.name, value.value, { renderInspector: false }));
      const setNull = menuButton("NULL", () => setDataCellValue(row, field.name, null), row[field.name] == null);
      setNull.className = "mini-toggle";
      setNull.title = `Set ${field.name} to NULL`;
      label.append(setNull);
    } else if (editable) {
      value = document.createElement("textarea");
      value.className = `inspector-value inspector-editor${changed ? " changed" : ""}`;
      value.dataset.column = field.name;
      value.value = editValue(row[field.name]);
      value.placeholder = row[field.name] == null ? "NULL" : "";
      value.rows = Math.min(6, Math.max(1, value.value.split("\n").length));
      value.spellcheck = false;
      value.setAttribute("aria-label", field.name);
      value.addEventListener("change", () => {
        try {
          const next = parseCellInput(value.value, row[field.name], type);
          // The sidebar is not re-rendered here: focus may be moving to the next field.
          if (!sameValue(next, row[field.name])) { setDataCellValue(row, field.name, next, { renderInspector: false }); value.classList.add("changed"); }
          value.removeAttribute("aria-invalid");
        } catch (error) {
          value.setAttribute("aria-invalid", "true");
          showToast(error.message, "error");
        }
      });
      value.addEventListener("keydown", (event) => {
        if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) { event.preventDefault(); value.blur(); }
        if (event.key === "Escape") { event.preventDefault(); value.value = editValue(row[field.name]); value.blur(); }
      });
      const setNull = menuButton("NULL", () => setDataCellValue(row, field.name, null), row[field.name] == null);
      setNull.className = "mini-toggle";
      setNull.title = `Set ${field.name} to NULL`;
      label.append(setNull);
    } else {
      value = document.createElement("pre");
      value.className = `inspector-value${row[field.name] == null ? " null-value" : ""}${changed ? " changed" : ""}`;
      value.textContent = fullValue(row[field.name]);
    }
    const copy = menuButton("Copy", () => void copyValue(row[field.name]));
    copy.className = "mini-toggle";
    label.append(copy);
    item.append(label, value);
    body.append(item);
  }
  if (active) body.querySelector(`[data-column="${CSS.escape(active)}"]`)?.focus();
}

function filterNeedsSecondValue(operator) {
  return ["BETWEEN", "NOT BETWEEN"].includes(String(operator || "").toUpperCase());
}

function renderFilters() {
  const list = $("#filterList");
  list.innerHTML = "";
  renderFilterControls();
  const columns = state.currentTable?.fields?.map((field) => field.name) || [];
  state.filters.forEach((filter, index) => {
    const row = document.createElement("div");
    row.className = "filter-row";

    const enabled = document.createElement("input");
    enabled.type = "checkbox";
    enabled.checked = filter.enabled !== false;
    enabled.addEventListener("change", () => {
      filter.enabled = enabled.checked;
      markFilterDraftChanged();
      saveActiveTabState();
      renderFilterControls();
    });

    const column = document.createElement("select");
    column.setAttribute("aria-label", "Filter column");
    column.innerHTML = [
      '<option value="">Column</option>',
      '<option value="__any__">Any column</option>',
      '<option value="__sql__">Raw SQL condition</option>',
      '<option disabled>──────────</option>',
      ...columns.map((name) => `<option value="${escapeHtml(name)}">${escapeHtml(name)}</option>`)
    ].join("");
    column.value = filter.column || "";

    const operator = document.createElement("select");
    operator.setAttribute("aria-label", "Filter operator");
    const syncOperators = () => {
      const options = filter.column === "__any__"
        ? filterOperators.filter(([, value]) => value === "CONTAINS_CI" || value === "NOT_CONTAINS_CI")
        : filterOperators;
      operator.innerHTML = options.map(([label, value]) => `<option value="${value}">${label}</option>`).join("");
      if (!options.some(([, value]) => value === filter.operator)) filter.operator = options[0][1];
      operator.value = filter.operator || "=";
      operator.hidden = filter.column === "__sql__";
      row.classList.toggle("raw-sql-filter", filter.column === "__sql__");
      value.placeholder = filter.column === "__sql__" ? "status = 'paid' AND total > 100" : filter.column === "__any__" ? "Text in any column" : "Value";
      value.spellcheck = false;
    };
    column.addEventListener("change", () => {
      filter.column = column.value;
      syncOperators();
      syncSecondValue();
      markFilterDraftChanged();
      saveActiveTabState();
    });

    const value = document.createElement("input");
    value.placeholder = "Value";
    value.className = "filter-value";
    value.spellcheck = false;
    value.value = filter.value || "";
    value.addEventListener("input", () => {
      filter.value = value.value;
      markFilterDraftChanged();
      saveActiveTabState();
    });

    const value2 = document.createElement("input");
    value2.placeholder = "Value 2";
    value2.value = filter.value2 || "";
    value2.addEventListener("input", () => {
      filter.value2 = value2.value;
      markFilterDraftChanged();
      saveActiveTabState();
    });

    const syncSecondValue = () => {
      const needsSecondValue = filter.column !== "__sql__" && filterNeedsSecondValue(filter.operator);
      row.classList.toggle("has-second-value", needsSecondValue);
      value.placeholder = needsSecondValue ? "Value 1" : "Value";
      value2.hidden = !needsSecondValue;
      value2.disabled = !needsSecondValue;
    };

    operator.addEventListener("change", () => {
      filter.operator = operator.value;
      if (!filterNeedsSecondValue(filter.operator)) {
        filter.value2 = "";
        value2.value = "";
      }
      syncSecondValue();
      markFilterDraftChanged();
      saveActiveTabState();
    });

    const applied = !activeTableTab()?.filterDirty && (activeTableTab()?.appliedFilters || []).some((item) => sameFilter(item, filter));
    const apply = document.createElement("button");
    apply.type = "button";
    apply.className = `tool-button filter-row-apply${applied ? " applied" : ""}`;
    apply.textContent = applied ? "Applied" : "Apply";
    apply.title = "Apply only this filter (Return)";
    apply.disabled = !filter.column || Boolean(activeTableTab()?.loading);
    apply.addEventListener("click", () => applyFilters(state.filterJoin, index));

    const duplicate = document.createElement("button");
    duplicate.type = "button";
    duplicate.className = "tool-button filter-row-add";
    duplicate.title = "Add a copy of this filter (⌘I)";
    duplicate.setAttribute("aria-label", "Add a copy of this filter");
    duplicate.innerHTML = '<span data-icon="plus"></span>';
    duplicate.addEventListener("click", () => addFilter({ ...filter, value: "", value2: "" }, { after: index, focus: true }));

    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "tool-button filter-row-remove";
    remove.title = "Remove filter (⇧⌘I)";
    remove.setAttribute("aria-label", "Remove filter");
    remove.innerHTML = '<span data-icon="minus"></span>';
    remove.addEventListener("click", () => removeFilterAt(index));

    row.append(enabled, column, operator, value, value2, apply, duplicate, remove);
    syncOperators();
    syncSecondValue();
    list.append(row);
  });
  installIcons();
}

function markFilterDraftChanged() {
  const tab = activeTableTab();
  if (tab) tab.filterDirty = true;
}

function renderFilterControls() {
  const join = normalizedFilterJoin(state.filterJoin);
  const applyButton = $("#applyFiltersButton");
  const menu = $("#filterJoinMenu");
  const checkedCount = state.filters.filter((filter) => filter.enabled !== false).length;
  if (applyButton) {
    applyButton.disabled = state.filters.length === 0 || Boolean(activeTableTab()?.loading) || state.mutationBusy;
    applyButton.textContent = activeTableTab()?.filterDirty ? "Apply All ·" : "Apply All";
    applyButton.classList.toggle("dirty", Boolean(activeTableTab()?.filterDirty));
    applyButton.title = `Apply ${checkedCount} checked filter${checkedCount === 1 ? "" : "s"} with ${join === "or" ? "OR" : "AND"} (⌘↩)`;
  }
  menu?.querySelectorAll("[data-filter-join]").forEach((button) => {
    const active = button.dataset.filterJoin === join;
    button.classList.toggle("active", active);
    button.setAttribute("aria-checked", String(active));
  });
}

function syncFilterBarVisibility() {
  const bar = $("#filterBar");
  if (!bar) return;
  const tab = activeTableTab();
  const shouldShow = Boolean(tab?.filterBarOpen && state.filters.length > 0);
  const appliedCount = tab?.appliedFilters?.length || 0;
  $("#toggleFiltersButton").classList.toggle("active", Boolean(appliedCount));
  $("#toggleFiltersButton").setAttribute("aria-expanded", String(shouldShow));
  $("#filterCount").hidden = !appliedCount;
  $("#filterCount").textContent = String(appliedCount);
  bar.hidden = !shouldShow;
  if (!bar.hidden) renderFilters();
  closeFilterJoinMenu();
}

function toggleFilterBar(force, options = {}) {
  const bar = $("#filterBar");
  const tab = activeTableTab();
  const shouldShow = typeof force === "boolean" ? force : bar.hidden;
  if (!shouldShow) {
    bar.hidden = true;
    if (tab) tab.filterBarOpen = false;
    closeFilterJoinMenu();
    saveActiveTabState();
    return;
  }
  if (shouldShow && options.ensureRow && state.filters.length === 0) state.filters.push(newFilter());
  if (tab) tab.filterBarOpen = state.filters.length > 0;
  bar.hidden = !state.filters.length;
  saveActiveTabState();
  syncFilterBarVisibility();
}

/** A new filter searches every column, like TablePlus's "Any column" default. */
function newFilter(template = {}) {
  const column = template.column ?? "__any__";
  return { enabled: true, column, operator: template.operator || (column === "__any__" ? "CONTAINS_CI" : "="), value: template.value || "", value2: template.value2 || "" };
}

function sameFilter(left, right) {
  return ["column", "operator", "value", "value2"].every((key) => (left?.[key] || "") === (right?.[key] || ""));
}

function addFilter(template = {}, options = {}) {
  const index = options.after === undefined ? state.filters.length : options.after + 1;
  state.filters.splice(index, 0, newFilter(template));
  $("#filterBar").hidden = false;
  markFilterDraftChanged();
  const tab = activeTableTab();
  if (tab) tab.filterBarOpen = true;
  saveActiveTabState();
  syncFilterBarVisibility();
  if (options.focus) focusFilterValue(index);
}

function focusFilterValue(index = 0) {
  const input = $("#filterList").children[index]?.querySelector(".filter-value");
  input?.focus();
  input?.select();
}

/** Cmd+F in a table: show the filters and put the cursor in the first value, ready to type. */
function openFilterSearch() {
  if (!state.currentTable?.fields?.length) return;
  if (!state.filters.length) state.filters.push(newFilter());
  const tab = activeTableTab();
  if (tab) tab.filterBarOpen = true;
  syncFilterBarVisibility();
  focusFilterValue(0);
}

async function clearFilters() {
  if (!state.currentTable || !canReplaceTableRows() || activeTableTab()?.loading) return;
  state.filters = [];
  const tab = activeTableTab();
  if (tab) Object.assign(tab, { filtersApplied: false, appliedFilters: [], filterBarOpen: false, filterDirty: false });
  saveActiveTabState();
  syncFilterBarVisibility();
  focusGridCell();
  await openTable(state.currentTable.schema, state.currentTable.table, 0, { force: true });
}

function focusGridCell() {
  ($("#dataGrid td.cell-focus") || $("#dataGrid td[tabindex='0']"))?.focus({ preventScroll: true });
}

/** Filter bar keys from TablePlus: Return applies the row, Cmd+I / Shift+Cmd+I add and remove, Cmd+B ticks, Esc hides. */
function handleFilterBarKeydown(event) {
  if (event.isComposing) return;
  const row = event.target.closest(".filter-row");
  const index = row ? Array.from($("#filterList").children).indexOf(row) : -1;
  const mod = event.metaKey || event.ctrlKey;
  const key = event.key.toLowerCase();
  const typing = event.target.matches("input:not([type='checkbox'])");
  if (event.key === "Escape") {
    event.preventDefault();
    if (typing && event.target.value) { event.target.value = ""; event.target.dispatchEvent(new Event("input", { bubbles: true })); return; }
    toggleFilterBar(false);
    focusGridCell();
    return;
  }
  if (event.key === "Enter" && !mod && typing && index >= 0) {
    event.preventDefault();
    void applyFilters(state.filterJoin, index).then(() => focusFilterValue(index));
    return;
  }
  if (!mod) return;
  const at = index >= 0 ? index : state.filters.length - 1;
  if (key === "i" && event.shiftKey) { if (at >= 0) void removeFilterAt(at).then(() => focusFilterValue(Math.min(at, state.filters.length - 1))); }
  else if (key === "i") addFilter({}, { after: at, focus: true });
  else if (key === "b" && row) { const box = row.querySelector("input[type='checkbox']"); box.checked = !box.checked; box.dispatchEvent(new Event("change", { bubbles: true })); }
  else if (event.key === "ArrowLeft" && row) row.querySelector("select")?.focus();
  else if (event.key === "ArrowRight" && row) row.querySelectorAll("select")[1]?.focus();
  else return;
  event.preventDefault();
}

async function removeFilterAt(index = state.filters.length - 1) {
  if (!canReplaceTableRows() || activeTableTab()?.loading) return;
  if (index < 0 || index >= state.filters.length) return;
  state.filters.splice(index, 1);
  markFilterDraftChanged();
  saveActiveTabState();
  syncFilterBarVisibility();
  if (state.filters.length === 0 && state.currentTable) {
    const tab = activeTableTab();
    if (tab) {
      tab.filtersApplied = false;
      tab.appliedFilters = [];
      tab.filterBarOpen = false;
    }
    await openTable(state.currentTable.schema, state.currentTable.table, 0, { force: true });
  }
}

function closeFilterJoinMenu() {
  const menu = $("#filterJoinMenu");
  if (menu) menu.hidden = true;
}

function openFilterJoinMenu() {
  const menu = $("#filterJoinMenu");
  if (!menu) return;
  renderFilterControls();
  menu.hidden = !menu.hidden;
}

function setFilterJoin(join) {
  state.filterJoin = normalizedFilterJoin(join);
  const tab = activeTableTab();
  if (tab) tab.filterJoin = state.filterJoin;
  saveActiveTabState();
  renderFilterControls();
}

/** Applies every checked filter, or with onlyIndex just that one row (its Apply button or Return). */
async function applyFilters(join = state.filterJoin, onlyIndex = null) {
  if (!state.currentTable || !canReplaceTableRows() || activeTableTab()?.loading) return;
  setFilterJoin(join);
  closeFilterJoinMenu();
  const tab = activeTableTab();
  if (tab) {
    const chosen = onlyIndex === null ? state.filters.filter((filter) => filter.enabled !== false) : [state.filters[onlyIndex]].filter(Boolean);
    tab.appliedFilters = cloneFilters(chosen).filter((filter) => filter.column);
    tab.appliedFilterJoin = normalizedFilterJoin(join);
    tab.filtersApplied = tab.appliedFilters.length > 0;
    tab.filterDirty = false;
    tab.filterBarOpen = state.filters.length > 0;
  }
  saveActiveTabState();
  addHistoryEntry("filter", `Filter ${state.currentTable.schema}.${state.currentTable.table}`, {
    sql: tableQueryPreview(state.currentTable.schema, state.currentTable.table, 0, activeTableTab()),
    filters: activeQueryFiltersForTab(activeTableTab()),
    filterJoin: activeQueryFilterJoinForTab(activeTableTab())
  });
  await openTable(state.currentTable.schema, state.currentTable.table, 0, { force: true });
}

function text(value) {
  if (value === null || value === undefined || value === "") return "NULL";
  if (typeof value === "boolean") return value ? "yes" : "no";
  return String(value);
}

function appendMetaItem(parent, label, value) {
  const item = document.createElement("div");
  item.className = "meta-item";
  const span = document.createElement("span");
  span.textContent = label;
  const strong = document.createElement("strong");
  strong.textContent = text(value);
  strong.title = strong.textContent;
  item.append(span, strong);
  parent.append(item);
}

function buildTable(columns, rows) {
  const wrapper = document.createElement("div");
  wrapper.className = "structure-table";
  const table = document.createElement("table");
  const thead = document.createElement("thead");
  const headRow = document.createElement("tr");
  columns.forEach((column) => {
    const th = document.createElement("th");
    th.textContent = column.label;
    headRow.append(th);
  });
  thead.append(headRow);

  const tbody = document.createElement("tbody");
  rows.forEach((row) => {
    const tr = document.createElement("tr");
    columns.forEach((column) => {
      const td = document.createElement("td");
      td.textContent = text(row[column.key]);
      td.title = td.textContent;
      if (column.wide) td.className = "definition-cell";
      tr.append(td);
    });
    tbody.append(tr);
  });
  table.append(thead, tbody);
  wrapper.append(table);
  return wrapper;
}

function appendStructureSection(parent, title, tableNode) {
  const section = document.createElement("section");
  section.className = "structure-section";
  const heading = document.createElement("h3");
  heading.textContent = title;
  section.append(heading, tableNode);
  parent.append(section);
}

function columnForeignKey(info, columnName) {
  const constraint = (info.constraints || []).find((item) => (
    item.type === "f" && (item.columns || []).includes(columnName)
  ));
  if (!constraint) return "";
  const foreignColumns = (constraint.foreign_columns || []).join(",");
  return `${constraint.foreign_schema}.${constraint.foreign_table}(${foreignColumns})`;
}

function columnCheck(info, columnName) {
  const constraint = (info.constraints || []).find((item) => (
    item.type === "c" && (item.definition || "").includes(columnName)
  ));
  return constraint?.definition || "";
}

function parseIndexDefinition(index) {
  const definition = index.definition || "";
  const columnMatch = definition.match(/\((.*)\)(?:\s+INCLUDE|\s+WHERE|$)/i);
  const includeMatch = definition.match(/\s+INCLUDE\s+\((.*?)\)/i);
  const conditionMatch = definition.match(/\s+WHERE\s+(.+)$/i);
  const algorithmMatch = definition.match(/\s+USING\s+([A-Za-z0-9_]+)/i);
  return {
    name: index.name || "",
    index_algorithm: (algorithmMatch?.[1] || "BTREE").toUpperCase(),
    is_unique: /^CREATE\s+UNIQUE\s+INDEX/i.test(definition),
    column_name: columnMatch?.[1] || "",
    condition: conditionMatch?.[1] || "",
    include: includeMatch?.[1] || "",
    comment: index.comment || "",
    definition
  };
}

function normalizeStructureRows(kind, rows, info) {
  if (kind === "column") {
    return (rows || []).map((row) => ({
      ordinal_position: row.ordinal_position,
      name: row.name || "",
      type: row.type || "",
      nullable: Boolean(row.nullable),
      check: columnCheck(info, row.name),
      default_value: row.default_value || "",
      foreign_key: columnForeignKey(info, row.name),
      comment: row.comment || ""
    }));
  }
  if (kind === "index") return (rows || []).map(parseIndexDefinition);
  return rows || [];
}

function structureDisplayValue(value, column) {
  if (column.type === "boolean") return value ? "YES" : "NO";
  if (value === null || value === undefined || value === "") return column.empty || "NULL";
  return String(value);
}

function structureCellRawValue(value, column) {
  if (column.type === "boolean") return value ? "true" : "false";
  return value === null || value === undefined ? "" : String(value);
}

function updateStructureRowState(row) {
  const existing = row.dataset.existing === "true";
  const original = JSON.parse(row.dataset.originalJson || "{}");
  let changed = !existing;
  row.querySelectorAll(".structure-cell[data-key]").forEach((cell) => {
    const key = cell.dataset.key;
    const originalValue = structureCellRawValue(original[key], { type: cell.dataset.type });
    const currentValue = cell.dataset.value || "";
    const isChanged = currentValue !== originalValue;
    cell.classList.toggle("changed", isChanged);
    if (existing && isChanged) changed = true;
  });
  row.classList.toggle("structure-row-changed", changed && existing);
  row.classList.toggle("pending-insert-row", !existing);
  updateStructureSaveState();
}

function updateStructureSaveState() {
  const hasChanges = hasStructureChanges();
  $("#saveStructureButton").disabled = !hasChanges || state.mutationBusy;
  $("#discardStructureButton").disabled = !hasChanges || state.mutationBusy;
}

function hasStructureChanges() {
  return $$("#structureBody tr[data-kind]").some((row) => {
    if (row.dataset.existing !== "true") {
      return Array.from(row.querySelectorAll(".structure-cell[data-key]")).some((cell) => (cell.dataset.value || "").trim());
    }
    const original = JSON.parse(row.dataset.originalJson || "{}");
    return Array.from(row.querySelectorAll(".structure-cell[data-key]")).some((cell) => {
      const key = cell.dataset.key;
      const originalValue = structureCellRawValue(original[key], { type: cell.dataset.type });
      return (cell.dataset.value || "") !== originalValue;
    });
  });
}

function commitStructureCellEdit(cell, column, value) {
  const nextValue = column.type === "boolean" ? String(value === "true" || value === true) : String(value || "").trim();
  cell.dataset.value = nextValue;
  cell.textContent = structureDisplayValue(column.type === "boolean" ? nextValue === "true" : nextValue, column);
  cell.classList.toggle("empty-value", !nextValue);
  updateStructureRowState(cell.closest("tr"));
}

function openStructureCellEditor(cell, column) {
  if (state.mutationBusy || column.editable === false) return;
  const locked = unsupportedReason(activeConnection()?.type, "structureEdit");
  if (locked) { showToast(locked, "error"); return; }
  const currentValue = cell.dataset.value || "";
  cell.innerHTML = "";
  const editor = column.type === "boolean" ? document.createElement("select") : document.createElement("input");
  editor.className = column.type === "boolean" ? "structure-cell-select" : "structure-cell-input";
  if (column.type === "boolean") {
    editor.innerHTML = '<option value="true">YES</option><option value="false">NO</option>';
    editor.value = currentValue === "false" ? "false" : "true";
  } else {
    editor.value = currentValue;
    editor.placeholder = column.placeholder || "";
  }
  let finished = false;
  const finish = (commit = true) => {
    if (finished) return;
    finished = true;
    if (commit) commitStructureCellEdit(cell, column, editor.value);
    else commitStructureCellEdit(cell, column, currentValue);
  };
  editor.addEventListener("click", (event) => event.stopPropagation());
  editor.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      finish(true);
    }
    if (event.key === "Escape") {
      event.preventDefault();
      finish(false);
    }
  });
  editor.addEventListener("blur", () => finish(true), { once: true });
  cell.append(editor);
  editor.focus();
  if (editor.select) editor.select();
}

function createStructureRow(kind, columns, row, existing = true) {
  const tr = document.createElement("tr");
  tr.dataset.kind = kind;
  tr.dataset.existing = String(existing);
  tr.dataset.original = row.name || "";
  tr.dataset.originalJson = JSON.stringify(row);
  columns.forEach((column) => {
    const td = document.createElement("td");
    td.dataset.key = column.key;
    td.dataset.type = column.type || "";
    td.dataset.value = structureCellRawValue(row[column.key], column);
    td.className = `structure-cell ${column.editable === false ? "" : "editable-cell"}`.trim();
    if (column.wide) td.classList.add("definition-cell");
    td.textContent = structureDisplayValue(row[column.key], column);
    td.title = td.textContent;
    td.classList.toggle("empty-value", !td.dataset.value);
    td.addEventListener("dblclick", () => openStructureCellEditor(td, column));
    tr.append(td);
  });
  updateStructureRowState(tr);
  return tr;
}

function buildEditableTable(kind, columns, rows) {
  const wrapper = document.createElement("div");
  wrapper.className = "structure-table editable-structure-table";
  wrapper.dataset.structureKind = kind;
  const table = document.createElement("table");
  const thead = document.createElement("thead");
  const headRow = document.createElement("tr");
  columns.forEach((column) => {
    const th = document.createElement("th");
    th.textContent = column.label;
    headRow.append(th);
  });
  thead.append(headRow);

  const tbody = document.createElement("tbody");
  rows.forEach((row) => tbody.append(createStructureRow(kind, columns, row, true)));
  table.append(thead, tbody);
  wrapper.append(table);
  return wrapper;
}

function renderStructure(info = state.currentTableInfo) {
  const body = $("#structureBody");
  $("#structureTitle").textContent = info?.schema ? `${info.schema}.${info.table}` : "No table selected";
  $("#structureSubtitle").textContent = info ? `${info.kind} - ${info.columns.length} columns` : "";

  if (!info) {
    body.innerHTML = '<div class="empty-state">Open a table to inspect its structure.</div>';
    updateStructureSaveState();
    return;
  }

  body.innerHTML = "";
  const editorHead = document.createElement("div");
  editorHead.className = "structure-editor-head";
  editorHead.innerHTML = `
    <label>Name <input value="${escapeHtml(info.table)}" readonly /></label>
    <label>Primary <span class="primary-pill">${escapeHtml(info.primaryKey?.join(", ") || "None")}</span></label>
    <label><span data-icon="search"></span><input id="structureColumnSearch" placeholder="Search for column..." /></label>
  `;
  body.append(editorHead);
  const locked = unsupportedReason(activeConnection()?.type, "structureEdit");
  if (locked) {
    const note = document.createElement("p");
    note.className = "field-hint structure-locked-note";
    note.textContent = `Read-only. ${locked}`;
    body.append(note);
  }

  const stack = document.createElement("div");
  stack.className = "structure-grid-stack";
  body.append(stack);

  const columnDefinitions = [
    { key: "ordinal_position", label: "#", editable: false },
    { key: "name", label: "column_name", placeholder: "column_name" },
    { key: "type", label: "data_type", placeholder: "varchar(255)" },
    { key: "nullable", label: "is_nullable", type: "boolean" },
    { key: "check", label: "check", placeholder: "CHECK (...)", wide: true },
    { key: "default_value", label: "column_default", placeholder: "NULL for no default", wide: true },
    { key: "foreign_key", label: "foreign_key", placeholder: "public.table(id)", wide: true },
    { key: "comment", label: "comment", placeholder: "NULL", wide: true }
  ];
  const indexDefinitions = [
    { key: "name", label: "index_name", placeholder: "idx_table_column" },
    { key: "index_algorithm", label: "index_algorithm", placeholder: "BTREE" },
    { key: "is_unique", label: "is_unique", type: "boolean" },
    { key: "column_name", label: "column_name", placeholder: "column_a,column_b", wide: true },
    { key: "condition", label: "condition", placeholder: "EMPTY", wide: true },
    { key: "include", label: "include", placeholder: "EMPTY", wide: true },
    { key: "comment", label: "comment", placeholder: "NULL", wide: true }
  ];
  state.structureColumns = { column: columnDefinitions, index: indexDefinitions };

  appendStructureSection(
    stack,
    "Columns",
    buildEditableTable(
      "column",
      columnDefinitions,
      normalizeStructureRows("column", info.columns, info)
    )
  );
  const splitter = document.createElement("div");
  splitter.className = "structure-splitter";
  stack.append(splitter);

  appendStructureSection(
    stack,
    "Indexes",
    buildEditableTable(
      "index",
      indexDefinitions,
      normalizeStructureRows("index", info.indexes, info)
    )
  );
  $("#structureColumnSearch")?.addEventListener("input", filterStructureColumns);
  installIcons();
  updateStructureSaveState();
}

function renderTableInfoDialog(info) {
  $("#tableInfoTitle").textContent = `${info.schema}.${info.table}`;
  $("#tableInfoSubtitle").textContent = `${info.kind} - ${info.columns.length} columns - cached ${info.hash || ""}`;
  $("#tableDdlViewer").value = info.ddl || "-- DDL unavailable in catalog cache. Refresh schema to reload table metadata.";
}

function openTableInfo() {
  const info = state.currentTableInfo;
  if (!info) {
    showToast("Open a table first.", "error");
    return;
  }

  renderTableInfoDialog(info);
  $("#tableInfoDialog").showModal();
}

function exportActiveResult(format, button = null) {
  const result = activeResult();
  if (!result?.fields?.length) {
    showToast("No result set to export.", "error");
    return;
  }
  return withButtonLoading(button, async () => {
    const connection = activeConnection();
    const base = safeFileName(`${connection?.database || "query"}_${result.command || "result"}`);
    if (format === "json") {
      downloadText(`${base}.json`, JSON.stringify(result.rows, null, 2), "application/json;charset=utf-8");
      return;
    }
    downloadText(`${base}.csv`, rowsToCsv(result.fields, result.rows), "text/csv;charset=utf-8");
  });
}

function stripCachedTypeDefinitions(ddl = "") {
  const textValue = String(ddl || "").trim();
  const marker = "-- Table Definition";
  const index = textValue.indexOf(marker);
  return index >= 0 ? textValue.slice(index).trim() : textValue;
}

function buildCachedDatabaseSchema(connection) {
  const catalog = state.catalog || {};
  const tables = Object.values(catalog.tables || {}).sort((a, b) => (
    `${a.schema}.${a.table}`.localeCompare(`${b.schema}.${b.table}`)
  ));
  const customTypes = [...(catalog.customTypes || [])].sort((a, b) => (
    `${a.schema}.${a.name}`.localeCompare(`${b.schema}.${b.name}`)
  ));
  if (tables.length === 0 && customTypes.length === 0) {
    throw new Error("Schema cache is empty. Refresh the connection schema first.");
  }

  const lines = [
    "-- Quarry database schema export",
    `-- Database: ${connection.database}`,
    `-- Generated at ${new Date().toISOString()}`,
    `-- Catalog hash: ${catalog.hash || "unknown"}`,
    ""
  ];

  for (const typeInfo of customTypes) {
    lines.push(`DROP TYPE IF EXISTS ${qualifiedJs(typeInfo.schema, typeInfo.name)};`);
    lines.push(
      `CREATE TYPE ${qualifiedJs(typeInfo.schema, typeInfo.name)} AS ENUM (${(typeInfo.labels || []).map(quoteLiteralJs).join(", ")});`
    );
    lines.push("");
  }

  for (const info of tables) {
    const ddl = stripCachedTypeDefinitions(info.ddl);
    if (ddl) lines.push(ddl, "", "");
  }

  return `${lines.join("\n").trim()}\n`;
}

async function exportDatabase(button = null) {
  const connection = activeConnection();
  if (!connection) {
    showToast("Connect first.", "error");
    return;
  }
  return withButtonLoading(button, async () => {
    setBusy("Downloading schema");
    try {
      const sql = buildCachedDatabaseSchema(connection);
      downloadText(`${safeFileName(connection.database)}_schema.sql`, sql, "text/sql;charset=utf-8");
      setReady("Schema downloaded");
      showToast("Schema downloaded from cache.");
    } catch (error) {
      setReady("Export failed");
      showToast(error.message, "error");
    }
  });
}

async function exportSelectedTablesData() {
  const selected = activeObjectSelection();
  const connection = activeConnection();
  if (!connection || selected.length === 0) {
    showToast("Select a table first.", "error");
    return;
  }
  const names = selected.map(({ table }) => `${table.schema}.${table.name}`);
  const preview = names.length === 1 ? names[0] : `${names.length} tables`;
  const confirmed = confirm(
    `Export all rows from ${preview}?\n\nThis runs SELECT * without a limit. Large tables can take a long time and create a big CSV file.`
  );
  closeGridContextMenu();
  if (!confirmed) return;

  setBusy(`Exporting ${preview}`);
  let exported = 0;
  try {
    for (const { table } of selected) {
      const response = await api("/api/export-table-data", {
        config: connectionConfig(connection),
        schema: table.schema,
        table: table.name
      });
      const data = response.data;
      downloadText(
        `${safeFileName(`${connection.database}_${table.schema}_${table.name}`)}.csv`,
        rowsToCsv(data.fields || [], data.rows || []),
        "text/csv;charset=utf-8"
      );
      appendQueryMessage({
        status: "ok",
        source: "Export",
        sql: data.sql || `select * from ${qualifiedJs(table.schema, table.name)};`,
        elapsedMs: data.elapsedMs,
        rowCount: data.rows?.length ?? data.rowCount ?? null
      });
      exported += 1;
    }
    setReady(`Exported ${exported} table${exported === 1 ? "" : "s"}`);
    showToast(`Exported ${exported} table${exported === 1 ? "" : "s"}.`);
  } catch (error) {
    setReady("Export failed");
    appendQueryMessage({
      status: "error",
      source: "Export",
      sql: names.map((name) => `select * from ${name};`).join("\n"),
      error: error.message
    });
    showToast(error.message, "error", { log: false });
  }
}

const importState = { content: "", statements: [], running: false, cancelled: false, queryId: null };
const importBatchSize = 200;

function openImportDialog() {
  $("#importStatus").textContent = state.currentTable
    ? `Current table: ${state.currentTable.schema}.${state.currentTable.table}`
    : "CSV/JSON needs an open table.";
  $("#importFile").value = "";
  Object.assign(importState, { content: "", statements: [], running: false, cancelled: false, queryId: null });
  $("#importSqlOptions").hidden = true;
  $("#importProgress").hidden = true;
  $("#importErrors").hidden = true;
  $("#importErrors").replaceChildren();
  $("#openImportInEditorButton").hidden = true;
  $("#cancelImportButton").hidden = true;
  $("#runImportButton").disabled = false;
  $("#importDialog").showModal();
}

/** Reads the chosen SQL file and shows its size, statement count and first 100k characters before anything runs. */
async function previewImportFile() {
  const file = $("#importFile").files?.[0];
  const isSql = $("#importType").value === "sql";
  $("#importSqlOptions").hidden = !(file && isSql);
  $("#openImportInEditorButton").hidden = !(file && isSql);
  $("#importErrors").hidden = true;
  $("#importProgress").hidden = true;
  if (!file || !isSql) { importState.content = ""; importState.statements = []; return; }
  $("#importStatus").textContent = "Reading file…";
  const content = await file.text();
  const ranges = statementRanges(content).filter((range) => range.hasCode);
  importState.content = content;
  importState.statements = ranges.map((range) => range.text);
  const managesTransactions = ranges.some((range) => /^(BEGIN|START|COMMIT|END|ROLLBACK|ABORT)\b/i.test(range.text.replace(/^(\s|--[^\n]*\n|\/\*[\s\S]*?\*\/)+/, "")));
  $("#importAtomic").checked = !managesTransactions;
  $("#importAtomic").disabled = managesTransactions;
  $("#importAtomicLabel").title = managesTransactions ? "This file has its own BEGIN/COMMIT statements." : "";
  $("#importPreviewMeta").textContent = `${file.name} · ${formatBytes(file.size)} · ${importState.statements.length.toLocaleString()} statement${importState.statements.length === 1 ? "" : "s"}${managesTransactions ? " · manages its own transactions" : ""}`;
  $("#importPreview").textContent = content.length > 100000 ? `${content.slice(0, 100000)}\n\n… ${(content.length - 100000).toLocaleString()} more characters not shown` : content;
  $("#importStatus").textContent = importState.statements.length ? "Review the file, then import." : "No SQL statements found in this file.";
  $("#runImportButton").disabled = !importState.statements.length;
  $("#importAtomic").dispatchEvent(new Event("change"));
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function renderImportErrors(errors, total) {
  const list = $("#importErrors");
  list.hidden = !errors.length;
  list.replaceChildren(...errors.slice(0, 10).map((error) => {
    const item = document.createElement("li");
    const head = document.createElement("strong");
    head.textContent = `Statement ${(error.statementIndex + 1).toLocaleString()}`;
    const message = document.createElement("span");
    message.textContent = error.message;
    const sql = document.createElement("code");
    sql.textContent = (importState.statements[error.statementIndex] || "").replace(/\s+/g, " ").slice(0, 160);
    item.append(head, message, sql);
    return item;
  }));
  if (total > 10) {
    const more = document.createElement("li");
    more.className = "more";
    more.textContent = `…and ${(total - 10).toLocaleString()} more failed statements.`;
    list.append(more);
  }
}

async function runSqlImport() {
  const connection = activeConnection();
  const owner = activeConnectionTab();
  const statements = importState.statements;
  if (!connection || !statements.length) return;
  const continueOnError = document.querySelector('input[name="importErrorMode"]:checked')?.value === "continue";
  const atomic = $("#importAtomic").checked && !$("#importAtomic").disabled;
  const allowed = await guardStatements(connection, statements.map((text) => analyzeStatement(text)), { title: `Import ${statements.length.toLocaleString()} statements?`, confirmLabel: "Import" });
  if (!allowed) return;
  if ((owner?.transaction || "idle") !== "idle") throw new Error("This connection has an open transaction. Commit or roll it back before importing.");
  const config = connectionConfig(connection);
  Object.assign(importState, { running: true, cancelled: false });
  state.mutationBusy = true;
  updateQueryControls();
  $("#importProgress").hidden = false;
  $("#cancelImportButton").hidden = false;
  $("#runImportButton").disabled = true;
  $("#openImportInEditorButton").hidden = true;
  const errors = [];
  let executed = 0, failed = 0, done = 0;
  const startedAt = performance.now();
  const progress = () => {
    $("#importProgressBar").value = done / statements.length;
    $("#importProgressText").textContent = `${done.toLocaleString()} / ${statements.length.toLocaleString()} statements${failed ? ` · ${failed.toLocaleString()} failed` : ""}`;
  };
  progress();
  const runBatch = async (batch, offset, options = {}) => {
    importState.queryId = uid();
    const { data } = await api("/api/query", { config, statements: batch.map((sql) => ({ sql, params: [] })), queryId: importState.queryId, continueOnError: options.continueOnError, maxErrors: 100 });
    if (owner) owner.transaction = data.transaction;
    for (const error of data.errors) errors.push({ ...error, statementIndex: error.statementIndex + offset });
    return data;
  };
  let outcome = "done";
  try {
    if (atomic) await runBatch(["BEGIN"], 0);
    for (let offset = 0; offset < statements.length; offset += importBatchSize) {
      if (importState.cancelled) { outcome = "cancelled"; break; }
      const batch = statements.slice(offset, offset + importBatchSize);
      const data = await runBatch(batch, offset, { continueOnError: continueOnError && !atomic });
      executed += data.executed;
      failed += data.failed;
      done = offset + data.executed + data.failed;
      progress();
      renderImportErrors(errors, failed);
      if (data.cancelled) { outcome = "cancelled"; break; }
      if (data.failed && (!continueOnError || atomic)) { outcome = "failed"; break; }
    }
    if (atomic) await runBatch([outcome === "done" ? "COMMIT" : "ROLLBACK"], 0);
  } catch (error) {
    outcome = "failed";
    errors.push({ statementIndex: done, message: error.message });
    renderImportErrors(errors, failed + 1);
    if (atomic) await runBatch(["ROLLBACK"], 0).catch(() => {});
  } finally {
    Object.assign(importState, { running: false, queryId: null });
    state.mutationBusy = false;
    $("#cancelImportButton").hidden = true;
    $("#runImportButton").disabled = false;
    updateQueryControls();
    renderTransactionPill();
  }
  const seconds = formatDuration(performance.now() - startedAt);
  const kept = atomic && outcome !== "done" ? " Rolled back: nothing was changed." : "";
  const summary = outcome === "done"
    ? `Imported ${executed.toLocaleString()} statements in ${seconds}${failed ? ` · ${failed.toLocaleString()} skipped after errors` : ""}.`
    : outcome === "cancelled"
      ? `Stopped after ${done.toLocaleString()} of ${statements.length.toLocaleString()} statements.${kept}`
      : `Failed at statement ${((errors[0]?.statementIndex ?? done) + 1).toLocaleString()}.${kept || (executed ? ` ${executed.toLocaleString()} statements before it were applied.` : "")}`;
  $("#importStatus").textContent = summary;
  $("#importStatus").className = outcome === "done" && !failed ? "status-ok" : "status-error";
  addHistoryEntry("import", `Import ${$("#importFile").files?.[0]?.name || "SQL"} · ${summary}`, { status: outcome === "done" ? "ok" : "error" });
  if (executed && sqlMayChangeSchema(importState.content)) await refreshSchema();
  if (outcome === "done" && !failed) showToast(summary);
}

async function runImport(event) {
  event.preventDefault();
  if (state.mutationBusy) return;
  const file = $("#importFile").files?.[0];
  const type = $("#importType").value;
  if (!file) { $("#importStatus").textContent = "Choose a file first."; return; }
  const table = state.currentTable;
  const config = connectionConfig();
  const owner = activeConnectionTab();
  if (type !== "sql" && (!table || !canReplaceTableRows())) return;
  const submit = $("#importForm [type=submit]");
  try {
    if (type === "sql") {
      if (!importState.statements.length) await previewImportFile();
      await runSqlImport();
      return;
    }
    submit.disabled = true;
    const content = await file.text();
    if (activeConnectionTab() !== owner) throw new Error("Connection changed. Open Import again.");
    const rows = type === "json" ? parseJsonRows(content) : parseCsv(content);
    if (!rows.length) throw new Error("No import rows found.");
    state.mutationBusy = true;
    $("#importStatus").textContent = `Importing ${rows.length} rows into ${table.schema}.${table.table}…`;
    const response = await api("/api/import-rows", { config, schema: table.schema, table: table.table, rows });
    state.mutationBusy = false;
    $("#importDialog").close();
    await openTable(table.schema, table.table, table.offset, { force: true });
    showToast(`Imported ${response.data.inserted} rows.`);
  } catch (error) { $("#importStatus").textContent = error.message; $("#importStatus").className = "status-error"; }
  finally { if (!importState.running) { state.mutationBusy = false; submit.disabled = false; updateQueryControls(); } }
}

async function copyTableDdl() {
  const ddl = $("#tableDdlViewer").value;
  if (!ddl) return;
  await navigator.clipboard.writeText(ddl);
  showToast("DDL copied.");
}

function downloadTableDdl(button = null) {
  const info = state.currentTableInfo;
  const ddl = $("#tableDdlViewer").value;
  if (!info || !ddl) return;
  return withButtonLoading(button, async () => {
    downloadText(`${safeFileName(`${info.schema}_${info.table}`)}.sql`, ddl, "text/sql;charset=utf-8");
  });
}

function rowValue(row, key) {
  const node = row.querySelector(`[data-key="${key}"]`);
  if (!node) return "";
  if (node.matches("input, select, textarea")) {
    if (node.type === "checkbox") return node.checked;
    return node.value.trim();
  }
  if (node.classList.contains("structure-cell")) {
    return node.dataset.type === "boolean" ? node.dataset.value === "true" : (node.dataset.value || "").trim();
  }
  const input = node.querySelector("input, select, textarea");
  if (!input) return (node.dataset.value || node.textContent || "").trim();
  if (input.type === "checkbox") return input.checked;
  return input.value.trim();
}

function filterStructureColumns(event) {
  const query = event.target.value.trim().toLowerCase();
  $$('#structureBody tr[data-kind="column"]').forEach((row) => {
    const haystack = Array.from(row.querySelectorAll(".structure-cell"))
      .map((cell) => cell.textContent || "")
      .join(" ")
      .toLowerCase();
    row.hidden = query && !haystack.includes(query);
  });
}

function blankStructureRow(kind) {
  if (kind === "column") {
    return {
      ordinal_position: "",
      name: "",
      type: "",
      nullable: true,
      check: "",
      default_value: "",
      foreign_key: "",
      comment: ""
    };
  }
  return {
    name: "",
    index_algorithm: "BTREE",
    is_unique: false,
    column_name: "",
    condition: "",
    include: "",
    comment: "",
    definition: ""
  };
}

function addStructureDraft(kind) {
  const locked = unsupportedReason(activeConnection()?.type, "structureEdit");
  if (locked) { showToast(locked, "error"); return; }
  if (!state.currentTableInfo) {
    showToast("Open a table structure first.", "error");
    return;
  }
  const columns = state.structureColumns?.[kind];
  const tbody = $(`#structureBody .structure-table[data-structure-kind="${kind}"] tbody`);
  if (!columns || !tbody) return;
  const row = createStructureRow(kind, columns, blankStructureRow(kind), false);
  tbody.append(row);
  row.scrollIntoView({ block: "nearest" });
  const firstEditable = row.querySelector(".structure-cell.editable-cell");
  if (firstEditable) requestAnimationFrame(() => firstEditable.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })));
  updateStructureSaveState();
}

function parseForeignKeyTarget(value) {
  const match = String(value || "").trim().match(/^((?:"[^"]+"|[A-Za-z_][A-Za-z0-9_]*)\.)?("?[^"(.]+"?|[A-Za-z_][A-Za-z0-9_]*)\s*\(([^)]+)\)$/);
  if (!match) return null;
  return {
    schema: match[1] ? match[1].replace(/\.$/, "").replace(/^"|"$/g, "") : state.currentTableInfo?.schema || "public",
    table: match[2].replace(/^"|"$/g, ""),
    columns: match[3].split(",").map((item) => item.trim()).filter(Boolean)
  };
}

function indexDefinitionFromRow(row, tableSql) {
  const name = rowValue(row, "name");
  const columns = rowValue(row, "column_name");
  if (!name || !columns) return "";
  const algorithm = (rowValue(row, "index_algorithm") || "BTREE").toUpperCase();
  const unique = rowValue(row, "is_unique") ? "UNIQUE " : "";
  const include = rowValue(row, "include");
  const condition = rowValue(row, "condition");
  return [
    `CREATE ${unique}INDEX ${quoteIdentJs(name)} ON ${tableSql} USING ${algorithm} (${columns})`,
    include ? `INCLUDE (${include})` : "",
    condition ? `WHERE ${condition}` : ""
  ].filter(Boolean).join(" ");
}

function collectStructureSql() {
  const info = state.currentTableInfo;
  if (!info) return "";
  const tableSql = qualifiedJs(info.schema, info.table);
  const statements = [];

  $$("#structureBody tr[data-kind]").forEach((row) => {
    const kind = row.dataset.kind;
    const existing = row.dataset.existing === "true";
    const original = JSON.parse(row.dataset.originalJson || "{}");

    if (kind === "column") {
      const name = rowValue(row, "name");
      const type = rowValue(row, "type");
      const nullable = rowValue(row, "nullable");
      const check = rowValue(row, "check");
      const defaultValue = rowValue(row, "default_value");
      const foreignKey = rowValue(row, "foreign_key");
      const comment = rowValue(row, "comment");
      if (!name || !type) throw new Error("Each column needs a name and data type. Complete or discard the draft.");
      if (!existing) {
        const parts = [`ALTER TABLE ${tableSql} ADD COLUMN ${quoteIdentJs(name)} ${type}`];
        if (defaultValue) parts.push(`DEFAULT ${defaultValue}`);
        if (!nullable) parts.push("NOT NULL");
        statements.push(`${parts.join(" ")};`);
        if (check) {
          statements.push(`ALTER TABLE ${tableSql} ADD CONSTRAINT ${quoteIdentJs(`${info.table}_${name}_check`)} ${check};`);
        }
        const fkTarget = parseForeignKeyTarget(foreignKey);
        if (fkTarget) {
          statements.push(`ALTER TABLE ${tableSql} ADD CONSTRAINT ${quoteIdentJs(`${info.table}_${name}_fkey`)} FOREIGN KEY (${quoteIdentJs(name)}) REFERENCES ${qualifiedJs(fkTarget.schema, fkTarget.table)} (${fkTarget.columns.map(quoteIdentJs).join(", ")});`);
        }
        if (comment) {
          statements.push(`COMMENT ON COLUMN ${tableSql}.${quoteIdentJs(name)} IS ${quoteLiteralJs(comment)};`);
        }
        return;
      }
      let currentName = original.name;
      if (name !== original.name) {
        statements.push(`ALTER TABLE ${tableSql} RENAME COLUMN ${quoteIdentJs(original.name)} TO ${quoteIdentJs(name)};`);
        currentName = name;
      }
      if (type !== original.type) {
        statements.push(`ALTER TABLE ${tableSql} ALTER COLUMN ${quoteIdentJs(currentName)} TYPE ${type};`);
      }
      if ((defaultValue || "") !== (original.default_value || "")) {
        statements.push(defaultValue
          ? `ALTER TABLE ${tableSql} ALTER COLUMN ${quoteIdentJs(currentName)} SET DEFAULT ${defaultValue};`
          : `ALTER TABLE ${tableSql} ALTER COLUMN ${quoteIdentJs(currentName)} DROP DEFAULT;`);
      }
      if (nullable !== original.nullable) {
        statements.push(`ALTER TABLE ${tableSql} ALTER COLUMN ${quoteIdentJs(currentName)} ${nullable ? "DROP" : "SET"} NOT NULL;`);
      }
      for (const [kind, next, before] of [["c", check, original.check], ["f", foreignKey, original.foreign_key]]) {
        if ((next || "") === (before || "")) continue;
        const constraints = (info.constraints || []).filter((constraint) => constraint.type === kind && (constraint.columns || []).includes(original.name));
        if (constraints.some((constraint) => constraint.columns.length > 1)) throw new Error("Use a SQL tab to change a constraint spanning multiple columns.");
        for (const constraint of constraints) statements.push(`ALTER TABLE ${tableSql} DROP CONSTRAINT ${quoteIdentJs(constraint.name)};`);
        if (!next) continue;
        if (kind === "c") statements.push(`ALTER TABLE ${tableSql} ADD CHECK (${next.replace(/^CHECK\s*\((.*)\)$/is, "$1")});`);
        else {
          const target = parseForeignKeyTarget(next);
          if (!target) throw new Error("Use schema.table(column) for a foreign key.");
          statements.push(`ALTER TABLE ${tableSql} ADD FOREIGN KEY (${quoteIdentJs(currentName)}) REFERENCES ${qualifiedJs(target.schema, target.table)} (${target.columns.map(quoteIdentJs).join(", ")});`);
        }
      }
      if ((comment || "") !== (original.comment || "")) {
        statements.push(`COMMENT ON COLUMN ${tableSql}.${quoteIdentJs(currentName)} IS ${comment ? quoteLiteralJs(comment) : "NULL"};`);
      }
    }

    if (kind === "constraint") {
      const name = rowValue(row, "name");
      const definition = rowValue(row, "definition");
      if (!name || !definition) return;
      if (existing && (name !== original.name || definition !== original.definition)) {
        statements.push(`ALTER TABLE ${tableSql} DROP CONSTRAINT ${quoteIdentJs(original.name)};`);
      }
      if (!existing || name !== original.name || definition !== original.definition) {
        statements.push(`ALTER TABLE ${tableSql} ADD CONSTRAINT ${quoteIdentJs(name)} ${definition};`);
      }
    }

    if (kind === "index") {
      const name = rowValue(row, "name");
      const definition = indexDefinitionFromRow(row, tableSql);
      if (!definition) throw new Error("Each index needs a name and at least one column.");
      const changed = ["name", "index_algorithm", "is_unique", "column_name", "condition", "include"].some((key) => (
        rowValue(row, key) !== original[key]
      ));
      if (existing && changed) {
        statements.push(`DROP INDEX IF EXISTS ${qualifiedJs(info.schema, original.name)};`);
      }
      if (!existing || changed) {
        statements.push(definition.endsWith(";") ? definition : `${definition};`);
      }
      const comment = rowValue(row, "comment");
      if ((comment || "") !== (original.comment || "")) statements.push(`COMMENT ON INDEX ${qualifiedJs(info.schema, name)} IS ${comment ? quoteLiteralJs(comment) : "NULL"};`);
    }
  });

  return statements.join("\n");
}

async function saveStructureChanges() {
  if (state.mutationBusy) return;
  document.activeElement?.blur();
  try {
    const sql = collectStructureSql();
    if (!sql.trim()) { showToast("No structure changes to save."); return; }
    const statements = statementRanges(sql).filter((range) => range.hasCode).map((range) => range.text);
    const allowed = await guardStatements(activeConnection(), statements, {
      alwaysReview: true,
      title: "Apply structure changes?",
      subtitle: `${state.currentTable.schema}.${state.currentTable.table} · ${statements.length} statement${statements.length === 1 ? "" : "s"}`,
      confirmLabel: "Apply changes",
      footnote: "Runs in one transaction: if any statement fails, nothing is changed."
    });
    if (!allowed || state.mutationBusy) return;
    state.mutationBusy = true;
    updateStructureSaveState(); updateQueryControls();
    setBusy("Saving structure…");
    try {
      await api("/api/execute", { config: connectionConfig(), statements, atomic: true });
    } catch (error) {
      const index = Number.isInteger(error.statementIndex) ? error.statementIndex : null;
      throw new Error(`${index !== null && statements.length > 1 ? `Statement ${index + 1}: ` : ""}${error.message}${error.rolledBack ? " Nothing was changed." : ""}`);
    }
    addHistoryEntry("change", `Structure of ${state.currentTable.schema}.${state.currentTable.table}`, { sql: `${statements.join(";\n")};` });
    // DDL has succeeded. Clear the saved draft before refreshing metadata so a
    // metadata failure cannot tempt the user to apply the same migration twice.
    $$("#structureBody tr[data-kind]").forEach((row) => {
      const original = JSON.parse(row.dataset.originalJson || "{}");
      row.querySelectorAll("[data-key]").forEach((cell) => { original[cell.dataset.key] = rowValue(row, cell.dataset.key); });
      row.dataset.originalJson = JSON.stringify(original); row.dataset.existing = "true";
      row.classList.remove("structure-row-changed", "pending-insert-row");
    });
    await refreshSchema({ rethrow: true });
    state.currentTableInfo = catalogTableInfo(state.currentTable.schema, state.currentTable.table);
    if (activeTableTab()) activeTableTab().tableInfo = state.currentTableInfo;
    renderStructure(state.currentTableInfo);
    saveActiveConnectionTabState();
    showToast("Structure changes saved."); setReady("Structure saved");
  } catch (error) { showToast(error.message, "error"); setReady("Check structure save status"); }
  finally { state.mutationBusy = false; updateStructureSaveState(); updateQueryControls(); }
}

function openTypeEditor(typeInfo) {
  state.activeType = typeInfo;
  $("#typeDialogTitle").textContent = `${typeInfo.schema}.${typeInfo.name}`;
  $("#typeDialogSubtitle").textContent = `Enum - ${typeInfo.labels?.length || 0} values`;
  $("#typeStatus").textContent = "";
  const editor = $("#enumEditor");
  editor.innerHTML = "";
  for (const label of typeInfo.labels || []) appendEnumInput(label);
  if ((typeInfo.labels || []).length === 0) appendEnumInput("");
  $("#typeDialog").showModal();
}

function appendEnumInput(value = "") {
  const row = document.createElement("div");
  row.className = "enum-row";
  row.dataset.original = value;
  const input = document.createElement("input");
  input.value = value;
  input.placeholder = "ENUM_VALUE";
  row.append(input);
  $("#enumEditor").append(row);
}

function collectEnumSql() {
  const typeInfo = state.activeType;
  if (!typeInfo) return "";
  const typeSql = qualifiedJs(typeInfo.schema, typeInfo.name);
  const statements = [];
  $$("#enumEditor .enum-row").forEach((row) => {
    const original = row.dataset.original || "";
    const next = row.querySelector("input")?.value.trim() || "";
    if (!next) return;
    if (!original) statements.push(`ALTER TYPE ${typeSql} ADD VALUE IF NOT EXISTS ${quoteLiteralJs(next)};`);
    else if (next !== original) statements.push(`ALTER TYPE ${typeSql} RENAME VALUE ${quoteLiteralJs(original)} TO ${quoteLiteralJs(next)};`);
  });
  return statements.join("\n");
}

async function saveTypeChanges(event) {
  event.preventDefault();
  const sql = collectEnumSql();
  if (!sql.trim()) {
    $("#typeStatus").textContent = "No changes.";
    return;
  }
  const statements = statementRanges(sql).filter((range) => range.hasCode).map((range) => range.text);
  if (!(await guardStatements(activeConnection(), statements, { alwaysReview: true, title: "Change enum values?", confirmLabel: "Apply" }))) return;
  $("#typeStatus").textContent = "Saving...";
  try {
    const { data } = await api("/api/query", { config: connectionConfig(), statements: statements.map((text) => ({ sql: text, params: [] })) });
    if (data.errors.length) throw new Error(`${statements.length > 1 ? `Statement ${data.errors[0].statementIndex + 1}: ` : ""}${data.errors[0].message}${data.executed ? ` (${data.executed} earlier change${data.executed === 1 ? " was" : "s were"} applied)` : ""}`);
    $("#typeDialog").close();
    await refreshSchema();
    showToast("Custom type saved.");
  } catch (error) {
    $("#typeStatus").textContent = error.message;
  }
}

function syncResultRowSelectionClasses() {
  $$("#resultsBody tr[data-row-index]").forEach((row) => {
    row.classList.toggle("selected-row", state.selectedResultRows.has(Number(row.dataset.rowIndex)));
  });
}

function selectResultRow(rowIndex, mode) {
  const result = activeResult();
  const orderedIndexes = (result?.rows || []).map((row, index) => ({ row, index })).filter(({ row }) => rowMatches(result.fields, row, activeSqlTab()?.resultSearch || "")).map(({ index }) => index);
  state.activeGridSource = "result";
  state.resultSelectionAnchorIndex = nextSelectionAnchor(
    state.resultSelectionAnchorIndex,
    orderedIndexes,
    rowIndex,
    mode
  );
  state.selectedResultRows = nextKeySelection(
    state.selectedResultRows,
    orderedIndexes,
    state.resultSelectionAnchorIndex,
    rowIndex,
    mode
  );
  syncResultRowSelectionClasses();
}

function renderResults() {
  const tabs = $("#resultTabs");
  const body = $("#resultsBody");
  const sqlTab = activeSqlTab();
  if (!sqlTab) return;
  const results = sqlTab.resultSets || [];
  const result = results[sqlTab.activeResultIndex] || results[0];
  const view = sqlTab.resultView || "data";
  tabs.replaceChildren(); body.replaceChildren();
  for (const [mode, label] of [["data", "Data"], ["message", "Messages"], ["chart", "Chart"]]) {
    const button = menuButton(label, () => { sqlTab.resultView = mode; renderResults(); });
    button.className = `result-tab ${mode === view ? "active" : ""}`;
    button.setAttribute("aria-pressed", String(mode === view));
    tabs.append(button);
  }
  $("#resultSearch").value = sqlTab.resultSearch || "";
  $("#resultSearch").hidden = view !== "data";
  const canExport = Boolean(result?.fields?.length);
  $("#exportResultCsvButton").disabled = !canExport;
  $("#exportResultJsonButton").disabled = !canExport;
  $("#resultElapsed").textContent = result?.elapsedMs != null ? formatDuration(result.elapsedMs) : "No query";
  if (sqlTab.runOutcome && view !== "chart") {
    const banner = document.createElement("div");
    banner.className = `run-outcome ${sqlTab.runOutcome.failed ? "failed" : sqlTab.runOutcome.cancelled ? "cancelled" : ""}`;
    banner.setAttribute("role", "status");
    const text = document.createElement("span"); text.textContent = sqlTab.runOutcome.summary;
    banner.append(text);
    if (sqlTab.runOutcome.failed && view !== "message") {
      const show = menuButton("Show errors", () => { sqlTab.resultView = "message"; renderResults(); });
      show.className = "link-button";
      banner.append(show);
    }
    body.append(banner);
  }
  if (results.length > 1 && view !== "message") {
    const switcher = document.createElement("div"); switcher.className = "result-set-switcher";
    results.forEach((set, index) => {
      const button = menuButton(`${set.statementLabel || index + 1}${set.statementLabel ? " ·" : "."} ${set.command || "Result"} · ${set.rowCount ?? set.rows?.length ?? 0} rows`, () => {
        sqlTab.activeResultIndex = index; sqlTab.resultSearch = "";
        state.selectedResultRows = new Set(); state.gridRange.result = null; state.resultSelectionAnchorIndex = null;
        syncActiveSqlResultState(sqlTab); renderResults();
      });
      button.className = `result-set-button ${index === sqlTab.activeResultIndex ? "active" : ""}`;
      button.setAttribute("aria-pressed", String(index === sqlTab.activeResultIndex));
      switcher.append(button);
    });
    body.append(switcher);
  }
  if (view === "message") {
    const messages = sqlTab.messages?.length ? sqlTab.messages : state.queryMessages;
    $("#resultMeta").textContent = `${messages.length} messages`;
    if (!messages.length) { body.innerHTML = '<div class="empty-state">Query status and errors will appear here.</div>'; return; }
    const log = document.createElement("div"); log.className = "message-log";
    for (const message of messages) {
      const item = document.createElement("div"); item.className = `message-item ${message.status === "error" ? "error" : message.status === "notice" ? "notice" : ""}`;
      const meta = document.createElement("div"); meta.className = "message-meta";
      meta.textContent = `${formatLogTime(message.createdAt)} · ${message.source} · ${message.elapsedMs != null ? formatDuration(message.elapsedMs) : ""}${message.rowCount != null ? ` · ${message.rowCount} rows` : ""}`;
      const pre = document.createElement("pre"); pre.textContent = message.error || message.sql;
      item.append(meta, pre); log.append(item);
    }
    body.append(log); return;
  }
  if (!result) {
    $("#resultMeta").textContent = "No results";
    const empty = document.createElement("div"); empty.className = "empty-state";
    empty.textContent = activeConnection() ? "Run SQL with Cmd/Ctrl+Enter. Your draft is saved locally." : "Add a connection to run queries. You can draft SQL now.";
    if (!activeConnection()) { const add = menuButton("New connection", () => openConnectionDialog()); add.className = "primary-button"; empty.append(document.createElement("br"), add); }
    body.append(empty); return;
  }
  $("#resultMeta").textContent = `${result.rowCount ?? result.rows?.length ?? 0} rows`;
  if (view === "chart") { renderResultChart(body, result, sqlTab); return; }
  if (!result.fields?.length) {
    const done = document.createElement("div"); done.className = "empty-state";
    done.textContent = `${result.command || "Query"} completed · ${result.rowCount ?? 0} rows affected.`;
    body.append(done); return;
  }
  const wrapper = document.createElement("div"); wrapper.className = "table-scroll";
  const table = document.createElement("table"); table.setAttribute("aria-label", "SQL result rows");
  const header = renderGridHeader(table, result.fields, result, (th, field) => {
    const name = document.createElement("span");
    name.className = "column-name";
    name.textContent = field.name;
    th.append(name);
    th.title = `${field.name}\nRight-click to copy the name or values`;
    th.addEventListener("contextmenu", (event) => { event.preventDefault(); openColumnHeaderMenu(event, field, "result"); });
  });
  const tbody = document.createElement("tbody");
  const visible = result.rows.map((row, rowIndex) => ({ row, rowIndex })).filter(({ row }) => rowMatches(result.fields, row, sqlTab.resultSearch || ""));
  visible.forEach(({ row, rowIndex }) => {
    const tr = document.createElement("tr"); tr.dataset.rowIndex = String(rowIndex);
    tr.className = state.selectedResultRows.has(rowIndex) ? "selected-row" : "";
    result.fields.forEach((field) => {
      const td = document.createElement("td"); td.dataset.column = field.name;
      td.tabIndex = -1;
      td.textContent = cellValue(row[field.name]);
      if (row[field.name] == null) td.classList.add("null-cell");
      td.addEventListener("keydown", (event) => handleCellNavigation(event, td, tr, row, result.fields, "result"));
      tr.append(td);
    });
    tbody.append(tr);
  });
  if (!visible.length) appendGridEmpty(tbody, result.fields.length, sqlTab.resultSearch ? "No matching result rows." : "Query completed successfully with zero rows.", sqlTab.resultSearch ? () => { sqlTab.resultSearch = ""; renderResults(); } : null);
  if (sqlTab.resultSearch) $("#resultMeta").textContent = `${visible.length} of ${result.rows.length} rows`;
  table.append(...header, tbody); wrapper.append(table); body.append(wrapper);
  bindGridPointer(table, "result");
  paintGridRange("result");
}

function renderResultChart(body, result, tab) {
  const panel = document.createElement("div"); panel.className = "result-chart";
  const numeric = result.fields.filter((field) => result.rows.some((row) => row[field.name] != null && row[field.name] !== "" && typeof row[field.name] !== "boolean" && Number.isFinite(Number(row[field.name]))));
  if (!numeric.length) { panel.className = "empty-state"; panel.textContent = "Return a numeric column to plot a bar chart. Example: SELECT category, count(*) FROM … GROUP BY category;"; body.append(panel); return; }
  const metric = numeric.find((field) => field.name === tab.chartMetric) || numeric.find((field) => field.name !== "id") || numeric[0];
  const labels = result.fields.filter((field) => field.name !== metric.name);
  const labelField = labels.find((field) => field.name === tab.chartLabel) || labels[0];
  const controls = document.createElement("div"); controls.className = "chart-controls";
  for (const [name, fields, selected, prop] of [["Value", numeric, metric, "chartMetric"], ["Label", labels, labelField, "chartLabel"]]) {
    if (!fields.length) continue;
    const label = document.createElement("label"); label.textContent = name + " ";
    const select = document.createElement("select"); select.setAttribute("aria-label", `Chart ${name.toLowerCase()}`);
    fields.forEach((field) => { const option = document.createElement("option"); option.value = field.name; option.textContent = field.name; select.append(option); });
    select.value = selected.name;
    select.addEventListener("change", () => { tab[prop] = select.value; renderResults(); });
    label.append(select); controls.append(label);
  }
  panel.append(controls);
  const points = result.rows.map((row, index) => ({ label: labelField ? fullValue(row[labelField.name]) : `Row ${index + 1}`, raw: row[metric.name] })).filter((point) => point.raw != null && point.raw !== "" && typeof point.raw !== "boolean" && Number.isFinite(Number(point.raw))).slice(0, 50);
  const min = Math.min(0, ...points.map((point) => Number(point.raw)));
  const max = Math.max(0, ...points.map((point) => Number(point.raw)));
  const span = max - min || 1;
  const zero = -min / span * 100;
  const caption = document.createElement("p"); caption.className = "dialog-hint";
  caption.textContent = `${metric.name} · First ${points.length} numeric rows, in result order · Zero baseline · NULL values omitted`;
  panel.append(caption);
  points.forEach((point) => {
    const row = document.createElement("div"); row.className = "chart-row";
    const label = document.createElement("span"); label.className = "chart-label"; label.textContent = point.label; label.title = point.label;
    const track = document.createElement("div"); track.className = "chart-track"; track.setAttribute("aria-hidden", "true");
    const axis = document.createElement("span"); axis.className = "chart-zero"; axis.style.left = `${zero}%`;
    const bar = document.createElement("span"); bar.className = `chart-bar ${Number(point.raw) < 0 ? "negative" : ""}`;
    bar.style.left = `${Number(point.raw) < 0 ? (Number(point.raw) - min) / span * 100 : zero}%`;
    bar.style.width = `${Math.abs(Number(point.raw)) / span * 100}%`;
    const value = document.createElement("span"); value.className = "chart-number"; value.textContent = String(point.raw);
    track.append(axis, bar); row.append(label, track, value); panel.append(row);
  });
  body.append(panel);
}

function selectedSqlStatement() {
  const editor = $("#sqlEditor");
  if (editor.selectionStart !== editor.selectionEnd) return editor.value.slice(editor.selectionStart, editor.selectionEnd);
  return statementAtCursor(editor.value, editor.selectionStart);
}

function sqlEditorSelection() {
  const editor = $("#sqlEditor");
  if (!editor) return null;
  return {
    start: editor.selectionStart,
    end: editor.selectionEnd,
    direction: editor.selectionDirection || "none"
  };
}

function restoreSqlEditorSelection(selection, options = {}) {
  const editor = $("#sqlEditor");
  if (!editor || !selection) return;
  if (options.focus !== false) editor.focus({ preventScroll: true });
  editor.setSelectionRange(selection.start, selection.end, selection.direction || "none");
  renderSqlAutocompleteGhost();
}

async function runSqlPreservingEditorSelection(sql, selection = sqlEditorSelection()) {
  const origin = activeSqlTab();
  const base = editorOffsetFor(sql);
  restoreSqlEditorSelection(selection);
  let outcome = null;
  try {
    outcome = await runSql(sql, { base });
  } finally {
    if (activeSqlTab() === origin) restoreSqlEditorSelection(outcome?.errorSelection || selection);
  }
}

function preserveSqlEditorSelectionOnMouseDown(button) {
  button?.addEventListener("mousedown", (event) => {
    const editor = $("#sqlEditor");
    if (!editor || document.activeElement !== editor) return;
    if (editor.selectionStart === editor.selectionEnd) return;
    event.preventDefault();
  });
}

const sqlIdentifierPart = String.raw`(?:"[^"]+"|[A-Za-z_][A-Za-z0-9_]*)(?:\.(?:"[^"]+"|[A-Za-z_][A-Za-z0-9_]*))?`;
const sqlWordOperators = ["=", "!=", "<>", "<", ">", "<=", ">=", "IS", "IS NOT", "IN", "NOT IN", "LIKE", "ILIKE", "BETWEEN", "NOT BETWEEN"];
const sqlStatementKeywords = [
  "SELECT", "WITH", "INSERT INTO", "UPDATE", "DELETE FROM", "ALTER TABLE", "ALTER TYPE",
  "CREATE TABLE", "DROP TABLE", "CREATE INDEX", "DROP INDEX"
];
const sqlJoinKeywords = ["JOIN", "LEFT JOIN", "INNER JOIN", "RIGHT JOIN", "FULL JOIN", "CROSS JOIN"];
const sqlAfterTableKeywords = ["WHERE", "JOIN", "LEFT JOIN", "INNER JOIN", "ORDER BY", "GROUP BY", "LIMIT"];
const sqlAfterJoinTableKeywords = ["ON", "WHERE", "JOIN", "LEFT JOIN", "INNER JOIN", "ORDER BY", "GROUP BY", "LIMIT"];
const sqlAlterObjectKeywords = ["TABLE", "TYPE", "INDEX", "VIEW"];
const sqlAlterTableActions = ["ADD COLUMN", "DROP COLUMN", "ALTER COLUMN", "RENAME COLUMN", "ADD CONSTRAINT", "DROP CONSTRAINT", "RENAME TO"];
const sqlAlterTypeActions = ["ADD VALUE", "RENAME VALUE", "RENAME TO"];
const sqlColumnTypeKeywords = ["uuid", "text", "varchar", "integer", "int4", "bigint", "boolean", "jsonb", "timestamptz", "timestamp", "date", "numeric"];
const sqlBoundaryKeywords = new Set([
  "SELECT", "FROM", "WHERE", "JOIN", "LEFT", "RIGHT", "INNER", "FULL", "CROSS", "ON", "GROUP", "ORDER",
  "HAVING", "LIMIT", "OFFSET", "UNION", "EXCEPT", "INTERSECT", "AND", "OR", "SET", "RETURNING", "VALUES",
  "INSERT", "INTO", "UPDATE", "DELETE", "ALTER", "CREATE", "DROP", "TABLE", "TYPE", "INDEX", "ADD",
  "COLUMN", "CONSTRAINT", "RENAME", "VALUE", "TO", "BY", "AS"
]);

function catalogTables() {
  return Object.values(state.catalog?.tables || {});
}

function tableName(table) {
  return table.table || table.name;
}

function tableIdentifiers(table) {
  const name = tableName(table);
  return [name, `${table.schema}.${name}`].filter(Boolean);
}

function customTypes() {
  return state.catalog?.customTypes || [];
}

function customTypeIdentifiers(typeInfo) {
  return [typeInfo.name, `${typeInfo.schema}.${typeInfo.name}`].filter(Boolean);
}

function normalizeSqlIdentifier(identifier) {
  return String(identifier || "")
    .replaceAll('"', "")
    .trim()
    .toLowerCase();
}

function tableMatchesIdentifier(table, identifier) {
  const normalized = normalizeSqlIdentifier(identifier);
  return tableIdentifiers(table).some((candidate) => normalizeSqlIdentifier(candidate) === normalized);
}

function customTypeMatchesIdentifier(typeInfo, identifier) {
  const normalized = normalizeSqlIdentifier(identifier);
  return customTypeIdentifiers(typeInfo).some((candidate) => normalizeSqlIdentifier(candidate) === normalized);
}

function tableForIdentifier(identifier) {
  return catalogTables().find((candidate) => tableMatchesIdentifier(candidate, identifier)) || null;
}

function customTypeForIdentifier(identifier) {
  return customTypes().find((candidate) => customTypeMatchesIdentifier(candidate, identifier)) || null;
}

function scanSqlCursorContext(textValue) {
  const stateValue = {
    inSingleQuote: false,
    inDoubleQuote: false,
    inLineComment: false,
    inBlockComment: false,
    lastTopLevelSemicolon: -1
  };
  for (let index = 0; index < textValue.length; index += 1) {
    const char = textValue[index];
    const next = textValue[index + 1] || "";
    if (stateValue.inLineComment) {
      if (char === "\n") stateValue.inLineComment = false;
      continue;
    }
    if (stateValue.inBlockComment) {
      if (char === "*" && next === "/") {
        stateValue.inBlockComment = false;
        index += 1;
      }
      continue;
    }
    if (stateValue.inSingleQuote) {
      if (char === "'" && next === "'") {
        index += 1;
      } else if (char === "'") {
        stateValue.inSingleQuote = false;
      }
      continue;
    }
    if (stateValue.inDoubleQuote) {
      if (char === '"' && next === '"') {
        index += 1;
      } else if (char === '"') {
        stateValue.inDoubleQuote = false;
      }
      continue;
    }
    if (char === "-" && next === "-") {
      stateValue.inLineComment = true;
      index += 1;
      continue;
    }
    if (char === "/" && next === "*") {
      stateValue.inBlockComment = true;
      index += 1;
      continue;
    }
    if (char === "'") {
      stateValue.inSingleQuote = true;
      continue;
    }
    if (char === '"') {
      stateValue.inDoubleQuote = true;
      continue;
    }
    if (char === ";") {
      stateValue.lastTopLevelSemicolon = index;
    }
  }
  return stateValue;
}

function hasSemicolonOnCurrentLine(beforeCursor) {
  const lineStart = beforeCursor.lastIndexOf("\n") + 1;
  const { lastTopLevelSemicolon } = scanSqlCursorContext(beforeCursor);
  return lastTopLevelSemicolon >= lineStart;
}

function isSqlLiteralAutocompleteBlocked(beforeCursor) {
  const context = scanSqlCursorContext(beforeCursor);
  if (context.inSingleQuote || context.inDoubleQuote) return true;
  return /'(?:''|[^'])*'$/.test(beforeCursor);
}

function sqlTokenAtEnd(textValue) {
  const match = textValue.match(/[A-Za-z_][A-Za-z0-9_$.]*$/);
  const token = match?.[0] || "";
  return { token, start: textValue.length - token.length };
}

function activeStatementBeforeCursor(editor) {
  const cursor = editor.selectionStart;
  const before = editor.value.slice(0, cursor);
  const { lastTopLevelSemicolon } = scanSqlCursorContext(before);
  const start = Math.max(lastTopLevelSemicolon + 1, 0);
  return before.slice(start);
}

function addUniqueAutocompleteOption(options, seen, label, priority = 50, meta = {}) {
  const value = String(label || "");
  if (!value.trim()) return;
  const key = `${meta.mode || "replace"}:${value.toLowerCase()}`;
  if (seen.has(key)) return;
  seen.add(key);
  options.push({ label: value, priority, ...meta });
}

function keywordAutocompleteOptions(keywords, token, priorityBase = 0) {
  const options = [];
  const seen = new Set();
  keywords.forEach((keyword, index) => addUniqueAutocompleteOption(options, seen, keyword, priorityBase + index));
  return sortAutocompleteOptions(options, token);
}

function appendKeywordAutocompleteOptions(keywords, priorityBase = 0) {
  return keywords.map((keyword, index) => ({
    label: ` ${keyword}`,
    priority: priorityBase + index,
    mode: "append",
    suffix: ` ${keyword}`
  }));
}

function trailingIdentifierMatch(compactStatement, prefixPattern) {
  return compactStatement.match(new RegExp(`${prefixPattern}\\s+(${sqlIdentifierPart})$`, "i"));
}

function referencedTables(statementBeforeCursor) {
  const tables = [];
  const seen = new Set();
  const pattern = /\b(?:from|join|update|into|delete\s+from)\s+((?:"[^"]+"|[A-Za-z_][A-Za-z0-9_]*)(?:\.(?:"[^"]+"|[A-Za-z_][A-Za-z0-9_]*))?)(?:\s+(?:as\s+)?([A-Za-z_][A-Za-z0-9_]*))?/gi;
  let match;
  while ((match = pattern.exec(statementBeforeCursor))) {
    let alias = match[2] || "";
    if (sqlBoundaryKeywords.has(alias.toUpperCase())) alias = "";
    const table = catalogTables().find((candidate) => tableMatchesIdentifier(candidate, match[1]));
    if (!table) continue;
    const key = `${table.schema}.${tableName(table)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    tables.push({ table, alias: alias || tableName(table) });
  }
  return tables;
}

function activeAutocompleteTables(statementBeforeCursor) {
  const fromTables = referencedTables(statementBeforeCursor);
  if (fromTables.length) return fromTables;
  if (state.currentTable) return [{ table: state.currentTable, alias: state.currentTable.table }];
  return [];
}

function autocompleteTableKey(table) {
  return `${table.schema}.${tableName(table)}`;
}

function columnAutocompleteOptionsForSources(sources, token, options = [], seen = new Set(), basePriority = 30) {
  sources.forEach(({ table, alias }, sourceIndex) => {
    const columns = table.columns || table.fields || [];
    columns.forEach((column, columnIndex) => {
      const name = column.name;
      addUniqueAutocompleteOption(options, seen, name, basePriority + sourceIndex * 100 + columnIndex);
      if (alias) addUniqueAutocompleteOption(options, seen, `${alias}.${name}`, basePriority + 40 + sourceIndex * 100 + columnIndex);
    });
  });
  return sortAutocompleteOptions(options, token);
}

function sortAutocompleteOptions(options, token = "") {
  const lowerToken = token.toLowerCase();
  return options
    .filter((option) => {
      if (!lowerToken) return true;
      return option.mode === "append" || option.label.toLowerCase().startsWith(lowerToken);
    })
    .sort((a, b) => a.priority - b.priority || a.label.length - b.label.length || a.label.localeCompare(b.label));
}

function tableAutocompleteOptions(token, excludedTableKeys = new Set()) {
  const options = [];
  const seen = new Set();
  const allTables = catalogTables();
  const preferredTables = allTables.filter((table) => !excludedTableKeys.has(autocompleteTableKey(table)));
  const tables = preferredTables.length ? preferredTables : allTables;
  tables.forEach((table, tableIndex) => {
    tableIdentifiers(table).forEach((identifier, identifierIndex) => (
      addUniqueAutocompleteOption(options, seen, identifier, 20 + tableIndex + identifierIndex)
    ));
  });
  return sortAutocompleteOptions(options, token);
}

function columnAutocompleteOptions(statementBeforeCursor, token, options = [], seen = new Set(), basePriority = 30) {
  const sources = activeAutocompleteTables(statementBeforeCursor);
  const active = state.currentTable;
  if (!sources.length && active?.fields?.length) {
    active.fields.forEach((field, index) => (
      addUniqueAutocompleteOption(options, seen, field.name, basePriority + index)
    ));
    return sortAutocompleteOptions(options, token);
  }
  return columnAutocompleteOptionsForSources(sources, token, options, seen, basePriority);
}

function customTypeAutocompleteOptions(token, options = [], seen = new Set(), basePriority = 20) {
  customTypes().forEach((typeInfo, typeIndex) => {
    customTypeIdentifiers(typeInfo).forEach((identifier, identifierIndex) => (
      addUniqueAutocompleteOption(options, seen, identifier, basePriority + typeIndex + identifierIndex)
    ));
  });
  return sortAutocompleteOptions(options, token);
}

function customTypeValueAutocompleteOptions(typeInfo, token, options = [], seen = new Set(), basePriority = 20) {
  (typeInfo?.values || typeInfo?.labels || []).forEach((value, index) => {
    addUniqueAutocompleteOption(options, seen, `'${value}'`, basePriority + index);
  });
  return sortAutocompleteOptions(options, token);
}

function alterTableContext(compactStatement) {
  const match = compactStatement.match(new RegExp(`^\\s*alter\\s+table\\s+(${sqlIdentifierPart})(?:\\s|$)`, "i"));
  if (!match) return null;
  const table = tableForIdentifier(match[1]);
  return table ? { table, alias: tableName(table) } : null;
}

function alterTypeContext(compactStatement) {
  const match = compactStatement.match(new RegExp(`^\\s*alter\\s+type\\s+(${sqlIdentifierPart})(?:\\s|$)`, "i"));
  if (!match) return null;
  const typeInfo = customTypeForIdentifier(match[1]);
  return typeInfo || null;
}

function exactTableContextOptions(compactStatement) {
  const contexts = [
    { prefix: "^\\s*update", keywords: ["SET"] },
    { prefix: "^\\s*delete\\s+from", keywords: ["WHERE", "RETURNING"] },
    { prefix: "^\\s*insert\\s+into", keywords: ["(", "VALUES", "SELECT"] },
    { prefix: "^\\s*alter\\s+table", keywords: sqlAlterTableActions },
    { prefix: "\\bjoin", keywords: sqlAfterJoinTableKeywords },
    { prefix: "\\bfrom", keywords: sqlAfterTableKeywords }
  ];
  for (const context of contexts) {
    const match = trailingIdentifierMatch(compactStatement, context.prefix);
    if (match && tableForIdentifier(match[1])) {
      return appendKeywordAutocompleteOptions(context.keywords);
    }
  }
  return null;
}

function tableContextKeywordOptions(compactStatement, token) {
  const contexts = [
    { prefix: "^\\s*update", keywords: ["SET"] },
    { prefix: "^\\s*delete\\s+from", keywords: ["WHERE", "RETURNING"] },
    { prefix: "^\\s*insert\\s+into", keywords: ["(", "VALUES", "SELECT"] },
    { prefix: "^\\s*alter\\s+table", keywords: sqlAlterTableActions },
    { prefix: "\\bjoin", keywords: sqlAfterJoinTableKeywords },
    { prefix: "\\bfrom", keywords: sqlAfterTableKeywords }
  ];
  for (const context of contexts) {
    const match = trailingIdentifierMatch(compactStatement, context.prefix);
    if (match && tableForIdentifier(match[1])) {
      return keywordAutocompleteOptions(context.keywords, token);
    }
  }
  return null;
}

function exactCustomTypeContextOptions(compactStatement) {
  const match = trailingIdentifierMatch(compactStatement, "^\\s*alter\\s+type");
  if (match && customTypeForIdentifier(match[1])) {
    return appendKeywordAutocompleteOptions(sqlAlterTypeActions);
  }
  return null;
}

function customTypeContextKeywordOptions(compactStatement, token) {
  const match = trailingIdentifierMatch(compactStatement, "^\\s*alter\\s+type");
  if (match && customTypeForIdentifier(match[1])) {
    return keywordAutocompleteOptions(sqlAlterTypeActions, token);
  }
  return null;
}

function defaultSqlAutocompleteOptions(token) {
  const options = [];
  const seen = new Set();
  [...sqlStatementKeywords, ...sqlJoinKeywords, ...sqlAutocompleteKeywords].forEach((keyword, index) => addUniqueAutocompleteOption(options, seen, keyword, index));
  tableAutocompleteOptions(token).forEach((option, index) => (
    addUniqueAutocompleteOption(options, seen, option.label, 40 + index)
  ));
  columnAutocompleteOptions("", token, options, seen, 80);
  customTypes().forEach((type, index) => {
    addUniqueAutocompleteOption(options, seen, type.name, 160 + index);
    addUniqueAutocompleteOption(options, seen, `${type.schema}.${type.name}`, 161 + index);
    (type.values || type.labels || []).forEach((value, valueIndex) => (
      addUniqueAutocompleteOption(options, seen, `'${value}'`, 180 + valueIndex)
    ));
  });
  return sortAutocompleteOptions(options, token);
}

function sqlAutocompleteOptions(statementBeforeCursor, token) {
  const prefix = statementBeforeCursor.slice(0, statementBeforeCursor.length - token.length);
  const compactPrefix = prefix.replace(/\s+/g, " ");
  const compactStatement = statementBeforeCursor.replace(/\s+/g, " ").trim();
  const alterTable = alterTableContext(compactStatement);
  const alterType = alterTypeContext(compactStatement);

  if (/^\s*$/.test(compactPrefix)) {
    return keywordAutocompleteOptions(sqlStatementKeywords, token);
  }

  if (/\bis\s+$/i.test(compactPrefix)) {
    return sortAutocompleteOptions([
      { label: "NULL", priority: 0 },
      { label: "NOT NULL", priority: 1 }
    ], token);
  }

  const exactCustomTypeOptions = exactCustomTypeContextOptions(compactStatement);
  if (exactCustomTypeOptions) return exactCustomTypeOptions;

  const exactTableOptions = exactTableContextOptions(compactStatement);
  if (exactTableOptions) return exactTableOptions;

  const preTokenCustomTypeOptions = customTypeContextKeywordOptions(compactPrefix.trim(), token);
  if (preTokenCustomTypeOptions) return preTokenCustomTypeOptions;

  const preTokenTableOptions = tableContextKeywordOptions(compactPrefix.trim(), token);
  if (preTokenTableOptions) return preTokenTableOptions;

  if (/\border\s+$/i.test(compactPrefix) || /\bgroup\s+$/i.test(compactPrefix)) {
    return keywordAutocompleteOptions(["BY"], token);
  }

  if (/\bdelete\s+$/i.test(compactPrefix)) {
    return keywordAutocompleteOptions(["FROM"], token);
  }

  if (/\binsert\s+$/i.test(compactPrefix)) {
    return keywordAutocompleteOptions(["INTO"], token);
  }

  if (/\balter\s+$/i.test(compactPrefix)) {
    return keywordAutocompleteOptions(sqlAlterObjectKeywords, token);
  }

  if (/\bcreate\s+$/i.test(compactPrefix) || /\bdrop\s+$/i.test(compactPrefix)) {
    return keywordAutocompleteOptions(["TABLE", "TYPE", "INDEX", "VIEW"], token);
  }

  if (/\balter\s+type\s+$/i.test(compactPrefix)) {
    return customTypeAutocompleteOptions(token);
  }

  if (alterType && /\balter\s+type\s+.+\s+add\s+$/i.test(compactPrefix)) {
    return keywordAutocompleteOptions(["VALUE"], token);
  }

  if (alterType && /\balter\s+type\s+.+\s+rename\s+$/i.test(compactPrefix)) {
    return keywordAutocompleteOptions(["VALUE", "TO"], token);
  }

  if (alterType && /\balter\s+type\s+.+\s+rename\s+value\s+$/i.test(compactPrefix)) {
    return customTypeValueAutocompleteOptions(alterType, token);
  }

  if (alterTable && /\balter\s+table\s+.+\s+add\s+$/i.test(compactPrefix)) {
    return keywordAutocompleteOptions(["COLUMN", "CONSTRAINT"], token);
  }

  if (alterTable && /\balter\s+table\s+.+\s+drop\s+$/i.test(compactPrefix)) {
    return keywordAutocompleteOptions(["COLUMN", "CONSTRAINT"], token);
  }

  if (alterTable && /\balter\s+table\s+.+\s+(?:drop|alter|rename)\s+column\s+$/i.test(compactPrefix)) {
    return columnAutocompleteOptionsForSources([alterTable], token);
  }

  if (alterTable && /\balter\s+table\s+.+\s+add\s+column\s+[A-Za-z_][A-Za-z0-9_]*\s+$/i.test(compactPrefix)) {
    const options = [];
    const seen = new Set();
    sqlColumnTypeKeywords.forEach((keyword, index) => addUniqueAutocompleteOption(options, seen, keyword, index));
    return customTypeAutocompleteOptions(token, options, seen, 40);
  }

  if (/\bjoin\s+$/i.test(compactPrefix)) {
    const joinedTableKeys = new Set(referencedTables(statementBeforeCursor).map(({ table }) => autocompleteTableKey(table)));
    return tableAutocompleteOptions(token, joinedTableKeys);
  }

  if (/\b(?:from|update|into|table)\s+$/i.test(compactPrefix)) {
    return tableAutocompleteOptions(token);
  }

  if (/\b(?:order|group)\s+by\s+$/i.test(compactPrefix)) {
    return columnAutocompleteOptions(statementBeforeCursor, token);
  }

  if (/\b(?:where|on|and|or|having|set|returning)\s+$/i.test(compactPrefix)) {
    if (/\breturning\s+$/i.test(compactPrefix)) {
      const options = [{ label: "*", priority: 0 }];
      return columnAutocompleteOptions(statementBeforeCursor, token, options, new Set(["replace:*"]), 5);
    }
    return columnAutocompleteOptions(statementBeforeCursor, token);
  }

  if (/\bset\s+[A-Za-z_][A-Za-z0-9_$.]*\s+$/i.test(compactPrefix)) {
    return keywordAutocompleteOptions(["="], token);
  }

  if (/\bset\s+.+\s*=\s+.+\s+$/i.test(compactPrefix)) {
    return keywordAutocompleteOptions(["WHERE", "RETURNING"], token);
  }

  if (/\b(?:where|on|and|or|having)\s+[A-Za-z_][A-Za-z0-9_$.]*\s+$/i.test(compactPrefix)) {
    return sortAutocompleteOptions(sqlWordOperators.map((operator, index) => ({ label: operator, priority: index })), token);
  }

  if (/\border\s+by\s+[A-Za-z_][A-Za-z0-9_$.]*\s+$/i.test(compactPrefix)) {
    return keywordAutocompleteOptions(["DESC", "ASC"], token);
  }

  if (/\b(?:where|on|and|or|having)\s+.+\s+(?:=|<>|<|>|<=|>=|like|ilike|in|not in|between|not between)\s+.+\s+$/i.test(compactPrefix)) {
    return keywordAutocompleteOptions(["AND", "OR", "ORDER BY", "GROUP BY", "LIMIT", "RETURNING"], token);
  }

  if (/\bselect\s+$/i.test(compactPrefix) || /,\s*$/i.test(compactPrefix)) {
    const options = [{ label: "*", priority: 0 }];
    return columnAutocompleteOptions(statementBeforeCursor, token, options, new Set(["replace:*"]), 5);
  }

  return token ? defaultSqlAutocompleteOptions(token) : [];
}

function sqlAutocompleteMatch(editor) {
  if (editor.selectionStart !== editor.selectionEnd) return false;
  const cursor = editor.selectionStart;
  const beforeCursor = editor.value.slice(0, cursor);
  if (hasSemicolonOnCurrentLine(beforeCursor) || isSqlLiteralAutocompleteBlocked(beforeCursor)) {
    return false;
  }
  const statementBeforeCursor = activeStatementBeforeCursor(editor);
  const { token, start } = sqlTokenAtEnd(statementBeforeCursor);
  const option = sqlAutocompleteOptions(statementBeforeCursor, token).find((item) => {
    if (item.mode === "append") return Boolean(item.suffix);
    if (!token) return true;
    return item.label.toLowerCase().startsWith(token.toLowerCase()) && item.label.toLowerCase() !== token.toLowerCase();
  });
  if (!option) return false;
  const absoluteStart = cursor - (statementBeforeCursor.length - start);
  const suffix = option.suffix || option.label.slice(token.length);
  return {
    option,
    token,
    cursor,
    start: option.mode === "append" ? cursor : absoluteStart,
    end: cursor,
    suffix
  };
}

function renderSqlAutocompleteGhost() {
  const editor = $("#sqlEditor");
  const ghost = $("#sqlAutocompleteGhost");
  if (!editor || !ghost) return;
  ghost.replaceChildren();
  ghost.scrollTop = editor.scrollTop;
  ghost.scrollLeft = editor.scrollLeft;
  if (document.activeElement !== editor) return;
  const match = sqlAutocompleteMatch(editor);
  if (!match?.suffix) return;

  const before = document.createElement("span");
  before.className = "sql-autocomplete-hidden";
  before.textContent = editor.value.slice(0, match.cursor);
  const suffix = document.createElement("span");
  suffix.className = "sql-autocomplete-suggestion";
  suffix.textContent = match.suffix;
  const after = document.createElement("span");
  after.className = "sql-autocomplete-hidden";
  after.textContent = editor.value.slice(match.cursor);
  ghost.append(before, suffix, after);
}

function completeSqlAtCursor(editor) {
  const match = sqlAutocompleteMatch(editor);
  if (!match) return false;
  const { option, start, end } = match;
  const inserted = option.mode === "append" ? option.suffix : option.label;
  editor.value = `${editor.value.slice(0, start)}${inserted}${editor.value.slice(end)}`;
  editor.selectionStart = editor.selectionEnd = start + inserted.length;
  saveActiveSqlTab();
  clearSqlGenerationReview({ silent: true });
  setReady(`Completed ${option.label}`);
  renderSqlAutocompleteGhost();
  return true;
}

function sqlMayChangeSchema(sql) {
  return /\b(?:alter|create|drop|comment|rename)\s+(?:table|type|index|view|materialized\s+view|schema|function|trigger|constraint|sequence)\b/i.test(sql || "")
    || /\balter\s+table\b/i.test(sql || "")
    || /\balter\s+type\b/i.test(sql || "");
}

function connectionStatusColor(connection) {
  return connection?.statusColor || tagColor(connection?.tag, connection?.tagColor);
}

function connectionReviewInfo(connection) {
  return {
    name: connection.name || connection.database,
    database: connection.database,
    tag: normalizeTag(connection.tag),
    color: connectionStatusColor(connection),
    policyLabel: normalizeSafeMode(connection.safeMode) === "silent" ? "" : safeModeLabels[normalizeSafeMode(connection.safeMode)]
  };
}

function reauthOptions(connection) {
  const secret = connection.password || connection.name || connection.database || "";
  return {
    verify: (value) => value === secret,
    verifyLabel: connection.password ? "Database password" : "Connection name",
    verifyHint: connection.password
      ? `Type the password for ${connection.user || "this user"}@${connection.host} to continue.`
      : `Type “${secret}” to continue.`
  };
}

/** Shows the review dialog the connection's safe mode asks for. Resolves false when the user cancels. */
async function guardStatements(connection, statements, options = {}) {
  const analyses = statements.map((statement) => (typeof statement === "string" ? analyzeStatement(statement) : statement));
  const decision = evaluateSafety(analyses, connection.safeMode, { warnUnbounded: state.settings.warnUnboundedWrites !== false });
  if (decision.level === "none" && !options.alwaysReview) return true;
  return reviewDialog({
    title: options.title || (decision.level === "confirm" ? "Confirm before running" : "Run these statements?"),
    subtitle: options.subtitle,
    connection: connectionReviewInfo(connection),
    statements: analyses,
    reasons: decision.reasons,
    level: decision.level,
    destructive: options.destructive,
    confirmLabel: options.confirmLabel || "Run",
    footnote: options.footnote,
    ...(decision.level === "confirm" ? reauthOptions(connection) : {})
  });
}

function variableSyntax() {
  return state.settings.variableSyntax || "colon";
}

/** Asks for :variables used in the given statements. Resolves {} when there are none, null when cancelled. */
async function resolveQueryVariables(texts) {
  const syntax = variableSyntax();
  if (syntax === "off") return {};
  const names = [...new Set(texts.flatMap((text) => findVariables(text, syntax)))];
  if (!names.length) return {};
  const previous = load(storageKeys.variables, {});
  const values = await variablesDialog({ names, previous, statementCount: texts.length });
  if (!values) return null;
  save(storageKeys.variables, { ...previous, ...values });
  return values;
}

function bindQueryVariables(text, values) {
  const syntax = variableSyntax();
  if (syntax === "off" || !Object.keys(values).length) return { sql: text, params: [] };
  return bindVariables(text, values, syntax);
}

/** Offset of `sql` in the editor, so error positions can point at the right character. */
function editorOffsetFor(sql) {
  const editor = $("#sqlEditor");
  const value = editor?.value || "";
  if (sql === value) return 0;
  if (editor.selectionStart !== editor.selectionEnd && value.slice(editor.selectionStart, editor.selectionEnd) === sql) return editor.selectionStart;
  const range = statementRangeAtCursor(value, editor.selectionStart);
  if (range?.text === sql) return range.textStart;
  const index = value.indexOf(sql);
  return index >= 0 ? index : null;
}

function lineAndColumn(text, offset) {
  const before = text.slice(0, offset);
  const line = before.split("\n").length;
  return { line, column: offset - before.lastIndexOf("\n") };
}

function describeRunOutcome(data) {
  const parts = [`${data.executed} of ${data.total} statement${data.total === 1 ? "" : "s"} ran`];
  if (data.failed) parts.push(`${data.failed} failed`);
  if (data.skipped) parts.push(`${data.skipped} skipped`);
  if (data.cancelled) parts.push("cancelled");
  return parts.join(" · ");
}

function renderTransactionPill() {
  const pill = $("#transactionPill");
  if (!pill) return;
  const status = activeConnectionTab()?.transaction || "idle";
  pill.hidden = status === "idle" || !activeConnection();
  pill.classList.toggle("failed", status === "failed");
  $("#transactionPillLabel").textContent = status === "failed" ? "Transaction failed · roll back" : "Transaction open";
  $("#transactionCommitButton").hidden = status === "failed";
}

async function endTransaction(command) {
  const connection = activeConnection();
  const owner = activeConnectionTab();
  if (!connection || !owner) return;
  try {
    const response = await api("/api/query", { config: connectionConfig(connection), statements: [{ sql: command, params: [] }] });
    owner.transaction = response.data.transaction;
    if (response.data.errors?.length) throw new Error(response.data.errors[0].message);
    showToast(command === "COMMIT" ? "Transaction committed." : "Transaction rolled back.");
  } catch (error) {
    showToast(error.message, "error");
  } finally {
    renderTransactionPill();
  }
}

async function runSql(sql, options = {}) {
  const connection = activeConnection();
  const sqlTab = activeSqlTab();
  const owner = activeConnectionTab();
  if (!connection) { showToast("Connect first.", "error"); return null; }
  if (!sql.trim()) { showToast("SQL is empty.", "error"); return null; }
  if (sqlTab.running || state.mutationBusy) return null;
  const ranges = statementRanges(sql).filter((range) => range.hasCode);
  if (!ranges.length) { showToast("Nothing to run: the selection only has comments.", "error"); return null; }
  const base = options.base === undefined ? editorOffsetFor(sql) : options.base;
  saveActiveSqlTab();
  const values = await resolveQueryVariables(ranges.map((range) => range.text));
  if (!values) { setReady("Run cancelled"); return null; }
  let statements;
  try {
    statements = ranges.map((range) => bindQueryVariables(range.text, values));
  } catch (error) {
    showToast(error.message, "error");
    return null;
  }
  const allowed = await guardStatements(connection, ranges.map((range) => analyzeStatement(range.text, range.textStart)));
  if (!allowed) { setReady("Run cancelled"); return null; }
  if (sqlTab.running || state.mutationBusy) return null;
  sqlTab.running = true;
  sqlTab.queryId = uid();
  const database = connection.database;
  const current = () => activeConnectionTab() === owner && activeSqlTab() === sqlTab && connection.database === database;
  showSqlMode();
  updateQueryControls();
  setBusy(ranges.length > 1 ? `Running ${ranges.length} statements…` : "Running SQL…");
  let errorSelection = null;
  try {
    const response = await api("/api/query", {
      config: connectionConfig(connection),
      statements,
      queryId: sqlTab.queryId,
      continueOnError: Boolean(state.settings.continueOnError)
    });
    const data = response.data;
    if (owner) owner.transaction = data.transaction;
    const label = (index) => ranges.length > 1 ? `Statement ${index + 1}` : "";
    sqlTab.resultSets = (data.results || []).map((result) => ({ ...result, statementLabel: label(result.statementIndex) }));
    sqlTab.activeResultIndex = 0;
    sqlTab.resultSearch = "";
    sqlTab.runOutcome = ranges.length > 1 || data.errors.length || data.cancelled ? { summary: describeRunOutcome(data), failed: data.failed, cancelled: data.cancelled } : null;
    const rowCount = sqlTab.resultSets.reduce((sum, result) => sum + (result.rowCount ?? result.rows?.length ?? 0), 0);
    for (const notice of data.notices || []) {
      appendQueryMessage({ status: "notice", source: `${notice.severity}${label(notice.statementIndex) ? ` · ${label(notice.statementIndex)}` : ""}`, sql: notice.message }, { owner, targetSqlTab: sqlTab });
    }
    for (const error of data.errors || []) {
      const range = ranges[error.statementIndex];
      let where = "";
      if (range && base !== null) {
        const bound = statements[error.statementIndex];
        const offset = base + range.textStart + (error.position && !bound.params.length ? error.position - 1 : 0);
        const { line, column } = lineAndColumn($("#sqlEditor").value, offset);
        where = ` · line ${line}, column ${column}`;
        if (!errorSelection) {
          const word = error.position && !bound.params.length ? (range.text.slice(error.position - 1).match(/^[\p{L}\p{N}_$."]+/u)?.[0]?.length || 1) : range.text.length;
          errorSelection = { start: offset, end: offset + word, direction: "none" };
        }
      }
      const detail = [error.message, error.detail && `Detail: ${error.detail}`, error.hint && `Hint: ${error.hint}`].filter(Boolean).join("\n");
      appendQueryMessage({ status: "error", source: `${label(error.statementIndex) || "SQL"}${where}`, sql: range?.text || sql, error: detail }, { owner, targetSqlTab: sqlTab });
    }
    if (!data.errors.length) appendQueryMessage({ status: "ok", source: "SQL", sql, elapsedMs: data.elapsedMs, rowCount }, { owner, targetSqlTab: sqlTab });
    sqlTab.resultView = data.errors.length && !sqlTab.resultSets.some((result) => result.fields?.length) ? "message" : "data";
    pushHistory(sql, { status: data.errors.length ? "error" : "ok", elapsedMs: data.elapsedMs, rowCount, error: data.errors[0]?.message || "" });
    if (current()) {
      state.selectedResultRows = new Set(); state.gridRange.result = null;
      state.resultSelectionAnchorIndex = null;
      syncActiveSqlResultState(sqlTab);
      renderResults();
      if (data.executed && sqlMayChangeSchema(sql) && !hasStructureChanges()) { await refreshSchema(); if (current()) renderStructure(state.currentTableInfo); }
      if (data.errors.length) {
        const first = data.errors[0];
        setReady(data.cancelled ? "Query cancelled" : `${describeRunOutcome(data)}`);
        showToast(data.cancelled ? "Query cancelled." : `${label(first.statementIndex) ? `${label(first.statementIndex)}: ` : ""}${first.message}`, data.cancelled ? "ok" : "error", { log: false });
      } else {
        setReady(`Done in ${formatDuration(data.elapsedMs)}${ranges.length > 1 ? ` · ${ranges.length} statements` : ""}`);
      }
    }
  } catch (error) {
    sqlTab.resultView = "message";
    sqlTab.runOutcome = null;
    if (owner && error.stage !== "auth") owner.transaction = owner.transaction || "idle";
    appendQueryMessage({ status: "error", source: "SQL", sql, error: error.message }, { owner, targetSqlTab: sqlTab });
    pushHistory(sql, { status: "error", error: error.message });
    if (current()) { renderResults(); setReady("Query stopped or failed"); showToast(error.message, "error", { log: false }); }
  } finally {
    sqlTab.running = false;
    sqlTab.queryId = null;
    if (current()) updateQueryControls();
    renderSqlTabs();
    renderTransactionPill();
  }
  return { errorSelection };
}

function mapSqlOutsideLiterals(sql, transform) {
  let output = "";
  let buffer = "";
  let i = 0;
  const flush = () => {
    if (!buffer) return;
    output += transform(buffer);
    buffer = "";
  };

  while (i < sql.length) {
    const char = sql[i];
    const next = sql[i + 1];

    if (char === "-" && next === "-") {
      flush();
      let stop = i + 2;
      while (stop < sql.length && sql[stop] !== "\n" && sql[stop] !== "\r") stop++;
      output += sql.slice(i, stop);
      i = stop;
      continue;
    }
    if (char === "/" && next === "*") {
      flush();
      const end = sql.indexOf("*/", i + 2);
      const stop = end === -1 ? sql.length : end + 2;
      output += sql.slice(i, stop);
      i = stop;
      continue;
    }
    if (char === "'") {
      flush();
      const start = i;
      i += 1;
      while (i < sql.length) {
        if (sql[i] === "'" && sql[i + 1] === "'") {
          i += 2;
          continue;
        }
        if (sql[i] === "'") {
          i += 1;
          break;
        }
        i += 1;
      }
      output += sql.slice(start, i);
      continue;
    }
    if (char === '"') {
      flush();
      const start = i;
      i += 1;
      while (i < sql.length) {
        if (sql[i] === '"' && sql[i + 1] === '"') {
          i += 2;
          continue;
        }
        if (sql[i] === '"') {
          i += 1;
          break;
        }
        i += 1;
      }
      output += sql.slice(start, i);
      continue;
    }
    if (char === "$") {
      const match = sql.slice(i).match(/^\$[A-Za-z_][A-Za-z0-9_]*\$|^\$\$/);
      if (match) {
        flush();
        const tag = match[0];
        const end = sql.indexOf(tag, i + tag.length);
        const stop = end === -1 ? sql.length : end + tag.length;
        output += sql.slice(i, stop);
        i = stop;
        continue;
      }
    }

    buffer += char;
    i += 1;
  }

  flush();
  return output;
}

function normalizeSqlOutsideLiterals(sql) {
  return mapSqlOutsideLiterals(sql, (part) => part.replace(/\s+/g, " "));
}

function formatAlterTableStatement(statement) {
  const match = statement.match(/^ALTER\s+TABLE\s+(.+?)\s+ALTER\s+COLUMN\s+(.+?)\s+TYPE\s+(.+?)\s+USING\s+(.+)$/i);
  if (!match) return null;
  return [
    `ALTER TABLE ${match[1].trim()}`,
    `  ALTER COLUMN ${match[2].trim()} TYPE ${match[3].trim()}`,
    `  USING ${match[4].trim()}`
  ].join("\n");
}

function formatSqlStatement(statement) {
  const normalized = normalizeSqlOutsideLiterals(statement).trim();
  const alterTable = formatAlterTableStatement(normalized);
  if (alterTable) return `${alterTable};`;

  let formatted = normalized;
  formatted = mapSqlOutsideLiterals(formatted, (part) => part
    .replace(/\b(SELECT|WITH|INSERT\s+INTO|UPDATE|DELETE\s+FROM|VALUES|SET|FROM|WHERE|GROUP\s+BY|ORDER\s+BY|HAVING|LIMIT|OFFSET|RETURNING|LEFT\s+JOIN|RIGHT\s+JOIN|INNER\s+JOIN|FULL\s+JOIN|JOIN|ON|UNION|ALTER\s+TABLE|ALTER\s+TYPE|CREATE\s+TABLE|CREATE\s+TYPE|CREATE\s+UNIQUE\s+INDEX|CREATE\s+INDEX|DROP\s+TABLE|DROP\s+TYPE|DROP\s+INDEX)\b/gi, (match) => `\n${match.replace(/\s+/g, " ").toUpperCase()}`)
    .replace(/\b(AND|OR)\b/gi, (match) => `\n  ${match.toUpperCase()}`)
    .replace(/\s*,\s*/g, ",\n  "));
  formatted = formatted
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]+\n/g, "\n")
    .trim();
  return `${formatted};`;
}

function formatSql() {
  const editor = $("#sqlEditor");
  const formatted = splitSqlStatements(editor.value)
    .map(formatSqlStatement)
    .join("\n\n");
  editor.value = formatted;
  saveActiveSqlTab();
  clearSqlGenerationReview({ silent: true });
  showSqlMode();
}

function schemaSummary() {
  return state.schemas.map((schema) => {
    const tables = schema.tables.map((table) => {
      const columns = table.columns.map((column) => {
        const pk = table.primaryKey.includes(column.name) ? " pk" : "";
        return `${column.name} ${column.type}${pk}`;
      }).join(", ");
      return `${schema.name}.${table.name}(${columns})`;
    });
    return tables.join("\n");
  }).join("\n");
}

function schemaCatalogForAi() {
  const tableCatalog = state.catalog?.tables || {};
  const customTypeValues = new Map((state.catalog?.customTypes || []).map((type) => [
    `${type.schema}.${type.name}`,
    type.values || type.labels || []
  ]));
  const tables = Object.values(tableCatalog).map((table) => ({
    schema: table.schema,
    table: table.table,
    kind: table.kind,
    estimatedRows: table.estimated_rows,
    tableSize: table.table_size,
    totalSize: table.total_size,
    comment: table.comment || null,
    ddl: table.ddl || "",
    primaryKey: table.primaryKey || [],
    columns: (table.columns || []).map((column) => ({
      name: column.name,
      type: column.type,
      nullable: Boolean(column.nullable),
      default: column.default_value || null,
      position: column.position,
      isEnum: Boolean(column.is_enum),
      typeSchema: column.type_schema || null,
      typeName: column.type_name || null,
      customTypeValues: customTypeValues.get(`${column.type_schema}.${column.type_name}`) || []
    })),
    foreignKeys: (table.constraints || [])
      .filter((constraint) => constraint.type === "FOREIGN KEY")
      .map((constraint) => ({
        name: constraint.name,
        columns: constraint.columns || [],
        references: {
          schema: constraint.foreign_schema,
          table: constraint.foreign_table,
          columns: constraint.foreign_columns || []
        },
        definition: constraint.definition
      })),
    constraints: (table.constraints || []).map((constraint) => ({
      name: constraint.name,
      type: constraint.type,
      definition: constraint.definition
    })),
    indexes: (table.indexes || []).map((index) => ({
      name: index.name,
      definition: index.definition
    }))
  }));

  return {
    hash: state.catalog?.hash || "",
    activeTable: state.currentTable
      ? { schema: state.currentTable.schema, table: state.currentTable.table }
      : null,
    tables,
    customTypes: (state.catalog?.customTypes || []).map((type) => ({
      schema: type.schema,
      name: type.name,
      values: type.values || type.labels || []
    }))
  };
}

function selectedEditorLineRange() {
  const editor = $("#sqlEditor");
  const textValue = editor.value;
  if (editor.selectionStart === editor.selectionEnd) {
    return { start: 0, end: textValue.length, text: textValue, selected: false };
  }
  const selectionStart = Math.min(editor.selectionStart, editor.selectionEnd);
  const selectionEnd = Math.max(editor.selectionStart, editor.selectionEnd);
  const lastSelectedIndex = Math.max(selectionStart, selectionEnd - 1);
  const start = textValue.lastIndexOf("\n", selectionStart - 1) + 1;
  const nextNewline = textValue.indexOf("\n", lastSelectedIndex);
  const end = nextNewline === -1 ? textValue.length : nextNewline;
  return { start, end, text: textValue.slice(start, end), selected: true };
}

function activeSqlGenerationReview() {
  return activeSqlTab()?.generationReview || null;
}

function appendDiffLine(container, className, textValue) {
  const line = document.createElement("div");
  line.className = className;
  line.textContent = textValue;
  container.append(line);
}

function sqlSuggestionsFromResponse(data) {
  const suggestions = Array.isArray(data?.suggestions) ? data.suggestions : [];
  const normalized = suggestions
    .map((item, index) => ({
      id: item.id || uid(),
      title: item.title || `Option ${index + 1}`,
      sql: String(item.sql || "").trim()
    }))
    .filter((item) => item.sql);
  const fallback = String(data?.sql || "").trim();
  if (normalized.length === 0 && fallback) {
    normalized.push({ id: uid(), title: "Option 1", sql: fallback });
  }
  return normalized;
}

function selectedSqlSuggestion(review = activeSqlGenerationReview()) {
  if (!review) return null;
  const suggestions = review.suggestions?.length
    ? review.suggestions
    : [{ id: "legacy", title: "Option 1", sql: review.generatedSql || "" }];
  return suggestions[review.selectedIndex || 0] || suggestions[0] || null;
}

function renderSqlOptionDiff(container, originalText, generatedSql) {
  appendDiffLine(container, "diff-header", "--- Existing");
  for (const line of (originalText || "").split("\n")) appendDiffLine(container, "diff-line remove", `- ${line}`);
  appendDiffLine(container, "diff-header", "+++ Generated");
  for (const line of (generatedSql || "").split("\n")) appendDiffLine(container, "diff-line add", `+ ${line}`);
}

function renderSqlGenerationReview() {
  const panel = $("#sqlGenerationReview");
  if (!panel) return;
  const review = activeSqlGenerationReview();
  panel.hidden = !review;
  if (!review) return;

  const originalLines = (review.originalText || "").split("\n");
  const suggestions = review.suggestions?.length ? review.suggestions : [{ title: "Option 1", sql: review.generatedSql || "" }];
  $("#sqlGenerationSubtitle").textContent = `${review.selected ? "Selected lines" : "Entire editor"} - ${suggestions.length} candidate${suggestions.length === 1 ? "" : "s"} from ${originalLines.length} source line${originalLines.length === 1 ? "" : "s"}`;

  const diff = $("#sqlGenerationDiff");
  diff.innerHTML = "";
  suggestions.forEach((suggestion, index) => {
    const card = document.createElement("button");
    card.type = "button";
    card.className = `sql-option-card ${index === (review.selectedIndex || 0) ? "active" : ""}`;
    card.addEventListener("click", () => selectSqlSuggestion(index));
    const label = document.createElement("div");
    label.className = "sql-option-label";
    label.textContent = `${suggestion.title || `Option ${index + 1}`}${index === (review.selectedIndex || 0) ? " - selected" : ""}`;
    const optionDiff = document.createElement("div");
    optionDiff.className = "sql-option-diff";
    renderSqlOptionDiff(optionDiff, review.originalText, suggestion.sql);
    card.append(label, optionDiff);
    diff.append(card);
  });
}

function selectSqlSuggestion(index) {
  const review = activeSqlGenerationReview();
  if (!review?.suggestions?.[index]) return;
  review.selectedIndex = index;
  renderSqlGenerationReview();
}

function clearSqlGenerationReview(options = {}) {
  const tab = activeSqlTab();
  if (!tab?.generationReview) return;
  tab.generationReview = null;
  renderSqlGenerationReview();
  if (!options.silent) setReady("SQL suggestion dismissed");
}

function replaceEditorRange(textValue, range, sql) {
  const prefix = textValue.slice(0, range.start);
  const suffix = textValue.slice(range.end);
  const needsLeadingNewline = prefix && !prefix.endsWith("\n") ? "\n" : "";
  const needsTrailingNewline = suffix && !suffix.startsWith("\n") ? "\n" : "";
  const insertedStart = prefix.length + needsLeadingNewline.length;
  return {
    value: `${prefix}${needsLeadingNewline}${sql}${needsTrailingNewline}${suffix}`,
    insertedStart
  };
}

async function requestSqlGeneration({ range, prompt, sourceValue, previousSuggestions = [], regenerate = false, button = null }) {
  const connection = activeConnection();
  const apiKey = state.settings.openAiKey || $("#openAiKey").value;
  if (!apiKey) {
    setView("settings");
    showToast("Add your OpenAI API key in Settings first.", "error");
    return null;
  }
  if (!prompt) {
    showToast("Write or select text to generate SQL.", "error");
    return null;
  }

  const origin = activeSqlTab();
  if (origin?.generating) return;
  const owner = activeConnectionTab();
  origin.generating = true;
  return withButtonLoading(button, async () => {
    setBusy("Generating SQL");
    try {
      const response = await api("/api/ai/sql", {
        apiKey,
        model: state.settings.openAiModel || "gpt-5.4-mini",
        systemPrompt: sqlGenerationSystemPrompt(),
        prompt,
        dialect: engineOf(connection?.type).label,
        schemaSummary: aiSendSchemaInfo() ? schemaSummary() : "",
        schemaCatalog: aiSendSchemaInfo() ? schemaCatalogForAi() : null,
        currentSql: sourceValue,
        previousSuggestions,
        regenerate,
        sendSchemaInfo: aiSendSchemaInfo(),
        readOnlyOnly: aiReadOnlyOnly()
      });
      const suggestions = sqlSuggestionsFromResponse(response.data);
      const sql = suggestions[0]?.sql || "";
      if (!sql) throw new Error("OpenAI returned an empty SQL suggestion.");
      const tab = origin;
      if (tab) {
        tab.generationReview = {
          id: uid(),
          sourceValue,
          range,
          selected: range.selected,
          prompt,
          originalText: range.text,
          generatedSql: sql,
          suggestions,
          selectedIndex: 0,
          createdAt: new Date().toISOString()
        };
      }
      if (activeSqlTab() !== origin || activeConnectionTab() !== owner) return tab?.generationReview;
      renderSqlGenerationReview();
      showSqlMode();
      setReady("Review SQL suggestion");
      showToast("Review generated SQL, then accept it.");
      return tab?.generationReview || null;
    } catch (error) {
      setReady("SQL generation failed");
      showToast(error.message, "error");
      return null;
    } finally { origin.generating = false; }
  });
}

async function generateSqlFromEditor(button = null) {
  const editor = $("#sqlEditor");
  const range = selectedEditorLineRange();
  await requestSqlGeneration({
    range,
    prompt: range.text.trim(),
    sourceValue: editor.value,
    button
  });
}

async function regenerateSqlSuggestion(button = null) {
  const review = activeSqlGenerationReview();
  if (!review) return;
  await requestSqlGeneration({
    range: review.range,
    prompt: review.prompt,
    sourceValue: review.sourceValue,
    previousSuggestions: review.suggestions || (review.generatedSql ? [{ sql: review.generatedSql }] : []),
    regenerate: true,
    button
  });
}

function acceptSqlSuggestion() {
  const review = activeSqlGenerationReview();
  const editor = $("#sqlEditor");
  if (!review || !editor) return;

  const currentValue = editor.value;
  const currentRangeText = currentValue.slice(review.range.start, review.range.end);
  if (currentValue !== review.sourceValue && currentRangeText !== review.originalText) {
    showToast("Editor changed after generation. Regenerate before accepting.", "error");
    return;
  }

  const suggestion = selectedSqlSuggestion(review);
  if (!suggestion?.sql) return;
  const next = replaceEditorRange(currentValue, review.range, suggestion.sql);
  editor.value = next.value;
  editor.focus();
  editor.selectionStart = next.insertedStart;
  editor.selectionEnd = next.insertedStart + suggestion.sql.length;
  saveActiveSqlTab();
  clearSqlGenerationReview({ silent: true });
  showSqlMode();
  setReady("SQL accepted");
  showToast("SQL suggestion accepted.");
}

/** Builds the exact statements a save will run and shows them when safe mode, drops or the user ask for it. */
async function reviewPendingChanges(connection, config, table, rowChanges, objectDeletes, options = {}) {
  setBusy("Preparing changes…");
  try {
    const statements = [];
    if (rowChanges.length) {
      const { data } = await api("/api/commit-table-edits", { config, schema: table.schema, table: table.table, primaryKey: table.primaryKey, changes: rowChanges, dryRun: true });
      statements.push(...data.statements);
    }
    if (objectDeletes.length) {
      const { data } = await api("/api/commit-object-deletes", { config, changes: objectDeletes, dryRun: true });
      statements.push(...data.statements);
    }
    setReady("Review changes");
    return await guardStatements(connection, statements, {
      alwaysReview: options.alwaysReview || objectDeletes.length > 0,
      title: options.alwaysReview ? "Review pending changes" : "Save changes?",
      subtitle: `${statements.length} statement${statements.length === 1 ? "" : "s"} will run in one transaction.`,
      destructive: objectDeletes.length > 0 || rowChanges.some((change) => change.action?.startsWith("delete")),
      confirmLabel: "Save changes",
      footnote: "Literal values are shown inline for review; Quarry sends them as bound parameters."
    });
  } catch (error) {
    setReady("Save failed · Pending changes kept");
    showToast(error.message, "error");
    return false;
  }
}

async function commitEdits(changes = state.pendingEdits, objectChanges = state.pendingObjectDeletes, options = {}) {
  if (state.mutationBusy) return;
  const savingAll = changes === state.pendingEdits;
  document.activeElement?.blur();
  // Include the editor's final blur value when saving all changes.
  const rowChanges = savingAll ? [...state.pendingEdits] : [...(changes || [])];
  const objectDeletes = [...(objectChanges || [])];
  if (!rowChanges.length && !objectDeletes.length) return;
  const owner = activeConnectionTab();
  const tab = activeTableTab();
  const table = state.currentTable;
  const config = connectionConfig();
  if (rowChanges.length && !table) { showToast("Open a table before saving row edits.", "error"); return; }
  const connection = activeConnection();
  if (!(await reviewPendingChanges(connection, config, table, rowChanges, objectDeletes, { alwaysReview: Boolean(options.preview) }))) return;
  if (state.mutationBusy) return;
  state.mutationBusy = true;
  updateApplySelectedState(); updateQueryControls();
  $("#dataGrid").setAttribute("aria-busy", "true");
  const summaries = [];
  try {
    if (rowChanges.length) {
      const response = await api("/api/commit-table-edits", { config, schema: table.schema, table: table.table, primaryKey: table.primaryKey, changes: rowChanges });
      const applied = new Set(rowChanges);
      state.pendingEdits = state.pendingEdits.filter((change) => !applied.has(change));
      tab.pendingEdits = [...state.pendingEdits];
      const removedKeys = new Set(rowChanges.filter((change) => change.action?.startsWith("delete")).map((change) => change.rowKey));
      table.rows = table.rows.filter((row, index) => !removedKeys.has(dataRowKey(row, index, table)));
      for (const row of table.rows) {
        const rowKey = dataRowKey(row, table.rows.indexOf(row), table);
        const appliedToRow = rowChanges.filter((change) => change.rowKey === rowKey);
        if (!appliedToRow.length) continue;
        const snapshot = structuredClone(originalRows.get(row) || row);
        for (const change of appliedToRow) if (change.column) snapshot[change.column] = change.value;
        if (appliedToRow.some((change) => change.action === "insert")) { delete row.__pendingInsert; delete snapshot.__pendingInsert; }
        originalRows.set(row, snapshot);
      }
      summaries.push(`${response.data.updated} updated, ${response.data.inserted} inserted, ${response.data.deleted} deleted`);
    }
    if (objectDeletes.length) {
      const response = await api("/api/commit-object-deletes", { config, changes: objectDeletes });
      const keys = new Set(objectDeletes.map((change) => change.objectKey));
      state.pendingObjectDeletes = state.pendingObjectDeletes.filter((change) => !keys.has(change.objectKey));
      owner.pendingObjectDeletes = [...state.pendingObjectDeletes];
      state.tableTabs = state.tableTabs.filter((item) => !keys.has(item.id));
      owner.tableTabs = state.tableTabs;
      if (keys.has(state.activeTableTabId)) {
        state.activeTableTabId = null; state.currentTable = null; state.currentTableInfo = null; state.pendingEdits = [];
        renderDataGrid(null); renderStructure();
      }
      summaries.push(`${response.data.dropped} objects dropped`);
      await refreshSchema();
    }
    showToast(`Saved: ${summaries.join(" · ")}.`);
    setReady("Changes saved");
  } catch (error) {
    setReady("Save failed · Pending changes kept");
    showToast(`${summaries.length ? `Already saved: ${summaries.join(" · ")}. ` : ""}${error.message} Pending changes were kept.`, "error");
  } finally {
    state.mutationBusy = false;
    $("#dataGrid").setAttribute("aria-busy", "false");
    if (state.currentTable) renderDataGrid(state.currentTable, true);
    updateApplySelectedState(); updateQueryControls(); renderDataTabs(); saveActiveConnectionTabState();
  }
  if (summaries.length && !state.pendingEdits.length && state.currentTable === table && rowChanges.length) {
    await openTable(table.schema, table.table, table.offset, { force: true, skipHistory: true });
  }
}

function saveSettings(event) {
  event.preventDefault();
  state.settings = {
    ...state.settings,
    openAiKey: $("#openAiKey").value.trim(),
    openAiModel: $("#openAiModel").value.trim() || "gpt-5.4-mini",
    sqlGenerationSystemPrompt: $("#sqlGenerationSystemPrompt").value.trim() || defaultSqlGenerationSystemPrompt,
    aiSendSchemaInfo: $("#aiSendSchemaInfo").checked,
    aiReadOnlyOnly: $("#aiReadOnlyOnly").checked,
    rememberSecrets: $("#rememberSecrets").checked,
    warnUnboundedWrites: $("#warnUnboundedWrites").checked,
    continueOnError: $("#continueOnError").checked,
    variableSyntax: $("#variableSyntax").value,
    historyLimit: Math.min(Math.max(Number($("#historyLimit").value) || 500, 50), 5000)
  };
  if (state.history.length > historyLimit()) { state.history = state.history.slice(0, historyLimit()); save(storageKeys.history, state.history); renderHistory(); }
  saveSettingsState();
  saveConnections();
  renderSqlGenerationMenu();
  showToast("Settings saved.");
}

function hydrateSettings() {
  state.settings.tagColors = state.settings.tagColors || {};
  $("#openAiKey").value = state.settings.openAiKey || "";
  $("#openAiModel").value = state.settings.openAiModel || "gpt-5.4-mini";
  $("#sqlGenerationSystemPrompt").value = sqlGenerationSystemPrompt();
  $("#aiSendSchemaInfo").checked = aiSendSchemaInfo();
  $("#aiReadOnlyOnly").checked = aiReadOnlyOnly();
  $("#rememberSecrets").checked = state.settings.rememberSecrets !== false;
  $("#warnUnboundedWrites").checked = state.settings.warnUnboundedWrites !== false;
  $("#continueOnError").checked = Boolean(state.settings.continueOnError);
  $("#variableSyntax").value = state.settings.variableSyntax || "colon";
  $("#historyLimit").value = historyLimit();
  renderTagDatalist();
}

function bindEvents() {
  $$(".rail-button[data-view]").forEach((button) => {
    button.addEventListener("click", () => setView(button.dataset.view));
  });
  $("#newConnectionButton").addEventListener("click", () => openConnectionDialog());
  $("#exportConnectionsButton").addEventListener("click", exportAllConnections);
  $("#importConnectionsButton").addEventListener("click", () => $("#connectionsImportFile").click());
  $("#connectionsImportFile").addEventListener("change", importConnectionsFile);
  $("#connectionSearch").addEventListener("input", renderConnections);
  $("#connectionPasswordForm").addEventListener("submit", (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    if (!form.reportValidity()) return;
    const dialog = $("#connectionPasswordDialog");
    const input = $("#connectionPasswordInput");
    const value = input.value;
    const mode = dialog.dataset.passwordMode || "password";
    if (mode === "decrypt-import") {
      decryptQuarryPayload(encryptedConnectionImportPayload, value)
        .then((payload) => {
          encryptedConnectionImportPayload = null;
          dialog.dataset.submitted = "true";
          dialog.close();
          resolveConnectionPasswordDialog(payload);
        })
        .catch((error) => {
          input.classList.add("input-error");
          input.select();
          $("#connectionPasswordHint").textContent = error.message || "Could not decrypt .quarry file.";
        });
      return;
    }
    dialog.dataset.submitted = "true";
    const result = dialog.dataset.privateKeyOption === "true"
      ? { password: value, includePrivateKey: $("#connectionPrivateKeyExport").checked }
      : value;
    dialog.close();
    resolveConnectionPasswordDialog(result);
  });
  $("#connectionPasswordInput").addEventListener("input", () => {
    const dialog = $("#connectionPasswordDialog");
    $("#connectionPasswordInput").classList.remove("input-error");
    if (dialog.dataset.passwordMode === "decrypt-import") {
      $("#connectionPasswordHint").textContent = "This password is only used locally to decrypt the import file.";
    }
  });
  $("#connectionPasswordDialog").addEventListener("close", () => {
    const dialog = $("#connectionPasswordDialog");
    encryptedConnectionImportPayload = null;
    if (dialog.dataset.submitted !== "true") resolveConnectionPasswordDialog(null);
  });
  $("#objectSearch").addEventListener("input", renderSchema);
  $("#favoriteSearch").addEventListener("input", renderFavorites);
  $("#openDatabaseButton").addEventListener("click", openDatabaseDialog);
  $("#refreshSchemaButton").addEventListener("click", refreshSchema);
  $("#schemaSelect").addEventListener("change", (event) => {
    state.selectedSchema = event.target.value;
    state.selectedTableKey = null;
    saveActiveConnectionTabState();
    renderSchema();
  });
  $("#schemaCreateMenuButton").addEventListener("click", (event) => openSchemaCreateMenu(event.currentTarget));
  $("#schemaCreateMenu").addEventListener("click", (event) => {
    const action = event.target.closest("button")?.dataset.action;
    if (action) createObjectDraft(action);
  });
  $("#sqlModeButton").addEventListener("click", showSqlMode);
  $("#dataModeButton").addEventListener("click", showDataMode);
  $("#structureModeButton").addEventListener("click", showStructureMode);
  $("#addStructureIndexButton").addEventListener("click", () => addStructureDraft("index"));
  $("#addStructureColumnButton").addEventListener("click", () => addStructureDraft("column"));
  $("#structureTriggersButton").addEventListener("click", () => { if (state.currentTable) createSqlTab(`SELECT trigger_name, event_manipulation, action_timing, action_statement FROM information_schema.triggers WHERE event_object_schema = ${quoteLiteralJs(state.currentTable.schema)} AND event_object_table = ${quoteLiteralJs(state.currentTable.table)};`, "Table triggers"); });
  $("#structureBottomInfoButton").addEventListener("click", openTableInfo);
  preserveSqlEditorSelectionOnMouseDown($("#runCurrentButton"));
  preserveSqlEditorSelectionOnMouseDown($("#runAllButton"));
  $("#runAllButton").addEventListener("click", () => {
    saveActiveSqlTab();
    void runSqlPreservingEditorSelection($("#sqlEditor").value);
  });
  $("#runCurrentButton").addEventListener("click", () => void runSqlPreservingEditorSelection(selectedSqlStatement()));
  $("#formatButton").addEventListener("click", formatSql);
  $("#commitButton").addEventListener("click", () => commitEdits());
  $("#applySelectedButton").addEventListener("click", () => commitEdits());
  $("#closeRowInspectorButton").addEventListener("click", closeRowInspector);
  $("#refreshWorkspaceButton").addEventListener("click", () => workspaceMode() === "tool" ? refreshToolPanels() : refreshCurrentDataTable());
  bindFeatureEvents();
  $("#refreshDataButton").addEventListener("click", () => refreshCurrentDataTable());
  $("#prevPageButton").addEventListener("click", () => loadTablePage("prev"));
  $("#nextPageButton").addEventListener("click", () => loadTablePage("next"));
  $("#clearFiltersButton").addEventListener("click", () => void clearFilters());
  $("#filterBar").addEventListener("keydown", handleFilterBarKeydown);
  $("#applyFiltersButton").addEventListener("click", () => applyFilters("and"));
  $("#filterJoinMenuButton").addEventListener("click", openFilterJoinMenu);
  $("#filterJoinMenu").addEventListener("click", (event) => {
    const join = event.target.closest("button")?.dataset.filterJoin;
    if (join) applyFilters(join);
  });
  $("#tableInfoButton").addEventListener("click", openTableInfo);
  $("#structureInfoButton").addEventListener("click", openTableInfo);
  $("#saveStructureButton").addEventListener("click", saveStructureChanges);
  $("#exportDbButton").addEventListener("click", (event) => exportDatabase(event.currentTarget));
  $("#importButton").addEventListener("click", openImportDialog);
  $("#importForm").addEventListener("submit", runImport);
  $("#importFile").addEventListener("change", () => void previewImportFile());
  // Inside one transaction the first error aborts everything, so "skip and continue" only applies without it.
  const syncImportErrorMode = () => {
    const atomic = $("#importAtomic").checked && !$("#importAtomic").disabled;
    const skip = document.querySelector('input[name="importErrorMode"][value="continue"]');
    skip.disabled = atomic;
    skip.closest("label").title = atomic ? "Turn off All or nothing to skip failing statements." : "";
    if (atomic) document.querySelector('input[name="importErrorMode"][value="stop"]').checked = true;
  };
  $("#importAtomic").addEventListener("change", syncImportErrorMode);
  $("#importType").addEventListener("change", () => void previewImportFile());
  $("#openImportInEditorButton").addEventListener("click", () => {
    const file = $("#importFile").files?.[0];
    if (!importState.content) return;
    createSqlTab(importState.content, file?.name.replace(/\.sql$/i, "") || "Import");
    $("#importDialog").close();
  });
  $("#cancelImportButton").addEventListener("click", async () => {
    importState.cancelled = true;
    $("#cancelImportButton").disabled = true;
    $("#importStatus").textContent = "Stopping after the current statement…";
    if (importState.queryId) await api("/api/cancel-query", { config: connectionConfig(), queryId: importState.queryId }).catch(() => {});
    $("#cancelImportButton").disabled = false;
  });
  $("#importDialog").addEventListener("cancel", (event) => { if (importState.running) event.preventDefault(); });
  $("#typeForm").addEventListener("submit", saveTypeChanges);
  $("#addEnumValueButton").addEventListener("click", () => appendEnumInput(""));
  $("#exportResultCsvButton").addEventListener("click", (event) => exportActiveResult("csv", event.currentTarget));
  $("#exportResultJsonButton").addEventListener("click", (event) => exportActiveResult("json", event.currentTarget));
  $("#copyTableDdlButton").addEventListener("click", copyTableDdl);
  $("#downloadTableDdlButton").addEventListener("click", (event) => downloadTableDdl(event.currentTarget));
  $("#favoriteSqlButton").addEventListener("click", () => {
    saveActiveSqlTab();
    toggleFavorite($("#sqlEditor").value, activeSqlTab()?.title || "SQL favorite", favoriteConnectionMeta());
    renderHistory();
  });
  $("#magicButton").addEventListener("click", (event) => generateSqlFromEditor(event.currentTarget));
  $("#magicButton").addEventListener("contextmenu", openSqlGenerationMenu);
  $("#acceptSqlButton").addEventListener("click", acceptSqlSuggestion);
  $("#regenerateSqlButton").addEventListener("click", (event) => regenerateSqlSuggestion(event.currentTarget));
  $("#dismissSqlGenerationButton").addEventListener("click", () => clearSqlGenerationReview());
  $("#toggleAiSchemaInfoButton").addEventListener("click", () => (
    setSqlGenerationPreference("aiSendSchemaInfo", !aiSendSchemaInfo())
  ));
  $("#toggleAiReadOnlyButton").addEventListener("click", () => (
    setSqlGenerationPreference("aiReadOnlyOnly", !aiReadOnlyOnly())
  ));
  $("#openSqlGenerationSettingsButton").addEventListener("click", openSqlGenerationSettings);
  $("#resetSqlPromptButton").addEventListener("click", () => {
    $("#sqlGenerationSystemPrompt").value = defaultSqlGenerationSystemPrompt;
    $("#sqlGenerationSystemPrompt").focus();
  });
  $("#settingsForm").addEventListener("submit", saveSettings);
  $("#databaseSearch").addEventListener("input", renderDatabaseList);
  $("#databaseForm").addEventListener("submit", (event) => {
    event.preventDefault();
    switchDatabase(state.databaseDialog.selected);
  });
  $("#newDatabaseButton").addEventListener("click", createDatabaseFromDialog);
  $("#deleteOptionsForm").addEventListener("submit", confirmDeleteOptions);
  $("#sqlTabMenu").addEventListener("click", (event) => {
    const action = event.target.closest("button")?.dataset.action;
    const tabId = state.openSqlTabMenuId;
    if (!action || !tabId) return;
    if (action === "rename") renameSqlTab(tabId);
    if (action === "favorite") favoriteSqlTab(tabId);
    closeSqlTabMenu();
  });
  $("#favoriteMenu").addEventListener("click", async (event) => {
    const action = event.target.closest("button")?.dataset.action;
    const favorite = state.favorites.find((item) => item.id === state.openFavoriteMenuId);
    if (!action || !favorite) return;
    if (action === "rename") renameFavorite(favorite.id);
    if (action === "details") {
      closeFavoriteMenu();
      const folders = [...new Set(state.favorites.map((item) => item.folder).filter(Boolean))].sort();
      const values = await formDialog({
        title: "Saved query details",
        subtitle: favorite.connectionName ? `${favorite.connectionName}${favorite.database ? ` · ${favorite.database}` : ""}` : "",
        icon: "star",
        fields: [
          { name: "title", label: "Name", value: favorite.title || "", required: true },
          { name: "folder", label: "Folder", value: favorite.folder || "", placeholder: "Reports", options: folders },
          { name: "keywords", label: "Keywords", value: favorite.keywords || "", placeholder: "billing, monthly", hint: "Searchable in Favorites and Go to anything (⌘P)." }
        ]
      });
      if (!values) return;
      state.favorites = state.favorites.map((item) => (item.id === favorite.id ? { ...item, ...values, updatedAt: Date.now() } : item));
      save(storageKeys.favorites, state.favorites);
      renderFavorites();
      return;
    }
    if (action === "copy") {
      await writeClipboard(favorite.sql);
      showToast("Copied favorite SQL.");
    }
    if (action === "remove") removeFavorite(favorite.id);
    closeFavoriteMenu();
  });
  $$(".dialog-close").forEach((button) => {
    button.addEventListener("click", () => button.closest("dialog")?.close());
  });
  $$("dialog").forEach((dialog) => {
    dialog.addEventListener("click", (event) => {
      const rect = dialog.getBoundingClientRect();
      if (event.target === dialog && (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom)) dialog.close();
    });
  });
  $("#clearHistoryButton").addEventListener("click", () => {
    if (state.history.length && !confirm("Clear all query history?")) return;
    state.history = [];
    save(storageKeys.history, state.history);
    renderHistory();
  });
  $("#clearFavoritesButton").addEventListener("click", () => {
    if (!state.favorites.length || !confirm("Clear all favorite queries?")) return;
    state.favorites = [];
    saveFavorites();
  });
  $("#connectionForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const connection = readConnectionForm();
    const engine = engineOf(connection.type);
    if (!connection.name || (!engine.file && (!connection.host || !connection.user)) || ((engine.file || engine.id === "postgres") && !connection.database)) {
      $("#connectionFormStatus").textContent = "Fill the required fields.";
      $("#connectionFormStatus").className = "status-error";
      return;
    }
    const existing = state.connections.find((item) => item.id === connection.id);
    if (existing && !(await allowSafeModeChange(existing, connection.safeMode))) return;
    if (!upsertConnection(connection)) return;
    $("#connectionDialog").close();
    if (event.submitter?.value === "connect") void connect(connection.id);
  });
  $("#connSafeMode").addEventListener("change", updateSafeModeHint);
  $("#connStatusColorSame").addEventListener("change", () => {
    $("#connStatusColor").disabled = $("#connStatusColorSame").checked;
    if ($("#connStatusColorSame").checked) $("#connStatusColor").value = $("#connTagColor").value;
  });
  $("#connTagColor").addEventListener("input", () => { if ($("#connStatusColorSame").checked) $("#connStatusColor").value = $("#connTagColor").value; });
  $("#connTag").addEventListener("input", () => {
    applyStoredTagColorToForm();
  });
  $("#connTag").addEventListener("change", () => {
    $("#connTag").value = normalizeTag($("#connTag").value);
    applyStoredTagColorToForm();
  });
  $("#testConnectionButton").addEventListener("click", () => void runConnectionDiagnostics());
  $("#connType").addEventListener("change", applyConnectionTypeFields);
  $("#chooseDatabaseFileButton").addEventListener("click", async () => {
    const engine = engineOf($("#connType").value);
    const filePath = await window.desktopApi?.chooseDatabaseFile?.(engine.fileExtensions);
    if (!filePath) return;
    $("#connDatabase").value = filePath;
    if (!$("#connName").value.trim()) $("#connName").value = filePath.split(/[\\/]/).pop();
  });
  $("#importUrlButton").addEventListener("click", importConnectionUrl);
  $("#chooseSshKeyButton").addEventListener("click", async () => {
    if (window.desktopApi?.chooseSshKey) {
      const filePath = await window.desktopApi.chooseSshKey();
      if (!filePath) return;
      $("#sshPrivateKeyPath").value = filePath;
      $("#sshPrivateKey").value = "";
      $("#connectionFormStatus").textContent = `Selected key path: ${filePath}`;
      $("#connectionFormStatus").className = "status-ok";
      return;
    }
    $("#sshPrivateKeyFile").click();
  });
  $("#sshPrivateKeyFile").addEventListener("change", async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    $("#sshPrivateKey").value = await file.text();
    $("#connectionFormStatus").textContent = `Loaded key file: ${file.name}`;
    $("#connectionFormStatus").className = "status-ok";
  });
  $("#sqlEditor").addEventListener("input", () => {
    saveActiveSqlTab();
    updateFavoriteSqlButton();
    clearSqlGenerationReview({ silent: true });
    renderSqlAutocompleteGhost();
  });
  $("#sqlEditor").addEventListener("keydown", (event) => {
    if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
      event.preventDefault();
      void runSqlPreservingEditorSelection(event.shiftKey ? $("#sqlEditor").value : selectedSqlStatement());
    }
    if (event.key === "Tab") {
      event.preventDefault();
      const editor = event.target;
      if (completeSqlAtCursor(editor)) return;
      const start = editor.selectionStart;
      const end = editor.selectionEnd;
      editor.value = `${editor.value.slice(0, start)}  ${editor.value.slice(end)}`;
      editor.selectionStart = editor.selectionEnd = start + 2;
      saveActiveSqlTab();
      clearSqlGenerationReview({ silent: true });
      renderSqlAutocompleteGhost();
    }
  });
  $("#sqlEditor").addEventListener("keyup", renderSqlAutocompleteGhost);
  $("#sqlEditor").addEventListener("click", renderSqlAutocompleteGhost);
  $("#sqlEditor").addEventListener("focus", renderSqlAutocompleteGhost);
  $("#sqlEditor").addEventListener("blur", renderSqlAutocompleteGhost);
  $("#sqlEditor").addEventListener("scroll", renderSqlAutocompleteGhost);
  document.addEventListener("keydown", handleWorkspaceKeydown);
  window.desktopApi?.onAppShortcut?.((shortcut) => handleWorkspaceKeydown({ ...shortcut, key: shortcut.key, metaKey: true, ctrlKey: false, defaultPrevented: false, preventDefault() {}, target: document.activeElement }));
  document.addEventListener("pointerdown", (event) => {
    if (!event.target.closest("#gridContextMenu")) closeGridContextMenu();
    if (!event.target.closest("#columnsPopover, #columnsButton")) toggleColumnsPopover(false);
    if (!event.target.closest("#filterJoinMenu") && !event.target.closest("#filterJoinMenuButton")) closeFilterJoinMenu();
    if (!event.target.closest("#sqlGenerationMenu") && !event.target.closest("#magicButton")) closeSqlGenerationMenu();
    if (!event.target.closest("#favoriteMenu") && !event.target.closest(".favorite-menu-button")) closeFavoriteMenu();
    if (!event.target.closest("#sqlTabMenu") && !event.target.closest(".sql-tab")) closeSqlTabMenu();
    if (!event.target.closest("#schemaCreateMenu") && !event.target.closest("#schemaCreateMenuButton")) closeSchemaCreateMenu();
    if (!state.openConnectionMenuId || event.target.closest(".connection-actions")) return;
    closeConnectionMenu();
  }, true);
  document.addEventListener("focusin", (event) => {
    if (!state.openConnectionMenuId || event.target.closest(".connection-actions")) return;
    closeConnectionMenu();
  });
  document.addEventListener("mouseup", () => {
    state.dragSelection = null;
  });
  bindResizers();
}

function bindResizers() {
  let resizing = null;
  $("#sidebarResizer").addEventListener("mousedown", () => {
    resizing = "sidebar";
    document.body.classList.add("resizing");
  });
  $("#inspectorResizer").addEventListener("mousedown", () => {
    resizing = "inspector";
    document.body.classList.add("resizing");
  });
  $("#workspaceResizer").addEventListener("mousedown", () => {
    resizing = "workspace";
    document.body.classList.add("resizing");
  });
  document.addEventListener("mousemove", (event) => {
    if (!resizing) return;
    if (resizing === "sidebar") {
      const width = Math.min(Math.max(event.clientX - $(".rail").getBoundingClientRect().right, 230), 520);
      document.documentElement.style.setProperty("--sidebar-width", `${width}px`);
    } else if (resizing === "inspector") {
      const appWidth = window.innerWidth;
      const width = Math.min(Math.max(appWidth - event.clientX, 240), 620);
      document.documentElement.style.setProperty("--inspector-width", `${width}px`);
    } else {
      const height = Math.min(Math.max(event.clientY - $(".toolbar").getBoundingClientRect().bottom, 180), window.innerHeight - 190);
      document.documentElement.style.setProperty("--workspace-top-height", `${height}px`);
    }
  });
  document.addEventListener("mouseup", () => {
    resizing = null;
    document.body.classList.remove("resizing");
  });
}

const originalRows = new WeakMap();
const rowKeys = new WeakMap();
function rememberOriginalRow(row) {
  if (row && !originalRows.has(row)) originalRows.set(row, structuredClone(row));
}

async function copyValue(value) {
  try { await writeClipboard(fullValue(value)); showToast("Value copied."); }
  catch (error) { showToast(`Could not copy: ${error.message}`, "error"); }
}

function appendGridEmpty(tbody, columns, message, clear = null) {
  const tr = document.createElement("tr");
  const td = document.createElement("td");
  td.colSpan = Math.max(columns, 1);
  td.className = "grid-empty";
  td.textContent = message;
  if (clear) { const button = menuButton("Clear page search", clear); button.className = "tool-button"; td.append(button); }
  tr.append(td);
  tbody.append(tr);
}

function toggleExpandedRow(tr, row, fields, source, force) {
  const open = force ?? !tr.classList.contains("expanded-row");
  tr.classList.toggle("expanded-row", open);
  tr.setAttribute("aria-expanded", String(open));
  if (tr.nextElementSibling?.classList.contains("row-detail")) tr.nextElementSibling.remove();
  if (open) updateExpandedRow(tr, row, fields, source);
}

function updateExpandedRow(tr, row, fields, source) {
  if (!tr?.classList.contains("expanded-row")) return;
  if (tr.nextElementSibling?.classList.contains("row-detail")) tr.nextElementSibling.remove();
  const detail = document.createElement("tr");
  detail.className = "row-detail";
  const cell = document.createElement("td");
  cell.colSpan = fields.length;
  const panel = document.createElement("section");
  panel.className = "row-detail-panel";
  panel.setAttribute("aria-label", "Full row details");
  const header = document.createElement("div");
  header.className = "row-detail-header";
  const label = document.createElement("strong");
  label.textContent = "Full row";
  const close = menuButton("Collapse row · Esc", () => { toggleExpandedRow(tr, row, fields, source, false); tr.querySelector("td")?.focus(); });
  close.className = "tool-button";
  header.append(label, close);
  panel.append(header);
  fields.forEach((field) => {
    const item = document.createElement("div");
    item.className = "row-detail-field";
    const head = document.createElement("div");
    head.className = "row-detail-label";
    const name = document.createElement("strong");
    name.textContent = field.name;
    const copy = menuButton("Copy", () => void copyValue(row[field.name]));
    copy.className = "tool-button";
    copy.setAttribute("aria-label", `Copy ${field.name}`);
    head.append(name);
    const actions = document.createElement("div");
    actions.className = "row-detail-actions";
    actions.append(copy);
    const value = document.createElement("pre");
    value.className = row[field.name] == null ? "null-value" : "";
    value.textContent = row[field.name] === "" ? "(empty string)" : fullValue(row[field.name]);
    item.append(head, value, actions);
    panel.append(item);
  });
  cell.append(panel);
  detail.append(cell);
  detail.addEventListener("keydown", (event) => {
    if (event.key === "Escape") { event.preventDefault(); toggleExpandedRow(tr, row, fields, source, false); tr.querySelector("td")?.focus(); }
  });
  tr.after(detail);
}

/** Tab / Shift+Tab: next or previous cell, wrapping across rows. */
function focusAdjacentCell(cell, dx, dy) {
  const hit = gridCellPosition(cell);
  if (!hit) return;
  const rows = gridRows(hit.source);
  const cols = hit.tr.cells.length;
  let { row, col } = hit.pos;
  col += dx;
  if (col >= cols) { col = 0; row++; }
  if (col < 0) { col = cols - 1; row--; }
  row += dy;
  if (row < 0 || row >= rows.length) return;
  setGridRange(hit.source, { row, col }, { row, col });
}

/**
 * Grid keys, as in TablePlus: arrows move (Shift extends), Cmd+arrows jump to the edge or change page,
 * Return edits, Space opens the row sidebar, Cmd+Return opens Quick Look, Option+Return sets a value.
 */
function handleCellNavigation(event, cell, tr, row, fields, source, edit = null) {
  if (isTextEditingTarget(event.target) || event.target !== cell) return;
  const mod = event.metaKey || event.ctrlKey;
  const rows = gridRows(source);
  const here = { row: rows.indexOf(tr), col: cell.cellIndex };
  const saved = state.gridRange[source];
  const range = saved && saved.focus.row === here.row && saved.focus.col === here.col ? saved : { anchor: here, focus: here };
  const arrow = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
  if (arrow && !event.altKey) {
    event.preventDefault();
    if (mod && source === "data" && arrow[0]) {
      const direction = arrow[0] > 0 ? "next" : "prev";
      if (!$(direction === "next" ? "#nextPageButton" : "#prevPageButton").disabled) void loadTablePage(direction);
      return;
    }
    const total = { rows: rows.length, cols: tr.cells.length };
    const focus = mod
      ? { row: arrow[1] ? (arrow[1] > 0 ? total.rows - 1 : 0) : range.focus.row, col: arrow[0] ? (arrow[0] > 0 ? total.cols - 1 : 0) : range.focus.col }
      : moveCell(range.focus, arrow[0], arrow[1], total.rows, total.cols);
    setGridRange(source, event.shiftKey ? range.anchor : focus, focus);
    return;
  }
  if (event.key === "Tab" && !mod) {
    event.preventDefault();
    focusAdjacentCell(cell, event.shiftKey ? -1 : 1, 0);
  } else if (event.key === "Enter" && mod) {
    event.preventDefault();
    openQuickLook(source, tr, cell);
  } else if (event.key === "Enter" && event.altKey) {
    event.preventDefault();
    if (edit) openSetValueMenu(cell);
  } else if (event.key === "Enter" || event.key === "F2") {
    event.preventDefault();
    if (edit) edit(); else openQuickLook(source, tr, cell);
  } else if (event.key === " " && !mod) {
    event.preventDefault();
    if (source === "data") toggleRowDetail(); else toggleExpandedRow(tr, row, fields, source);
  } else if (event.key === "Escape") {
    if (tr.classList.contains("expanded-row")) toggleExpandedRow(tr, row, fields, source, false);
    else if (saved && !saved.rowMode && rectCellCount(rectOf(saved.anchor, saved.focus)) > 1) setGridRange(source, here, here);
  }
}

/** Reverts the most recent pending grid change (cell edit, inserted row or delete mark). */
function undoPendingEdit() {
  if (state.mutationBusy || !state.currentTable || !state.pendingEdits.length) return;
  const change = state.pendingEdits.at(-1);
  state.pendingEdits = state.pendingEdits.slice(0, -1);
  const rows = state.currentTable.rows;
  const row = rows.find((item, index) => dataRowKey(item, index, state.currentTable) === change.rowKey);
  if (change.action === "insert") state.currentTable.rows = rows.filter((item) => item !== row);
  else if (change.action === "update" && row) row[change.column] = change.originalValue;
  else if (row) delete row.__pendingDelete;
  if (activeTableTab()) activeTableTab().pendingEdits = [...state.pendingEdits];
  renderDataGrid(state.currentTable, true);
  updateApplySelectedState();
  setReady(change.action === "update" ? `Undid edit to ${change.column}` : change.action === "insert" ? "Removed new row" : "Unmarked row for deletion");
}

function discardPendingEdits(ask = true) {
  if (state.mutationBusy) return false;
  const count = state.pendingEdits.length + state.pendingObjectDeletes.length;
  if (count && ask && !confirm(`Discard ${count} pending changes? This restores the loaded values.`)) return false;
  if (state.currentTable) {
    state.currentTable.rows = state.currentTable.rows.filter((row) => !row.__pendingInsert);
    for (const row of state.currentTable.rows) {
      const original = originalRows.get(row);
      if (original) { Object.keys(row).forEach((key) => delete row[key]); Object.assign(row, structuredClone(original)); }
      delete row.__pendingDelete;
    }
  }
  state.pendingEdits = [];
  state.pendingObjectDeletes = [];
  if (activeTableTab()) activeTableTab().pendingEdits = [];
  saveActiveConnectionTabState();
  renderDataGrid(state.currentTable, true);
  renderSchema();
  updateApplySelectedState();
  return true;
}

function canReplaceTableRows(tab = activeTableTab()) {
  if (state.mutationBusy) { showToast("Wait for the current save to finish.", "error"); return false; }
  const pending = tab?.id === state.activeTableTabId ? state.pendingEdits : tab?.pendingEdits;
  if (pending?.length) {
    showToast("Save or discard pending changes before reloading, sorting, filtering or changing pages.", "error");
    return false;
  }
  return true;
}

function canLeaveStructure() {
  if ($(".cell-text-editor[aria-invalid=true]")) { showToast("Fix invalid JSON or press Escape to cancel the cell edit.", "error"); return false; }
  if (state.mutationBusy) { showToast("Wait for the current save to finish.", "error"); return false; }
  if (hasStructureChanges()) { showToast("Save or discard structure changes before switching tables or connections.", "error"); return false; }
  return true;
}

function draftScope(connection = activeConnection()) {
  return connection ? `${connection.id}:${connection.database}` : "disconnected";
}
function persistSqlDrafts() {
  saveActiveSqlTab();
  const drafts = load(storageKeys.drafts, {});
  drafts[draftScope()] = { tabs: state.sqlTabs.map(({ id, title, sql }) => ({ id, title, sql })), activeId: state.activeSqlTabId };
  save(storageKeys.drafts, drafts);
}
function restoreSqlDrafts(owner = null) {
  const connection = owner ? connectionForTab(owner) : activeConnection();
  const saved = load(storageKeys.drafts, {})[draftScope(connection)];
  if (!Array.isArray(saved?.tabs) || !saved.tabs.length) return;
  const tabs = saved.tabs.filter((tab) => typeof tab.sql === "string").map((tab) => ({ ...defaultSqlTab(tab.sql, tab.title || "SQL"), id: tab.id || uid() }));
  if (!tabs.length) return;
  if (owner) { owner.sqlTabs = tabs; owner.activeSqlTabId = tabs.find((tab) => tab.id === saved.activeId)?.id || tabs[0].id; return; }
  state.sqlTabs = tabs;
  state.activeSqlTabId = tabs.find((tab) => tab.id === saved.activeId)?.id || tabs[0].id;
  $("#sqlEditor").value = activeSqlTab().sql;
  syncSqlTabSequence();
  renderSqlTabs();
}
function reopenSqlTab() {
  const index = state.closedSqlTabs.findLastIndex((item) => item.scope === draftScope());
  if (index < 0) { showToast("No closed SQL tab in this database."); return; }
  const [{ tab }] = state.closedSqlTabs.splice(index, 1);
  createSqlTab(tab.sql, tab.title);
  persistSqlDrafts();
}
function updateQueryControls() {
  const running = Boolean(activeSqlTab()?.running);
  const connected = Boolean(activeConnection());
  $("#runCurrentButton").disabled = !connected || running || state.mutationBusy;
  $("#runAllButton").disabled = !connected || running || state.mutationBusy;
  $("#cancelQueryButton").hidden = !running;
  $("#cancelQueryButton").disabled = Boolean(activeSqlTab()?.cancelling);
  $("#editorStatus").textContent = running ? "Running SQL…" : "Ready · Draft saved locally";
  for (const id of ["openDatabaseButton", "refreshSchemaButton", "schemaCreateMenuButton", "exportDbButton", "importButton"]) $("#" + id).disabled = !connected || state.mutationBusy;
}
async function cancelCurrentQuery() {
  const tab = activeSqlTab();
  if (!tab?.running || tab.cancelling) return;
  tab.cancelling = true;
  updateQueryControls();
  try {
    await api("/api/cancel-query", { config: connectionConfig(), queryId: tab.queryId });
    showToast(`Cancellation requested. Waiting for ${engineOf(activeConnection()?.type).label} to finish.`);
  } catch (error) { showToast(error.message, "error"); }
  finally { tab.cancelling = false; updateQueryControls(); }
}
let sqlFind = null;

/**
 * Cmd+F follows the context, as in TablePlus: filters in a table (Option+Cmd+F: columns to show),
 * the column search in Structure, find in the SQL editor (Option+Cmd+F: replace), the row search in results.
 */
function focusContextSearch(alt = false) {
  const mode = workspaceMode();
  if (mode === "data") { if (alt) toggleColumnsPopover(true); else openFilterSearch(); return; }
  if (mode === "structure") { $("#structureColumnSearch")?.focus(); $("#structureColumnSearch")?.select(); return; }
  if (mode !== "sql") return;
  const search = $("#resultSearch");
  if (!alt && document.activeElement?.closest?.(".results-pane") && !search.hidden) { search.focus(); search.select(); return; }
  sqlFind?.open(alt);
}
function cycleWorkspaceTab(direction) {
  const sql = workspaceMode() === "sql";
  const tabs = sql ? state.sqlTabs : state.tableTabs;
  if (!tabs.length) return;
  const current = tabs.findIndex((tab) => tab.id === (sql ? state.activeSqlTabId : state.activeTableTabId));
  const tab = tabs[(current + direction + tabs.length) % tabs.length];
  if (sql) activateSqlTab(tab.id); else activateTableTab(tab.id);
}
function toggleSidebar() {
  document.body.classList.toggle("sidebar-collapsed");
  saveLayout();
}
function saveLayout() {
  save(storageKeys.layout, { sidebar: document.documentElement.style.getPropertyValue("--sidebar-width"), inspector: document.documentElement.style.getPropertyValue("--inspector-width"), editor: document.documentElement.style.getPropertyValue("--workspace-top-height"), collapsed: document.body.classList.contains("sidebar-collapsed") });
}
function commandList() {
  return [
    { label: "New SQL tab", keys: "⌘T", run: createFocusedTab },
    { label: "Reopen closed SQL tab", keys: "⇧⌘T", run: reopenSqlTab },
    { label: "Close current tab", keys: "⌘W", run: closeFocusedTabOrWindow },
    { label: "Next tab", keys: "⌃Tab", run: () => cycleWorkspaceTab(1) },
    { label: "Previous tab", keys: "⇧⌃Tab", run: () => cycleWorkspaceTab(-1) },
    { label: "SQL workspace", keys: "⌘1", run: showSqlMode },
    { label: "Data workspace", keys: "⌘2", run: showDataMode },
    { label: "Structure workspace", keys: "⌘3", run: showStructureMode },
    { label: "Commit open transaction", keys: "", run: () => endTransaction("COMMIT"), disabled: activeConnectionTab()?.transaction !== "active" },
    { label: "Roll back open transaction", keys: "", run: () => endTransaction("ROLLBACK"), disabled: (activeConnectionTab()?.transaction || "idle") === "idle" },
    { label: "Run current statement or selection", keys: "⌘Enter", run: () => runSqlPreservingEditorSelection(selectedSqlStatement()), disabled: !activeConnection() || activeSqlTab()?.running },
    { label: "Run all SQL", keys: "⇧⌘Enter", run: () => runSqlPreservingEditorSelection($("#sqlEditor").value), disabled: !activeConnection() || activeSqlTab()?.running },
    { label: "Cancel running query", keys: "⌘.", run: cancelCurrentQuery, disabled: !activeSqlTab()?.running },
    { label: "Format SQL", keys: "⌥⌘L", run: formatSql },
    { label: "Focus SQL editor", keys: "⌘L", run: () => { showSqlMode(); $("#sqlEditor").focus(); } },
    { label: "Find: filter rows, search SQL, columns or results", keys: "⌘F", run: () => focusContextSearch() },
    { label: "Find and replace in SQL", keys: "⌥⌘F", run: () => { showSqlMode(); sqlFind?.open(true); } },
    { label: "Go to table, query or connection", keys: "⌘P", run: () => setTimeout(() => openCommands(""), 0) },
    { label: "Command palette", keys: "⌘K", run: () => setTimeout(() => openCommands(">"), 0) },
    { label: "Filter sidebar objects", keys: "", run: () => { document.body.classList.remove("sidebar-collapsed"); setView("connections"); $("#objectSearch").focus(); } },
    { label: "Columns to show", keys: "⌥⌘F", run: () => { showDataMode(); toggleColumnsPopover(true); }, disabled: !state.currentTable?.fields?.length },
    { label: "Quick Look cell value", keys: "⌘↩", run: () => { const cell = focusedGridCell(); if (cell) openQuickLook(gridSourceOf(cell), cell.closest("tr"), cell); }, disabled: !focusedGridCell() },
    { label: "Row detail sidebar", keys: "Space", run: () => { showDataMode(); toggleRowDetail(); }, disabled: !state.currentTable?.fields?.length },
    { label: "Previous page", keys: "⌘←", run: () => loadTablePage("prev"), disabled: !state.currentTable || state.currentTable.offset <= 0 },
    { label: "Next page", keys: "⌘→", run: () => loadTablePage("next"), disabled: !state.currentTable?.hasMore },
    { label: "Refresh current table or structure", keys: "⌘R", run: refreshCurrentDataTable, disabled: !state.currentTable },
    { label: "Save pending changes / favorite SQL", keys: "⌘S", run: saveCurrentContext },
    { label: "Discard pending row changes", keys: "", run: () => discardPendingEdits(), disabled: !state.pendingEdits.length && !state.pendingObjectDeletes.length },
    { label: "Insert row using database defaults", keys: "⌘I", run: addEmptyRow, disabled: !canInsertRows() },
    { label: "Duplicate selected rows", keys: "⌘D", run: duplicateSelectedRows, disabled: !activeDataSelection().length },
    { label: "Undo last pending edit", keys: "⌘Z", run: undoPendingEdit, disabled: !state.pendingEdits.length },
    { label: "Preview SQL for pending changes", keys: "⇧⌘P", run: () => commitEdits(state.pendingEdits, state.pendingObjectDeletes, { preview: true }), disabled: !state.pendingEdits.length && !state.pendingObjectDeletes.length },
    { label: "Import SQL, CSV or JSON file…", keys: "", run: openImportDialog, disabled: !activeConnection() },
    { label: "Collapse expanded result rows", keys: "⇧⌘L", run: collapseAllRows },
    { label: "Toggle sidebar", keys: "⌘B", run: toggleSidebar },
    { label: "New connection", keys: "⌥⌘N", run: () => openConnectionDialog() },
    { label: "Settings", keys: "⌘,", run: () => { document.body.classList.remove("sidebar-collapsed"); setView("settings"); } },
    { label: "Keyboard shortcuts", keys: "⌘/", run: () => $("#shortcutsDialog").showModal() }
  ];
}
function focusedGridCell(source = state.activeGridSource) {
  const range = state.gridRange[source || "data"];
  return range ? gridRows(source || "data")[range.focus.row]?.cells[range.focus.col] || null : null;
}
function collapseAllRows() {
  $$(".row-detail").forEach((row) => row.remove());
  $$(".expanded-row").forEach((row) => { row.classList.remove("expanded-row"); row.setAttribute("aria-expanded", "false"); });
}
function saveCurrentContext() {
  document.activeElement?.blur();
  if (workspaceMode() === "structure") return saveStructureChanges();
  if (workspaceMode() === "data") return commitEdits();
  persistSqlDrafts();
  const sql = $("#sqlEditor").value;
  if (sql.trim()) { addFavorite(sql, activeSqlTab()?.title); renderFavorites(); updateFavoriteSqlButton(); showToast("SQL saved to Favorites."); }
}
function shortcutLabel(keys) {
  return /Mac/i.test(navigator.platform) ? keys : keys.replaceAll("⌘", "Ctrl+").replaceAll("⇧", "Shift+").replaceAll("⌥", "Alt+").replaceAll("⌃", "Ctrl+");
}
function quickOpenItems() {
  const items = [];
  const connected = Boolean(activeConnection());
  const kindIcons = { "VIEW": "view", "MATERIALIZED VIEW": "layers" };
  const kindNames = { "BASE TABLE": "Table", "VIEW": "View", "MATERIALIZED VIEW": "Materialized view", "FOREIGN TABLE": "Foreign table", "PARTITIONED TABLE": "Partitioned table" };
  if (connected) {
    for (const schema of state.schemas) {
      items.push({ id: `schema:${schema.name}`, section: "Schemas", label: schema.name, detail: `${schema.tables.length} objects`, icon: "folder", action: "Show", run: () => { document.body.classList.remove("sidebar-collapsed"); setView("connections"); state.selectedSchema = schema.name; renderSchema(); } });
      for (const table of schema.tables) {
        const kind = table.type || "BASE TABLE";
        items.push({
          id: `table:${schema.name}.${table.name}`,
          section: "Tables & views",
          label: table.name,
          detail: `${schema.name} · ${kindNames[kind] || "Table"}`,
          keywords: `${schema.name}.${table.name} ${(table.columns || []).map((column) => column.name).join(" ")}`,
          icon: kindIcons[kind] || "table",
          action: "Open",
          run: () => { void openTable(schema.name, table.name); }
        });
      }
    }
    for (const fn of state.catalog?.functions || []) {
      items.push({ id: `function:${fn.oid}`, section: "Functions", label: fn.name, detail: `${fn.schema} · ${fn.kind} (${fn.args || ""})${fn.result ? ` → ${fn.result}` : ""}`, icon: "func", action: "Definition", run: ({ newTab }) => openObjectDefinition("function", fn.oid, `${fn.schema}.${fn.name}`, newTab) });
    }
    for (const sequence of state.catalog?.sequences || []) {
      items.push({ id: `sequence:${sequence.oid}`, section: "Sequences", label: sequence.name, detail: [sequence.schema, sequence.owned_by && `owned by ${sequence.owned_by}`].filter(Boolean).join(" · "), icon: "hash", action: "Definition", run: ({ newTab }) => openObjectDefinition("sequence", sequence.oid, `${sequence.schema}.${sequence.name}`, newTab) });
    }
    for (const type of state.catalog?.customTypes || []) {
      items.push({ id: `type:${type.schema}.${type.name}`, section: "Types", label: type.name, detail: `${type.schema} · ${type.kind || "type"}`, icon: "info", action: "Show", run: () => { document.body.classList.remove("sidebar-collapsed"); setView("connections"); $("#objectSearch").value = type.name; $("#objectSearch").dispatchEvent(new Event("input")); } });
    }
  }
  for (const favorite of state.favorites) {
    items.push({ id: `favorite:${favorite.id}`, section: "Saved queries", label: favorite.title || favorite.sql.slice(0, 60), detail: [favorite.folder, favorite.connectionName, favorite.database].filter(Boolean).join(" · "), keywords: `${favorite.keywords || ""} ${favorite.sql}`, icon: "star", action: "Open", run: () => { void openFavoriteSql(favorite); } });
  }
  for (const connection of state.connections) {
    items.push({ id: `connection:${connection.id}`, section: "Connections", label: connection.name || connection.database, detail: [normalizeTag(connection.tag), connectionAddress(connection)].filter(Boolean).join(" · "), keywords: connection.group || "", icon: "database", action: "Connect", run: () => { void connect(connection.id); } });
  }
  const tools = [
    { label: "ER diagram", keys: "⌘4", tool: "diagram", icon: "diagram" },
    { label: "Processes", keys: "⌘5", tool: "processes", icon: "activity" },
    { label: "Users and roles", keys: "⌘6", tool: "roles", icon: "users" }
  ];
  for (const tool of tools) {
    const reason = unsupportedReason(activeConnection()?.type, tool.tool);
    items.push({ id: `tool:${tool.tool}`, section: "Commands", label: tool.label, detail: reason, keys: shortcutLabel(tool.keys), icon: tool.icon, disabled: !connected || Boolean(reason), run: () => { void showToolMode(tool.tool); } });
  }
  for (const command of commandList()) {
    items.push({ id: `command:${command.label}`, section: "Commands", label: command.label, keys: command.keys ? shortcutLabel(command.keys) : "", icon: "terminal", disabled: Boolean(command.disabled), run: () => command.run() });
  }
  return items;
}

function openCommands(initialQuery = ">") {
  if ($("dialog[open]") && !$("#commandDialog").open) return;
  openQuickOpen({
    dialog: $("#commandDialog"),
    input: $("#commandSearch"),
    list: $("#commandList"),
    items: quickOpenItems,
    icon: (name) => icons[name] || icons.info,
    sectionOrder: ["Tables & views", "Functions", "Sequences", "Types", "Schemas", "Saved queries", "Connections", "Commands"],
    initialQuery,
    placeholder: "Search tables, queries, connections… Type > for commands",
    emptyLimit: 6
  });
}

async function openObjectDefinition(kind, oid, title, newTab = true) {
  const connection = activeConnection();
  if (!connection) return;
  setBusy("Loading definition…");
  try {
    const { data } = await api("/api/object-ddl", { config: connectionConfig(connection), kind, oid });
    if (newTab || activeSqlTab()?.sql?.trim()) createSqlTab(data.ddl, title);
    else { $("#sqlEditor").value = data.ddl; saveActiveSqlTab(); showSqlMode(); }
    setReady("Definition loaded");
  } catch (error) {
    setReady("Definition failed");
    showToast(error.message, "error");
  }
}

function bindFeatureEvents() {
  setDialogIcons((name) => icons[name] || "");
  $$(".tool-segmented button").forEach((button) => button.addEventListener("click", () => void showToolMode(button.dataset.tool)));
  $("#transactionCommitButton").addEventListener("click", () => void endTransaction("COMMIT"));
  $("#transactionRollbackButton").addEventListener("click", () => void endTransaction("ROLLBACK"));
  $("#historySearch").addEventListener("input", renderHistory);
  $("#filterSqlPreview").addEventListener("click", () => {
    const sql = state.currentTable?.displaySql;
    if (sql) createSqlTab(`${sql};`, `${state.currentTable.table} query`);
  });
  $("#connectionSort").addEventListener("change", () => {
    state.settings = { ...state.settings, connectionSort: $("#connectionSort").value };
    save(storageKeys.settings, state.settings);
    renderConnections();
  });
  $("#historyStatusFilter").addEventListener("change", renderHistory);
  for (const [id, option] of [["historyCaseToggle", "matchCase"], ["historyWordToggle", "wholeWord"], ["historyRegexToggle", "regex"]]) {
    $("#" + id).addEventListener("click", (event) => {
      historySearchOptions[option] = !historySearchOptions[option];
      event.currentTarget.setAttribute("aria-pressed", String(historySearchOptions[option]));
      renderHistory();
    });
  }
}
function handleWorkspaceKeydown(event) {
  if (event.isComposing || event.defaultPrevented) return;
  if ($("dialog[open]")) return;
  const mod = event.metaKey || event.ctrlKey;
  const key = event.key.toLowerCase();
  if (event.key === "Escape") {
    closeSqlGenerationMenu(); closeFavoriteMenu(); closeSqlTabMenu(); closeSchemaCreateMenu(); closeGridContextMenu(); closeConnectionMenu(); closeFilterJoinMenu();
    return;
  }
  if (event.ctrlKey && event.key === "Tab") { event.preventDefault(); cycleWorkspaceTab(event.shiftKey ? -1 : 1); return; }
  if (mod) {
    let action = null;
    if (key === "k") action = () => openCommands(">");
    else if (key === "4" || key === "5" || key === "6") action = () => { if (activeConnection()) void showToolMode({ 4: "diagram", 5: "processes", 6: "roles" }[key]); };
    else if (key === "t") action = event.shiftKey ? reopenSqlTab : createFocusedTab;
    else if (key === "w") action = closeFocusedTabOrWindow;
    else if (key === "/") action = () => $("#shortcutsDialog").showModal();
    else if (key === ",") action = () => { document.body.classList.remove("sidebar-collapsed"); setView("settings"); };
    else if (key === "1") action = showSqlMode;
    else if (key === "2") action = showDataMode;
    else if (key === "3") action = showStructureMode;
    else if (key === "b") action = toggleSidebar;
    else if (key === "p" && event.shiftKey) action = () => { if (state.pendingEdits.length || state.pendingObjectDeletes.length) void commitEdits(state.pendingEdits, state.pendingObjectDeletes, { preview: true }); };
    else if (key === "p") action = () => openCommands("");
    else if (key === "z" && !event.shiftKey && workspaceMode() === "data" && !isTextEditingTarget(event.target) && state.pendingEdits.length) action = undoPendingEdit;
    else if (key === "l") action = event.shiftKey ? collapseAllRows : event.altKey ? formatSql : () => { showSqlMode(); $("#sqlEditor").focus(); };
    else if (key === "f") action = () => focusContextSearch(event.altKey);
    else if (key === "i" && !event.shiftKey && workspaceMode() === "data" && !isTextEditingTarget(event.target)) action = addEmptyRow;
    else if (key === "s") action = saveCurrentContext;
    else if (key === "r") action = refreshCurrentDataTable;
    else if (key === ".") action = cancelCurrentQuery;
    else if (key === "n" && event.altKey) action = () => openConnectionDialog();
    else if (key === "n" && event.shiftKey) action = () => { if (workspaceMode() === "data") addEmptyRow(); };
    else if (event.key === "Enter") action = () => workspaceMode() === "data" && !$("#filterBar").hidden ? applyFilters(event.shiftKey ? "or" : "and") : workspaceMode() === "sql" ? runSqlPreservingEditorSelection(event.shiftKey ? $("#sqlEditor").value : selectedSqlStatement()) : null;
    if (action) { event.preventDefault(); action(); return; }
    if (key === "a" && !isTextEditingTarget(event.target) && selectAllRowsForCurrentContext(event)) { event.preventDefault(); return; }
  }
  if (handleGridKeyboardShortcut(event)) return;
  // Space with nothing focused still toggles the row sidebar.
  if (event.key === " " && !mod && workspaceMode() === "data" && event.target === document.body && state.currentTable?.fields?.length) {
    event.preventDefault();
    toggleRowDetail();
    return;
  }
  if (["Delete", "Backspace"].includes(event.key) && !isTextEditingTarget(event.target)) {
    if (workspaceMode() === "data" && activeDataSelection().length) { event.preventDefault(); markSelectedRowsForDelete(); }
  }
}
function initWorkspaceUx() {
  const layout = load(storageKeys.layout, {});
  for (const [key, property] of [["sidebar", "--sidebar-width"], ["inspector", "--inspector-width"], ["editor", "--workspace-top-height"]]) {
    if (/^\d+(\.\d+)?px$/.test(layout[key] || "")) document.documentElement.style.setProperty(property, layout[key]);
  }
  document.body.classList.toggle("sidebar-collapsed", Boolean(layout.collapsed));
  restoreSqlDrafts();
  $("#commandButton").addEventListener("click", () => openCommands(""));
  $("#shortcutsButton").addEventListener("click", () => $("#shortcutsDialog").showModal());
  $("#shortcutsList").replaceChildren(...commandList().filter((command) => command.keys).map((command) => {
    const row = document.createElement("div"); row.className = "shortcut-row";
    const label = document.createElement("span"); label.textContent = command.label;
    const keys = document.createElement("kbd"); keys.textContent = shortcutLabel(command.keys);
    row.append(label, keys); return row;
  }));
  $("#cancelQueryButton").addEventListener("click", cancelCurrentQuery);
  $("#discardEditsButton").addEventListener("click", () => discardPendingEdits());
  $("#undoEditButton").addEventListener("click", undoPendingEdit);
  $("#previewEditsButton").addEventListener("click", () => void commitEdits(state.pendingEdits, state.pendingObjectDeletes, { preview: true }));
  $("#addRowButton").addEventListener("click", addEmptyRow);
  $("#inspectRowButton").addEventListener("click", () => toggleRowDetail());
  $("#toggleFiltersButton").addEventListener("click", () => { if ($("#filterBar").hidden) openFilterSearch(); else { toggleFilterBar(false); focusGridCell(); } });
  $("#columnsButton").addEventListener("click", () => toggleColumnsPopover());
  $("#columnsSearch").addEventListener("input", renderColumnsPopover);
  $("#showAllColumnsButton").addEventListener("click", () => setHiddenColumns([]));
  $("#columnsPopover").addEventListener("keydown", (event) => { if (event.key === "Escape") { event.preventDefault(); toggleColumnsPopover(false); $("#columnsButton").focus(); } });
  bindGridPointer($("#dataGrid"), "data");
  // Double-click below the last row adds one, as in TablePlus.
  $("#dataGridScroll").addEventListener("dblclick", (event) => {
    if (event.target.closest("tbody tr, thead") || workspaceMode() !== "data" || !canInsertRows() || state.mutationBusy) return;
    addEmptyRow();
  });
  bindQuickLook();
  sqlFind = attachSqlFind({
    editor: $("#sqlEditor"), layer: $("#sqlFindLayer"), bar: $("#sqlFindBar"),
    input: $("#sqlFindInput"), replaceInput: $("#sqlReplaceInput"), replaceRow: $("#sqlFindReplaceRow"), replaceToggle: $("#sqlFindReplaceToggle"),
    count: $("#sqlFindCount"), toggles: { matchCase: $("#sqlFindCase"), wholeWord: $("#sqlFindWord"), regex: $("#sqlFindRegex") },
    prev: $("#sqlFindPrev"), next: $("#sqlFindNext"), replaceOne: $("#sqlReplaceOne"), replaceAll: $("#sqlReplaceAll"), close: $("#sqlFindClose")
  });
  $("#discardStructureButton").addEventListener("click", () => { if (hasStructureChanges() && confirm("Discard pending structure changes?")) renderStructure(state.currentTableInfo); });
  $("#resultSearch").addEventListener("input", () => { activeSqlTab().resultSearch = $("#resultSearch").value; state.selectedResultRows = new Set(); state.gridRange.result = null; renderResults(); });
  $("#sqlEditor").setAttribute("aria-label", "SQL editor");
  $("#sqlEditor").addEventListener("input", persistSqlDrafts);
  document.addEventListener("mouseup", saveLayout);
  window.addEventListener("beforeunload", (event) => {
    persistSqlDrafts(); saveActiveConnectionTabState();
    const pending = state.connectionTabs.some((connection) => connection.pendingObjectDeletes?.length || connection.tableTabs?.some((tab) => tab.pendingEdits?.length) || connection.sqlTabs?.some((tab) => tab.running || tab.generating));
    if (pending || state.pendingEdits.length || hasStructureChanges() || state.mutationBusy) { event.preventDefault(); event.returnValue = ""; }
  });
  updateQueryControls(); updateApplySelectedState();
  $$("input[type=search]").forEach((input) => input.setAttribute("aria-label", input.placeholder));
  $$("dialog").forEach((dialog) => { const title = dialog.querySelector("h2"); if (title) { title.id ||= `${dialog.id}-title`; dialog.setAttribute("aria-labelledby", title.id); } });
}

function boot() {
  installIcons();
  hydrateSettings();
  state.activeSqlTabId = state.sqlTabs[0]?.id || null;
  syncSqlTabSequence();
  $("#sqlEditor").value = activeSqlTab()?.sql || "";
  bindEvents();
  renderSqlTabs();
  renderConnections();
  renderConnectionTabs();
  renderSchema();
  renderStructure();
  renderDataTabs();
  renderHistory();
  renderFavorites();
  renderResults();
  renderSqlGenerationReview();
  updateFavoriteSqlButton();
  initWorkspaceUx();
}

boot();
