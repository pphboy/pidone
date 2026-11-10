import type { EvolutionTask, EvolutionUpdate, EvolutionView, Task } from "../shared/contracts";

export const evolutionStatus = (task: Task) => ({
  queued: "待开始", running: "执行中", pausing: "正在暂停", paused: "已暂停", failed: "需处理",
  completed: task.result ? "已交付" : "已完成",
})[task.status];
export const evolutionColor = (task: Task) => ({
  queued: "#8e9cac", running: "#557bc6", pausing: "#557bc6", paused: "#b28236", failed: "#b77979", completed: "#3d927b",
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

/** Stable lanes and topological columns: times label updates, never order them. */
export function layoutEvolution(tasks: Task[], view: EvolutionView) {
  const records = new Map(view.tasks.map(row => [row.taskId, row]));
  const ordered = [...tasks].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  const joined = ordered.filter(task => records.get(task.id)?.baseId && view.updates.some(node => node.id === records.get(task.id)!.baseId));
  const owners = new Map<string, Task>();
  for (const task of joined)
    for (const id of records.get(task.id)!.updateIds)
      if (!owners.has(id)) owners.set(id, task);
  const referenced = new Set(view.tasks.flatMap(row => [row.baseId, row.tipId, row.integrationId, ...row.updateIds].filter((id): id is string => !!id)));
  const nodes = new Map(view.updates.filter(node => node.project || referenced.has(node.id)).map(node => [node.id, node]));
  const ranks = new Map<string, number>();
  const columns = new Map<string, Set<number>>();
  function rank(id: string): number {
    if (ranks.has(id)) return ranks.get(id)!;
    // The server supplies an actual DAG. Missing parents lie outside its window.
    const parents = nodes.get(id)!.parentIds.filter(parent => nodes.has(parent));
    let value = parents.length ? Math.max(...parents.map(rank)) + 1 : 0;
    const node = nodes.get(id)!;
    const lane = node.project || !owners.has(id) ? "project" : owners.get(id)!.id;
    const occupied = columns.get(lane) ?? new Set<number>();
    while (occupied.has(value)) value++;
    occupied.add(value);
    columns.set(lane, occupied);
    ranks.set(id, value);
    return value;
  }
  const intervals = joined.map(task => {
    const row = records.get(task.id)!;
    const start = rank(row.baseId!), end = rank(row.integrationId || row.tipId || row.baseId!);
    return { task, start, end, center: (start + end) / 2 };
  }).sort((a,b) => a.start-b.start || a.task.createdAt.localeCompare(b.task.createdAt) || a.task.id.localeCompare(b.task.id));
  const occupied: Array<Array<{left:number;right:number}>> = [];
  const laneIndex = new Map<string, number>();
  for (const [index, interval] of intervals.entries()) {
    const center = 120 + interval.center * 54;
    const left = Math.min(120 + interval.start * 54, center - 110);
    const right = Math.max(120 + interval.end * 54, center + 110);
    let lane = index % 2;
    while ((occupied[lane] ?? []).some(item => left < item.right && right > item.left)) lane++;
    (occupied[lane] ??= []).push({ left, right });
    laneIndex.set(interval.task.id, lane);
  }
  const upper = Math.max(0, ...[...laneIndex.values()].filter(lane => lane % 2 === 0).map(lane => Math.floor(lane / 2)));
  const projectY = 202 + upper * 155;
  const lanes = new Map(joined.map(task => {
    const lane = laneIndex.get(task.id)!;
    return [task.id, projectY + (lane % 2 === 0 ? -88 - Math.floor(lane / 2)*155 : 122 + Math.floor(lane / 2)*155)];
  }));
  const placed: PlacedUpdate[] = [...nodes.values()].map(node => {
    const owner = owners.get(node.id);
    const project = node.project || !owner;
    return { ...node, x: 120 + rank(node.id) * 54, y: project ? projectY : lanes.get(owner.id)!, color: project ? "#727d90" : evolutionColor(owner) };
  });
  const points = new Map(placed.map(node => [node.id, node]));
  const cards: PlacedTask[] = intervals.map(({task, center}) => {
    const history = records.get(task.id)!;
    const first = history.updateIds.map(id => points.get(id)).find(node => node && node.y === lanes.get(task.id));
    const laneY = lanes.get(task.id)!;
    return { task, history, anchorX: first?.x ?? points.get(history.baseId!)!.x, laneY, x: 120 + center*54 - 110, y: laneY - 90 };
  });
  const edges = placed.flatMap(to => to.parentIds.flatMap(parent => {
    const from = points.get(parent);
    if (!from) return [];
    const bend = Math.max(35, (to.x - from.x) * .5);
    let path = from.y === to.y ? `M${from.x} ${from.y}H${to.x}`
      : `M${from.x} ${from.y}C${from.x + bend} ${from.y} ${to.x - bend} ${to.y} ${to.x} ${to.y}`;
    if (from.y === to.y && placed.some(node => node.y === from.y && node.x > from.x && node.x < to.x))
      path = `M${from.x} ${from.y}C${from.x + bend} ${from.y - 32} ${to.x - bend} ${to.y - 32} ${to.x} ${to.y}`;
    if (from.y !== to.y) {
      const between = cards.filter(card => card.y < Math.max(from.y, to.y) && card.y + 72 > Math.min(from.y, to.y));
      // These curves are monotone in x/y. Segment bounds conservatively detect
      // occlusion, then a rail beyond card edges keeps ancestry lines visible.
      let previous: { x: number; y: number } = from;
      let blocked = false;
      for (let step = 1; step <= 20; step++) {
        const t = step / 20, u = 1 - t;
        const point = { x: u ** 3 * from.x + 3 * u ** 2 * t * (from.x + bend) + 3 * u * t ** 2 * (to.x - bend) + t ** 3 * to.x,
          y: u ** 3 * from.y + 3 * u ** 2 * t * from.y + 3 * u * t ** 2 * to.y + t ** 3 * to.y };
        if (between.some(card => Math.min(previous.x, point.x) < card.x + 220 && Math.max(previous.x, point.x) > card.x
          && Math.min(previous.y, point.y) < card.y + 72 && Math.max(previous.y, point.y) > card.y)) blocked = true;
        previous = point;
      }
      if (blocked) {
        const owner = owners.get(to.id) ?? owners.get(from.id);
        const card = cards.find(item => item.task.id === owner?.id);
        const entering = from.y === projectY && to.y > projectY;
        const exiting = to.y === projectY && from.y > projectY;
        const candidate = card && entering ? Math.min(card.x - 12, from.x + 8)
          : card && exiting ? Math.max(card.x + 232, to.x - 8) : null;
        if (candidate !== null && between.every(item => candidate <= item.x || candidate >= item.x + 220)) {
          if (entering) path = `M${from.x} ${from.y}Q${candidate} ${from.y} ${candidate} ${from.y + 15}V${to.y - 16}Q${candidate} ${to.y} ${to.x} ${to.y}`;
          else path = `M${from.x} ${from.y}H${candidate - 10}Q${candidate} ${from.y} ${candidate} ${from.y - 16}V${to.y + 16}Q${candidate} ${to.y} ${to.x} ${to.y}`;
          return [{ from: from.id, to: to.id, color: to.y === projectY ? from.color : to.color, path }];
        }
        const rail = Math.max(from.x, to.x, ...between.map(card => card.x + 220)) + 24;
        const direction = to.y > from.y ? 1 : -1;
        path = `M${from.x} ${from.y}H${rail - 18}Q${rail} ${from.y} ${rail} ${from.y + direction * 18}V${to.y - direction * 18}Q${rail} ${to.y} ${to.x} ${to.y}`;
      }
    }
    return [{ from: from.id, to: to.id, color: to.y === projectY ? from.color : to.color,
      path }];
  }));
  return {
    updates: placed,
    cards,
    edges,
    unlinked: ordered.filter(task => !joined.includes(task)),
    projectY,
    width: Math.max(1040, ...placed.map(node => node.x + 70), ...cards.map(card => card.x + 250)),
    height: Math.max(390, ...cards.map(card => card.laneY + 80)),
  };
}
