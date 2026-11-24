import { expect, it } from "vitest";
import { layoutEvolution, evolutionStatus } from "../src/web/evolution.js";
import { Store } from "../src/server/store.js";
import { taskFixture } from "./helpers.js";
import type { EvolutionView } from "../src/shared/contracts.js";

it("orders by ancestry despite reversed times and keeps parallel task cards separate", () => {
  const store = new Store(":memory:");
  try {
    const a = taskFixture(store), b = taskFixture(store, { status: "paused" });
    const graph: EvolutionView = {
      projectTipId: "outcome",
      updates: [
        { id: "a", parentIds: ["start"], createdAt: "2026-11-10T00:00:00Z", project: false },
        { id: "b", parentIds: ["start"], createdAt: "2026-11-10T00:00:00Z", project: false },
        { id: "outcome", parentIds: ["start", "a"], createdAt: "2026-11-09T00:00:00Z", project: true },
        { id: "start", parentIds: [], createdAt: "2026-11-11T00:00:00Z", project: true },
      ],
      tasks: [
        { taskId: a.id, baseId: "start", tipId: "outcome", integrationId: "outcome", updateIds: ["a"], historyUnavailable: false },
        { taskId: b.id, baseId: "start", tipId: "b", integrationId: null, updateIds: ["b"], historyUnavailable: false },
      ],
    };
    const layout = layoutEvolution([a,b], graph);
    const nodes = new Map(layout.updates.map(node => [node.id,node]));
    for (const edge of layout.edges) expect(nodes.get(edge.from)!.x).toBeLessThan(nodes.get(edge.to)!.x);
    expect(nodes.get("a")!.x).toBe(nodes.get("b")!.x);
    expect(layout.cards[0]!.y + 110).toBeLessThan(layout.cards[1]!.y);
    expect(layout.updates.filter(node => node.id === "start")).toHaveLength(1);
    expect(evolutionStatus({ ...a, status: "running", implementationStarted: false })).toBe("待开始");
    expect(evolutionStatus({ ...a, status: "running", implementationStarted: true, mergeSha: "outcome" })).toBe("执行中");
    expect(layoutEvolution([a,b], {...graph,updates:[]}).unlinked).toHaveLength(2);
    const forked = structuredClone(graph);
    forked.updates.push(
      { id: "another-project-root", parentIds: [], createdAt: "2026-11-09T00:00:00Z", project: true },
      { id: "parallel-inside-a", parentIds: ["start"], createdAt: "2026-11-10T00:00:00Z", project: false },
    );
    forked.tasks[0]!.updateIds.push("parallel-inside-a");
    forked.updates.find(node => node.id === "outcome")!.parentIds = ["a", "parallel-inside-a"];
    const branches = layoutEvolution([a,b], forked);
    expect(new Set(branches.updates.map(node => `${node.x}:${node.y}`)).size).toBe(branches.updates.length);
    const positions = new Map(branches.updates.map(node => [node.id,node]));
    for (const edge of branches.edges) expect(positions.get(edge.from)!.x).toBeLessThan(positions.get(edge.to)!.x);
  } finally { store.close(); }
});
