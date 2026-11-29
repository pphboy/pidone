import type { EvolutionTask, EvolutionUpdate, EvolutionView, Task } from "../shared/contracts";
import { taskCardStatusText } from "./task-status";
import { translate, type Locale } from "./i18n";
import { workspaceMessages } from "./i18n/workspace.messages";

export const evolutionStatus = (task: Task, locale: Locale = "zh-CN") =>
  task.status === "completed" && task.result ? translate(locale, workspaceMessages, "delivered") : taskCardStatusText(task, locale);
export const evolutionColor = (task: Task) => ({
  queued: "var(--aw-muted)", running: "var(--aw-active)", pausing: "var(--aw-muted)", paused: "var(--aw-attention)", failed: "var(--aw-danger)", completed: "var(--aw-success)",
})[task.status];
export interface PlacedUpdate extends EvolutionUpdate {
  x: number;
  y: number;
  color: string;
}
export interface PlacedTask {
  task: Task;
  history: EvolutionTask;
  x: number;
  y: number;
  anchorX: number;
  laneY: number;
}

// Reserve a horizontal stretch for each label, not a full card-width column
// for every update. Additional updates on the same branch remain compact.
export const EVOLUTION_CARD_WIDTH = 190;
export const EVOLUTION_CARD_HEIGHT = 70;
const COLUMN = 52, LEFT = 48, CARD_OFFSET = 64, LANE_HEIGHT = 108, TOP = 80;

/** Lay out only supplied ancestry. Timestamps never determine graph order. */
export function layoutEvolution(tasks: Task[], view: EvolutionView) {
  const records = new Map(view.tasks.map(row => [row.taskId, row]));
  const ordered = [...tasks].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  const allNodes = new Map(view.updates.map(node => [node.id, node]));
  const joined = ordered.filter(task => {
    const base = records.get(task.id)?.baseId;
    return !!base && allNodes.has(base);
  });
  const owners = new Map<string, Task>();
  for (const task of joined) {
    const row = records.get(task.id)!;
    for (const id of row.updateIds) if (!owners.has(id)) owners.set(id, task);
  }
  const referenced = new Set(view.tasks.flatMap(row => [row.baseId, row.tipId, row.integrationId, ...row.updateIds].filter((id): id is string => !!id)));
  const nodes = new Map(view.updates.filter(node => node.project || referenced.has(node.id)).map(node => [node.id, node]));
  const ranks = new Map<string, number>();
  const columns = new Map<string, Set<number>>();
  function rank(id: string): number {
    const existing = ranks.get(id);
    if (existing !== undefined) return existing;
    const node = nodes.get(id)!;
    const parents = node.parentIds.filter(parent => nodes.has(parent));
    let value = parents.length ? Math.max(...parents.map(rank)) + 1 : 0;
    const owner = owners.get(id);
    const base = owner && records.get(owner.id)?.baseId;
    // The first actual edge out of the base must accommodate the label.
    if (base && parents.includes(base)) value = Math.max(value, rank(base) + Math.ceil((CARD_OFFSET + EVOLUTION_CARD_WIDTH + 60) / COLUMN));
    const lane = node.project ? "project" : owner?.id ?? `unowned:${id}`;
    const used = columns.get(lane) ?? new Set<number>();
    while (used.has(value)) value++;
    used.add(value);
    columns.set(lane, used);
    ranks.set(id, value);
    return value;
  }
  // Rank every node first, so lane assignment cannot affect the topology.
  for (const id of nodes.keys()) rank(id);
  const intervals = joined.map(task => {
    const history = records.get(task.id)!;
    const base = ranks.get(history.baseId!)!;
    const positions = history.updateIds.flatMap(id => ranks.has(id) && owners.get(id)?.id === task.id ? [ranks.get(id)!] : []);
    // A missing integration or tip is not evidence of an edge or an endpoint.
    const integration = history.integrationId && ranks.get(history.integrationId);
    if (typeof integration === "number") positions.push(integration);
    const start = Math.min(base, ...positions), end = Math.max(base, ...positions);
    const merged = !!history.integrationId && history.updateIds.some(id =>
      owners.get(id)?.id === task.id && nodes.get(history.integrationId!)?.parentIds.includes(id));
    return { task, history, base, start, end, merged };
  }).sort((a, b) => a.start - b.start || a.task.createdAt.localeCompare(b.task.createdAt) || a.task.id.localeCompare(b.task.id));

  const occupied: Record<"above" | "below", Array<Array<{ left: number; right: number }>>> = { above: [], below: [] };
  const laneIndex = new Map<string, number>();
  for (const interval of intervals) {
    const left = LEFT + interval.start * COLUMN;
    const right = Math.max(LEFT + interval.end * COLUMN, LEFT + interval.base * COLUMN + CARD_OFFSET + EVOLUTION_CARD_WIDTH);
    const side = interval.merged ? "above" : "below";
    let lane = 0;
    while ((occupied[side][lane] ?? []).some(item => left < item.right && right > item.left)) lane++;
    (occupied[side][lane] ??= []).push({ left, right });
    laneIndex.set(interval.task.id, (side === "above" ? -1 : 1) * (lane + 1));
  }
  // Unowned non-project records must not be silently promoted to project history.
  const orphanLanes = new Map<string, number>();
  for (const node of nodes.values()) if (!node.project && !owners.has(node.id)) {
    orphanLanes.set(node.id, occupied.below.length + orphanLanes.size + 1);
  }
  const projectY = TOP + occupied.above.length * LANE_HEIGHT;
  const laneY = (lane: number) => projectY + lane * LANE_HEIGHT;
  const placed: PlacedUpdate[] = [...nodes.values()].map(node => {
    const owner = owners.get(node.id);
    const lane = owner ? laneIndex.get(owner.id) : orphanLanes.get(node.id);
    return { ...node, x: LEFT + rank(node.id) * COLUMN, y: node.project ? projectY : laneY(lane!), color: node.project ? "var(--aw-secondary)" : owner ? evolutionColor(owner) : "var(--aw-muted)" };
  });
  const points = new Map(placed.map(node => [node.id, node]));
  const cards: PlacedTask[] = intervals.map(({ task, history, base }) => {
    const y = laneY(laneIndex.get(task.id)!);
    const first = history.updateIds.map(id => points.get(id)).filter((node): node is PlacedUpdate => !!node && owners.get(node.id)?.id === task.id).sort((a, b) => a.x - b.x)[0];
    // The first real branch edge reserves a horizontal stretch for the card.
    // When no update is available, keep the disconnected label near its base.
    const x = first ? Math.max(LEFT + base * COLUMN + CARD_OFFSET, first.x - EVOLUTION_CARD_WIDTH) : LEFT + base * COLUMN + CARD_OFFSET;
    return { task, history, anchorX: LEFT + base * COLUMN, laneY: y, x, y: y < projectY ? y - EVOLUTION_CARD_HEIGHT - 8 : y + 8 };
  });
  const edges = placed.flatMap(to => to.parentIds.flatMap(parent => {
    const from = points.get(parent);
    if (!from) return [];
    const turn = Math.min(60, (to.x - from.x) / 2);
    const path = from.y === to.y ? `M${from.x} ${from.y}H${to.x}`
      : to.project ? `M${from.x} ${from.y}H${to.x - turn * 2}C${to.x - turn} ${from.y} ${to.x - turn} ${to.y} ${to.x} ${to.y}`
      : `M${from.x} ${from.y}C${from.x + turn} ${from.y} ${from.x + turn} ${to.y} ${from.x + turn * 2} ${to.y}H${to.x}`;
    return [{ from: from.id, to: to.id, color: to.project ? from.color : to.color, path }];
  }));
  return {
    updates: placed, cards, edges,
    unlinked: ordered.filter(task => !joined.includes(task)),
    projectY,
    width: Math.max(LEFT * 2, ...placed.map(node => node.x + LEFT), ...cards.map(card => card.x + EVOLUTION_CARD_WIDTH + LEFT)),
    height: Math.max(projectY + 32, ...placed.map(node => node.y + 32), ...cards.map(card => card.y + EVOLUTION_CARD_HEIGHT + 24)),
  };
}
