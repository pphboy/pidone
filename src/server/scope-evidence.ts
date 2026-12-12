import { z } from "zod";
import type { Task } from "../shared/contracts.js";
import { AppError, redactText, type Store } from "./store.js";

export const scopeSelector = z.strictObject({
  view: z.enum(["summary", "result", "check"]).optional(),
  workerId: z.string().min(1).optional(),
  checkId: z.string().min(1).optional(),
}).refine(({ view, workerId, checkId }) =>
  (view === "result") === (workerId !== undefined) && (view === "check") === (checkId !== undefined),
  "概览无需 ID，result 只需 workerId，check 只需 checkId");
export type ScopeSelector = z.infer<typeof scopeSelector>;

function goalState(task: Task, revision: number | null) {
  return revision === null ? "unknown" : revision === task.goalRevision ? "current" : "historical";
}

// Select within the exact same public window as the unfiltered tool. Never
// retry a missing ID by name or fetch another task to explain its absence.
export function evidence(store: Store, task: Task) {
  const workers = store.executions(task.id).filter(e => e.role === "worker" && e.result).slice(-12);
  const checks = store.checks(task.id).slice(-12);
  const workItems = store.workItemsByWorker(task.id);
  const results = workers.map(worker => {
    const item = workItems.get(worker.id);
    const goalRevision = item?.goalRevision ?? null;
    return {
      workerId: worker.id, name: redactText(worker.name), model: worker.model, executionStatus: worker.status,
      workItemId: item?.id ?? null, workItemStatus: item?.status ?? null,
      createdAt: item?.createdAt ?? worker.updatedAt, goalRevision, goalState: goalState(task, goalRevision),
      codeSha: null, truncated: worker.result!.length > 10_000,
    };
  });
  const index = checks.map(({ id, name, kind, goalRevision, codeSha, exitCode, createdAt, output }) => ({
    checkId: id, kind, name: redactText(name), goalRevision, goalState: goalState(task, goalRevision),
    codeSha, exitCode, createdAt, truncated: output.length > 5_000,
  }));
  return {
    summary: { results, checks: index },
    detail(selector: ScopeSelector) {
      if (selector.view === "result") {
        const i = results.findIndex(row => row.workerId === selector.workerId);
        if (i >= 0) return { ...results[i], result: workers[i]!.result!.slice(0, 10_000) };
      } else if (selector.view === "check") {
        const i = index.findIndex(row => row.checkId === selector.checkId);
        if (i >= 0) {
          const { command, output } = checks[i]!;
          return { ...index[i], command: redactText(command), output: redactText(output).slice(-5_000) };
        }
      }
      throw new AppError(404, "EVIDENCE_UNAVAILABLE", "当前范围无法取得这条记录，请重新核对概览");
    },
  };
}
