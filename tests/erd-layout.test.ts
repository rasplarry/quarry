import { describe, expect, test } from "bun:test";
import type { CatalogTableInfo } from "../public/feature-context";
import { collectRelations, layoutDiagram, relationLabel, type LayoutNode } from "../public/erd-layout";

function table(schema: string, name: string, constraints: CatalogTableInfo["constraints"] = []): CatalogTableInfo {
  return { schema, table: name, primaryKey: [], columns: [], constraints, indexes: [] };
}

const node = (key: string, height = 120): LayoutNode => ({ key, width: 200, height });

describe("relations", () => {
  test("composite FK keeps column pair order, cross-schema targets are qualified", () => {
    const relations = collectRelations({
      "shop.orders": table("shop", "orders", [
        { name: "orders_pkey", type: "p", definition: "PRIMARY KEY (id)" },
        { name: "orders_customer_fk", type: "f", definition: "", columns: ["region", "customer_no"], foreign_schema: "shop", foreign_table: "customers", foreign_columns: ["region", "customer_no"] }
      ]),
      "audit.events": table("audit", "events", [
        { name: "events_order_fk", type: "f", definition: "", columns: ["order_id"], foreign_schema: "shop", foreign_table: "orders", foreign_columns: ["id"] }
      ])
    });
    expect(relations.map((relation) => [relation.from, relation.to])).toEqual([["audit.events", "shop.orders"], ["shop.orders", "shop.customers"]]);
    expect(relations[1].columns).toEqual(["region", "customer_no"]);
    expect(relations[1].foreignColumns).toEqual(["region", "customer_no"]);
    expect(relationLabel(relations[1])).toBe("orders(region, customer_no) → customers(region, customer_no)");
    expect(relationLabel(relations[0])).toBe("audit.events(order_id) → shop.orders(id)");
  });
});

describe("layered layout", () => {
  test("parents are ranked left of children", () => {
    const points = layoutDiagram(
      [node("s.order_items"), node("s.orders"), node("s.customers"), node("s.products")],
      [{ from: "s.orders", to: "s.customers" }, { from: "s.order_items", to: "s.orders" }, { from: "s.order_items", to: "s.products" }]
    );
    expect(points["s.customers"].x).toBeLessThan(points["s.orders"].x);
    expect(points["s.orders"].x).toBeLessThan(points["s.order_items"].x);
    expect(points["s.products"].x).toBeLessThan(points["s.order_items"].x);
  });

  test("cycles and self references terminate and place every node", () => {
    const keys = ["a", "b", "c", "d"];
    const points = layoutDiagram(keys.map((key) => node(key)), [
      { from: "a", to: "b" }, { from: "b", to: "c" }, { from: "c", to: "a" }, { from: "d", to: "d" }, { from: "c", to: "missing" }
    ]);
    expect(Object.keys(points).sort()).toEqual(keys);
    const xs = new Set(["a", "b", "c"].map((key) => points[key].x));
    expect(xs.size).toBe(3);
  });

  test("isolated tables are packed after groups without overlap; output is deterministic", () => {
    const nodes = [node("g.parent"), node("g.child"), ...Array.from({ length: 7 }, (_, i) => node(`iso.t${i}`, 60 + i * 20))];
    const edges = [{ from: "g.child", to: "g.parent" }];
    const points = layoutDiagram(nodes, edges);
    const groupBottom = Math.max(points["g.parent"].y, points["g.child"].y) + 120;
    const rects = nodes.map((n) => ({ ...points[n.key], w: n.width, h: n.height, key: n.key }));
    for (const rect of rects.filter((r) => r.key.startsWith("iso."))) expect(rect.y).toBeGreaterThanOrEqual(groupBottom);
    for (const a of rects) for (const b of rects) {
      if (a === b) continue;
      const overlap = a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
      expect(overlap).toBe(false);
    }
    expect(layoutDiagram([...nodes].reverse(), edges)).toEqual(points);
  });
});
