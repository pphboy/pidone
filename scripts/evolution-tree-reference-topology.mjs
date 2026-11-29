// Extract and verify the selected reference DAG directly from frozen fixture data.
// This is topology evidence only; it does not generate a visual reference.
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const out = process.argv[2];
if (!out) throw new Error('Usage: node scripts/evolution-tree-reference-topology.mjs <output-directory>');
const work = await mkdtemp(join(tmpdir(), 'evolution-reference-'));
try {
  execFileSync(process.execPath, ['tests/fixtures/evolution-tree/create-active.mjs', join(work, 'active')]);
  const history = JSON.parse(await readFile('tests/fixtures/evolution-tree/history-820a580.json', 'utf8'));
  const active = JSON.parse(await readFile(join(work, 'active/active.json'), 'utf8'));
  const historyIds = ['T-b98123f177bd', 'T-1d02e9690428', 'T-07e4a7a05b86'];
  function extract(data, ids) {
    const byId = new Map(data.evolution.updates.map(update => [update.id, update]));
    const histories = ids.map(id => {
      const task = data.tasks.find(t => t.id === id);
      const record = data.evolution.tasks.find(t => t.taskId === id);
      if (!task || !record) throw new Error(`Missing task ${id}`);
      return { task, record };
    });
    const reachable = (from, ancestor) => {
      const visited = new Set(), queue = [from];
      while (queue.length) {
        const id = queue.pop();
        if (id === ancestor) return true;
        if (!id || visited.has(id)) continue;
        visited.add(id);
        queue.push(...(byId.get(id)?.parentIds ?? []));
      }
      return false;
    };
    const included = new Set();
    for (const { task, record } of histories) {
      const { baseId, integrationId, updateIds } = record;
      if (!baseId && updateIds.length) throw new Error(`Updates without base: ${task.id}`);
      for (const id of updateIds) {
        if (!byId.has(id) || !reachable(id, baseId)) throw new Error(`Unverifiable update ${id} of ${task.id}`);
        if (integrationId && !reachable(integrationId, id)) throw new Error(`Update not in integration ${id}`);
      }
      for (const id of [baseId, integrationId, ...updateIds]) if (id) included.add(id);
    }
    // Add project ancestors between selected endpoints, but do not invent edges to missing history.
    const bases = histories.map(({ record }) => record.baseId).filter(Boolean);
    const stack = histories.map(({ record }) => record.integrationId).filter(Boolean);
    const walked = new Set();
    while (stack.length) {
      const id = stack.pop();
      if (walked.has(id)) continue;
      walked.add(id);
      const update = byId.get(id);
      if (!update) continue;
      if (update.project && bases.some(base => reachable(id, base))) included.add(id);
      for (const parent of update.parentIds) if (byId.get(parent)?.project && bases.some(base => reachable(parent, base))) stack.push(parent);
    }
    const nodes = data.evolution.updates.filter(update => included.has(update.id));
    const edges = nodes.flatMap(node => node.parentIds.filter(parent => included.has(parent)).map(parent => ({ from: parent, to: node.id })));
    const boundaryParents = nodes.flatMap(node => node.parentIds.filter(parent => !included.has(parent)).map(parent => ({ from: parent, to: node.id, availableInFixture: byId.has(parent) })));
    return { tasks: histories.map(({ task, record }) => ({ id: task.id, title: task.title, status: task.status, ...record })), nodes, edges, boundaryParents };
  }
  const result = { history: extract(history, historyIds), active: extract(active, active.evolution.tasks.map(t => t.taskId)) };
  // Lock the history's known cross-track connections as well as the parallel common bases.
  const hasEdge = (graph, from, to) => graph.edges.some(e => e.from.startsWith(from) && e.to.startsWith(to));
  for (const [from, to] of [['ffee97e', '6358b16'], ['75c0fc6', 'a3cbbe3']]) {
    if (!hasEdge(result.history, from, to)) throw new Error(`Missing cross-track edge ${from} -> ${to}`);
  }
  const find = id => result.active.tasks.find(t => t.id === id);
  if (find('T-active-drag').baseId !== find('T-active-browser').baseId) throw new Error('Parallel fixture lost its common base');
  await mkdir(out, { recursive: true });
  await writeFile(join(out, 'selected-topology.json'), JSON.stringify(result, null, 2) + '\n');
  console.log(`Verified selected DAGs: history ${result.history.nodes.length} nodes / ${result.history.edges.length} edges; active ${result.active.nodes.length} nodes / ${result.active.edges.length} edges. Boundary parents recorded separately.`);
} finally {
  await rm(work, { recursive: true, force: true });
}
