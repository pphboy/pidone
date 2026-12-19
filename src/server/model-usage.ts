import { createHash } from "node:crypto";
import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import type { ProjectModelUsage, ModelUsageTotals } from "../shared/model-usage.js";
import type { Store } from "./store.js";
import type { ModelConfiguration } from "./model-settings.js";

export interface UsageIdentity { provider: string; modelId: string; api: string; baseUrl: string }
export function usageIdentity(identity: UsageIdentity): string {
  return createHash("sha256").update(JSON.stringify([identity.provider, identity.modelId, identity.api, identity.baseUrl])).digest("hex");
}
interface UsageRecord extends UsageIdentity { sessionId: string; entryId: string; executionId: string | null; taskId: string | null; input: number; output: number; cacheRead: number; cacheWrite: number }

export function initializeModelUsage(db: Store["raw"]) {
  const createTable = `CREATE TABLE IF NOT EXISTS project_model_usage (
    sessionId TEXT NOT NULL, entryId TEXT NOT NULL, executionId TEXT, taskId TEXT, identity TEXT NOT NULL,
    provider TEXT NOT NULL, modelId TEXT NOT NULL, input INTEGER NOT NULL, output INTEGER NOT NULL,
    cacheRead INTEGER NOT NULL, cacheWrite INTEGER NOT NULL, PRIMARY KEY(sessionId, entryId)
  )`;
  const columns = db.pragma("table_info(project_model_usage)") as { name: string; notnull: number }[];
  if (columns.some(column => column.name === "executionId" && column.notnull)) {
    // Independent Main model calls have a public session but no Agent execution.
    db.transaction(() => {
      db.exec("ALTER TABLE project_model_usage RENAME TO legacy_project_model_usage");
      db.exec(createTable);
      db.exec(`INSERT INTO project_model_usage (sessionId, entryId, executionId, taskId, identity, provider, modelId, input, output, cacheRead, cacheWrite)
        SELECT sessionId, entryId, executionId, taskId, identity, provider, modelId, input, output, cacheRead, cacheWrite FROM legacy_project_model_usage`);
      db.exec("DROP TABLE legacy_project_model_usage");
    }).immediate();
  } else db.exec(createTable);
  db.exec("CREATE INDEX IF NOT EXISTS project_usage_task ON project_model_usage(taskId)");
}

// SDK entry pairs (and unique IDs for independent calls) are durable idempotency keys.
export function recordModelUsage(store: Store, record: UsageRecord) {
  store.raw.prepare(`INSERT OR IGNORE INTO project_model_usage
    (sessionId, entryId, executionId, taskId, identity, provider, modelId, input, output, cacheRead, cacheWrite)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(record.sessionId, record.entryId, record.executionId, record.taskId,
      usageIdentity(record), record.provider, record.modelId, record.input, record.output, record.cacheRead, record.cacheWrite);
}

export class ProjectUsageCollector {
  private baseline: Set<string>;
  private switches = new Map<string, UsageIdentity>();
  constructor(private store: Store, private executionId: string, private taskId: string | null,
    private identity: UsageIdentity, private session: { getEntries(): SessionEntry[]; getSessionId(): string }) {
    this.baseline = new Set(session.getEntries().map(entry => entry.id));
  }
  // Called synchronously when the SDK appends a model_change. The entry only
  // contains provider/id; the live model is needed to capture its endpoint.
  modelChanged(entryId: string, identity: UsageIdentity) {
    this.switches.set(entryId, identity);
  }
  sample() {
    const entries = this.session.getEntries();
    const insert = this.store.raw.transaction(() => {
      let active: UsageIdentity | undefined = this.identity;
      for (const entry of entries) {
        if (this.baseline.has(entry.id)) continue;
        if (entry.type === "model_change") {
          const observed = this.switches.get(entry.id);
          active = observed?.provider === entry.provider && observed.modelId === entry.modelId ? observed : undefined;
          continue;
        }
        const message = entry.type === "message" && entry.message.role === "assistant" ? entry.message : undefined;
        // Native SDK compaction uses the current session model; hook-provided
        // summaries and tool results have no reliably attributable identity.
        const nativeSummary = (entry.type === "compaction" || entry.type === "branch_summary") && !entry.fromHook;
        const usage = message?.usage ?? (entry.type === "usage" || nativeSummary ? entry.usage : undefined);
        const provider = message?.provider ?? (entry.type === "usage" ? entry.provider : nativeSummary ? active?.provider : undefined);
        const model = message?.model ?? (entry.type === "usage" ? entry.model : nativeSummary ? active?.modelId : undefined);
        // A transcript model_change does not contain an endpoint. Never infer one
        // from a later configuration or from an unrelated nested call.
        if (!usage || !active || provider !== active.provider || model !== active.modelId) continue;
        const values = [usage.input, usage.output, usage.cacheRead, usage.cacheWrite];
        if (!values.every(n => Number.isFinite(n) && n >= 0) || !values.some(n => n > 0)) continue;
        recordModelUsage(this.store, { ...active, sessionId: this.session.getSessionId(), entryId: entry.id,
          executionId: this.executionId, taskId: this.taskId, input: usage.input, output: usage.output,
          cacheRead: usage.cacheRead, cacheWrite: usage.cacheWrite });
      }
    });
    insert();
  }
}

type Aggregate = { input: number; output: number; cacheRead: number; cacheWrite: number };
function totals(row: Aggregate): ModelUsageTotals {
  const input = row.input + row.cacheRead + row.cacheWrite;
  return { total: input + row.output, cacheRead: row.cacheRead, cacheWrite: row.cacheWrite,
    hitRate: input ? row.cacheRead * 100 / input : null };
}
export function projectModelUsage(store: Store, config: ModelConfiguration | null): ProjectModelUsage {
  const current = new Set(config?.models.map(model => usageIdentity({ provider: `pidone-${model.id}`, modelId: model.modelId,
    api: model.protocol === "anthropic" ? "anthropic-messages" : "openai-completions", baseUrl: model.baseUrl })) ?? []);
  const rows = store.raw.prepare(`SELECT u.identity, u.provider, u.modelId, u.taskId, t.title,
    SUM(u.input) input, SUM(u.output) output, SUM(u.cacheRead) cacheRead, SUM(u.cacheWrite) cacheWrite
    FROM project_model_usage u LEFT JOIN tasks t ON t.id = u.taskId
    WHERE u.taskId IS NULL OR t.id IS NOT NULL GROUP BY u.identity, u.taskId`).all() as (Aggregate & { identity: string; provider: string; modelId: string; taskId: string | null; title: string | null })[];
  const grouped = new Map<string, { row: ProjectModelUsage["models"][number]; sum: Aggregate }>();
  for (const item of rows) {
    let group = grouped.get(item.identity);
    if (!group) {
      group = { row: { id: item.identity, modelId: item.modelId, connection: `${item.provider} · ${item.identity.slice(0, 8)}`,
        historical: config !== null && item.provider.startsWith("pidone-") && !current.has(item.identity),
        usage: totals({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }), tasks: [], main: null },
        sum: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } };
      grouped.set(item.identity, group);
    }
    for (const key of ["input", "output", "cacheRead", "cacheWrite"] as const) group.sum[key] += item[key];
    if (item.taskId) group.row.tasks.push({ id: item.taskId, title: item.title!, usage: totals(item) });
    else group.row.main = totals(item);
  }
  const models = [...grouped.values()].map(({ row, sum }) => { row.usage = totals(sum); row.tasks.sort((a, b) => b.usage.total - a.usage.total); return row; });
  models.sort((a, b) => b.usage.total - a.usage.total);
  return { total: models.length ? models.reduce((sum, row) => sum + row.usage.total, 0) : null, models };
}
