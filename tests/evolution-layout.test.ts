import { expect, it } from "vitest";
import { EVOLUTION_CARD_WIDTH, layoutEvolution, evolutionStatus } from "../src/web/evolution.js";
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
