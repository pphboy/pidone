import { expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initialEvolutionFrame, layoutEvolution, EVOLUTION_CARD_WIDTH } from "../src/web/evolution.js";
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
