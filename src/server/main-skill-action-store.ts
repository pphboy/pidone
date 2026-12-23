import type Database from "better-sqlite3";
import type {
  MainSkillAction, MainSkillActionCard, MainSkillActionContinuation, MainSkillActionResult, SkillActionDecision,
} from "../shared/main-skill-actions.js";
import type { MainSkillActionPlan } from "./agent-resources.js";
import { AppError, newId, now } from "./store.js";

const cardLifetimeMs = 30 * 60_000;

/** An SDK user entry paired with an actual user message in this Main session. */
export interface MainSkillRequest {
  requestId: string;
  sdkEntryId: string;
  sdkSessionFile: string;
}
interface CardRow {
  id: string;
  sessionId: string;
  requestId: string;
  createdAt: string;
  status: MainSkillActionCard["status"];
  decidedAt: string | null;
  action: MainSkillAction | null;
  request: string;
  plan: string;
  result: string | null;
  continuation: string | null;
}

export function unknownSkillResult(action: MainSkillAction): MainSkillActionResult {
  const steps = action === "load_and_enable_main" ? ["load_global", "enable_main"] as const : [action];
  return { steps: steps.map(step => ({ step, status: "unknown", code: "RESOURCE_SAVE_UNKNOWN" })) };
}

function publicCard(row: CardRow, at = Date.now()): MainSkillActionCard {
  const { target, options } = JSON.parse(row.plan) as MainSkillActionPlan;
  return {
    id: row.id, sessionId: row.sessionId, requestId: row.requestId, createdAt: row.createdAt, target, options,
    status: row.status === "pending" && at >= Date.parse(row.createdAt) + cardLifetimeMs ? "expired" : row.status,
    ...(row.decidedAt && { decidedAt: row.decidedAt }), ...(row.action && { action: row.action }),
    ...(row.result && { result: JSON.parse(row.result) }),
    ...(row.continuation && { continuation: JSON.parse(row.continuation) }),
  };
}

export class MainSkillActionStore {
  constructor(private readonly db: Database.Database) {
    db.exec(`CREATE TABLE IF NOT EXISTS main_skill_actions (
      id TEXT PRIMARY KEY, sessionId TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
      requestId TEXT NOT NULL, createdAt TEXT NOT NULL, status TEXT NOT NULL, decidedAt TEXT,
      action TEXT, request TEXT NOT NULL, plan TEXT NOT NULL, result TEXT, continuation TEXT,
      UNIQUE (sessionId, requestId)
    )`);
  }
  /** An interrupted write is not retried, and continuation authorization is never restored. */
  recover() {
    this.db.transaction(() => {
      const writes = this.db.prepare("SELECT id, action FROM main_skill_actions WHERE status = 'applying'").all() as Pick<CardRow, "id" | "action">[];
      const resolve = this.db.prepare("UPDATE main_skill_actions SET status = 'resolved', result = ? WHERE id = ?");
      for (const { id, action } of writes) resolve.run(JSON.stringify(unknownSkillResult(action!)), id);
      for (const status of ["queued", "running"]) {
        this.db.prepare("UPDATE main_skill_actions SET continuation = ? WHERE json_extract(continuation, '$.status') = ?").run(
          JSON.stringify({ status: "failed", code: status === "running" ? "SKILL_CONTINUATION_UNKNOWN" : "SKILL_CONTINUATION_INTERRUPTED" }), status,
        );
      }
    }).immediate();
  }
  private requireMain(sessionId: string) {
    const session = this.db.prepare("SELECT target FROM sessions WHERE id = ?").get(sessionId) as { target: string } | undefined;
    if (!session) throw new AppError(404, "SESSION_NOT_FOUND", "找不到这个会话");
    if (session.target !== "main") throw new AppError(403, "MAIN_REQUIRED", "Skill 操作仅适用于 Main 会话");
  }
  list(sessionId: string) {
    this.requireMain(sessionId);
    const at = Date.now();
    const rows = this.db.prepare("SELECT * FROM main_skill_actions WHERE sessionId = ? ORDER BY rowid").all(sessionId) as CardRow[];
    return rows.map(row => publicCard(row, at));
  }
  private requireUserRequest(sessionId: string, requestId: string) {
    if (!this.db.prepare("SELECT 1 FROM messages WHERE sessionId = ? AND id = ? AND role = 'user' AND replyToQuestionId IS NULL").get(sessionId, requestId))
      throw new AppError(409, "SKILL_REQUEST_REQUIRED", "Skill 操作须关联此会话实际接收的用户请求");
  }
  create(sessionId: string, request: MainSkillRequest, plan: MainSkillActionPlan) {
    this.requireMain(sessionId);
    this.requireUserRequest(sessionId, request.requestId);
    const row: CardRow = {
      id: newId("SC"), sessionId, requestId: request.requestId, createdAt: now(), request: JSON.stringify(request), plan: JSON.stringify(plan),
      status: "pending", action: null, decidedAt: null, result: null, continuation: null,
    };
    const inserted = this.db.prepare(`INSERT INTO main_skill_actions (id, sessionId, requestId, createdAt, status, request, plan)
      VALUES (@id, @sessionId, @requestId, @createdAt, @status, @request, @plan) ON CONFLICT(sessionId, requestId) DO NOTHING`).run(row);
    if (!inserted.changes) throw new AppError(409, "SKILL_ACTION_ALREADY_PROPOSED", "此请求已提出 Skill 操作，请使用原卡片");
    return publicCard(row);
  }
  claim(sessionId: string, id: string, decision: SkillActionDecision) {
    return this.db.transaction(() => {
      this.requireMain(sessionId);
      const row = this.db.prepare("SELECT * FROM main_skill_actions WHERE sessionId = ? AND id = ?").get(sessionId, id) as CardRow | undefined;
      if (!row) throw new AppError(404, "SKILL_ACTION_NOT_FOUND", "找不到该会话的 Skill 操作");
      const card = publicCard(row);
      if (card.status !== "pending")
        throw new AppError(409, "SKILL_ACTION_NOT_PENDING", "Skill 操作已处理或失效，请重新读取原卡片");
      this.requireUserRequest(sessionId, row.requestId);
      const action = "action" in decision ? decision.action : null;
      if (action && !card.options.some(option => option.action === action))
        throw new AppError(400, "INVALID_SKILL_ACTION", "请选择此卡片提供的操作");
      const status = action ? "applying" : "rejected";
      const decidedAt = now();
      this.db.prepare("UPDATE main_skill_actions SET status = ?, action = ?, decidedAt = ? WHERE id = ? AND status = 'pending'").run(status, action, decidedAt, id);
      return {
        card: publicCard({ ...row, status, action, decidedAt }), action,
        plan: JSON.parse(row.plan) as MainSkillActionPlan, request: JSON.parse(row.request) as MainSkillRequest,
      };
    }).immediate();
  }
  resolve(card: MainSkillActionCard, result: MainSkillActionResult, continuation?: MainSkillActionContinuation): MainSkillActionCard {
    this.db.prepare("UPDATE main_skill_actions SET status = 'resolved', result = ?, continuation = ? WHERE id = ? AND status = 'applying'")
      .run(JSON.stringify(result), continuation ? JSON.stringify(continuation) : null, card.id);
    return { ...card, status: "resolved", result, ...(continuation && { continuation }) };
  }
  continue(id: string, from: "queued" | "running", continuation: MainSkillActionContinuation) {
    return this.db.prepare(`UPDATE main_skill_actions SET continuation = ? WHERE id = ? AND status = 'resolved'
      AND json_extract(continuation, '$.status') = ?`).run(JSON.stringify(continuation), id, from).changes === 1;
  }
}
