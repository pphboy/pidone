import { expect, it } from "vitest";
import { EVOLUTION_CARD_WIDTH, EVOLUTION_WORK_GAP, layoutEvolution, evolutionStatus } from "../src/web/evolution.js";
import { Store } from "../src/server/store.js";
import { taskFixture } from "./helpers.js";
import type { EvolutionView } from "../src/shared/contracts.js";

it("uses real ancestry, shares forks, separates overlaps and reuses lanes", () => {
  const store = new Store(":memory:");
  try {
    const a = taskFixture(store), b = taskFixture(store, { status: "paused" }), c = taskFixture(store);
    const node = (id: string, parentIds: string[], project = false) => ({ id, parentIds, project, createdAt: "2026-11-10T00:00:00Z" });
    const graph: EvolutionView = {
      projectTipId: "end",
      updates: [node("a", ["start"]), node("b", ["start"]), node("merge", ["start", "a"], true),
        node("start", [], true), node("c", ["merge"]), node("end", ["merge", "c"], true)],
      tasks: [
        { taskId: a.id, baseId: "start", tipId: "merge", integrationId: "merge", updateIds: ["a"], historyUnavailable: false },
        { taskId: b.id, baseId: "start", tipId: "b", integrationId: null, updateIds: ["b"], historyUnavailable: false },
        { taskId: c.id, baseId: "merge", tipId: "end", integrationId: "end", updateIds: ["c"], historyUnavailable: false },
      ],
    };
    const layout = layoutEvolution([a, b, c], graph);
    const nodes = new Map(layout.updates.map(n => [n.id, n]));
    const cards = new Map(layout.cards.map(card => [card.task.id, card]));
    for (const edge of layout.edges) expect(nodes.get(edge.from)!.x).toBeLessThan(nodes.get(edge.to)!.x);
    expect(layout.edges.filter(edge => edge.from === "start").map(edge => edge.to)).toEqual(expect.arrayContaining(["a", "b"]));
    expect(layout.edges.some(edge => edge.from === "merge" && edge.to === "c")).toBe(true);
    expect(layout.edges.some(edge => edge.from === "b" && edge.to === "merge")).toBe(false);
    expect(cards.get(a.id)!.laneY).toBeLessThan(layout.projectY);
    expect(cards.get(b.id)!.laneY).toBeGreaterThan(layout.projectY);
    expect(cards.get(a.id)!.laneY).not.toBe(cards.get(b.id)!.laneY);
    expect(cards.get(c.id)!.laneY).toBe(cards.get(a.id)!.laneY);
    expect(cards.get(c.id)!.anchorX).toBe(nodes.get("merge")!.x);
    for (const card of layout.cards) {
      expect(card.x + EVOLUTION_CARD_WIDTH).toBeLessThanOrEqual(layout.width);
      if (card.merged) expect(card.y + card.height).toBeLessThan(card.laneY);
      else expect(card.x).toBe(card.endX);
    }
    expect(evolutionStatus({ ...a, status: "running", implementationStarted: true, mergeSha: "end" })).toBe("执行中");
  } finally { store.close(); }
});

it("keeps unavailable history disconnected and uses compact bounds for a single task", () => {
  const store = new Store(":memory:");
  try {
    const a = taskFixture(store), b = taskFixture(store);
    const graph: EvolutionView = {
      projectTipId: "start",
      updates: [{ id: "start", parentIds: ["missing"], createdAt: "2026-11-10T00:00:00Z", project: true }],
      tasks: [
        { taskId: a.id, baseId: "start", tipId: "missing-tip", integrationId: "missing-merge", updateIds: [], historyUnavailable: true },
        { taskId: b.id, baseId: "missing", tipId: null, integrationId: null, updateIds: [], historyUnavailable: true },
      ],
    };
    const layout = layoutEvolution([a, b], graph);
    expect(layout.unlinked).toEqual(expect.arrayContaining([a, b]));
    expect(layout.edges).toEqual([]);
    expect(layout.cards).toHaveLength(0);
    expect(layout.height).toBeLessThan(340);
    expect(layout.standalone).toHaveLength(2);
    for (const card of layout.standalone) expect(card.x + EVOLUTION_CARD_WIDTH).toBeLessThanOrEqual(layout.width);
    expect(layoutEvolution([a, b], { ...graph, updates: [] }).unlinked).toHaveLength(2);
  } finally { store.close(); }
});


it("compacts consecutive updates and separates overlapping same-side rails without inventing merges", () => {
  const store = new Store(":memory:");
  try {
    const a = taskFixture(store), b = taskFixture(store);
    const node = (id: string, parentIds: string[], project = false) => ({ id, parentIds, project, createdAt: "2026-11-10T00:00:00Z" });
    const graph: EvolutionView = {
      projectTipId: "base",
      updates: [node("base", [], true), node("a1", ["base"]), node("a2", ["a1"]), node("a3", ["a2"]), node("b1", ["base"])],
      tasks: [
        { taskId: a.id, baseId: "base", tipId: "a3", integrationId: null, updateIds: ["a1", "a2", "a3"], historyUnavailable: false },
        { taskId: b.id, baseId: "base", tipId: "b1", integrationId: "base", updateIds: ["b1"], historyUnavailable: false },
      ],
    };
    const layout = layoutEvolution([a, b], graph);
    const nodes = new Map(layout.updates.map(n => [n.id, n]));
    const cards = new Map(layout.cards.map(card => [card.task.id, card]));
    expect(cards.get(a.id)!.laneY).toBeGreaterThan(layout.projectY);
    expect(cards.get(b.id)!.laneY).toBeGreaterThan(layout.projectY);
    expect(cards.get(a.id)!.laneY).not.toBe(cards.get(b.id)!.laneY);
    expect(nodes.get("a3")!.x - nodes.get("a1")!.x).toBeLessThan(120);
    expect(cards.get(a.id)!.x).toBe(nodes.get("a3")!.x);
    expect(cards.get(a.id)!.x).toBeGreaterThan(nodes.get("base")!.x);
    const forks = layout.edges.filter(edge => edge.from === "base");
    expect(forks).toHaveLength(2);
    expect(forks.every(edge => edge.path.startsWith(`M${nodes.get("base")!.x} ${layout.projectY}C`))).toBe(true);
    expect(layout.edges.some(edge => edge.from === "b1" && edge.to === "base")).toBe(false);
  } finally { store.close(); }
});

const node = (id: string, parentIds: string[], project = false) => ({ id, parentIds, project, createdAt: "2026-11-10T00:00:00Z" });
const points = (path: string) => {
  const result: Array<{ x: number; y: number }> = [];
  let x = 0, y = 0;
  for (const part of path.match(/[MHC][^MHC]*/g) ?? []) {
    const values = (part.slice(1).match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
    if (part[0] === "M") { x = values[0]!; y = values[1]!; result.push({ x, y }); }
    else if (part[0] === "H") { x = values[0]!; result.push({ x, y }); }
    else {
      const [x1, y1, x2, y2, x3, y3] = values as [number, number, number, number, number, number];
      for (let i = 1; i <= 24; i++) {
        const t = i / 24, u = 1 - t;
        result.push({ x: u ** 3 * x + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t ** 3 * x3,
          y: u ** 3 * y + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t ** 3 * y3 });
      }
      x = x3; y = y3;
    }
  }
  return result;
};
const crossings = (layout: ReturnType<typeof layoutEvolution>, path: string) => {
  const samples = points(path);
  return [...layout.cards, ...layout.standalone].filter(card => samples.some(point =>
    point.x > card.x + .5 && point.x < card.x + EVOLUTION_CARD_WIDTH - .5 && point.y > card.y + .5 && point.y < card.y + card.height - .5));
};
const noOverlap = (layout: ReturnType<typeof layoutEvolution>) => {
  const cards = [...layout.cards, ...layout.standalone];
  expect(new Set(cards.map(card => card.task.id)).size).toBe(cards.length);
  for (const [index, a] of cards.entries()) for (const b of cards.slice(index + 1)) {
    const overlap = a.x < b.x + EVOLUTION_CARD_WIDTH - 1 && a.x + EVOLUTION_CARD_WIDTH - 1 > b.x &&
      a.y < b.y + b.height - 1 && a.y + a.height - 1 > b.y;
    expect(overlap, `${a.task.id} overlaps ${b.task.id}`).toBe(false);
  }
};

it("connects a real unmerged running tip with one solid track cable, clear of cross-track edges", () => {
  const store = new Store(":memory:");
  try {
    const a = taskFixture(store, { title: "执行中的真实轨道", status: "running", implementationStarted: true });
    const b = taskFixture(store, { title: "等待中的后续", status: "paused", implementationStarted: true });
    const graph: EvolutionView = {
      projectTipId: "m",
      updates: [node("p", [], true), node("a1", ["p"]), node("m", ["p", "a1"], true), node("b1", ["m"])],
      tasks: [
        { taskId: a.id, baseId: "p", tipId: "a1", integrationId: null, updateIds: ["a1"], historyUnavailable: false },
        { taskId: b.id, baseId: "m", tipId: "b1", integrationId: null, updateIds: ["b1"], historyUnavailable: false },
      ],
    };
    const layout = layoutEvolution([a, b], graph);
    const updates = new Map(layout.updates.map(update => [update.id, update]));
    const cards = new Map(layout.cards.map(card => [card.task.id, card]));
    const connector = layout.connectors.find(item => item.taskId === a.id)!;
    expect(cards.get(a.id)!.work).toBe("track");
    expect(cards.get(b.id)!.work).toBeUndefined();
    expect(connector.kind).toBe("track");
    expect(connector.startX).toBe(updates.get("a1")!.x);
    expect(connector.startY).toBe(updates.get("a1")!.y);
    expect(connector.endX).toBe(cards.get(a.id)!.x);
    expect(connector.endY).toBe(cards.get(a.id)!.y + cards.get(a.id)!.height / 2);
    expect(cards.get(a.id)!.x).toBeGreaterThan(updates.get("a1")!.x);
    // The real parent edges stay untouched; the presentation cable is not a
    // new version relation and the merged ancestor cannot replace the tip.
    expect(layout.edges.map(edge => `${edge.from}:${edge.to}`).sort()).toEqual(["a1:m", "m:b1", "p:a1", "p:m"]);
    expect(layout.edges.some(edge => edge.to === cards.get(a.id)!.task.id)).toBe(false);
    expect(cards.get(a.id)!.merged).toBe(false);
    expect(cards.get(b.id)!.x).toBe(cards.get(b.id)!.endX);
    for (const edge of layout.edges) expect(crossings(layout, edge.path)).toEqual([]);
    for (const cable of layout.connectors) expect(crossings(layout, cable.path)).toEqual([]);
    noOverlap(layout);
    const repeated = layoutEvolution([a, b], graph);
    expect(repeated.cards.map(card => [card.task.id, card.x, card.y, card.work])).toEqual(layout.cards.map(card => [card.task.id, card.x, card.y, card.work]));
    expect(repeated.connectors).toEqual(layout.connectors);
  } finally { store.close(); }
});

it("keeps a merged delivery and its later unmerged tip, while an all-merged running card uses the execution end", () => {
  const store = new Store(":memory:");
  try {
    const later = taskFixture(store, { title: "汇入后继续执行", status: "running", implementationStarted: true });
    const merged = taskFixture(store, { title: "只有已汇记录的当前工作", status: "running", implementationStarted: true });
    const graph: EvolutionView = {
      projectTipId: "p1",
      updates: [node("p", [], true), node("h1", ["p"]), node("m", ["p", "h1"], true), node("h2", ["m"]), node("i1", ["m"]), node("p1", ["m", "i1"], true)],
      tasks: [
        { taskId: later.id, baseId: "p", tipId: "h2", integrationId: "m", updateIds: ["h1", "h2"], historyUnavailable: false },
        { taskId: merged.id, baseId: "m", tipId: "i1", integrationId: "p1", updateIds: ["i1"], historyUnavailable: false },
      ],
    };
    const layout = layoutEvolution([later, merged], graph);
    const updates = new Map(layout.updates.map(update => [update.id, update]));
    const cards = new Map(layout.cards.map(card => [card.task.id, card]));
    const track = layout.connectors.find(item => item.taskId === later.id)!;
    const execution = layout.connectors.find(item => item.taskId === merged.id)!;
    expect(cards.get(later.id)!.merged).toBe(false);
    expect(cards.get(later.id)!.work).toBe("track");
    expect(track.kind).toBe("track");
    expect(track.startX).toBe(updates.get("h2")!.x);
    expect(cards.get(later.id)!.x).toBe(updates.get("h2")!.x + 28);
    expect(execution.kind).toBe("execution");
    expect(execution.startX).toBe(updates.get("p1")!.x);
    expect(execution.startY).toBe(updates.get("p1")!.y);
    expect(cards.get(merged.id)!.work).toBe("execution");
    expect(cards.get(merged.id)!.merged).toBe(true);
    expect(cards.get(merged.id)!.x).toBeGreaterThan(updates.get("p1")!.x);
    expect(layout.edges.map(edge => `${edge.from}:${edge.to}`).sort()).toEqual(["h1:m", "i1:p1", "m:h2", "m:i1", "m:p1", "p:h1", "p:m"]);
    for (const edge of layout.edges) expect(crossings(layout, edge.path)).toEqual([]);
    for (const cable of layout.connectors) expect(crossings(layout, cable.path)).toEqual([]);
    noOverlap(layout);
  } finally { store.close(); }
});

it("gives missing or untracked running cards local execution hints without inventing a mainline", () => {
  const store = new Store(":memory:");
  try {
    const merged = taskFixture(store, { title: "无新末端的执行", status: "running", implementationStarted: true });
    const fresh = taskFixture(store, { title: "可信起点尚无更新", status: "running", implementationStarted: true });
    const missing = taskFixture(store, { title: "历史缺失的执行", status: "running", implementationStarted: true });
    const untracked = taskFixture(store, { title: "没有任务记录的入口", status: "running", implementationStarted: true });
    const graph: EvolutionView = {
      projectTipId: "p1",
      updates: [node("p", [], true), node("d1", ["p"]), node("m", ["p", "d1"], true), node("c1", ["m"]), node("p1", ["m", "c1"], true)],
      tasks: [
        { taskId: merged.id, baseId: "p", tipId: "m", integrationId: "m", updateIds: ["d1"], historyUnavailable: false },
        { taskId: fresh.id, baseId: "m", tipId: null, integrationId: null, updateIds: [], historyUnavailable: false },
        { taskId: missing.id, baseId: "f".repeat(40), tipId: null, integrationId: null, updateIds: [], historyUnavailable: true },
        { taskId: untracked.id, baseId: null, tipId: null, integrationId: null, updateIds: [], historyUnavailable: false },
      ],
    };
    const layout = layoutEvolution([merged, fresh, missing, untracked], graph);
    const updates = new Map(layout.updates.map(update => [update.id, update]));
    const cards = [...layout.cards, ...layout.standalone];
    const byId = new Map(cards.map(card => [card.task.id, card]));
    expect(layout.cards.map(card => card.task.id)).toEqual([merged.id]);
    expect(layout.unlinked).toEqual(expect.arrayContaining([fresh, missing, untracked]));
    expect(layout.edges.map(edge => `${edge.from}:${edge.to}`).sort()).toEqual(["d1:m", "m:p1", "p:d1", "p:m"]);
    const exec = (id: string) => layout.connectors.find(item => item.taskId === id)!;
    // A trusted base lets the card stand at the real evolution end.
    for (const id of [merged.id, fresh.id]) {
      expect(byId.get(id)!.work).toBe("execution");
      expect(exec(id).kind).toBe("execution");
      expect(exec(id).startX).toBe(updates.get("p1")!.x);
      expect(exec(id).startY).toBe(updates.get("p1")!.y);
      expect(exec(id).endX).toBe(byId.get(id)!.x);
    }
    // No base at all keeps only a short local hint, never a fake origin.
    for (const id of [missing.id, untracked.id]) {
      const card = byId.get(id)!, cable = exec(id);
      expect(card.work).toBe("execution");
      expect(cable.kind).toBe("execution");
      expect(cable.startX).toBeLessThan(card.x);
      expect(cable.startX).toBeGreaterThanOrEqual(card.x - 28);
      expect(layout.updates.some(update => update.x === cable.startX && update.y === cable.startY)).toBe(false);
      expect(cable.endY).toBe(card.y + card.height / 2);
    }
    for (const edge of layout.edges) expect(crossings(layout, edge.path)).toEqual([]);
    for (const cable of layout.connectors) expect(crossings(layout, cable.path)).toEqual([]);
    noOverlap(layout);
    expect(layout.connectors).toHaveLength(4);
  } finally { store.close(); }
});

it("uses a local end hint when the visible real tip is already covered by a historical card", () => {
  const store = new Store(":memory:");
  try {
    const paused = taskFixture(store, { title: "覆盖实时末端的暂停任务", status: "paused", implementationStarted: true });
    const fresh = taskFixture(store, { title: "等待新更新的执行", status: "running", implementationStarted: true });
    const graph: EvolutionView = {
      projectTipId: "p0",
      updates: [node("p0", [], true), node("x1", ["p0"])],
      tasks: [
        { taskId: paused.id, baseId: "p0", tipId: "x1", integrationId: null, updateIds: ["x1"], historyUnavailable: false },
        { taskId: fresh.id, baseId: "p0", tipId: null, integrationId: null, updateIds: [], historyUnavailable: false },
      ],
    };
    const layout = layoutEvolution([paused, fresh], graph);
    const pausedCard = layout.cards.find(card => card.task.id === paused.id)!;
    const freshCard = layout.standalone.find(card => card.task.id === fresh.id)!;
    const cable = layout.connectors.find(item => item.taskId === fresh.id)!;
    expect(freshCard.work).toBe("execution");
    expect(pausedCard.x).toBe(pausedCard.endX);
    expect(freshCard.x).toBeGreaterThanOrEqual(pausedCard.x + EVOLUTION_CARD_WIDTH);
    expect(cable.kind).toBe("execution");
    expect(cable.startX).toBeGreaterThanOrEqual(pausedCard.x + EVOLUTION_CARD_WIDTH);
    expect(layout.updates.some(update => update.x === cable.startX && update.y === cable.startY)).toBe(false);
    for (const edge of layout.edges) expect(crossings(layout, edge.path)).toEqual([]);
    for (const connector of layout.connectors) expect(crossings(layout, connector.path)).toEqual([]);
    noOverlap(layout);
  } finally { store.close(); }
});

it("keeps missing-history execution hints clear of unrelated cards on their right", () => {
  const store = new Store(":memory:");
  try {
    const first = taskFixture(store, { title: "左侧缺失执行", status: "running", implementationStarted: true });
    const second = taskFixture(store, { title: "右侧缺失执行", status: "running", implementationStarted: true });
    const third = taskFixture(store, { title: "更右缺失执行", status: "running", implementationStarted: true });
    const graph: EvolutionView = {
      projectTipId: null,
      updates: [],
      tasks: [first, second, third].map(task => ({ taskId: task.id, baseId: null, tipId: null, integrationId: null, updateIds: [], historyUnavailable: true })),
    };
    const layout = layoutEvolution([first, second, third], graph);
    expect(layout.cards).toHaveLength(0);
    const ordered = [...layout.standalone].sort((a, b) => a.x - b.x);
    expect(ordered).toHaveLength(3);
    const cable = (card: typeof ordered[number]) => layout.connectors.find(item => item.taskId === card.task.id)!;
    // A card to the right cannot eat the left card's local hint.
    expect(cable(ordered[0]!).startX).toBe(ordered[0]!.x - EVOLUTION_WORK_GAP);
    // A real left neighbour is still respected.
    expect(cable(ordered[1]!).startX).toBe(ordered[0]!.x + EVOLUTION_CARD_WIDTH + 8);
    expect(cable(ordered[2]!).startX).toBe(ordered[1]!.x + EVOLUTION_CARD_WIDTH + 8);
    for (const card of ordered) expect(cable(card).endX).toBe(card.x);
    for (const connector of layout.connectors) expect(crossings(layout, connector.path)).toEqual([]);
    noOverlap(layout);
  } finally { store.close(); }
});

it("starts a real track cable at the supplied unmerged tip instead of the rightmost owned update", () => {
  const store = new Store(":memory:");
  try {
    const running = taskFixture(store, { title: "多前沿执行", status: "running", implementationStarted: true });
    const chain = Array.from({ length: 10 }, (_, index) => `o${index + 1}`);
    const updates = [node("p0", [], true), node("a2", ["p0"])];
    let previous = "p0";
    for (const id of chain) { updates.push(node(id, [previous])); previous = id; }
    updates.push(node("a1", [previous]));
    const graph: EvolutionView = {
      projectTipId: "p0",
      updates,
      tasks: [{ taskId: running.id, baseId: "p0", tipId: "a2", integrationId: null, updateIds: [...chain, "a1", "a2"], historyUnavailable: false }],
    };
    const layout = layoutEvolution([running], graph);
    const points = new Map(layout.updates.map(update => [update.id, update]));
    const card = layout.cards.find(item => item.task.id === running.id)!;
    const cable = layout.connectors.find(item => item.taskId === running.id)!;
    expect(points.get("a1")!.x).toBeGreaterThan(points.get("a2")!.x);
    expect(card.work).toBe("track");
    expect(cable.kind).toBe("track");
    expect(cable.startX).toBe(points.get("a2")!.x);
    expect(cable.startY).toBe(points.get("a2")!.y);
    expect(cable.path.startsWith(`M${points.get("a2")!.x} ${points.get("a2")!.y}`)).toBe(true);
    expect(cable.startX).not.toBe(points.get("a1")!.x);
    expect(layout.edges.some(edge => edge.from === "a2")).toBe(false);
    expect(layout.edges.some(edge => edge.from === "o10" && edge.to === "a1")).toBe(true);
    for (const edge of layout.edges) expect(crossings(layout, edge.path)).toEqual([]);
    for (const connector of layout.connectors) expect(crossings(layout, connector.path)).toEqual([]);
    noOverlap(layout);
  } finally { store.close(); }
});

it("chooses the later unmerged tip over an already merged ancestor", () => {
  const store = new Store(":memory:");
  try {
    const running = taskFixture(store, { title: "汇入后仍有未汇更新", status: "running", implementationStarted: true });
    const chain = Array.from({ length: 10 }, (_, index) => `o${index + 1}`);
    const updates = [node("p0", [], true), node("p1", ["p0"], true), node("a2", ["p0"])];
    let previous = "p0";
    for (const id of chain) { updates.push(node(id, [previous])); previous = id; }
    updates.push(node("a1", [previous]), node("m", ["p1", "a1"], true));
    const graph: EvolutionView = {
      projectTipId: "p1",
      updates,
      tasks: [{
        taskId: running.id, baseId: "p0", tipId: "a2", integrationId: "m",
        updateIds: [...chain, "a1", "a2"], historyUnavailable: false,
      }],
    };
    const layout = layoutEvolution([running], graph);
    const updatesById = new Map(layout.updates.map(update => [update.id, update]));
    const card = layout.cards.find(item => item.task.id === running.id)!;
    const cable = layout.connectors.find(item => item.taskId === running.id)!;
    expect(updatesById.get("a1")!.x).toBeGreaterThan(updatesById.get("a2")!.x);
    expect(card.work).toBe("track");
    expect(cable.startX).toBe(updatesById.get("a2")!.x);
    expect(cable.startX).not.toBe(updatesById.get("a1")!.x);
    expect(layout.edges.some(edge => edge.from === "a1" && edge.to === "m")).toBe(true);
    expect(layout.edges.some(edge => edge.from === "a2" && edge.to === "m")).toBe(false);
    for (const edge of layout.edges) expect(crossings(layout, edge.path)).toEqual([]);
    for (const connector of layout.connectors) expect(crossings(layout, connector.path)).toEqual([]);
    noOverlap(layout);
  } finally { store.close(); }
});

it("does not draw a solid track cable when every supplied update is already merged", () => {
  const store = new Store(":memory:");
  try {
    const running = taskFixture(store, { title: "仅有已汇祖先的执行", status: "running", implementationStarted: true });
    const other = taskFixture(store, { title: "部分历史旁支", status: "paused", implementationStarted: true });
    const graph: EvolutionView = {
      projectTipId: "p1",
      updates: [node("p0", [], true), node("p1", ["p0"], true), node("a1", ["p0"]), node("x1", ["p0"]), node("m", ["p1", "a1"], true)],
      tasks: [
        { taskId: other.id, baseId: "p0", tipId: "x1", integrationId: null, updateIds: ["x1"], historyUnavailable: false },
        { taskId: running.id, baseId: "p0", tipId: "x1", integrationId: "m", updateIds: ["a1"], historyUnavailable: false },
      ],
    };
    const layout = layoutEvolution([running, other], graph);
    const card = layout.cards.find(item => item.task.id === running.id)!;
    const cable = layout.connectors.find(item => item.taskId === running.id)!;
    expect(card.work).toBe("execution");
    expect(cable.kind).toBe("execution");
    expect(layout.connectors.some(item => item.taskId === running.id && item.kind === "track")).toBe(false);
    expect(layout.edges.some(edge => edge.from === "a1" && edge.to === "m")).toBe(true);
    expect(layout.edges.some(edge => edge.from === "x1" && edge.to === "m")).toBe(false);
    for (const edge of layout.edges) expect(crossings(layout, edge.path)).toEqual([]);
    for (const connector of layout.connectors) expect(crossings(layout, connector.path)).toEqual([]);
    noOverlap(layout);
  } finally { store.close(); }
});

it("keeps a merged execution fallback out of historical cards when a track card blocks its start", () => {
  const store = new Store(":memory:");
  try {
    const merged = taskFixture(store, { title: "已汇执行", status: "running", implementationStarted: true, createdAt: "2026-01-01T00:00:01.000Z" });
    const track = taskFixture(store, { title: "真实轨道", status: "running", implementationStarted: true, createdAt: "2026-01-01T00:00:02.000Z" });
    const historical = taskFixture(store, { title: "历史一", status: "paused", implementationStarted: true, createdAt: "2026-01-01T00:00:03.000Z" });
    const historical2 = taskFixture(store, { title: "历史二", status: "paused", implementationStarted: true, createdAt: "2026-01-01T00:00:04.000Z" });
    const m = `${merged.id}-m`, t = `${track.id}-m`;
    const updates = [
      node("p0", [], true), node("p1", ["p0"], true), node("p2", ["p1"], true), node("p3", ["p2"], true),
      node("p4", ["p3"], true), node("p5", ["p4"], true), node("p6", ["p5"], true),
      node(`${merged.id}-u0`, ["p0"]), node(`${merged.id}-u1`, [`${merged.id}-u0`, "p4"]), node(m, ["p1", `${merged.id}-u1`], true),
      node(`${track.id}-u0`, ["p2"]), node(`${track.id}-u1`, [`${track.id}-u0`, m]), node(`${track.id}-u2`, [`${track.id}-u1`, "p6"]),
      node(t, ["p2", `${track.id}-u2`], true), node(`${track.id}-after`, [t]),
      node(`${historical.id}-u0`, ["p4"]),
      node(`${historical2.id}-u0`, ["p2"]), node(`${historical2.id}-u1`, [`${historical2.id}-u0`]), node(`${historical2.id}-m`, ["p6", `${historical2.id}-u1`], true), node(`${historical2.id}-after`, [`${historical2.id}-m`]),
    ];
    const graph: EvolutionView = {
      projectTipId: "p6",
      updates,
      tasks: [
        { taskId: merged.id, baseId: "p0", tipId: m, integrationId: m, updateIds: [`${merged.id}-u0`, `${merged.id}-u1`], historyUnavailable: false },
        { taskId: track.id, baseId: "p2", tipId: `${track.id}-after`, integrationId: t, updateIds: [`${track.id}-u0`, `${track.id}-u1`, `${track.id}-u2`, `${track.id}-after`], historyUnavailable: false },
        { taskId: historical.id, baseId: "p4", tipId: `${historical.id}-u0`, integrationId: null, updateIds: [`${historical.id}-u0`], historyUnavailable: false },
        { taskId: historical2.id, baseId: "p2", tipId: `${historical2.id}-after`, integrationId: `${historical2.id}-m`, updateIds: [`${historical2.id}-u0`, `${historical2.id}-u1`, `${historical2.id}-after`], historyUnavailable: false },
      ],
    };
    const layout = layoutEvolution([merged, track, historical, historical2], graph);
    const cards = new Map(layout.cards.map(card => [card.task.id, card]));
    const cable = layout.connectors.find(item => item.taskId === merged.id)!;
    expect(cards.get(merged.id)!.work).toBe("execution");
    expect(cards.get(track.id)!.work).toBe("track");
    expect(cable.kind).toBe("execution");
    expect(cable.path.startsWith(`M${cable.startX} ${cable.startY}`)).toBe(true);
    expect(cable.endX).toBe(cards.get(merged.id)!.x);
    expect(cable.endY).toBe(cards.get(merged.id)!.y + cards.get(merged.id)!.height / 2);
    const visibleRight = Math.max(...layout.cards.filter(card => card.work !== "execution").map(card => card.x + EVOLUTION_CARD_WIDTH));
    expect(cable.startX).toBeGreaterThanOrEqual(visibleRight);
    expect(layout.updates.some(update => update.x === cable.startX && update.y === cable.startY)).toBe(false);
    for (const edge of layout.edges) expect(crossings(layout, edge.path)).toEqual([]);
    for (const connector of layout.connectors) expect(crossings(layout, connector.path)).toEqual([]);
    noOverlap(layout);
  } finally { store.close(); }
});
