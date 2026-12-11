/** ER diagram panel (ERD-01): read-only schema diagram with pan/zoom, search, focus and layered auto layout. */
import type { CatalogColumnInfo, CatalogTableInfo, FeatureContext, FeaturePanel } from "./feature-context";
import { collectRelations, layoutDiagram, relationLabel, type ErdRelation } from "./erd-layout";

const ALL = "*";
const MIN_ZOOM = 0.15;
const MAX_ZOOM = 2.5;
const ZOOM_STEP = 1.2;
const COLLAPSE_OVER = 18;
const COLLAPSED_ROWS = 14;
const SVG_NS = "http://www.w3.org/2000/svg";
const KEY_GLYPH = '<svg viewBox="0 0 16 16"><circle cx="5" cy="8" r="3"/><path d="M8 8h7M12.5 8v2.5M14.5 8v2"/></svg>';
const LINK_GLYPH = '<svg viewBox="0 0 16 16"><path d="M6.5 9.5l3-3"/><path d="M7.5 4.5l1-1a2.5 2.5 0 0 1 3.5 3.5l-1 1"/><path d="M8.5 11.5l-1 1A2.5 2.5 0 0 1 4 9l1-1"/></svg>';
const KIND_BADGE: Record<string, string> = { v: "view", m: "matview", f: "foreign", p: "partitioned" };

interface DiagramNode {
  key: string;
  schema: string;
  table: string;
  info: CatalogTableInfo | null;
  /** External (other-schema or uncataloged) table shown only to anchor a relation. */
  ghost: boolean;
  ghostColumns: string[];
  el: HTMLElement;
  x: number;
  y: number;
  w: number;
  h: number;
  headCenter: number;
  /** Row center offset from the card top, by column name. */
  anchors: Map<string, number>;
}

interface DiagramLine {
  relation: ErdRelation;
  group: SVGGElement;
  hit: SVGPathElement;
  line: SVGPathElement;
}

interface DragState {
  mode: "card" | "pan";
  node: DiagramNode | null;
  pointerId: number;
  startX: number;
  startY: number;
  originX: number;
  originY: number;
  moved: boolean;
}

const esc = (value: unknown) =>
  String(value ?? "").replace(/[&<>"]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[char]);
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

export function createDiagramPanel(root: HTMLElement, ctx: FeatureContext): FeaturePanel {
  const uid = Math.random().toString(36).slice(2, 8);
  const marker = (name: string) => `url(#erd-${name}-${uid})`;
  const panel = document.createElement("section");
  panel.className = "erd-panel";
  panel.innerHTML = `
    <header class="erd-toolbar">
      <select class="erd-schema" aria-label="Schema"></select>
      <div class="search-wrap inline"><span data-icon>${ctx.icon("search")}</span><input type="search" placeholder="Find table" aria-label="Find table" /></div>
      <span class="erd-match" aria-live="polite"></span>
      <button class="tool-button" type="button" data-action="layout" title="Re-arrange tables by relationship">Auto layout</button>
      <div class="erd-zoom" role="group" aria-label="Zoom">
        <button class="icon-button" type="button" data-action="zoom-out" title="Zoom out (-)" aria-label="Zoom out"><span data-icon>${ctx.icon("minus")}</span></button>
        <button class="erd-zoom-value" type="button" data-action="zoom-reset" title="Reset zoom to 100%">100%</button>
        <button class="icon-button" type="button" data-action="zoom-in" title="Zoom in (+)" aria-label="Zoom in"><span data-icon>${ctx.icon("plus")}</span></button>
      </div>
      <button class="tool-button" type="button" data-action="fit" title="Fit diagram (0)">Fit</button>
      <span class="erd-count"></span>
    </header>
    <div class="erd-viewport" tabindex="0" aria-label="ER diagram">
      <div class="erd-world">
        <svg class="erd-lines" xmlns="${SVG_NS}">
          <defs>
            ${["", "-active"].map((suffix) => `
              <marker id="erd-many${suffix}-${uid}" class="erd-marker${suffix}" viewBox="0 0 14 14" refX="0" refY="7" markerWidth="14" markerHeight="14" markerUnits="userSpaceOnUse" orient="auto"><path d="M12 7L0 1M12 7H0M12 7L0 13"/></marker>
              <marker id="erd-one${suffix}-${uid}" class="erd-marker${suffix}" viewBox="0 0 14 14" refX="14" refY="7" markerWidth="14" markerHeight="14" markerUnits="userSpaceOnUse" orient="auto"><path d="M5 1V13M9 1V13"/></marker>`).join("")}
          </defs>
          <g class="erd-line-layer"></g>
        </svg>
        <div class="erd-cards"></div>
      </div>
      <div class="erd-empty" hidden></div>
    </div>`;
  root.append(panel);

  const $ = <T extends Element>(selector: string) => panel.querySelector<T>(selector);
  const schemaSelect = $<HTMLSelectElement>(".erd-schema");
  const searchInput = $<HTMLInputElement>(".search-wrap input");
  const matchLabel = $<HTMLElement>(".erd-match");
  const countLabel = $<HTMLElement>(".erd-count");
  const zoomLabel = $<HTMLElement>(".erd-zoom-value");
  const viewport = $<HTMLElement>(".erd-viewport");
  const world = $<HTMLElement>(".erd-world");
  const svg = $<SVGSVGElement>(".erd-lines");
  const lineLayer = $<SVGGElement>(".erd-line-layer");
  const cardLayer = $<HTMLElement>(".erd-cards");
  const emptyState = $<HTMLElement>(".erd-empty");

  let nodes = new Map<string, DiagramNode>();
  let lines: DiagramLine[] = [];
  const view = { x: 0, y: 0, k: 1 };
  const expanded = new Set<string>();
  let connection: string | null = null;
  let schemaChoice: string | null = null;
  let renderedView = "";
  let focusKey: string | null = null;
  let matches: string[] = [];
  let matchIndex = 0;
  let drag: DragState | null = null;
  let suppressClick = false;
  let frame = 0;
  let movingTimer = 0;
  let pendingRender = false;

  const listeners = new AbortController();
  const on = <K extends keyof HTMLElementEventMap>(target: HTMLElement, type: K, handler: (event: HTMLElementEventMap[K]) => void, passive = true) =>
    target.addEventListener(type, handler, { signal: listeners.signal, passive });
  const resizeObserver = new ResizeObserver(() => {
    if (pendingRender && viewport.clientWidth) render();
  });
  resizeObserver.observe(viewport);

  // ---- data -------------------------------------------------------------

  function availableSchemas(): string[] {
    const listed = ctx.schemas();
    if (listed.length) return listed;
    return [...new Set(Object.values(ctx.catalog().tables).map((info) => info.schema))].sort();
  }

  function currentSchema(): string {
    const wanted = schemaChoice ?? ctx.selectedSchema() ?? ALL;
    const schemas = availableSchemas();
    return wanted === ALL || schemas.includes(wanted) ? wanted : schemas[0] ?? ALL;
  }

  const storageKey = () => `quarry:erd:${ctx.connectionKey()}:${currentSchema()}`;

  function loadPositions(): Record<string, [number, number]> {
    try {
      const parsed: unknown = JSON.parse(localStorage.getItem(storageKey()) || "{}");
      return parsed && typeof parsed === "object" ? (parsed as Record<string, [number, number]>) : {};
    } catch {
      return {};
    }
  }

  function savePositions() {
    const positions: Record<string, [number, number]> = {};
    for (const node of nodes.values()) positions[node.key] = [Math.round(node.x), Math.round(node.y)];
    try {
      localStorage.setItem(storageKey(), JSON.stringify(positions));
    } catch {
      ctx.toast("Could not save diagram positions", "error");
    }
  }

  // ---- rendering --------------------------------------------------------

  function cardHtml(node: DiagramNode): string {
    const info = node.info;
    const columns: CatalogColumnInfo[] = node.ghost
      ? node.ghostColumns.map((name) => info?.columns.find((column) => column.name === name) ?? { name, type: "" })
      : info?.columns ?? [];
    const pk = new Set([...(info?.primaryKey ?? []), ...columns.filter((column) => column.primaryKey).map((column) => column.name)]);
    const fk = new Set((info?.constraints ?? []).filter((constraint) => constraint.type === "f").flatMap((constraint) => constraint.columns ?? []));
    const collapsible = !node.ghost && columns.length > COLLAPSE_OVER;
    const shown = collapsible && !expanded.has(node.key)
      ? columns.filter((column, index) => index < COLLAPSED_ROWS || pk.has(column.name) || fk.has(column.name))
      : columns;
    const badge = node.ghost ? "external" : KIND_BADGE[info?.relkind ?? ""];
    const showSchema = node.ghost || currentSchema() === ALL;
    const rows = shown.map((column) => {
      const glyph = pk.has(column.name) ? `<span class="erd-glyph is-pk" title="Primary key">${KEY_GLYPH}</span>`
        : fk.has(column.name) ? `<span class="erd-glyph is-fk" title="Foreign key">${LINK_GLYPH}</span>`
        : '<span class="erd-glyph"></span>';
      const nullable = column.nullable ? '<i class="erd-null" title="Nullable">?</i>' : "";
      return `<div class="erd-row" data-column="${esc(column.name)}">${glyph}<span class="erd-col-name">${esc(column.name)}</span><span class="erd-col-type">${esc(column.type)}${nullable}</span></div>`;
    });
    if (collapsible) {
      const hidden = columns.length - shown.length;
      rows.push(`<button type="button" class="erd-more">${hidden ? `${hidden} more` : "Show fewer"}</button>`);
    }
    return `
      <div class="erd-card-head" title="${esc(node.key)} · double-click to open">
        ${showSchema ? `<span class="erd-card-schema">${esc(node.schema)}.</span>` : ""}<span class="erd-card-name">${esc(node.table)}</span>
        ${badge ? `<span class="erd-badge">${badge}</span>` : ""}
      </div>
      <div class="erd-rows">${rows.join("")}</div>`;
  }

  function measure(node: DiagramNode) {
    node.w = node.el.offsetWidth;
    node.h = node.el.offsetHeight;
    const head = node.el.querySelector<HTMLElement>(".erd-card-head");
    node.headCenter = head ? head.offsetTop + head.offsetHeight / 2 : 16;
    node.anchors = new Map();
    for (const row of node.el.querySelectorAll<HTMLElement>(".erd-row")) {
      node.anchors.set(row.dataset.column, row.offsetTop + row.offsetHeight / 2);
    }
  }

  function placeCard(node: DiagramNode) {
    node.el.style.transform = `translate(${node.x}px, ${node.y}px)`;
  }

  function createNode(key: string, info: CatalogTableInfo | null, ghostColumns: string[] | null): DiagramNode {
    const dot = key.indexOf(".");
    const el = document.createElement("div");
    el.dataset.key = key;
    const node: DiagramNode = {
      key,
      schema: info?.schema ?? key.slice(0, dot),
      table: info?.table ?? key.slice(dot + 1),
      info,
      ghost: Boolean(ghostColumns),
      ghostColumns: ghostColumns ?? [],
      el,
      x: 0, y: 0, w: 0, h: 0, headCenter: 16,
      anchors: new Map()
    };
    const kind = info?.relkind === "v" || info?.relkind === "m" ? " is-view" : "";
    el.className = `erd-card${node.ghost ? " is-ghost" : kind}`;
    el.innerHTML = cardHtml(node);
    return node;
  }

  /** Lays out `targets` (all nodes, or only unplaced ones appended below the placed ones). */
  function placeNodes(targets: DiagramNode[]) {
    if (!targets.length) return;
    const targetKeys = new Set(targets.map((node) => node.key));
    const placed = [...nodes.values()].filter((node) => !targetKeys.has(node.key));
    const points = layoutDiagram(
      targets.map((node) => ({ key: node.key, width: node.w, height: node.h })),
      lines.map(({ relation }) => ({ from: relation.from, to: relation.to }))
    );
    const offsetX = placed.length ? Math.min(...placed.map((node) => node.x)) : 0;
    const offsetY = placed.length ? Math.max(...placed.map((node) => node.y + node.h)) + 100 : 0;
    for (const node of targets) {
      node.x = points[node.key].x + offsetX;
      node.y = points[node.key].y + offsetY;
      placeCard(node);
    }
  }

  function createLine(relation: ErdRelation): DiagramLine {
    const group = document.createElementNS(SVG_NS, "g");
    group.setAttribute("class", "erd-rel");
    const title = document.createElementNS(SVG_NS, "title");
    title.textContent = `${relationLabel(relation)}\n${relation.name}`;
    const hit = document.createElementNS(SVG_NS, "path");
    hit.setAttribute("class", "erd-rel-hit");
    const line = document.createElementNS(SVG_NS, "path");
    line.setAttribute("class", "erd-rel-line");
    group.append(title, hit, line);
    return { relation, group, hit, line };
  }

  function linePath(relation: ErdRelation): string {
    const from = nodes.get(relation.from);
    const to = nodes.get(relation.to);
    const y1 = from.y + (from.anchors.get(relation.columns[0]) ?? from.headCenter);
    const y2 = to.y + (to.anchors.get(relation.foreignColumns[0]) ?? to.headCenter);
    if (from !== to && from.x + from.w + 28 <= to.x) {
      const x1 = from.x + from.w, x2 = to.x, bend = Math.max(36, (x2 - x1) / 2);
      return `M${x1} ${y1}C${x1 + bend} ${y1} ${x2 - bend} ${y2} ${x2} ${y2}`;
    }
    if (from !== to && to.x + to.w + 28 <= from.x) {
      const x1 = from.x, x2 = to.x + to.w, bend = Math.max(36, (x1 - x2) / 2);
      return `M${x1} ${y1}C${x1 - bend} ${y1} ${x2 + bend} ${y2} ${x2} ${y2}`;
    }
    // Overlapping columns or self reference: loop out on the right side.
    const x1 = from.x + from.w, x2 = to.x + to.w, loop = Math.max(x1, x2) + 48;
    return `M${x1} ${y1}C${loop} ${y1} ${loop} ${y2} ${x2} ${y2}`;
  }

  function drawLines() {
    if (!nodes.size) return;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const node of nodes.values()) {
      minX = Math.min(minX, node.x);
      minY = Math.min(minY, node.y);
      maxX = Math.max(maxX, node.x + node.w);
      maxY = Math.max(maxY, node.y + node.h);
    }
    // Size the SVG to the content so stroke hit-testing (tooltips) works everywhere.
    const pad = 120;
    const box = [minX - pad, minY - pad, maxX - minX + pad * 2, maxY - minY + pad * 2];
    svg.setAttribute("viewBox", box.join(" "));
    Object.assign(svg.style, { left: `${box[0]}px`, top: `${box[1]}px`, width: `${box[2]}px`, height: `${box[3]}px` });
    for (const item of lines) {
      const d = linePath(item.relation);
      item.line.setAttribute("d", d);
      item.hit.setAttribute("d", d);
    }
  }

  function scheduleLines() {
    if (!frame) frame = requestAnimationFrame(() => {
      frame = 0;
      drawLines();
    });
  }

  function showEmpty(message: string) {
    nodes = new Map();
    lines = [];
    cardLayer.replaceChildren();
    lineLayer.replaceChildren();
    emptyState.textContent = message;
    emptyState.hidden = false;
    world.hidden = true;
  }

  function render() {
    if (!viewport.clientWidth) {
      pendingRender = true;
      return;
    }
    pendingRender = false;
    const connected = ctx.connected();
    for (const control of panel.querySelectorAll<HTMLButtonElement | HTMLInputElement | HTMLSelectElement>(".erd-toolbar button, .erd-toolbar input, .erd-toolbar select")) {
      control.disabled = !connected;
    }
    schemaSelect.hidden = !connected;
    if (!connected) {
      countLabel.textContent = "";
      matchLabel.textContent = "";
      return showEmpty("Connect to see the diagram");
    }

    const schema = currentSchema();
    schemaSelect.innerHTML = [`<option value="${ALL}">All schemas</option>`, ...availableSchemas().map((name) => `<option value="${esc(name)}">${esc(name)}</option>`)].join("");
    schemaSelect.value = schema;

    const catalog = ctx.catalog().tables;
    const inView = (key: string) => Boolean(catalog[key]) && (schema === ALL || catalog[key].schema === schema);
    const keys = Object.keys(catalog).filter(inView).sort();
    if (!keys.length) {
      countLabel.textContent = "";
      return showEmpty(schema === ALL ? "No tables in this database" : `No tables in ${schema}`);
    }
    emptyState.hidden = true;
    world.hidden = false;

    const relations = collectRelations(catalog).filter((relation) => inView(relation.from) || inView(relation.to));
    const ghosts = new Map<string, string[]>();
    for (const relation of relations) {
      for (const [key, columns] of [[relation.from, relation.columns], [relation.to, relation.foreignColumns]] as const) {
        if (!inView(key)) ghosts.set(key, [...new Set([...(ghosts.get(key) ?? []), ...columns])]);
      }
    }

    nodes = new Map();
    for (const key of keys) nodes.set(key, createNode(key, catalog[key], null));
    for (const [key, columns] of [...ghosts].sort(([a], [b]) => a.localeCompare(b))) nodes.set(key, createNode(key, catalog[key] ?? null, columns));
    cardLayer.replaceChildren(...[...nodes.values()].map((node) => node.el));
    for (const node of nodes.values()) measure(node);

    lines = relations.map(createLine);
    lineLayer.replaceChildren(...lines.map((item) => item.group));

    const saved = loadPositions();
    const fresh: DiagramNode[] = [];
    for (const node of nodes.values()) {
      const point = saved[node.key];
      if (Array.isArray(point) && Number.isFinite(point[0]) && Number.isFinite(point[1])) {
        [node.x, node.y] = point;
        placeCard(node);
      } else fresh.push(node);
    }
    placeNodes(fresh);
    if (fresh.length) savePositions();
    drawLines();

    const tableCount = nodes.size - ghosts.size;
    countLabel.textContent = `${plural(tableCount, "table")} · ${plural(lines.length, "relation")}${ghosts.size ? ` · ${ghosts.size} external` : ""}`;
    if (focusKey && !nodes.has(focusKey)) focusKey = null;
    applyFocus();
    runSearch(false);

    const viewKey = storageKey();
    if (viewKey !== renderedView) {
      renderedView = viewKey;
      fit(false);
    } else applyView(false);
  }

  // ---- view -------------------------------------------------------------

  function applyView(animate: boolean) {
    world.classList.toggle("is-animating", animate);
    if (!animate) {
      world.classList.add("is-moving");
      clearTimeout(movingTimer);
      movingTimer = window.setTimeout(() => world.classList.remove("is-moving"), 180);
    }
    world.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.k})`;
    zoomLabel.textContent = `${Math.round(view.k * 100)}%`;
  }

  function zoomAt(next: number, px: number, py: number, animate: boolean) {
    const k = clamp(next, MIN_ZOOM, MAX_ZOOM);
    view.x = px - ((px - view.x) * k) / view.k;
    view.y = py - ((py - view.y) * k) / view.k;
    view.k = k;
    applyView(animate);
  }

  const zoomBy = (factor: number) => zoomAt(view.k * factor, viewport.clientWidth / 2, viewport.clientHeight / 2, true);

  function fit(animate: boolean) {
    if (!nodes.size) return;
    const all = [...nodes.values()];
    const minX = Math.min(...all.map((node) => node.x));
    const minY = Math.min(...all.map((node) => node.y));
    const width = Math.max(...all.map((node) => node.x + node.w)) - minX;
    const height = Math.max(...all.map((node) => node.y + node.h)) - minY;
    const pad = 48;
    view.k = clamp(Math.min((viewport.clientWidth - pad * 2) / width, (viewport.clientHeight - pad * 2) / height, 1), MIN_ZOOM, MAX_ZOOM);
    view.x = (viewport.clientWidth - width * view.k) / 2 - minX * view.k;
    view.y = Math.max(pad, (viewport.clientHeight - height * view.k) / 2) - minY * view.k;
    applyView(animate);
  }

  function centerOn(node: DiagramNode) {
    view.x = viewport.clientWidth / 2 - (node.x + node.w / 2) * view.k;
    view.y = viewport.clientHeight / 2 - (node.y + Math.min(node.h, viewport.clientHeight / view.k - 80) / 2) * view.k;
    applyView(true);
  }

  // ---- focus & search ---------------------------------------------------

  function applyFocus() {
    const related = new Set<string>();
    if (focusKey) related.add(focusKey);
    for (const { relation, group, line } of lines) {
      const active = Boolean(focusKey) && (relation.from === focusKey || relation.to === focusKey);
      if (active) {
        related.add(relation.from);
        related.add(relation.to);
        lineLayer.append(group); // keep highlighted lines above the dimmed ones
      }
      group.classList.toggle("is-active", active);
      line.setAttribute("marker-start", marker(active ? "many-active" : "many"));
      line.setAttribute("marker-end", marker(active ? "one-active" : "one"));
    }
    world.classList.toggle("has-focus", Boolean(focusKey));
    for (const node of nodes.values()) {
      node.el.classList.toggle("is-focus", node.key === focusKey);
      node.el.classList.toggle("is-related", related.has(node.key));
    }
  }

  function setFocus(key: string | null) {
    focusKey = key;
    applyFocus();
  }

  function runSearch(center: boolean) {
    const query = searchInput.value.trim().toLowerCase();
    const hits = query ? [...nodes.values()].filter((node) => node.table.toLowerCase().includes(query) || node.key.toLowerCase().includes(query)) : [];
    hits.sort((a, b) => Number(!a.table.toLowerCase().startsWith(query)) - Number(!b.table.toLowerCase().startsWith(query)) || a.key.localeCompare(b.key));
    matches = hits.map((node) => node.key);
    matchIndex = matches.length ? clamp(matchIndex, 0, matches.length - 1) : 0;
    for (const node of nodes.values()) {
      node.el.classList.toggle("is-match", matches.includes(node.key));
      node.el.classList.toggle("is-current", matches[matchIndex] === node.key);
    }
    matchLabel.textContent = query ? (matches.length ? `${matchIndex + 1}/${matches.length}` : "No match") : "";
    matchLabel.classList.toggle("is-miss", Boolean(query) && !matches.length);
    if (center && matches.length) centerOn(nodes.get(matches[matchIndex]));
  }

  function autoLayout() {
    if (!nodes.size) return;
    placeNodes([...nodes.values()]);
    savePositions();
    drawLines();
    fit(true);
  }

  // ---- events -----------------------------------------------------------

  on(schemaSelect, "change", () => {
    schemaChoice = schemaSelect.value;
    focusKey = null;
    render();
  });

  on(searchInput, "input", () => {
    matchIndex = 0;
    runSearch(true);
  });

  on(searchInput, "keydown", (event) => {
    if (event.key === "Enter" && matches.length) {
      matchIndex = (matchIndex + (event.shiftKey ? matches.length - 1 : 1)) % matches.length;
      runSearch(true);
    } else if (event.key === "Escape") {
      event.stopPropagation();
      if (searchInput.value) {
        searchInput.value = "";
        runSearch(false);
      } else viewport.focus({ preventScroll: true });
    }
  });

  on(panel.querySelector<HTMLElement>(".erd-toolbar"), "click", (event) => {
    const action = (event.target as Element).closest<HTMLElement>("[data-action]")?.dataset.action;
    if (action === "layout") autoLayout();
    else if (action === "zoom-in") zoomBy(ZOOM_STEP);
    else if (action === "zoom-out") zoomBy(1 / ZOOM_STEP);
    else if (action === "zoom-reset") zoomAt(1, viewport.clientWidth / 2, viewport.clientHeight / 2, true);
    else if (action === "fit") fit(true);
  });

  on(viewport, "wheel", (event) => {
    event.preventDefault();
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? viewport.clientHeight : 1;
    if (event.ctrlKey || event.metaKey) {
      // Trackpad pinch arrives as ctrlKey wheel with small deltas; clamp mouse-wheel notches.
      const rect = viewport.getBoundingClientRect();
      zoomAt(view.k * Math.exp(-clamp(event.deltaY * unit, -60, 60) * 0.008), event.clientX - rect.left, event.clientY - rect.top, false);
    } else {
      view.x -= event.deltaX * unit;
      view.y -= event.deltaY * unit;
      applyView(false);
    }
  }, false);

  on(viewport, "pointerdown", (event) => {
    suppressClick = false;
    if (event.button !== 0 && event.button !== 1) return;
    const target = event.target as Element;
    if (target.closest(".erd-more")) return;
    const card = target.closest<HTMLElement>(".erd-card");
    const node = card && target.closest(".erd-card-head") && event.button === 0 ? nodes.get(card.dataset.key) ?? null : null;
    drag = {
      mode: node ? "card" : "pan",
      node,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originX: node ? node.x : view.x,
      originY: node ? node.y : view.y,
      moved: false
    };
    viewport.focus({ preventScroll: true });
  });

  on(viewport, "pointermove", (event) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    if (!drag.moved) {
      if (Math.hypot(dx, dy) < 3) return;
      drag.moved = true;
      // Capture only once it is a real drag, so plain clicks keep their card target.
      viewport.setPointerCapture(drag.pointerId);
      panel.classList.add(drag.mode === "card" ? "is-dragging" : "is-panning");
    }
    if (drag.node) {
      drag.node.x = drag.originX + dx / view.k;
      drag.node.y = drag.originY + dy / view.k;
      placeCard(drag.node);
      scheduleLines();
    } else {
      view.x = drag.originX + dx;
      view.y = drag.originY + dy;
      applyView(false);
    }
  });

  const endDrag = () => {
    if (!drag) return;
    if (drag.moved) {
      suppressClick = true;
      if (drag.node) savePositions();
    }
    drag = null;
    panel.classList.remove("is-dragging", "is-panning");
  };
  on(viewport, "pointerup", endDrag);
  on(viewport, "pointercancel", endDrag);

  on(viewport, "click", (event) => {
    if (suppressClick) {
      suppressClick = false;
      return;
    }
    const target = event.target as Element;
    const card = target.closest<HTMLElement>(".erd-card");
    const node = card ? nodes.get(card.dataset.key) : null;
    if (node && target.closest(".erd-more")) {
      if (expanded.has(node.key)) expanded.delete(node.key);
      else expanded.add(node.key);
      node.el.innerHTML = cardHtml(node);
      measure(node);
      runSearch(false);
      drawLines();
      return;
    }
    setFocus(node ? node.key : null);
  });

  on(viewport, "dblclick", (event) => {
    const target = event.target as Element;
    if (target.closest(".erd-more")) return;
    const node = nodes.get(target.closest<HTMLElement>(".erd-card")?.dataset.key ?? "");
    if (node) ctx.openTable(node.schema, node.table);
  });

  on(panel, "keydown", (event) => {
    const typing = (event.target as Element).closest("input, select, textarea");
    if (event.key === "Escape" && !typing) {
      setFocus(null);
      return;
    }
    if (typing || event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === "+" || event.key === "=") zoomBy(ZOOM_STEP);
    else if (event.key === "-" || event.key === "_") zoomBy(1 / ZOOM_STEP);
    else if (event.key === "0") fit(true);
    else if (event.key === "/") {
      searchInput.focus();
      searchInput.select();
    } else return;
    event.preventDefault();
  }, false);

  // ---- panel contract ---------------------------------------------------

  function pause() {
    cancelAnimationFrame(frame);
    frame = 0;
    clearTimeout(movingTimer);
    world.classList.remove("is-moving");
    endDrag();
    suppressClick = false;
  }

  return {
    refresh() {
      const key = ctx.connected() ? ctx.connectionKey() : "";
      if (key !== connection) {
        connection = key;
        schemaChoice = null;
        focusKey = null;
        renderedView = "";
        expanded.clear();
      }
      render();
    },
    pause,
    destroy() {
      pause();
      listeners.abort();
      resizeObserver.disconnect();
      panel.remove();
    }
  };
}
