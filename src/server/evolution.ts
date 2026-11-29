import { realpath } from "node:fs/promises";
import type { EvolutionTask, EvolutionUpdate, EvolutionView } from "../shared/contracts.js";
import type { ServerConfig } from "./config.js";
import type { CommandRunner } from "./engineering.js";
import { AppError, type Store } from "./store.js";

const oidPattern = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
const unavailable = () => new AppError(409, "EVOLUTION_UNAVAILABLE", "演进记录暂时无法读取，请稍后重新打开。");
function oid(value: string) {
  if (!oidPattern.test(value)) throw unavailable();
  return value;
}

/** A read-only projection. It never patches tasks or emits execution activity. */
export async function readEvolution(
  config: ServerConfig,
  store: Store,
  runner: CommandRunner,
): Promise<EvolutionView> {
  const outputs = store.currentWorkerOutputs();
  const tasks = store.listTasks().sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  const rows: EvolutionTask[] = tasks.map(task => ({
    taskId: task.id,
    baseId: null,
    tipId: null,
    integrationId: null,
    updateIds: [],
    historyUnavailable: false,
    ...(outputs.has(task.id) ? { latestWorkerOutput: outputs.get(task.id)! } : {}),
  }));
  if (!tasks.some(task => task.baseSha)) {
    rows.forEach((row, index) => { row.historyUnavailable = !!(tasks[index]?.worktree || tasks[index]?.commitSha || tasks[index]?.mergeSha); });
    return { projectTipId: null, updates: [], tasks: rows };
  }

  const command = (cwd: string, args: string[]) => runner.exec("", cwd, "git", ["--no-optional-locks", ...args], { silent: true });
  const git = async (cwd: string, args: string[]) => {
    const result = await command(cwd, args);
    if (result.exitCode || result.truncated) throw unavailable();
    return result.output;
  };
  const commonDir = async (cwd: string) => realpath(await git(cwd, ["rev-parse", "--path-format=absolute", "--git-common-dir"]));
  const projectCommon = await commonDir(config.project);
  const projectTipId = oid(await git(config.project, ["rev-parse", "--verify", "HEAD^{commit}"]));
  const updates = new Map<string, EvolutionUpdate>();
  const parse = (output: string) => output ? output.split("\n").map(line => {
    const parts = line.split("\0");
    if (parts.length !== 3 || !Number.isFinite(Date.parse(parts[2]!))) throw unavailable();
    return { id: oid(parts[0]!), parentIds: parts[1] ? parts[1].split(" ").map(oid) : [], createdAt: parts[2]!, project: false };
  }) : [];
  const add = (nodes: EvolutionUpdate[], project = false) => {
    for (const node of nodes) {
      const previous = updates.get(node.id);
      updates.set(node.id, { ...node, project: project || !!previous?.project });
    }
    return nodes;
  };
  const load = async (id: string) => {
    oid(id);
    if (updates.has(id)) return updates.get(id)!;
    const nodes = parse(await git(config.project, ["show", "--no-patch", "--format=%H%x00%P%x00%cI", id, "--"]));
    if (nodes.length !== 1 || nodes[0]?.id !== id) throw unavailable();
    return add(nodes)[0]!;
  };
  const range = async (tip: string, excluded: string[], firstParent = false) => {
    oid(tip);
    excluded.forEach(oid);
    if (excluded.includes(tip) && excluded.every(id => updates.has(id))) return [];
    return parse(await git(config.project, [
      "log", "--reverse", "--topo-order", "--format=%H%x00%P%x00%cI",
      ...(firstParent ? ["--first-parent"] : []), tip, ...excluded.map(id => `^${id}`), "--",
    ]));
  };
  const ancestor = async (base: string, tip: string) => {
    oid(base); oid(tip);
    if (base === tip) return true;
    const result = await command(config.project, ["merge-base", "--is-ancestor", base, tip]);
    if (result.truncated || result.exitCode > 1) throw unavailable();
    return result.exitCode === 0;
  };
  const projectEnds = new Set([projectTipId]);

  await load(projectTipId);
  for (const [index, task] of tasks.entries()) {
    const row = rows[index]!;
    if (!task.baseSha) {
      row.historyUnavailable = !!(task.worktree || task.commitSha || task.mergeSha);
      continue;
    }
    try {
      row.baseId = (await load(task.baseSha)).id;
      let liveTip: string | null = null;
      let workspaceUnavailable = !task.worktree;
      let referencesUnavailable = false;
      if (task.worktree) {
        try {
          if (await commonDir(task.worktree) !== projectCommon) throw unavailable();
          liveTip = oid(await git(task.worktree, ["rev-parse", "--verify", "HEAD^{commit}"]));
        } catch {
          workspaceUnavailable = true;
        }
      }
      const integrations = new Set(store.taskIntegrationIds(task.id));
      if (task.mergeSha) integrations.add(task.mergeSha);
      for (const id of integrations) {
        try {
          const integration = await load(id);
          if (integration.parentIds.length !== 2) throw unavailable();
          const [projectParent, contribution] = integration.parentIds as [string, string];
          if (!await ancestor(row.baseId, contribution)) throw unavailable();
          row.updateIds.push(...add(await range(contribution, [row.baseId, projectParent])).map(node => node.id));
          row.integrationId = integration.id;
          projectEnds.add(integration.id);
          projectEnds.add(projectParent);
          await load(projectParent);
        } catch {
          referencesUnavailable = true;
        }
      }
      const boundary = row.integrationId || row.baseId;
      const tip = oid(liveTip || task.commitSha || boundary);
      if (!await ancestor(boundary, tip)) throw unavailable();
      const after = add(await range(tip, [boundary, ...(row.integrationId ? [projectTipId] : [])]));
      row.updateIds = [...new Set([...row.updateIds, ...after.map(node => node.id)])];
      row.tipId = after.length ? tip : boundary;
      // A frozen, verified delivery is sufficient even after its worktree is removed.
      row.historyUnavailable = referencesUnavailable || (workspaceUnavailable && !(row.integrationId && task.status === "completed" && task.result));
    } catch {
      row.historyUnavailable = true;
    }
  }

  // Read only the project paths needed to join known task anchors, not --all.
  const bases = rows.flatMap(row => row.baseId ? [row.baseId] : []);
  const endpoints = [...projectEnds];
  const anchors = [...new Set([...endpoints, ...bases])];
  const common = anchors.length === 1
    ? { exitCode: 0, output: anchors[0]!, truncated: undefined }
    : await command(config.project, ["merge-base", "--octopus", ...anchors]);
  if (common.truncated || common.exitCode > 1) throw unavailable();
  if (common.exitCode === 0 && common.output) {
    const boundary = await load(oid(common.output));
    add([boundary], true);
    // The first endpoint is project HEAD. Endpoints on its first-parent path
    // have exactly the corresponding prefix of this same range. Other paths
    // (including boundaries off that path) still need their own Git traversal.
    const headPath = await range(projectTipId, [boundary.id], true);
    const headPositions = new Map(headPath.map((node, index) => [node.id, index]));
    for (const tip of endpoints) {
      const position = headPositions.get(tip);
      const path = tip === projectTipId ? headPath
        : tip === boundary.id ? []
        : position !== undefined ? headPath.slice(0, position + 1)
        : await range(tip, [boundary.id], true);
      add(path, true);
      add([await load(tip)], true);
    }
  } else {
    add([await load(projectTipId)], true);
  }
  return { projectTipId, updates: [...updates.values()], tasks: rows };
}
