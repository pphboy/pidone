import { expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initialEvolutionFrame, layoutEvolution, EVOLUTION_CARD_WIDTH } from "../src/web/evolution.js";
import { Store } from "../src/server/store.js";
import { taskFixture } from "./helpers.js";
import type { Task, EvolutionView } from "../src/shared/contracts.js";
import fixture from "./fixtures/evolution-tree/history-820a580.json";

const node = (id: string, parentIds: string[], project = false) => ({ id, parentIds, project, createdAt: "2026-01-01" });

it("frames the frozen shared-base pair by real integration order, not task activity time", () => {
  const layout = layoutEvolution(fixture.tasks as Task[], fixture.evolution as EvolutionView);
  const a = layout.cards.find(c => c.task.id === "T-1d02e9690428")!;
  const b = layout.cards.find(c => c.task.id === "T-07e4a7a05b86")!;
  const nodes = new Map(layout.updates.map(n => [n.id, n]));
  expect(a.anchorX).toBe(b.anchorX);
  expect(a.laneY).not.toBe(b.laneY);
  expect(nodes.get(a.history.integrationId!)!.x).toBeLessThan(nodes.get(b.history.integrationId!)!.x);
  for (const width of [300, 974]) {
    const frame = initialEvolutionFrame(layout, { width, height: 500 });
    if (width === 300) expect(frame.zoom).toBe(1);
    for (const card of [a, b]) {
      expect(card.x).toBeGreaterThanOrEqual(frame.x - width / (2 * frame.zoom));
      expect(card.x + EVOLUTION_CARD_WIDTH).toBeLessThanOrEqual(frame.x + width / (2 * frame.zoom));
    }
    expect(layout.projectY).toBeGreaterThanOrEqual(frame.y - 250);
    expect(layout.projectY).toBeLessThanOrEqual(frame.y + 250);
    if (width === 974) {
      const preceding = layout.cards.find(c => c.task.id === "T-b98123f177bd")!;
      expect(preceding.x).toBeGreaterThanOrEqual(frame.x - width / (2 * frame.zoom));
      const earlier = layout.cards.filter(c => c.merged && c.anchorX !== a.anchorX && (nodes.get(c.history.integrationId!)?.x ?? Infinity) <= a.anchorX)
        .sort((x, y) => nodes.get(y.history.integrationId!)!.x - nodes.get(x.history.integrationId!)!.x).slice(0, 2);
      expect(earlier).toHaveLength(2);
      expect(frame.zoom).toBeGreaterThanOrEqual(0.85);
      for (const card of earlier) expect(card.x).toBeGreaterThanOrEqual(frame.x - width / (2 * frame.zoom));
      for (const card of [a, b]) expect(nodes.get(card.history.integrationId!)!.x).toBeLessThanOrEqual(frame.x + width / (2 * frame.zoom));
    }
  }
});

it("preserves the two cross-track connections before the frozen shared branch", () => {
  const layout = layoutEvolution(fixture.tasks as Task[], fixture.evolution as EvolutionView);
  const edge = (from: string, to: string) => layout.edges.find(e => e.from.startsWith(from) && e.to.startsWith(to));
  // The first is a merge from project into an existing task; the second is a
  // subsequent update on that same task based on the project's integration.
  expect(edge("ffee97ec67", "6358b16b0d")).toBeDefined();
  expect(edge("63b71d6051", "6358b16b0d")).toBeDefined();
  const existing = layout.updates.find(n => n.id.startsWith("6358b16b0d"))!;
  const previous = layout.updates.find(n => n.id.startsWith("63b71d6051"))!;
  expect(existing.y).toBe(previous.y);
  const terminal = layout.updates.find(n => n.id.startsWith("a3cbbe3196"))!;
  expect(Math.abs(terminal.y - layout.projectY)).toBe(30);
  expect(edge("75c0fc67f2", "a3cbbe3196")).toBeDefined();
  expect(edge("af214671c5", "75c0fc67f2")).toBeDefined();
  expect(edge("a3cbbe3196", "39d052bf2d")).toBeDefined();
  for (const [start, vertex, end] of [["75c0fc67f2", "a3cbbe3196", "39d052bf2d"]]) {
    const incoming = edge(start!, vertex!)!, outgoing = edge(vertex!, end!)!;
    const point = (id: string) => layout.updates.find(n => n.id.startsWith(id))!;
    const flat = point(vertex!).x - point(start!).x - incoming.turn * 2 +
      point(end!).x - point(vertex!).x - outgoing.turn * 2;
    expect(flat).toBeGreaterThanOrEqual(24);
  }
  for (const [from, to] of [["ffee97ec67", "6358b16b0d"], ["75c0fc67f2", "a3cbbe3196"]]) {
    const start = layout.updates.find(n => n.id.startsWith(from!))!;
    const end = layout.updates.find(n => n.id.startsWith(to!))!;
    expect(end.x - start.x).toBeGreaterThanOrEqual(60);
  }
});

it("frames the shared running pair from the real Git fixture", () => {
  const dir = mkdtempSync(join(tmpdir(), "evolution-active-"));
  try {
    execFileSync(process.execPath, ["tests/fixtures/evolution-tree/create-active.mjs", dir]);
    const data = JSON.parse(readFileSync(join(dir, "active.json"), "utf8")) as { tasks: Task[]; evolution: EvolutionView };
    const layout = layoutEvolution(data.tasks, data.evolution);
    const pair = layout.cards.filter(c => ["T-active-drag", "T-active-browser"].includes(c.task.id));
    expect(pair).toHaveLength(2);
    expect(pair[0]!.anchorX).toBe(pair[1]!.anchorX);
    const integrated = layout.cards.find(c => c.merged)!;
    const sole = layout.updates.find(n => n.id === integrated.history.updateIds[0])!;
    expect(integrated.history.updateIds).toHaveLength(1);
    expect(sole.y).toBe(integrated.laneY);
    expect(sole.x).toBeGreaterThanOrEqual(integrated.x + EVOLUTION_CARD_WIDTH);
    for (const width of [300, 900]) {
      const height = width === 900 ? 480 : 500, frame = initialEvolutionFrame(layout, { width, height });
      expect(frame.zoom).toBeGreaterThanOrEqual(0.8);
      if (width === 300) {
        expect(frame.zoom).toBe(1);
        expect(pair[0]!.x - (frame.x - width / 2)).toBeGreaterThanOrEqual(12);
      }
      expect(layout.projectY).toBeGreaterThanOrEqual(frame.y - height / (2 * frame.zoom));
      for (const card of pair) {
        expect(card.x).toBeGreaterThanOrEqual(frame.x - width / (2 * frame.zoom));
        expect(card.x + EVOLUTION_CARD_WIDTH).toBeLessThanOrEqual(frame.x + width / (2 * frame.zoom));
        expect(card.y + card.height).toBeLessThanOrEqual(frame.y + height / (2 * frame.zoom));
      }
      if (width === 900) {
        const integrated = layout.cards.find(c => c.merged)!;
        expect(integrated.y).toBeGreaterThanOrEqual(frame.y - (height / 2 - 15) / frame.zoom);
        expect(integrated.x).toBeGreaterThanOrEqual(frame.x - (width / 2 - 15) / frame.zoom);
        expect(layout.updates.find(n => n.id === integrated.history.integrationId)!.x).toBeLessThanOrEqual(frame.x + (width / 2 - 15) / frame.zoom);
      }
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

it("does not create a branch from a base alone and retains only supplied edges", () => {
  const task = fixture.tasks[0] as Task;
  const view: EvolutionView = { projectTipId: "base", updates: [node("base", [], true), node("orphan", ["missing"])], tasks: [{ taskId: task.id, baseId: "base", tipId: "orphan", integrationId: null, updateIds: ["orphan"], historyUnavailable: true }] };
  const layout = layoutEvolution([task], view);
  expect(layout.cards).toHaveLength(0);
  expect(layout.unlinked).toEqual([task]);
  expect(layout.edges).toHaveLength(0);
});

it("retains a real merge and a later unmerged continuation as distinct edges", () => {
  const task = fixture.tasks[0] as Task;
  const view: EvolutionView = { projectTipId: "merge", updates: [node("base", [], true), node("first", ["base"]), node("merge", ["base", "first"], true), node("later", ["first"])], tasks: [{ taskId: task.id, baseId: "base", tipId: "later", integrationId: "merge", updateIds: ["first", "later"], historyUnavailable: false }] };
  const layout = layoutEvolution([task], view);
  expect(layout.cards[0]!.merged).toBe(false);
  expect(layout.cards[0]!.x).toBe(layout.updates.find(n => n.id === "later")!.x);
  expect(layout.edges.map(e => `${e.from}:${e.to}`)).toEqual(expect.arrayContaining(["first:merge", "first:later"]));
});

const frameView = (frame: { x: number; y: number; zoom: number }, viewport: { width: number; height: number }) => ({
  left: frame.x - viewport.width / (2 * frame.zoom),
  right: frame.x + viewport.width / (2 * frame.zoom),
  top: frame.y - viewport.height / (2 * frame.zoom),
  bottom: frame.y + viewport.height / (2 * frame.zoom),
});
const cardInside = (card: { x: number; y: number; height: number }, view: ReturnType<typeof frameView>) =>
  card.x >= view.left && card.x + EVOLUTION_CARD_WIDTH <= view.right && card.y >= view.top && card.y + card.height <= view.bottom;
const cableInside = (cable: { startX: number; startY: number; endX: number; endY: number }, view: ReturnType<typeof frameView>) =>
  [cable.startX, cable.endX].every(x => x >= view.left && x <= view.right) && [cable.startY, cable.endY].every(y => y >= view.top && y <= view.bottom);

it("frames mixed parallel execution with its cables on desktop and one readable pair on narrow", () => {
  const store = new Store(":memory:");
  try {
    const old = taskFixture(store, { title: "较早的真实交付", status: "completed" });
    const a = taskFixture(store, { title: "并行执行 A", status: "running", implementationStarted: true });
    const b = taskFixture(store, { title: "并行执行 B", status: "running", implementationStarted: true });
    const fresh = taskFixture(store, { title: "尚无更新的执行", status: "running", implementationStarted: true });
    const untracked = taskFixture(store, { title: "没有可信历史的执行", status: "running", implementationStarted: true });
    const graph: EvolutionView = {
      projectTipId: "shared",
      updates: [
        node("p0", [], true), node("o1", ["p0"]), node("p1", ["p0", "o1"], true),
        node("o2", ["p1"]), node("p2", ["p1", "o2"], true), node("shared", ["p2"], true),
        node("a1", ["shared"]), node("b1", ["shared"]),
      ],
      tasks: [
        { taskId: old.id, baseId: "p0", tipId: "o1", integrationId: "p1", updateIds: ["o1"], historyUnavailable: false },
        { taskId: a.id, baseId: "shared", tipId: "a1", integrationId: null, updateIds: ["a1"], historyUnavailable: false },
        { taskId: b.id, baseId: "shared", tipId: "b1", integrationId: null, updateIds: ["b1"], historyUnavailable: false },
        { taskId: fresh.id, baseId: "shared", tipId: null, integrationId: null, updateIds: [], historyUnavailable: false },
        { taskId: untracked.id, baseId: null, tipId: null, integrationId: null, updateIds: [], historyUnavailable: true },
      ],
    };
    const layout = layoutEvolution([old, a, b, fresh, untracked], graph);
    const run = new Set([a.id, b.id, fresh.id]);
    const cards = [...layout.cards, ...layout.standalone].filter(card => run.has(card.task.id));
    expect(cards).toHaveLength(3);
    expect(new Set([...layout.cards, ...layout.standalone].map(card => card.task.id)).size).toBe(5);
    expect(layout.connectors.find(item => item.taskId === a.id)!.kind).toBe("track");
    expect(layout.connectors.find(item => item.taskId === b.id)!.kind).toBe("track");
    expect(layout.connectors.find(item => item.taskId === fresh.id)!.kind).toBe("execution");
    expect(layout.connectors.find(item => item.taskId === untracked.id)!.kind).toBe("execution");
    const desktop = initialEvolutionFrame(layout, { width: 1280, height: 800 });
    expect(desktop.zoom).toBeGreaterThanOrEqual(0.8);
    const desktopView = frameView(desktop, { width: 1280, height: 800 });
    for (const card of cards) {
      expect(cardInside(card, desktopView), card.task.id).toBe(true);
      const cable = layout.connectors.find(item => item.taskId === card.task.id)!;
      expect(cableInside(cable, desktopView), card.task.id).toBe(true);
    }
    const narrow = initialEvolutionFrame(layout, { width: 360, height: 800 });
    const narrowView = frameView(narrow, { width: 360, height: 800 });
    const readable = cards.filter(card => {
      const cable = layout.connectors.find(item => item.taskId === card.task.id)!;
      return cardInside(card, narrowView) && cableInside(cable, narrowView);
    });
    expect(readable.length).toBeGreaterThanOrEqual(1);
    // Cold open lands at the work end, not on the old delivery.
    const oldCard = layout.cards.find(card => card.task.id === old.id)!;
    expect(oldCard.x + EVOLUTION_CARD_WIDTH).toBeLessThan(narrowView.left);
  } finally { store.close(); }
});

it("frames several running cards without tracks together on desktop and at least one on narrow", () => {
  const store = new Store(":memory:");
  try {
    const one = taskFixture(store, { title: "无轨执行一", status: "running", implementationStarted: true });
    const two = taskFixture(store, { title: "无轨执行二", status: "running", implementationStarted: true });
    const three = taskFixture(store, { title: "无轨执行三", status: "running", implementationStarted: true });
    const graph: EvolutionView = {
      projectTipId: "p1",
      updates: [node("p0", [], true), node("p1", ["p0"], true)],
      tasks: [one, two, three].map(task => ({ taskId: task.id, baseId: "p1", tipId: null, integrationId: null, updateIds: [], historyUnavailable: false })),
    };
    const layout = layoutEvolution([one, two, three], graph);
    expect(layout.cards).toHaveLength(0);
    expect(layout.standalone.map(card => card.task.id)).toEqual(expect.arrayContaining([one.id, two.id, three.id]));
    for (const card of layout.standalone) {
      expect(card.work).toBe("execution");
      const cable = layout.connectors.find(item => item.taskId === card.task.id)!;
      expect(cable.kind).toBe("execution");
      expect(cable.startX).toBe(layout.updates.find(update => update.id === "p1")!.x);
    }
    const desktop = initialEvolutionFrame(layout, { width: 1280, height: 800 });
    const desktopView = frameView(desktop, { width: 1280, height: 800 });
    for (const card of layout.standalone) {
      expect(cardInside(card, desktopView), card.task.id).toBe(true);
      expect(cableInside(layout.connectors.find(item => item.taskId === card.task.id)!, desktopView)).toBe(true);
    }
    const narrow = initialEvolutionFrame(layout, { width: 360, height: 800 });
    const narrowView = frameView(narrow, { width: 360, height: 800 });
    expect(layout.standalone.some(card => cardInside(card, narrowView) &&
      cableInside(layout.connectors.find(item => item.taskId === card.task.id)!, narrowView))).toBe(true);
  } finally { store.close(); }
});

it("frames the latest real integration pair on narrow, not the task with the newest activity", () => {
  const store = new Store(":memory:");
  try {
    const old = taskFixture(store, { title: "旧交付", status: "completed", updatedAt: "9999-12-31T23:59:59.999Z" });
    const a = taskFixture(store, { title: "同源成果 A", status: "completed", createdAt: "2026-01-01T00:00:01.000Z" });
    const b = taskFixture(store, { title: "同源成果 B", status: "completed", createdAt: "2026-01-01T00:00:02.000Z" });
    const graph: EvolutionView = {
      projectTipId: "ib",
      updates: [
        node("p0", [], true), node("o1", ["p0"]), node("p1", ["p0", "o1"], true),
        node("o2", ["p1"]), node("p2", ["p1", "o2"], true), node("shared", ["p2"], true),
        node("a1", ["shared"]), node("b1", ["shared"]),
        node("ia", ["shared", "a1"], true), node("ib", ["ia", "b1"], true),
      ],
      tasks: [
        { taskId: old.id, baseId: "p1", tipId: "o2", integrationId: "p2", updateIds: ["o2"], historyUnavailable: false },
        { taskId: a.id, baseId: "shared", tipId: "a1", integrationId: "ia", updateIds: ["a1"], historyUnavailable: false },
        { taskId: b.id, baseId: "shared", tipId: "b1", integrationId: "ib", updateIds: ["b1"], historyUnavailable: false },
      ],
    };
    const layout = layoutEvolution([old, a, b], graph);
    const oldCard = layout.cards.find(card => card.task.id === old.id)!;
    const pair = layout.cards.filter(card => [a.id, b.id].includes(card.task.id));
    expect(pair).toHaveLength(2);
    const narrow = initialEvolutionFrame(layout, { width: 360, height: 800 });
    const narrowView = frameView(narrow, { width: 360, height: 800 });
    for (const card of pair) expect(cardInside(card, narrowView), card.task.id).toBe(true);
    expect(oldCard.x + EVOLUTION_CARD_WIDTH).toBeLessThan(narrowView.left);
    expect(narrow.zoom).toBe(1);
    const desktop = initialEvolutionFrame(layout, { width: 1280, height: 800 });
    const desktopView = frameView(desktop, { width: 1280, height: 800 });
    for (const card of pair) expect(cardInside(card, desktopView), card.task.id).toBe(true);
    for (const id of ["shared", "ia", "ib"]) {
      const point = layout.updates.find(update => update.id === id)!;
      expect(point.x).toBeGreaterThanOrEqual(desktopView.left);
      expect(point.x).toBeLessThanOrEqual(desktopView.right);
      expect(point.y).toBeGreaterThanOrEqual(desktopView.top);
      expect(point.y).toBeLessThanOrEqual(desktopView.bottom);
    }
  } finally { store.close(); }
});

it("falls back to the latest real track, then the latest task entry, and frames a missing-history execution locally", () => {
  const store = new Store(":memory:");
  try {
    const paused = taskFixture(store, { title: "最近的真实轨道", status: "paused", implementationStarted: true });
    const trackGraph: EvolutionView = {
      projectTipId: "p0",
      updates: [node("p0", [], true), node("x1", ["p0"]), node("x2", ["x1"])],
      tasks: [{ taskId: paused.id, baseId: "p0", tipId: "x2", integrationId: null, updateIds: ["x1", "x2"], historyUnavailable: false }],
    };
    const trackLayout = layoutEvolution([paused], trackGraph);
    const trackFrame = initialEvolutionFrame(trackLayout, { width: 360, height: 800 });
    expect(cardInside(trackLayout.cards[0]!, frameView(trackFrame, { width: 360, height: 800 }))).toBe(true);

    const missing = taskFixture(store, { title: "历史缺失的当前工作", status: "running", implementationStarted: true });
    const missingGraph: EvolutionView = {
      projectTipId: "p0",
      updates: [node("p0", [], true), node("y1", ["p0"]), node("y2", ["y1"], true)],
      tasks: [{ taskId: missing.id, baseId: "f".repeat(40), tipId: null, integrationId: null, updateIds: [], historyUnavailable: true }],
    };
    const missingLayout = layoutEvolution([missing], missingGraph);
    const missingFrame = initialEvolutionFrame(missingLayout, { width: 360, height: 800 });
    const missingView = frameView(missingFrame, { width: 360, height: 800 });
    const missingCard = missingLayout.standalone.find(card => card.task.id === missing.id)!;
    expect(missingCard.work).toBe("execution");
    expect(cardInside(missingCard, missingView)).toBe(true);
    expect(cableInside(missingLayout.connectors.find(cable => cable.taskId === missing.id)!, missingView)).toBe(true);

    const early = taskFixture(store, { title: "较早入口", status: "queued", createdAt: "2026-01-01T00:00:01.000Z" });
    const late = taskFixture(store, { title: "较新入口", status: "queued", createdAt: "2026-01-02T00:00:01.000Z" });
    const entryLayout = layoutEvolution([early, late], { projectTipId: null, updates: [], tasks: [] });
    const entryFrame = initialEvolutionFrame(entryLayout, { width: 360, height: 800 });
    const lateCard = entryLayout.standalone.find(card => card.task.id === late.id)!;
    expect(cardInside(lateCard, frameView(entryFrame, { width: 360, height: 800 }))).toBe(true);
  } finally { store.close(); }
});

it("keeps a collision-routed work card readable on narrow screens instead of shrinking it behind its long cable", () => {
  const store = new Store(":memory:");
  try {
    const a = taskFixture(store, { title: "避开跨轨边的执行", status: "running", implementationStarted: true });
    const b = taskFixture(store, { title: "后续暂停任务", status: "paused", implementationStarted: true });
    const graph: EvolutionView = {
      projectTipId: "m",
      updates: [node("p", [], true), node("a1", ["p"]), node("m", ["p", "a1"], true), node("b1", ["m"])],
      tasks: [
        { taskId: a.id, baseId: "p", tipId: "a1", integrationId: null, updateIds: ["a1"], historyUnavailable: false },
        { taskId: b.id, baseId: "m", tipId: "b1", integrationId: null, updateIds: ["b1"], historyUnavailable: false },
      ],
    };
    const layout = layoutEvolution([a, b], graph);
    const cable = layout.connectors.find(item => item.taskId === a.id)!;
    expect(cable.startX).toBeLessThan(layout.cards.find(card => card.task.id === a.id)!.x - 28 - 44);
    const frame = initialEvolutionFrame(layout, { width: 360, height: 800 });
    const view = frameView(frame, { width: 360, height: 800 });
    expect(frame.zoom).toBe(1);
    expect(cardInside(layout.cards.find(card => card.task.id === a.id)!, view)).toBe(true);
    expect(cable.endX).toBeGreaterThanOrEqual(view.left);
    expect(cable.endY).toBeGreaterThanOrEqual(view.top);
    expect(cable.endY).toBeLessThanOrEqual(view.bottom);
  } finally { store.close(); }
});

it("frames the latest actual merge, not a supplied integration reference without a real merge edge", () => {
  const store = new Store(":memory:");
  try {
    const actual = taskFixture(store, { title: "真实交付", status: "completed", createdAt: "2026-01-01T00:00:01.000Z" });
    const reference = taskFixture(store, { title: "仅有引用", status: "completed", createdAt: "2026-01-01T00:00:02.000Z" });
    const spine = taskFixture(store, { title: "长旁支", status: "paused", createdAt: "2026-01-01T00:00:03.000Z" });
    const chain = Array.from({ length: 40 }, (_, index) => `c${index + 1}`);
    const updates = [node("p0", [], true), node("p1", ["p0"], true)];
    let previous = "p0";
    for (const id of chain) { updates.push(node(id, [previous])); previous = id; }
    updates.push(node("ib", [previous], true), node("a1", ["p0"]), node("ia", ["p1", "a1"], true), node("b1", [previous]));
    const graph: EvolutionView = {
      projectTipId: "ib",
      updates,
      tasks: [
        { taskId: actual.id, baseId: "p0", tipId: "a1", integrationId: "ia", updateIds: ["a1"], historyUnavailable: false },
        { taskId: reference.id, baseId: previous, tipId: "b1", integrationId: "ib", updateIds: ["b1"], historyUnavailable: false },
        { taskId: spine.id, baseId: "p0", tipId: previous, integrationId: null, updateIds: chain, historyUnavailable: false },
      ],
    };
    const layout = layoutEvolution([actual, reference, spine], graph);
    const actualCard = layout.cards.find(card => card.task.id === actual.id)!;
    const referenceCard = layout.cards.find(card => card.task.id === reference.id)!;
    expect(layout.edges.some(edge => edge.to === "ia" && edge.from === "a1")).toBe(true);
    expect(layout.edges.some(edge => edge.to === "ib" && edge.from === "b1")).toBe(false);
    const frame = initialEvolutionFrame(layout, { width: 360, height: 800 });
    const view = frameView(frame, { width: 360, height: 800 });
    expect(cardInside(actualCard, view)).toBe(true);
    expect(cardInside(referenceCard, view)).toBe(false);
  } finally { store.close(); }
});
