import {
  proposeSkillActionSchema, searchSkillsSchema, skillActionDecisionSchema, type MainSkillActionCard, type SkillActionDecision,
} from "../shared/main-skill-actions.js";
import type { AgentResources, MainSkillMaterialAuthorization, RoleResources } from "./agent-resources.js";
import { tool } from "./agents.js";
import { AppError, errorText, type Store } from "./store.js";
import { unknownSkillResult, type MainSkillRequest } from "./main-skill-action-store.js";

export interface MainSkillContinuation {
  cardId: string;
  request: MainSkillRequest;
  authorization: MainSkillMaterialAuthorization;
}

export class MainSkillActions {
  // Authorization is intentionally in memory only. The database keeps the
  // public queue status, never enough to replay a read or model call on boot.
  private readonly queues = new Map<string, MainSkillContinuation[]>();
  private readonly deciding = new Map<string, Set<AbortController>>();

  constructor(private readonly store: Store, private readonly resources: AgentResources) {
    this.store.mainSkillActions.recover();
  }
  tools(sessionId: string, accepted: RoleResources, origin: (signal?: AbortSignal) => MainSkillRequest | undefined) {
    return [
      tool("search_skills", "查询 Main 本轮受理和最新保存的 Skill 状态；默认 current，也可查 library、discovered、all；refresh 仅重扫受支持来源。不读正文、不写配置。",
        searchSkillsSchema, args => this.resources.searchMainSkills(accepted, args)),
      tool("propose_skill_action", "按已核对的 Skill ID 在原会话提出操作卡。明确动作请传 action；只有明确要求启用后继续原工作才传 resume:true；use_once 本身续接，load_global 永不续接。用户决定前不执行。",
        proposeSkillActionSchema, async (args, signal) => {
          const request = origin(signal);
          if (!request) throw new AppError(409, "SKILL_REQUEST_REQUIRED", "请从本次实际接收的用户请求提出 Skill 操作");
          const plan = await this.resources.prepareMainSkillAction(args);
          signal?.throwIfAborted();
          const current = origin(signal);
          if (!current || current.requestId !== request.requestId || current.sdkEntryId !== request.sdkEntryId || current.sdkSessionFile !== request.sdkSessionFile)
            throw new AppError(409, "SKILL_REQUEST_REQUIRED", "原 Main 请求已不再处理");
          const card = this.store.mainSkillActions.create(sessionId, request, plan);
          this.changed(sessionId);
          // No card ID, decision input or material is sent back to the model.
          return { awaitingDecision: true, target: card.target, options: card.options };
        }),
    ];
  }
  list(sessionId: string) {
    return this.store.mainSkillActions.list(sessionId);
  }
  async decide(sessionId: string, id: string, decision: SkillActionDecision): Promise<MainSkillActionCard> {
    const claim = this.store.mainSkillActions.claim(sessionId, id, skillActionDecisionSchema.parse(decision));
    if (!claim.action) {
      this.changed(sessionId);
      return claim.card;
    }
    const active = this.deciding.get(sessionId) ?? new Set<AbortController>();
    this.deciding.set(sessionId, active);
    const stop = new AbortController();
    active.add(stop);
    this.changed(sessionId);
    try {
      const { result, authorization } = await this.resources.applyMainSkillAction(claim.plan, claim.action)
        .catch(() => ({ result: unknownSkillResult(claim.action!), authorization: undefined }));
      const continuation = authorization && (stop.signal.aborted
        ? { status: "failed", code: "SKILL_CONTINUATION_STOPPED" } as const
        : { status: "queued" } as const);
      const card = this.store.mainSkillActions.resolve(claim.card, result, continuation);
      if (authorization && continuation?.status === "queued") {
        const queue = this.queues.get(sessionId) ?? [];
        queue.push({ cardId: card.id, request: claim.request, authorization });
        this.queues.set(sessionId, queue);
      }
      this.changed(sessionId);
      return card;
    } finally {
      active.delete(stop);
      if (!active.size) this.deciding.delete(sessionId);
    }
  }
  hasQueued(sessionId: string) {
    return this.queues.has(sessionId);
  }
  next(sessionId: string) {
    const queue = this.queues.get(sessionId);
    const next = queue?.shift();
    if (!queue?.length) this.queues.delete(sessionId);
    return next;
  }
  stop(sessionId: string) {
    for (const controller of this.deciding.get(sessionId) ?? []) controller.abort();
    let next;
    while ((next = this.next(sessionId)))
      this.continuation(sessionId, next.cardId, "queued", { status: "failed", code: "SKILL_CONTINUATION_STOPPED" });
  }
  close() {
    for (const sessionId of new Set([...this.deciding.keys(), ...this.queues.keys()])) this.stop(sessionId);
  }
  continuation(sessionId: string, id: string, from: "queued" | "running", state: NonNullable<MainSkillActionCard["continuation"]>) {
    const updated = this.store.mainSkillActions.continue(id, from, state);
    if (updated) this.changed(sessionId);
    return updated;
  }
  private changed(sessionId: string) {
    try {
      this.store.event({ sessionId, kind: "system", summary: "Main Skill 操作状态已更新", data: { mainSkillActions: true } });
    } catch (error) {
      console.warn("PiDone: Skill card notification failed", errorText(error));
    }
  }
}
