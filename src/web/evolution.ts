import type { EvolutionTask, EvolutionUpdate, EvolutionView, Task } from "../shared/contracts";
import { taskCardStatusText } from "./task-status";
import { translate, type Locale } from "./i18n";
import { workspaceMessages } from "./i18n/workspace.messages";

export const evolutionStatus = (task: Task, locale: Locale = "zh-CN") =>
  task.status === "completed" && task.result ? translate(locale, workspaceMessages, "delivered") : taskCardStatusText(task, locale);
export const evolutionColor = (task: Task) => ({
  queued: "var(--aw-muted)", running: "var(--aw-active)", pausing: "var(--aw-muted)", paused: "var(--aw-attention)", failed: "var(--aw-danger)", completed: "var(--aw-success)",
})[task.status];
export interface PlacedUpdate extends EvolutionUpdate { x: number; y: number; color: string }
export interface PlacedTask {
  task: Task; history: EvolutionTask; x: number; y: number; anchorX: number; laneY: number;
  height: number; merged: boolean; endX: number;
}
export const EVOLUTION_CARD_WIDTH = 248;
export const EVOLUTION_CARD_HEIGHT = 46;
const LEFT = 48, TOP = 55, LANE = 80, BRANCH = 140, GAP = 8, MERGED_SPAN = BRANCH + EVOLUTION_CARD_WIDTH + 52;
const active = (task: Task) => task.status === "running" && task.implementationStarted === true;

/** Place supplied ancestry only; time and activity never create graph edges. */
export function layoutEvolution(tasks: Task[], view: EvolutionView) {
  // Try widening re-entry curves and jointly placing badges first. If the
  // available horizontal runs cannot accommodate every badge, retain the
  // established geometry instead of hiding a real edge or drawing through it.
  return placeEvolution(tasks, view, true) ?? placeEvolution(tasks, view, false)!;
}

function placeEvolution(tasks: Task[], view: EvolutionView, avoid: boolean) {
  const records = new Map(view.tasks.map(row => [row.taskId, row]));
  const ordered = [...tasks].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  const nodes = new Map(view.updates.map(node => [node.id, node]));
  const owners = new Map<string, Task>();
  for (const task of ordered) for (const id of records.get(task.id)?.updateIds ?? []) {
    if (nodes.has(id) && !nodes.get(id)!.project && !owners.has(id)) owners.set(id, task);
  }
  // A known base alone is not a branch. Follow only edges actually present.
  const connected = (base: string, id: string): boolean => {
    const visited = new Set<string>();
    const visit = (current: string): boolean => {
      if (current === base) return true;
      if (visited.has(current)) return false;
      visited.add(current);
      return nodes.get(current)?.parentIds.some(parent => nodes.has(parent) && visit(parent)) ?? false;
    };
    return visit(id);
  };
  const intervals = ordered.flatMap(task => {
    const history = records.get(task.id), base = history?.baseId;
    if (!history || !base || !nodes.has(base)) return [];
    const ids = history.updateIds.filter(id => owners.get(id)?.id === task.id && connected(base, id));
    if (!ids.length) return [];
    const integration = history.integrationId && nodes.get(history.integrationId);
    const integrated = !!integration && ids.some(id => integration.parentIds.includes(id));
    // A subsequent real tip remains unmerged, even if an earlier update joined.
    const merged = integrated && (!history.tipId || history.tipId === history.integrationId || connected(history.tipId, history.integrationId!));
    return [{ task, history, base, ids, merged: !!merged }];
  });
  const joined = new Set(intervals.map(row => row.task.id));
  // Longest-path constraints reserve space only for a branch, a card and a
  // real integration. Internal commits contribute a small gap, not columns.
  const extra = new Map<string, Array<{ id: string; distance: number }>>();
  for (const row of intervals) if (row.merged && row.history.integrationId) {
    const list = extra.get(row.history.integrationId) ?? [];
    list.push({ id: row.base, distance: MERGED_SPAN }); extra.set(row.history.integrationId, list);
    // A single-update branch must have a level run underneath its badge,
    // rather than placing its only vertex at the start of the badge.
    if (row.ids.length === 1) {
      const constraints = extra.get(row.ids[0]!) ?? [];
      constraints.push({ id: row.base, distance: BRANCH + EVOLUTION_CARD_WIDTH });
      extra.set(row.ids[0]!, constraints);
    }
    // A later branch from the project must start beyond this card: its curve
    // can cross all intervening lanes, not just its own lane.
    for (const other of intervals) {
      if (other.base === row.base || !nodes.get(other.base)?.project ||
          !connected(row.base, other.base) || !connected(other.base, row.history.integrationId)) continue;
      const constraints = extra.get(other.base) ?? [];
      constraints.push({ id: row.base, distance: BRANCH + EVOLUTION_CARD_WIDTH + GAP });
      extra.set(other.base, constraints);
    }
  }
  const positions = new Map<string, number>(), visiting = new Set<string>();
  function position(id: string): number {
    const known = positions.get(id); if (known !== undefined) return known;
    if (visiting.has(id)) return 0;
    visiting.add(id);
    const node = nodes.get(id)!;
    let x = 0;
    for (const parent of node.parentIds) if (nodes.has(parent)) {
      const owner = owners.get(id), row = owner && records.get(owner.id);
      const distance = row?.baseId === parent ? BRANCH
        : avoid && !node.project && nodes.get(parent)!.project ? 60
        : node.project && !nodes.get(parent)!.project ? 48
        : node.project && node.parentIds.some(id => nodes.has(id) && !nodes.get(id)!.project) ? 64 : GAP;
      x = Math.max(x, position(parent) + distance);
    }
    for (const constraint of extra.get(id) ?? []) x = Math.max(x, position(constraint.id) + constraint.distance);
    visiting.delete(id); positions.set(id, x); return x;
  }
  for (const id of nodes.keys()) position(id);
  const occupied: Record<"above" | "below", Array<Array<{ left: number; right: number }>>> = { above: [], below: [] };
  const lanes = new Map<string, number>();
  const sorted = [...intervals].sort((a, b) => position(a.base) - position(b.base) || a.task.createdAt.localeCompare(b.task.createdAt) || a.task.id.localeCompare(b.task.id));
  for (const row of sorted) {
    const start = position(row.base), end = Math.max(...row.ids.map(position), row.merged && row.history.integrationId ? position(row.history.integrationId) : 0);
    const left = start, right = row.merged ? end : end + EVOLUTION_CARD_WIDTH;
    const side = row.merged ? "above" : "below";
    let lane = 0;
    while ((occupied[side][lane] ?? []).some(item => left < item.right && right > item.left)) lane++;
    (occupied[side][lane] ??= []).push({ left, right });
    lanes.set(row.task.id, (row.merged ? -1 : 1) * (lane + 1));
  }
  const orphanLanes = new Map<string, number>();
  for (const node of nodes.values()) if (!node.project && (!owners.has(node.id) || !joined.has(owners.get(node.id)!.id))) {
    orphanLanes.set(node.id, occupied.below.length + orphanLanes.size + 1);
  }
  const projectY = TOP + occupied.above.length * LANE;
  const placed: PlacedUpdate[] = [...nodes.values()].filter(node => node.project || (owners.has(node.id) && joined.has(owners.get(node.id)!.id))).map(node => {
    const owner = owners.get(node.id), lane = owner && lanes.get(owner.id);
    return { ...node, x: LEFT + position(node.id), y: node.project ? projectY : projectY + (lane ?? orphanLanes.get(node.id) ?? 1) * LANE,
      color: node.project ? "var(--aw-secondary)" : owner ? evolutionColor(owner) : "var(--aw-muted)" };
  });
  const points = new Map(placed.map(node => [node.id, node]));
  const cards: PlacedTask[] = sorted.map(row => {
    const laneY = projectY + lanes.get(row.task.id)! * LANE;
    const endX = LEFT + Math.max(...row.ids.map(position));
    const height = active(row.task) || row.history.latestWorkerOutput ? EVOLUTION_CARD_HEIGHT : 31;
    return { task: row.task, history: row.history, anchorX: LEFT + position(row.base), laneY, endX, merged: row.merged, height,
      x: row.merged ? LEFT + position(row.base) + BRANCH : endX,
      y: row.merged ? laneY - height - 7 : laneY - height / 2 };
  });
  // A terminal task update with only project neighbours has no task-lane
  // continuity to preserve. Keep its real vertex and edges, but use a short
  // connector rather than an unlabelled excursion to the owner's distant lane.
  for (const node of placed) {
    if (node.project || !node.parentIds.length || !node.parentIds.every(id => points.get(id)?.project)) continue;
    const owner = owners.get(node.id);
    if (intervals.some(row => row.task.id === owner?.id && row.ids.length === 1 && row.merged)) continue;
    const children = placed.filter(child => child.parentIds.includes(node.id));
    if (!children.length || !children.every(child => child.project)) continue;
    const neighbours = [...node.parentIds.map(id => points.get(id)!), ...children];
    const left = Math.min(node.x, ...neighbours.map(point => point.x));
    const right = Math.max(node.x, ...neighbours.map(point => point.x));
    const y = projectY + (node.y < projectY ? -30 : 30);
    if (cards.some(card => card.x < right && card.x + EVOLUTION_CARD_WIDTH > left &&
      card.y < Math.max(y, projectY) && card.y + card.height > Math.min(y, projectY))) continue;
    node.y = y;
  }
  // Preserve a visible flat run at a task vertex where a project re-entry is
  // immediately followed by an integration. Both edges remain real edges.
  const reentryVertices = new Set(placed.filter(node => !node.project &&
    node.parentIds.some(id => points.get(id)?.project) &&
    placed.some(child => child.project && child.parentIds.includes(node.id))).map(node => node.id));
  const edgeTurn = (from: PlacedUpdate, to: PlacedUpdate) => {
    const plateau = reentryVertices.has(to.id) && from.project || reentryVertices.has(from.id) && to.project ? 12 : 0;
    return Math.max(0, Math.min(44, (to.x - from.x - plateau) / 2));
  };
  const edges = placed.flatMap(to => to.parentIds.flatMap(parent => {
    const from = points.get(parent); if (!from) return [];
    const turn = edgeTurn(from, to);
    const path = from.y === to.y ? `M${from.x} ${from.y}H${to.x}`
      : to.project ? `M${from.x} ${from.y}H${to.x - turn * 2}C${to.x - turn} ${from.y} ${to.x - turn} ${to.y} ${to.x} ${to.y}`
      : `M${from.x} ${from.y}C${from.x + turn} ${from.y} ${from.x + turn} ${to.y} ${from.x + turn * 2} ${to.y}H${to.x}`;
    return [{ from: from.id, to: to.id, color: to.project ? from.color : to.color, path, turn }];
  }));
  if (avoid) {
    // Cubic paths are monotone in x and y. Bound each short piece by its
    // endpoints; expanded boxes conservatively detect crossings, including the
    // flat portions on either side of a curve.
    const segments: Array<{ left: number; right: number; top: number; bottom: number }> = [];
    const add = (x1: number, y1: number, x2: number, y2: number) => segments.push({
      left: Math.min(x1, x2), right: Math.max(x1, x2), top: Math.min(y1, y2), bottom: Math.max(y1, y2),
    });
    for (const to of placed) for (const id of to.parentIds) {
      const from = points.get(id); if (!from) continue;
      if (from.y === to.y) { add(from.x, from.y, to.x, to.y); continue; }
      const turn = edgeTurn(from, to);
      const start = to.project ? to.x - 2 * turn : from.x;
      const end = to.project ? to.x : from.x + 2 * turn;
      if (to.project) add(from.x, from.y, start, from.y);
      else add(end, to.y, to.x, to.y);
      let px = start, py = from.y;
      for (let i = 1; i <= 32; i++) {
        const t = i / 32, u = 1 - t;
        const x = u ** 3 * start + 3 * u * u * t * (start + turn) + 3 * u * t * t * (start + turn) + t ** 3 * end;
        const y = (u ** 3 + 3 * u * u * t) * from.y + (3 * u * t * t + t ** 3) * to.y;
        add(px, py, x, y); px = x; py = y;
      }
    }
    const fixed = cards.filter(card => !card.merged);
    const intersects = (card: PlacedTask, x: number) =>
      segments.some(s => s.right > x + 1 && s.left < x + EVOLUTION_CARD_WIDTH - 1 && s.bottom > card.y + 1 && s.top < card.y + card.height - 1) ||
      fixed.some(other => other !== card && other.x < x + EVOLUTION_CARD_WIDTH + GAP && other.x + EVOLUTION_CARD_WIDTH + GAP > x && other.y < card.y + card.height && other.y + other.height > card.y);
    if (fixed.some(card => intersects(card, card.x))) return null;
    for (const card of cards.filter(card => card.merged)) {
      const integration = points.get(card.history.integrationId!);
      if (!integration) return null;
      const min = card.anchorX + 88, max = integration.x - 88 - EVOLUTION_CARD_WIDTH;
      const candidates = [card.x];
      for (let x = min; x <= max; x += 4) candidates.push(x);
      candidates.sort((a, b) => Math.abs(a - card.x) - Math.abs(b - card.x));
      const x = candidates.find(value => value >= min && value <= max && !intersects(card, value));
      if (x === undefined) return null;
      card.x = x; fixed.push(card);
    }
  }
  const unlinked = ordered.filter(task => !joined.has(task.id));
  const graphBottom = Math.max(projectY + 32, ...placed.map(node => node.y + 32), ...cards.map(card => card.y + card.height + 24));
  const standalone = unlinked.map((task, index) => ({ task, history: records.get(task.id), x: LEFT + (index % 3) * (EVOLUTION_CARD_WIDTH + 16), y: (placed.length || cards.length ? graphBottom + 24 : TOP) + Math.floor(index / 3) * (EVOLUTION_CARD_HEIGHT + 16), height: EVOLUTION_CARD_HEIGHT }));
  return { updates: placed, cards, edges, unlinked, standalone, projectY,
    width: Math.max(LEFT * 2, ...placed.map(node => node.x + LEFT), ...cards.map(card => card.x + EVOLUTION_CARD_WIDTH + LEFT), ...standalone.map(card => card.x + EVOLUTION_CARD_WIDTH + LEFT)),
    height: Math.max(graphBottom, ...standalone.map(card => card.y + card.height + 24)) };
}

/** Default framing is local and stable; callers apply it only on first load. */
export function initialEvolutionFrame(layout: ReturnType<typeof layoutEvolution>, viewport: { width: number; height: number }) {
  const running = layout.cards.filter(card => active(card.task));
  const standaloneRunning = layout.standalone.find(card => active(card.task));
  if (!running.length && standaloneRunning) return { x: standaloneRunning.x + EVOLUTION_CARD_WIDTH / 2, y: standaloneRunning.y + standaloneRunning.height / 2, zoom: 1 };
  const merged = layout.cards.filter(card => card.merged);
  const latest = [...merged].sort((a, b) => (layout.updates.find(node => node.id === b.history.integrationId)?.x ?? 0) - (layout.updates.find(node => node.id === a.history.integrationId)?.x ?? 0))[0];
  const fallback = [...layout.cards].sort((a, b) => b.endX - a.endX)[0];
  // Prefer a real shared origin when several executing branches are present;
  // task creation order alone can select an unrelated earlier branch.
  const runningTarget = [...running].sort((a, b) =>
    running.filter(card => card.anchorX === b.anchorX).length - running.filter(card => card.anchorX === a.anchorX).length || b.anchorX - a.anchorX)[0];
  const target = runningTarget ?? latest ?? fallback;
  if (!target) {
    const card = layout.standalone[0];
    return card ? { x: card.x + EVOLUTION_CARD_WIDTH / 2, y: card.y + card.height / 2, zoom: 1 } : { x: layout.width / 2, y: layout.projectY, zoom: 1 };
  }
  const group = running.length ? running.filter(card => card.anchorX === target.anchorX) : target.merged ? merged.filter(card => card.anchorX === target.anchorX) : [target];
  const left = Math.min(...group.map(card => card.x)), right = Math.max(...group.map(card => card.x + EVOLUTION_CARD_WIDTH));
  const top = Math.min(layout.projectY, ...group.map(card => card.y)), bottom = Math.max(layout.projectY, ...group.map(card => card.y + card.height));
  if (viewport.width > 500 && running.length) {
    // Include nearby integrated context only when the local group remains
    // legible and every selected badge fits in the available canvas.
    const context = [...merged].sort((a, b) => Math.abs(a.endX - target.anchorX) - Math.abs(b.endX - target.anchorX))[0];
    if (context) {
      const x1 = Math.min(target.anchorX, left, context.x), x2 = Math.max(right, context.x + EVOLUTION_CARD_WIDTH);
      const y1 = Math.min(top, context.y), y2 = Math.max(bottom, context.y + context.height);
      const zoom = Math.min(1, (viewport.width - 32) / (x2 - x1), (viewport.height - 32) / (y2 - y1));
      if (zoom >= 0.8) return { x: (x1 + x2) / 2, y: (y1 + y2) / 2, zoom };
    }
  }
  if (viewport.width <= 500 || running.length || !target.merged) {
    // Fit only the latest integrated sibling badges on narrow screens. The
    // actual canvas is narrower than the browser viewport inside the dialog.
    const zoom = viewport.width <= 500 && !running.length && target.merged && group.length > 1
      ? Math.min(1, Math.max(0.8, (viewport.width - 16) / (right - left))) : 1;
    const center = (left + right) / 2;
    // Give an unmerged badge's incoming line a little breathing room when
    // the viewport permits, without pushing the badge's right edge out.
    const narrowX = running.length && !target.merged
      ? Math.max(right - viewport.width / (2 * zoom), Math.min(center, left + viewport.width / (2 * zoom) - 12 / zoom))
      : center;
    return { x: viewport.width <= 500 ? narrowX : (Math.min(target.anchorX, left) + right) / 2, y: (top + bottom) / 2, zoom };
  }
  // Include the nearest preceding integrated badge and the actual integration
  // endpoints, rather than centering on the badges alone. Only fit this local
  // neighbourhood; long history remains reachable by panning.
  const endpoint = (card: PlacedTask) => layout.updates.find(node => node.id === card.history.integrationId)?.x ?? card.endX;
  const previous = merged.filter(card => !group.includes(card) && endpoint(card) <= target.anchorX)
    .sort((a, b) => endpoint(b) - endpoint(a));
  let localLeft = Math.min(target.anchorX, left, previous[0]?.x ?? left);
  const localRight = Math.max(right, ...group.map(endpoint));
  let localTop = top, localBottom = bottom;
  // A second preceding badge is useful context only when it doesn't force a
  // broad, unreadable overview. Keep the existing local frame otherwise.
  if (previous[1]) {
    const candidateLeft = Math.min(localLeft, previous[1].x);
    const candidateTop = Math.min(top, previous[0]?.y ?? top, previous[1].y);
    const candidateBottom = Math.max(bottom, (previous[0]?.y ?? bottom) + (previous[0]?.height ?? 0), previous[1].y + previous[1].height);
    const candidateZoom = Math.min(1, (viewport.width - 32) / (localRight - candidateLeft));
    if (candidateZoom >= 0.85 && (candidateBottom - candidateTop) * candidateZoom <= viewport.height - 32) {
      localLeft = candidateLeft; localTop = candidateTop; localBottom = candidateBottom;
    }
  }
  const zoom = Math.min(1, Math.max(0.8, (viewport.width - 32) / (localRight - localLeft)));
  return { x: (localLeft + localRight) / 2, y: (localTop + localBottom) / 2, zoom };
}
