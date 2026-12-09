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
  /** A terminal working card is drawn at the track/evolution end, not as a history label. */
  work?: "track" | "execution";
}
/** Presentation-only cable from real geometry into a terminal working card. */
export interface EvolutionConnector {
  taskId: string; kind: "track" | "execution"; path: string;
  startX: number; startY: number; endX: number; endY: number;
}
export const EVOLUTION_CARD_WIDTH = 248;
export const EVOLUTION_CARD_HEIGHT = 46;
/** Horizontal run between a real track end and the working card's left edge. */
export const EVOLUTION_WORK_GAP = 28;
const LEFT = 48, TOP = 55, LANE = 80, BRANCH = 140, GAP = 8, MERGED_SPAN = BRANCH + EVOLUTION_CARD_WIDTH + 52;
const active = (task: Task) => task.status === "running" && task.implementationStarted === true;
type Box = { left: number; right: number; top: number; bottom: number };
const box = (left: number, right: number, top: number, bottom: number): Box => ({ left, right, top, bottom });
const cardBox = (card: PlacedTask): Box => box(card.x, card.x + EVOLUTION_CARD_WIDTH, card.y, card.y + card.height);
const boxesMeet = (a: Box, b: Box) => a.left < b.right - 1 && a.right > b.left + 1 && a.top < b.bottom - 1 && a.bottom > b.top + 1;
const hitsBoxes = (segments: Box[], target: Box) => segments.some(segment => boxesMeet(segment, target));

/** A shallow, monotone cable ending horizontally at the card's left edge. */
function connector(startX: number, startY: number, endX: number, endY: number) {
  if (startY === endY) return { path: `M${startX} ${startY}H${endX}`, segments: [box(Math.min(startX, endX), Math.max(startX, endX), startY, startY)] };
  const curve = Math.max(8, Math.min(36, (endX - startX) * 0.55));
  const segments: Box[] = [];
  let px = startX, py = startY;
  for (let i = 1; i <= 24; i++) {
    const t = i / 24, u = 1 - t;
    const x = u ** 3 * startX + 3 * u * u * t * (startX + curve) + 3 * u * t * t * (endX - curve) + t ** 3 * endX;
    const y = u ** 3 * startY + 3 * u * u * t * startY + 3 * u * t * t * endY + t ** 3 * endY;
    segments.push(box(Math.min(px, x), Math.max(px, x), Math.min(py, y), Math.max(py, y))); px = x; py = y;
  }
  return { path: `M${startX} ${startY}C${startX + curve} ${startY} ${endX - curve} ${endY} ${endX} ${endY}`, segments };
}

/** A last-resort cable that leaves a blocked start vertically before running to a far card. */
function escapeConnector(startX: number, startY: number, endX: number, endY: number) {
  return {
    path: `M${startX} ${startY}C${startX} ${startY} ${startX} ${endY} ${startX} ${endY}H${endX}`,
    segments: [box(startX, startX, Math.min(startY, endY), Math.max(startY, endY)),
      box(Math.min(startX, endX), Math.max(startX, endX), endY, endY)],
  };
}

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
  // A supplied tip is the only authoritative track end. Coordinates never
  // select it, and an update already merged into the integration is not a
  // drawable current branch. The maximum position is only a fallback when the
  // history does not supply a usable unmerged tip.
  const unmergedIds = (row: (typeof intervals)[number]) => {
    const integration = row.history.integrationId ? nodes.get(row.history.integrationId) : undefined;
    return row.ids.filter(id => !integration || !connected(id, integration.id));
  };
  const solidTips = new Map<string, PlacedUpdate>();
  for (const row of intervals) {
    if (!active(row.task) || row.merged) continue;
    const ids = unmergedIds(row);
    if (!ids.length) continue;
    const supplied = row.history.tipId && ids.includes(row.history.tipId) ? row.history.tipId : undefined;
    const tip = supplied ?? ids.reduce((best, id) => position(id) > position(best) ? id : best);
    solidTips.set(row.task.id, points.get(tip)!);
  }
  const cards: PlacedTask[] = sorted.map(row => {
    const laneY = projectY + lanes.get(row.task.id)! * LANE;
    const endX = LEFT + Math.max(...row.ids.map(position));
    const height = active(row.task) || row.history.latestWorkerOutput ? EVOLUTION_CARD_HEIGHT : 31;
    // A running card is a terminal work card. A merged ancestor or a history
    // without a drawable unmerged tip is moved to the evolution end later and
    // connected with an execution cable instead.
    const work = active(row.task) ? solidTips.has(row.task.id) ? "track" : "execution" : undefined;
    return { task: row.task, history: row.history, anchorX: LEFT + position(row.base), laneY, endX, merged: row.merged, height,
      work,
      x: work === "track" ? endX + EVOLUTION_WORK_GAP : row.merged ? LEFT + position(row.base) + BRANCH : endX,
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
  // Cubic paths are monotone in x and y. Bound each short piece by its
  // endpoints; expanded boxes conservatively detect crossings, including the
  // flat portions on either side of a curve.
  const edgeSegments: Box[] = [];
  const addSegment = (x1: number, y1: number, x2: number, y2: number) => edgeSegments.push(
    box(Math.min(x1, x2), Math.max(x1, x2), Math.min(y1, y2), Math.max(y1, y2)));
  for (const to of placed) for (const id of to.parentIds) {
    const from = points.get(id); if (!from) continue;
    if (from.y === to.y) { addSegment(from.x, from.y, to.x, to.y); continue; }
    const turn = edgeTurn(from, to);
    const start = to.project ? to.x - 2 * turn : from.x;
    const end = to.project ? to.x : from.x + 2 * turn;
    if (to.project) addSegment(from.x, from.y, start, from.y);
    else addSegment(end, to.y, to.x, to.y);
    let px = start, py = from.y;
    for (let i = 1; i <= 32; i++) {
      const t = i / 32, u = 1 - t;
      const x = u ** 3 * start + 3 * u * u * t * (start + turn) + 3 * u * t * t * (start + turn) + t ** 3 * end;
      const y = (u ** 3 + 3 * u * u * t) * from.y + (3 * u * t * t + t ** 3) * to.y;
      addSegment(px, py, x, y); px = x; py = y;
    }
  }
  const connectors: EvolutionConnector[] = [];
  const connectorSegments: Box[] = [];
  const addConnector = (taskId: string, kind: EvolutionConnector["kind"], startX: number, startY: number, endX: number, endY: number) => {
    const line = connector(startX, startY, endX, endY);
    connectors.push({ taskId, kind, path: line.path, startX, startY, endX, endY });
    connectorSegments.push(...line.segments);
    return line.segments;
  };
  // A real unmerged tip is the only solid lineage cable. Keep the card beyond
  // the tip; when the tip also feeds a cross-track edge, offset the card and
  // the cable so that this real edge never has to run through the card.
  for (const card of cards.filter(item => item.work === "track")) {
    const tip = solidTips.get(card.task.id)!;
    const outgoing = edges.filter(edge => edge.from === tip.id);
    const upward = outgoing.some(edge => (points.get(edge.to)?.y ?? tip.y) < tip.y);
    const downward = outgoing.some(edge => (points.get(edge.to)?.y ?? tip.y) > tip.y);
    const far = Math.max(tip.x, ...outgoing.map(edge => points.get(edge.to)?.x ?? tip.x));
    const visible = Math.max(tip.x, ...placed.map(node => node.x));
    const xs = [...new Set([card.endX + EVOLUTION_WORK_GAP, card.endX + EVOLUTION_WORK_GAP + 44,
      far + EVOLUTION_WORK_GAP, visible + EVOLUTION_WORK_GAP])].sort((a, b) => a - b);
    const offsets = [...new Set([0, upward && !downward ? 34 : downward && !upward ? -34 : -34, 34, -68, 68, -102, 102])];
    const candidates = xs.flatMap(x => offsets.map(offset => ({ x, y: tip.y - card.height / 2 + offset })))
      .filter(candidate => candidate.y >= 8);
    const fits = (candidate: { x: number; y: number }) => {
      const rect = box(candidate.x, candidate.x + EVOLUTION_CARD_WIDTH, candidate.y, candidate.y + card.height);
      if (hitsBoxes(edgeSegments, rect) || hitsBoxes(connectorSegments, rect)) return undefined;
      if (cards.some(other => other !== card && other.work !== "execution" && boxesMeet(cardBox(other), rect))) return undefined;
      const line = connector(tip.x, tip.y, candidate.x, candidate.y + card.height / 2);
      if (cards.some(other => other !== card && other.work !== "execution" && hitsBoxes(line.segments, cardBox(other)))) return undefined;
      return line;
    };
    let selected = candidates[0]!;
    let line = fits(selected);
    for (const candidate of candidates) {
      const candidateLine = fits(candidate);
      if (candidateLine) { selected = candidate; line = candidateLine; break; }
    }
    card.x = selected.x; card.y = selected.y; card.laneY = tip.y;
    // If every local slot is occupied, move beyond the latest real content.
    // The card rectangle is then clear; if the direct cable would still meet a
    // card, leave vertically first or route around the far edge. The cable
    // always starts at the supplied tip.
    if (!line) {
      const right = Math.max(visible, tip.x,
        ...cards.filter(other => other !== card && other.work !== "execution").map(other => other.x + EVOLUTION_CARD_WIDTH),
        ...connectorSegments.map(segment => segment.right));
      const x = right + EVOLUTION_WORK_GAP;
      const obstacles = cards.filter(other => other !== card && other.work !== "execution");
      const clear = (candidate: ReturnType<typeof connector>) => !obstacles.some(other => hitsBoxes(candidate.segments, cardBox(other)));
      const horizontal = connector(tip.x, tip.y, x, tip.y);
      if (clear(horizontal)) { selected = { x, y: tip.y - card.height / 2 }; line = horizontal; }
      const centers = [
        ...obstacles.map(other => other.y - card.height / 2 - 24),
        ...obstacles.map(other => other.y + other.height + card.height / 2 + 24),
      ];
      for (const centerY of centers) {
        if (line) break;
        if (centerY - card.height / 2 < 8) continue;
        const candidate = connector(tip.x, tip.y, x, centerY);
        if (clear(candidate)) { selected = { x, y: centerY - card.height / 2 }; line = candidate; }
      }
      for (const centerY of centers) {
        if (line) break;
        if (centerY - card.height / 2 < 8) continue;
        const candidate = escapeConnector(tip.x, tip.y, x, centerY);
        if (clear(candidate)) { selected = { x, y: centerY - card.height / 2 }; line = candidate; }
      }
      if (!line) { selected = { x, y: tip.y - card.height / 2 }; line = horizontal; }
    }
    card.x = selected.x; card.y = selected.y; card.laneY = tip.y;
    connectors.push({ taskId: card.task.id, kind: "track", path: line.path, startX: tip.x, startY: tip.y, endX: card.x, endY: card.y + card.height / 2 });
    connectorSegments.push(...line.segments);
  }
  if (avoid) {
    const fixed = cards.filter(card => !card.merged && card.work !== "execution");
    const intersects = (card: PlacedTask, x: number) => {
      const rect = box(x, x + EVOLUTION_CARD_WIDTH, card.y, card.y + card.height);
      return hitsBoxes(edgeSegments, rect) || hitsBoxes(connectorSegments, rect) ||
        fixed.some(other => other !== card && boxesMeet(cardBox(other), rect));
    };
    if (fixed.some(card => intersects(card, card.x))) return null;
    for (const card of cards.filter(card => card.merged && !card.work)) {
      const integration = points.get(card.history.integrationId!);
      if (!integration) return null;
      const min = card.anchorX + 88, max = integration.x - 88 - EVOLUTION_CARD_WIDTH;
      const candidates = [card.x];
      for (let x = min; x <= max; x += 4) candidates.push(x);
      candidates.sort((a, b) => Math.abs(a - card.x) - Math.abs(b - card.x));
      const x = candidates.find(value => value >= min && value <= max && !intersects(card, value));
      if (x === undefined) return null;
      card.x = x;
    }
  }
  const rightmost = [...placed].sort((a, b) => b.x - a.x || Number(b.project) - Number(a.project))[0];
  // Running cards without a drawable unmerged tip become execution endpoints
  // at the visible end. The cable is a status hint, never a version edge.
  const executionCards = cards.filter(card => card.work === "execution");
  const unlinked = ordered.filter(task => !joined.has(task.id));
  const trustedUnlinked = unlinked.filter(task => {
    if (!active(task)) return false;
    const history = records.get(task.id), base = history?.baseId;
    return !!history && !history.historyUnavailable && !!base && points.has(base);
  });
  const terminalCards: PlacedTask[] = trustedUnlinked.map(task => {
    const history = records.get(task.id)!;
    const anchorX = points.get(history.baseId!)!.x;
    return { task, history, anchorX, laneY: projectY, endX: anchorX, merged: false, height: EVOLUTION_CARD_HEIGHT, work: "execution", x: anchorX, y: projectY };
  });
  const terminal = [...executionCards, ...terminalCards];
  if (rightmost) {
    const otherCards = cards.filter(card => card.work !== "execution");
    const maxRight = Math.max(rightmost.x, ...otherCards.map(card => card.x + EVOLUTION_CARD_WIDTH));
    // A real tip that is already covered by a task card, or immediately
    // followed by one in the cable's shallow entry corridor, is not a usable
    // cable origin: a rightward cable would enter that card. In that case the
    // visible card end is the truthful origin, with a local execution hint
    // rather than a line through the card.
    const covered = otherCards.some(card => card.x <= rightmost.x + 1 &&
      card.x + EVOLUTION_CARD_WIDTH > rightmost.x + 1 && card.y < rightmost.y && card.y + card.height > rightmost.y);
    const blocked = covered || otherCards.some(card => card.x > rightmost.x &&
      card.x <= rightmost.x + 36 && card.y < rightmost.y && card.y + card.height > rightmost.y);
    // Try the immediate evolution end first so the cable stays short; the
    // later columns are a fallback when existing cards occupy that space. Keep
    // at least one work gap beyond every visible card edge.
    const firstColumn = (blocked ? maxRight : Math.max(rightmost.x, maxRight)) + EVOLUTION_WORK_GAP;
    const columns = [firstColumn, firstColumn + EVOLUTION_CARD_WIDTH + 16];
    columns.push(columns[1]! + EVOLUTION_CARD_WIDTH + 16);
    const placedTerminal: PlacedTask[] = [];
    for (const card of terminal) {
      let picked: { x: number; y: number; line: ReturnType<typeof connector>; startX: number; startY: number } | undefined;
      for (const x of columns) {
        for (let level = 0; level < 8 && !picked; level++) {
          for (const side of [-1, 1]) {
            const centerY = rightmost.y + side * (58 + level * (card.height + 16));
            const y = centerY - card.height / 2;
            if (y < 8) continue;
            const rect = box(x, x + EVOLUTION_CARD_WIDTH, y, y + card.height);
            if (cards.some(other => other !== card && other.work !== "execution" && boxesMeet(cardBox(other), rect))) continue;
            if (placedTerminal.some(other => boxesMeet(cardBox(other), rect))) continue;
            if (hitsBoxes(edgeSegments, rect) || hitsBoxes(connectorSegments, rect)) continue;
            const startX = blocked ? maxRight : rightmost.x;
            const startY = blocked ? centerY : rightmost.y;
            const line = connector(startX, startY, x, centerY);
            if (cards.some(other => other !== card && other.work !== "execution" && hitsBoxes(line.segments, cardBox(other)))) continue;
            if (placedTerminal.some(other => hitsBoxes(line.segments, cardBox(other)))) continue;
            picked = { x, y, line, startX, startY }; break;
          }
        }
        if (picked) break;
      }
      // If the local space is unusually busy, keep the card beyond every
      // visible card edge. A horizontal local hint from that edge cannot meet
      // a card, and it stays an execution hint rather than a version origin.
      if (!picked) {
        const bottom = Math.max(rightmost.y, ...otherCards.map(other => other.y + other.height),
          ...placedTerminal.map(other => other.y + other.height));
        const y = bottom + 24;
        const centerY = y + card.height / 2;
        const x = maxRight + EVOLUTION_WORK_GAP;
        picked = { x, y, line: connector(maxRight, centerY, x, centerY), startX: maxRight, startY: centerY };
      }
      card.x = picked.x; card.y = picked.y; card.laneY = picked.y + card.height / 2;
      connectors.push({ taskId: card.task.id, kind: "execution", path: picked.line.path,
        startX: picked.startX, startY: picked.startY, endX: card.x, endY: card.laneY });
      connectorSegments.push(...picked.line.segments);
      placedTerminal.push(card);
    }
  }
  const localUnlinked = unlinked.filter(task => !trustedUnlinked.includes(task));
  const graphBottom = Math.max(projectY + 32, ...placed.map(node => node.y + 32),
    ...cards.map(card => card.y + card.height + 24), ...terminalCards.map(card => card.y + card.height + 24));
  const localCards = new Map<string, PlacedTask>();
  localUnlinked.forEach((task, index) => localCards.set(task.id, {
    task, history: records.get(task.id) ?? { taskId: task.id, baseId: null, tipId: null, integrationId: null, updateIds: [], historyUnavailable: true },
    x: LEFT + (index % 3) * (EVOLUTION_CARD_WIDTH + 16),
    y: (placed.length || cards.length || terminalCards.length ? graphBottom + 24 : TOP) + Math.floor(index / 3) * (EVOLUTION_CARD_HEIGHT + 16),
    height: EVOLUTION_CARD_HEIGHT, anchorX: LEFT + (index % 3) * (EVOLUTION_CARD_WIDTH + 16), laneY: 0, endX: 0, merged: false,
    work: active(task) ? "execution" : undefined,
  }));
  for (const card of localCards.values()) {
    card.laneY = card.y + card.height / 2;
    card.endX = card.x;
    if (!active(card.task)) continue;
    // No trustworthy base: only a local execution hint, never a fake origin.
    // Shorten it when a neighbouring entry would otherwise make the hint
    // cross that card.
    let startX = card.x - EVOLUTION_WORK_GAP;
    for (const other of [...cards, ...terminalCards, ...localCards.values()]) {
      if (other === card || other.x >= card.x || other.y >= card.laneY || other.y + other.height <= card.laneY) continue;
      startX = Math.max(startX, other.x + EVOLUTION_CARD_WIDTH + 8);
    }
    if (startX >= card.x - 4) startX = card.x - 4;
    addConnector(card.task.id, "execution", startX, card.laneY, card.x, card.laneY);
  }
  const standalone = unlinked.map(task => terminalCards.find(card => card.task.id === task.id) ?? localCards.get(task.id)!);
  const allCards = [...cards, ...standalone];
  return { updates: placed, cards, edges, connectors, unlinked, standalone, projectY,
    width: Math.max(LEFT * 2, ...placed.map(node => node.x + LEFT), ...allCards.map(card => card.x + EVOLUTION_CARD_WIDTH + LEFT), ...connectors.map(item => item.endX + LEFT)),
    height: Math.max(graphBottom, ...allCards.map(card => card.y + card.height + 24), ...connectors.map(item => Math.max(item.startY, item.endY) + 24)) };
}

/** Default framing is local and stable; callers apply it only on first load. */
export function initialEvolutionFrame(layout: ReturnType<typeof layoutEvolution>, viewport: { width: number; height: number }) {
  const narrow = viewport.width <= 500;
  // The 360px workbench leaves a 280px canvas; four pixels still show the
  // full 28px work cable around a 248px card at natural scale.
  const padding = narrow ? 4 : 32;
  const connectorByTask = new Map(layout.connectors.map(item => [item.taskId, item]));
  const node = (id: string | null | undefined) => id ? layout.updates.find(update => update.id === id) : undefined;
  // A reference is not a merge. Only a supplied parent edge from this task's
  // own update to the integration counts as a drawable real merge; a later
  // unmerged tip alongside it is retained.
  const mergePoint = (card: PlacedTask) => {
    const id = card.history.integrationId; if (!id) return undefined;
    const point = node(id);
    return point && layout.edges.some(edge => edge.to === id && card.history.updateIds.includes(edge.from)) ? point : undefined;
  };
  const endpoint = (card: PlacedTask) => mergePoint(card) ?? node(card.history.tipId);
  const allCards = [...layout.cards, ...layout.standalone];
  const running = allCards.filter(card => active(card.task));
  const trusted = (card: PlacedTask) => {
    const cable = connectorByTask.get(card.task.id);
    return !!cable && layout.updates.some(update => update.x === cable.startX && update.y === cable.startY);
  };
  const verified = running.some(trusted);
  // A verified tip defines recency. An unlinked grid position never outranks
  // real work merely because its local entry was laid out farther right.
  const recency = (card: PlacedTask) => {
    const cable = connectorByTask.get(card.task.id);
    return trusted(card) && cable ? Math.max(card.endX, cable.startX) : verified ? -1 : card.x;
  };
  const boundsFor = (cards: PlacedTask[], extras: Array<{ x: number; y: number }> = [], project = false) => {
    const xs: number[] = [], ys: number[] = [];
    for (const card of cards) {
      xs.push(card.x, card.x + EVOLUTION_CARD_WIDTH); ys.push(card.y, card.y + card.height);
      const cable = connectorByTask.get(card.task.id);
      if (cable) { xs.push(cable.startX, cable.endX); ys.push(cable.startY, cable.endY); }
    }
    for (const point of extras) { xs.push(point.x); ys.push(point.y); }
    if (project) ys.push(layout.projectY);
    return box(Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys));
  };
  const fit = (bounds: Box) => Math.min(1,
    (viewport.width - padding) / Math.max(1, bounds.right - bounds.left),
    (viewport.height - padding) / Math.max(1, bounds.bottom - bounds.top));
  // When a truthful cable had to route far around real edges, the card still
  // wins at narrow widths; its final horizontal run stays visible.
  const localBoundsFor = (cards: PlacedTask[]) => {
    const xs: number[] = [], ys: number[] = [];
    for (const card of cards) { xs.push(card.x - EVOLUTION_WORK_GAP, card.x + EVOLUTION_CARD_WIDTH); ys.push(card.y, card.y + card.height); }
    return box(Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys));
  };
  const pack = (bounds: Box) => ({ x: (bounds.left + bounds.right) / 2, y: (bounds.top + bounds.bottom) / 2, zoom: fit(bounds) });
  // A shared base is a real origin only when supplied topology says so.
  const base = (card: PlacedTask) => node(card.history.baseId);

  if (running.length) {
    // Focus the newest verifiable work, preferring a shared source when
    // parallel cards are present. Task creation and log times are irrelevant.
    const groups = new Map<number, PlacedTask[]>();
    for (const card of running) {
      const key = Math.round(card.anchorX);
      groups.set(key, [...(groups.get(key) ?? []), card]);
    }
    const ranked = [...groups.values()].sort((a, b) =>
      Math.max(...b.map(recency)) - Math.max(...a.map(recency)) ||
      b.length - a.length || a[0]!.anchorX - b[0]!.anchorX);
    const focusGroup = ranked[0]!;
    const focus = [...focusGroup].sort((a, b) => recency(b) - recency(a) || b.x - a.x || a.task.id.localeCompare(b.task.id))[0]!;
    const focusBase = base(focus);
    if (narrow) {
      // A narrow first view keeps the cards and cables readable. The shared
      // base and mainline are useful context only when they do not force a
      // smaller scale than one complete card.
      let selected = focusGroup;
      let bounds = boundsFor(selected, [], true);
      // A narrow first view is more useful at natural scale. If the parallel
      // group would shrink it, keep one complete work card and its last cable
      // run rather than presenting several tiny cards.
      if (fit(bounds) < 1) bounds = localBoundsFor(selected);
      if (fit(bounds) < 1) { selected = [focus]; bounds = localBoundsFor(selected); }
      return pack(bounds);
    }
    let selected = [...focusGroup];
    let extras = focusBase ? [focusBase] : [];
    let bounds = boundsFor(selected, extras, true);
    if (fit(bounds) < 0.8) { extras = []; bounds = boundsFor(selected, extras, false); }
    if (fit(bounds) < 0.8) { selected = [focus]; bounds = boundsFor(selected, [], false); }
    if (fit(bounds) < 0.8) bounds = localBoundsFor([focus]);
    // Grow the readable cluster with the rest of the actual running work.
    // Real graph endpoints come first; a task without a trustworthy base is
    // still framed when it is the only running work, but it must not push the
    // verified cards and their track out of focus.
    const center = { x: (bounds.left + bounds.right) / 2, y: (bounds.top + bounds.bottom) / 2 };
    const others = running.filter(card => !selected.includes(card)).sort((a, b) => {
      const ca = connectorByTask.get(a.task.id), cb = connectorByTask.get(b.task.id);
      const ax = ca?.startX ?? a.x, bx = cb?.startX ?? b.x;
      return Math.abs(ax - center.x) + Math.abs(a.y - center.y) - Math.abs(bx - center.x) - Math.abs(b.y - center.y);
    });
    const grow = (card: PlacedTask) => {
      const candidateCards = [...selected, card];
      let candidate = boundsFor(candidateCards, extras, true);
      if (fit(candidate) < 0.8) candidate = boundsFor(candidateCards, extras, false);
      if (fit(candidate) >= 0.8) { selected = candidateCards; bounds = candidate; return true; }
      return false;
    };
    for (const card of others.filter(trusted)) grow(card);
    // Nearby real deliveries are context, never the selected endpoint.
    const context = layout.cards.filter(card => !active(card.task) && mergePoint(card))
      .sort((a, b) => Math.abs((endpoint(a)?.x ?? a.endX) - focus.anchorX) - Math.abs((endpoint(b)?.x ?? b.endX) - focus.anchorX))[0];
    if (context) {
      const integration = mergePoint(context)!;
      const candidate = boundsFor([...selected, context], [...extras, integration], true);
      if (fit(candidate) >= 0.8) { extras = [...extras, integration]; selected = [...selected, context]; bounds = candidate; }
    }
    for (const card of others.filter(card => !trusted(card))) grow(card);
    return pack(bounds);
  }

  const deliveries = layout.cards.filter(card => mergePoint(card))
    .sort((a, b) => (endpoint(b)!.x - endpoint(a)!.x) || (b.endX - a.endX) ||
      b.task.createdAt.localeCompare(a.task.createdAt) || a.task.id.localeCompare(b.task.id));
  if (deliveries.length) {
    const target = deliveries[0]!;
    const group = deliveries.filter(card => card.anchorX === target.anchorX);
    const basePoint = base(target);
    const endpoints = group.map(card => endpoint(card)!).filter(Boolean);
    if (narrow) {
      let selected = group;
      // The latest real deliveries and their common mainline fill the narrow
      // frame; long integration excursions stay reachable by panning.
      let bounds = boundsFor(selected, [], true);
      if (fit(bounds) < 0.8) bounds = localBoundsFor(selected);
      if (fit(bounds) < 0.8) { selected = [target]; bounds = localBoundsFor(selected); }
      return pack(bounds);
    }
    let selected = group;
    let extras = [...endpoints, ...(basePoint ? [basePoint] : [])];
    let bounds = boundsFor(selected, extras, true);
    if (fit(bounds) < 0.8) { extras = [...endpoints]; bounds = boundsFor(selected, extras, false); }
    const previous = deliveries.filter(card => !group.includes(card) && (endpoint(card)?.x ?? card.endX) <= target.anchorX)
      .sort((a, b) => (endpoint(b)?.x ?? b.endX) - (endpoint(a)?.x ?? a.endX));
    for (let index = 0; index < Math.min(2, previous.length); index++) {
      const card = previous[index]!;
      const integration = endpoint(card);
      const candidate = boundsFor([...selected, card], [...extras, ...(integration ? [integration] : [])], true);
      if (fit(candidate) >= (index === 0 ? 0.8 : 0.85)) { selected = [...selected, card]; extras = [...extras, ...(integration ? [integration] : [])]; bounds = candidate; }
    }
    return pack(bounds);
  }

  // No actual result: follow the latest real track, then the task entry.
  const track = [...layout.cards].sort((a, b) => b.endX - a.endX || a.task.id.localeCompare(b.task.id))[0];
  if (track) {
    const group = layout.cards.filter(card => card.anchorX === track.anchorX);
    const basePoint = base(track);
    const selected = narrow && group.length > 1 && fit(boundsFor(group, [], true)) >= 0.8 ? group : [track];
    let bounds = boundsFor(selected, narrow ? [] : basePoint ? [basePoint] : [], true);
    if (fit(bounds) < 0.8) bounds = boundsFor(selected, narrow ? [] : basePoint ? [basePoint] : [], false);
    if (fit(bounds) < 0.8) bounds = boundsFor(selected);
    return pack(bounds);
  }
  const card = [...layout.standalone].sort((a, b) => b.task.createdAt.localeCompare(a.task.createdAt) || a.task.id.localeCompare(b.task.id))[0];
  return card ? pack(boundsFor([card])) : { x: layout.width / 2, y: layout.projectY, zoom: 1 };
}
