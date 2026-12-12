import type Database from "better-sqlite3";
import type {
  ModelActivityInterval, ModelAttemptOutcome, ModelAttemptPurpose, ModelProgressKind,
  MonitorModelActivity, MonitorModelPhase,
} from "../shared/contracts.js";

export interface ModelActivityRecord extends Omit<ModelActivityInterval, "state"> {
  revision: number;
  kind: "attempt" | MonitorModelPhase["kind"];
  purpose: ModelAttemptPurpose | null;
  parentId: number | null;
  retryOf: number | null;
  requests: number | null;
  responseHeadersAt: string | null;
  firstProgressAt: string | null;
  firstProgressKind: ModelProgressKind | null;
  lastProgressAt: string | null;
  lastProgressKind: ModelProgressKind | null;
  outcome: ModelAttemptOutcome | MonitorModelPhase["outcome"];
}

type Owner = { taskId: string; executionId: string };
type RawRecord = ModelActivityRecord & { executionId: string };

export class ModelActivityStore {
  private readonly registerExecution;
  private readonly upsert;
  private readonly findExecutions;
  private readonly findRecords;
  private readonly active = new Map<string, Set<string>>();

  constructor(db: Database.Database) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS model_activity_executions (
        taskId TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        executionId TEXT NOT NULL REFERENCES executions(id) ON DELETE CASCADE,
        PRIMARY KEY (taskId, executionId)
      );
      CREATE TABLE IF NOT EXISTS model_activity_intervals (
        taskId TEXT NOT NULL, executionId TEXT NOT NULL, id INTEGER NOT NULL, revision INTEGER NOT NULL,
        kind TEXT NOT NULL, purpose TEXT, parentId INTEGER, retryOf INTEGER, requests INTEGER,
        responseHeadersAt TEXT, firstProgressAt TEXT, firstProgressKind TEXT,
        lastProgressAt TEXT, lastProgressKind TEXT, outcome TEXT,
        startedAt TEXT NOT NULL, sampledAt TEXT NOT NULL, endedAt TEXT, elapsedMs INTEGER NOT NULL,
        PRIMARY KEY (taskId, executionId, id),
        FOREIGN KEY (taskId, executionId) REFERENCES model_activity_executions(taskId, executionId) ON DELETE CASCADE
      );
    `);
    this.registerExecution = db.prepare(`
      INSERT OR IGNORE INTO model_activity_executions (taskId, executionId)
      SELECT tasks.id, executions.id FROM executions JOIN tasks ON tasks.id = executions.taskId
      WHERE tasks.id = @taskId AND executions.id = @executionId AND executions.role IN ('taskLead', 'worker')
    `);
    this.upsert = db.prepare(`
      INSERT INTO model_activity_intervals (
        taskId, executionId, id, revision, kind, purpose, parentId, retryOf, requests,
        responseHeadersAt, firstProgressAt, firstProgressKind, lastProgressAt, lastProgressKind,
        outcome, startedAt, sampledAt, endedAt, elapsedMs
      )
      SELECT @taskId, @executionId, @id, @revision, @kind, @purpose, @parentId, @retryOf, @requests,
        @responseHeadersAt, @firstProgressAt, @firstProgressKind, @lastProgressAt, @lastProgressKind,
        @outcome, @startedAt, @sampledAt, @endedAt, @elapsedMs
      WHERE EXISTS (SELECT 1 FROM model_activity_executions WHERE taskId = @taskId AND executionId = @executionId)
      ON CONFLICT (taskId, executionId, id) DO UPDATE SET
        revision = excluded.revision, requests = excluded.requests, responseHeadersAt = excluded.responseHeadersAt,
        firstProgressAt = excluded.firstProgressAt, firstProgressKind = excluded.firstProgressKind,
        lastProgressAt = excluded.lastProgressAt, lastProgressKind = excluded.lastProgressKind,
        outcome = excluded.outcome, sampledAt = excluded.sampledAt, endedAt = excluded.endedAt, elapsedMs = excluded.elapsedMs
      WHERE model_activity_intervals.endedAt IS NULL AND excluded.revision > model_activity_intervals.revision
    `);
    this.findExecutions = db.prepare("SELECT executionId FROM model_activity_executions WHERE taskId = ?");
    this.findRecords = db.prepare("SELECT * FROM model_activity_intervals WHERE taskId = ? ORDER BY executionId, id");
  }

  register(owner: Owner) {
    this.registerExecution.run(owner);
  }

  write(owner: Owner, record: ModelActivityRecord) {
    if (!this.upsert.run({ ...owner, ...record }).changes) return;
    const key = `${owner.executionId}:${record.id}`;
    let active = this.active.get(owner.taskId);
    if (!record.endedAt) {
      if (!active) this.active.set(owner.taskId, active = new Set());
      active.add(key);
    } else if (active?.delete(key) && !active.size) {
      this.active.delete(owner.taskId);
    }
  }

  forget(taskId: string) {
    this.active.delete(taskId);
  }

  read(taskId: string): Map<string, MonitorModelActivity> {
    const result = new Map<string, MonitorModelActivity>();
    for (const { executionId } of this.findExecutions.all(taskId) as { executionId: string }[])
      result.set(executionId, { collection: "recorded", attempts: [], phases: [] });
    const active = this.active.get(taskId);
    for (const row of this.findRecords.all(taskId) as RawRecord[]) {
      const activity = result.get(row.executionId)!;
      const interval: ModelActivityInterval = {
        id: row.id, startedAt: row.startedAt, sampledAt: row.sampledAt, endedAt: row.endedAt,
        elapsedMs: row.elapsedMs,
        state: row.endedAt ? "ended" : active?.has(`${row.executionId}:${row.id}`) ? "active" : "incomplete",
      };
      if (row.kind === "attempt") {
        activity.attempts.push({
          ...interval, purpose: row.purpose ?? "unknown", parentId: row.parentId, retryOf: row.retryOf,
          requests: row.requests, responseHeadersAt: row.responseHeadersAt,
          firstProgressAt: row.firstProgressAt, firstProgressKind: row.firstProgressKind,
          lastProgressAt: row.lastProgressAt, lastProgressKind: row.lastProgressKind,
          outcome: row.outcome as ModelAttemptOutcome | null,
        });
      } else {
        activity.phases.push({
          ...interval, kind: row.kind, parentId: row.parentId,
          outcome: row.outcome as MonitorModelPhase["outcome"],
        });
      }
    }
    return result;
  }
}
