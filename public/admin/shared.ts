/* Small UI helpers shared by the admin panels. */

export const esc = (value: unknown): string => String(value ?? "")
  .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
export const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));
export const NONE = '<span class="admin-none">—</span>';
export const plural = (count: number, word: string): string => `${count} ${word}${count === 1 ? "" : "s"}`;
