/** Pure ER-diagram helpers: FK relation extraction and a deterministic layered layout. */
import type { CatalogTableInfo } from "./feature-context";

export interface ErdRelation {
  id: string;
  name: string;
  /** `${schema}.${table}` of the FK owner (the "many" side). */
  from: string;
  /** `${schema}.${table}` of the referenced table (the "one" side). */
  to: string;
  /** Source columns in key order. */
  columns: string[];
  /** Target columns, same order as `columns`. */
  foreignColumns: string[];
}

export interface LayoutNode {
  key: string;
  width: number;
  height: number;
}

/** `from` is the child (FK owner), `to` the referenced parent. */
export interface LayoutEdge {
  from: string;
  to: string;
}

export type Point = { x: number; y: number };

const RANK_GAP = 110;
const ROW_GAP = 36;
const GROUP_GAP = 140;

export function tableKey(schema: string, table: string): string {
  return `${schema}.${table}`;
}

export function collectRelations(tables: Record<string, CatalogTableInfo>): ErdRelation[] {
  const relations: ErdRelation[] = [];
  for (const info of Object.values(tables)) {
    for (const constraint of info.constraints || []) {
      if (constraint.type !== "f" || !constraint.foreign_table) continue;
      const from = tableKey(info.schema, info.table);
      relations.push({
        id: `${from}/${constraint.name}`,
        name: constraint.name,
        from,
        to: tableKey(constraint.foreign_schema || info.schema, constraint.foreign_table),
        columns: [...(constraint.columns || [])],
        foreignColumns: [...(constraint.foreign_columns || [])]
      });
    }
  }
  return relations.sort((a, b) => a.id.localeCompare(b.id));
}

/** "orders(region, customer_no) → customers(region, customer_no)"; schema-qualified when the FK crosses schemas. */
export function relationLabel(relation: ErdRelation): string {
  const [fromSchema, ...fromRest] = relation.from.split(".");
  const [toSchema, ...toRest] = relation.to.split(".");
  const sameSchema = fromSchema === toSchema;
  const name = (key: string, rest: string[]) => (sameSchema ? rest.join(".") : key);
  return `${name(relation.from, fromRest)}(${relation.columns.join(", ")}) → ${name(relation.to, toRest)}(${relation.foreignColumns.join(", ")})`;
}

/**
 * Layered layout. Connected groups are laid out separately: referenced (parent)
 * tables left, children right, cycles broken by ignoring DFS back edges, two
 * barycenter sweeps per direction to reduce crossings. Isolated tables follow in a grid.
 */
export function layoutDiagram(nodes: LayoutNode[], edges: LayoutEdge[]): Record<string, Point> {
  const byKey = new Map(nodes.map((node) => [node.key, node]));
  const sorted = [...byKey.keys()].sort();
  const neighbors = new Map<string, Set<string>>(sorted.map((key) => [key, new Set<string>()]));
  const children = new Map<string, Set<string>>(sorted.map((key) => [key, new Set<string>()]));
  for (const edge of edges) {
    if (edge.from === edge.to || !byKey.has(edge.from) || !byKey.has(edge.to)) continue;
    neighbors.get(edge.from).add(edge.to);
    neighbors.get(edge.to).add(edge.from);
    children.get(edge.to).add(edge.from);
  }

  const seen = new Set<string>();
  const groups: string[][] = [];
  const isolated: string[] = [];
  for (const start of sorted) {
    if (seen.has(start)) continue;
    const group = [start];
    seen.add(start);
    for (let i = 0; i < group.length; i += 1) {
      for (const next of [...neighbors.get(group[i])].sort()) {
        if (!seen.has(next)) {
          seen.add(next);
          group.push(next);
        }
      }
    }
    if (group.length === 1) isolated.push(start);
    else groups.push(group.sort());
  }

  const placed = groups
    .map((group) => layoutGroup(group, byKey, neighbors, children))
    .sort((a, b) => b.keys - a.keys || a.first.localeCompare(b.first));
  const area = [...byKey.values()].reduce((sum, node) => sum + (node.width + RANK_GAP) * (node.height + ROW_GAP), 0);
  const rowLimit = Math.max(Math.sqrt(area) * 2, ...placed.map((group) => group.width));

  const result: Record<string, Point> = {};
  let x = 0;
  let y = 0;
  let rowHeight = 0;
  for (const group of placed) {
    if (x > 0 && x + group.width > rowLimit) {
      x = 0;
      y += rowHeight + GROUP_GAP;
      rowHeight = 0;
    }
    for (const [key, point] of Object.entries(group.points)) result[key] = { x: x + point.x, y: y + point.y };
    x += group.width + GROUP_GAP;
    rowHeight = Math.max(rowHeight, group.height);
  }
  if (placed.length) y += rowHeight + GROUP_GAP;

  const cellWidth = Math.max(0, ...isolated.map((key) => byKey.get(key).width)) + ROW_GAP;
  const columns = Math.max(1, Math.min(isolated.length, Math.floor(rowLimit / Math.max(cellWidth, 1))));
  for (let start = 0; start < isolated.length; start += columns) {
    const row = isolated.slice(start, start + columns);
    row.forEach((key, index) => (result[key] = { x: index * cellWidth, y }));
    y += Math.max(...row.map((key) => byKey.get(key).height)) + ROW_GAP;
  }
  return result;
}

function layoutGroup(
  keys: string[],
  byKey: Map<string, LayoutNode>,
  neighbors: Map<string, Set<string>>,
  children: Map<string, Set<string>>
) {
  // Break cycles: DFS from parents; an edge into a node still on the stack is dropped.
  const dag = new Map<string, string[]>(keys.map((key) => [key, []]));
  const state = new Map<string, 1 | 2>();
  const visit = (key: string) => {
    state.set(key, 1);
    for (const child of [...children.get(key)].sort()) {
      if (state.get(child) === 1) continue;
      dag.get(key).push(child);
      if (!state.has(child)) visit(child);
    }
    state.set(key, 2);
  };
  const roots = keys.filter((key) => !keys.some((other) => children.get(other).has(key)));
  for (const key of [...roots, ...keys]) if (!state.has(key)) visit(key);

  // Longest-path ranking over the DAG (Kahn order).
  const indegree = new Map<string, number>(keys.map((key) => [key, 0]));
  for (const targets of dag.values()) for (const child of targets) indegree.set(child, indegree.get(child) + 1);
  const rank = new Map<string, number>(keys.map((key) => [key, 0]));
  const queue = keys.filter((key) => indegree.get(key) === 0);
  for (let i = 0; i < queue.length; i += 1) {
    const key = queue[i];
    for (const child of dag.get(key)) {
      rank.set(child, Math.max(rank.get(child), rank.get(key) + 1));
      indegree.set(child, indegree.get(child) - 1);
      if (indegree.get(child) === 0) queue.push(child);
    }
  }

  const ranks: string[][] = [];
  for (const key of keys) (ranks[rank.get(key)] ||= []).push(key);
  const position = new Map<string, number>();
  const index = () => ranks.forEach((layer) => layer.forEach((key, i) => position.set(key, i - (layer.length - 1) / 2)));
  index();
  const sweep = (layer: string[], useRank: (other: number) => boolean) => {
    const weight = new Map<string, number>();
    for (const key of layer) {
      const linked = [...neighbors.get(key)].filter((other) => useRank(rank.get(other)));
      weight.set(key, linked.length ? linked.reduce((sum, other) => sum + position.get(other), 0) / linked.length : position.get(key));
    }
    layer.sort((a, b) => weight.get(a) - weight.get(b) || position.get(a) - position.get(b));
    index();
  };
  for (let pass = 0; pass < 2; pass += 1) {
    for (let r = 1; r < ranks.length; r += 1) sweep(ranks[r], (other) => other < r);
    for (let r = ranks.length - 2; r >= 0; r -= 1) sweep(ranks[r], (other) => other > r);
  }

  const heights = ranks.map((layer) => layer.reduce((sum, key) => sum + byKey.get(key).height, 0) + ROW_GAP * (layer.length - 1));
  const height = Math.max(...heights);
  const points: Record<string, Point> = {};
  let x = 0;
  ranks.forEach((layer, r) => {
    let y = (height - heights[r]) / 2;
    for (const key of layer) {
      points[key] = { x, y };
      y += byKey.get(key).height + ROW_GAP;
    }
    x += Math.max(...layer.map((key) => byKey.get(key).width)) + RANK_GAP;
  });
  return { points, width: x - RANK_GAP, height, keys: keys.length, first: keys[0] };
}
