import { randomUUID } from "node:crypto";
import type Database from "better-sqlite3";
import type { Execution } from "../shared/contracts.js";
import type { MemoryEntry, MemoryRecords, MemorySelection, MemorySnapshot } from "../shared/memory.js";
import type { MemoryService } from "./memory.js";

type Actor = Pick<Execution, "id" | "name" | "taskId" | "sessionId" | "role">;
type Target = { taskId: string } | { sessionId: string };
export type MemoryEvidence =
  | { status: "loaded"; selection: MemorySelection }
  | { status: "empty" | "failed" | "unconfirmed" }
  | { status: "read"; sdkEntryId: string; callId: string; entry: MemoryEntry };

type Row = {
  id: string;
  sessionId: string;
  executionId: string;
  role: Actor["role"];
  name: string;
  firstAt: string;
  readAt: string;
  payload: string;
};

/** Local to the receiving project, including evidence for Global entries. */
export class MemoryHistory {
  constructor(private readonly db: Database.Database) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS memory_history (
        id TEXT PRIMARY KEY, taskId TEXT, sessionId TEXT NOT NULL, executionId TEXT NOT NULL,
        role TEXT NOT NULL, name TEXT NOT NULL, firstAt TEXT NOT NULL, readAt TEXT NOT NULL,
        callId TEXT, payload TEXT NOT NULL, UNIQUE(executionId,callId)
      );
      CREATE INDEX IF NOT EXISTS memory_history_task ON memory_history(taskId,readAt);
      CREATE INDEX IF NOT EXISTS memory_history_session ON memory_history(sessionId,readAt);
      CREATE INDEX IF NOT EXISTS memory_history_auto ON memory_history(executionId) WHERE callId IS NULL;
    `);
  }

  record(actor: Actor, evidence: MemoryEvidence) {
    if ((actor.role === "main") !== (actor.taskId === null)) return;
    if (!actor.taskId && !this.db.prepare("SELECT 1 FROM sessions WHERE id=?").get(actor.sessionId)) return;
    if (actor.taskId && !this.db.prepare("SELECT 1 FROM tasks WHERE id=?").get(actor.taskId)) return;
    const stamp = new Date().toISOString();
    const payload = JSON.stringify(evidence);
    if (evidence.status !== "read") {
      const last = this.db
        .prepare(
          `SELECT id,payload FROM memory_history WHERE executionId=? AND callId IS NULL
        ORDER BY rowid DESC LIMIT 1`,
        )
        .get(actor.id) as Pick<Row, "id" | "payload"> | undefined;
      if (last?.payload === payload) {
        this.db.prepare("UPDATE memory_history SET readAt=? WHERE id=?").run(stamp, last.id);
        return;
      }
    }
    this.db
      .prepare(
        `INSERT INTO memory_history (id,taskId,sessionId,executionId,role,name,firstAt,readAt,callId,payload)
      VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT(executionId,callId) DO NOTHING`,
      )
      .run(
        "MH-" + randomUUID(),
        actor.taskId,
        actor.sessionId,
        actor.id,
        actor.role,
        actor.name,
        stamp,
        stamp,
        // The existing SQL column is the per-execution deduplication key.
        // The original provider callId remains in the payload for old and new readers.
        evidence.status === "read" ? `sdk:${evidence.sdkEntryId}` : null,
        payload,
      );
  }

  purge(taskId: string) {
    this.db.prepare("DELETE FROM memory_history WHERE taskId=?").run(taskId);
  }

  query(target: Target, memory: MemoryService): MemoryRecords {
    const task = "taskId" in target;
    const filter = task ? "taskId=?" : "sessionId=? AND taskId IS NULL AND role='main'";
    const rows = this.db.prepare<[string], Row>(`SELECT id,sessionId,executionId,role,name,firstAt,readAt,payload
      FROM memory_history WHERE ${filter} ORDER BY readAt DESC,rowid DESC`);
    const { records, collections }: MemoryRecords = { records: [], collections: [] };
    const available = new Map<string, boolean>();
    const exists = (entry: MemoryEntry) => {
      if (!available.has(entry.id)) available.set(entry.id, memory.hasSource(entry));
      return available.get(entry.id)!;
    };
    for (const { payload, ...recipient } of rows.iterate(task ? target.taskId : target.sessionId)) {
      const data: MemoryEvidence = JSON.parse(payload);
      if (data.status === "read") {
        records.push({
          ...recipient,
          source: "read",
          callId: data.callId,
          entry: data.entry,
          available: exists(data.entry),
        });
        continue;
      }
      collections.push({
        ...recipient,
        status: data.status,
        omitted: data.status === "loaded" && data.selection.omitted,
      });
      if (data.status !== "loaded") continue;
      for (const entry of data.selection.preferences) {
        const id = recipient.id + "-" + entry.id;
        records.push({ ...recipient, id, source: "automatic", entry, available: exists(entry), callId: id });
      }
      for (const entry of data.selection.index)
        records.push({ ...recipient, id: recipient.id + "-" + entry.id, source: "index", entry });
    }
    if (task) {
      for (const snapshot of memory.snapshots(target.taskId)) {
        records.push({
          ...snapshot,
          role: snapshot.entry.role,
          source: "read",
          name: "",
          executionId: null,
          firstAt: snapshot.readAt,
        });
      }
      records.sort((a, b) => b.readAt.localeCompare(a.readAt));
    }
    return { records, collections };
  }

  snapshots(taskId: string, memory: MemoryService): MemorySnapshot[] {
    return this.query({ taskId }, memory).records.flatMap((row) =>
      row.source === "index"
        ? []
        : [
            {
              id: row.id,
              taskId,
              sessionId: row.sessionId,
              callId: row.callId,
              entry: row.entry,
              readAt: row.readAt,
              available: row.available,
            },
          ],
    );
  }
}
