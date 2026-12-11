/**
 * Contract between the Quarry shell (app.ts) and self-contained feature panels
 * such as the ER diagram, process list and role manager. Panels never touch the
 * shell's state directly; everything goes through this context.
 */

export interface CatalogColumnInfo {
  ordinal_position?: number;
  name: string;
  type: string;
  nullable?: boolean;
  default_value?: string | null;
  comment?: string | null;
  is_enum?: boolean;
  type_schema?: string | null;
  type_name?: string | null;
  identity?: string;
  generated?: string;
  primaryKey?: boolean;
}

export interface CatalogConstraintInfo {
  name: string;
  /** p = primary key, u = unique, f = foreign key, c = check, x = exclude */
  type: string;
  typeLabel?: string;
  definition: string;
  /** Source columns in key order (foreign keys only). */
  columns?: string[];
  foreign_schema?: string | null;
  foreign_table?: string | null;
  /** Target columns in the same order as `columns`. */
  foreign_columns?: string[];
}

export interface CatalogTableInfo {
  schema: string;
  table: string;
  oid?: string;
  /** r table, p partitioned, v view, m materialized view, f foreign table */
  relkind?: string;
  kind?: string;
  estimated_rows?: number | string;
  table_size?: string;
  total_size?: string;
  comment?: string | null;
  primaryKey: string[];
  columns: CatalogColumnInfo[];
  constraints: CatalogConstraintInfo[];
  indexes: Array<{ name: string; definition: string }>;
}

export interface CatalogSnapshot {
  /** Keyed by `${schema}.${table}`. */
  tables: Record<string, CatalogTableInfo>;
}

export interface ApplySqlRequest {
  /** Short action title, e.g. "Grant privileges". */
  title: string;
  subtitle?: string;
  /** Statements are shown in a review dialog, then run in one transaction. */
  statements: string[];
  /** Marks the review as destructive (red confirm button, cancel focused). */
  destructive?: boolean;
}

export interface ConfirmRequest {
  title: string;
  message: string;
  confirmLabel?: string;
  danger?: boolean;
}

export interface FeatureContext {
  /** POSTs to a Quarry API route with the active connection config attached; resolves to the `data` field. */
  api<T = unknown>(path: string, payload?: Record<string, unknown>): Promise<T>;
  connected(): boolean;
  /** Stable key for the active connection + database, for persisting panel state. */
  connectionKey(): string;
  connectionName(): string;
  catalog(): CatalogSnapshot;
  schemas(): string[];
  selectedSchema(): string | null;
  openTable(schema: string, table: string): void;
  openSql(sql: string, title?: string): void;
  /** Review → safe-mode policy → execute atomically. Resolves false when the user cancels; rejects on database errors. */
  applySql(request: ApplySqlRequest): Promise<boolean>;
  confirm(request: ConfirmRequest): Promise<boolean>;
  toast(message: string, type?: "ok" | "error"): void;
  /** Inline SVG markup for a shell icon name (database, refresh, search, plus, minus, x, trash, check, table, info, filter, play, download, copy, chevronDown, chevronRight). */
  icon(name: string): string;
}

export interface FeaturePanel {
  /** Called when the panel becomes visible or the connection/database/catalog changed. */
  refresh(): void | Promise<void>;
  /** Called when the panel is hidden; stop timers here. */
  pause?(): void;
  destroy?(): void;
}
