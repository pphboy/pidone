import {
  executionRoles, executionTeamSchema, type ExecutionCandidates, type ExecutionModel, type ExecutionModelOption,
  type ExecutionPresetFields, type ExecutionRole, type ExecutionSelectionIssue, type ExecutionTeam,
} from "../shared/execution-presets.js";
import { executionModelReference, type AgentFactory } from "./agents.js";
import { managedExecutionModel } from "./model-settings.js";
import { isManagedKeyError } from "./model-credentials.js";
import { AppError } from "./store.js";

export class ExecutionSelectionError extends AppError {
  constructor(readonly issues: ExecutionSelectionIssue[], legacyDefaultError?: { status: number; code: string }) {
    const labels = { taskLead: "TaskLead", worker: "Worker" };
    super(legacyDefaultError?.status ?? 409, legacyDefaultError?.code ?? "EXECUTION_SELECTION_INVALID", issues.map(issue => {
      const role = labels[issue.role];
      if (issue.kind === "model") return issue.message;
      const reasons = { SKILL_NAME_CONFLICT: "同名 Skill 冲突", SKILL_NOT_LOADED: "Skill 未全局加载",
        SKILL_PROJECT_ONLY: "项目专属 Skill 不可保存到共享方案", SKILL_UNAVAILABLE: "Skill 不可用" };
      return `${role}：${reasons[issue.code]} (${issue.name ? `${issue.name}, ` : ""}${issue.skillId})`;
    }).join("；"));
  }
}

function modelIssue(role: ExecutionRole, error: unknown): ExecutionSelectionIssue {
  const label = role === "taskLead" ? "TaskLead" : "Worker";
  if (isManagedKeyError(error)) return { role, kind: "model", code: error.code, message: error.message };
  const code = error instanceof AppError ? error.code : "EXECUTION_MODEL_UNAVAILABLE";
  const reasons: Record<string, string> = {
    MODEL_CONFIGURATION_REQUIRED: "没有可用的默认模型，请检查连接或选择其他模型",
    MODEL_INTERFACE_UNSUPPORTED: "当前模型接口不受支持，请选择其他模型",
    MODEL_SETTINGS_UNAVAILABLE: "无法读取模型配置，请检查本机配置",
    INLINE_PROMPT_MIGRATION_REQUIRED: "需先迁移既有角色指令",
  };
  return { role, kind: "model", code, message: `${label}：${reasons[code] ?? "所选模型连接不可用或身份已改变，请检查连接配置"}` };
}

/** A project-scoped catalog, not confirmation authority. Only the active new-card UI consumes it. */
export async function executionCandidates(factory: AgentFactory): Promise<ExecutionCandidates> {
  const skills = await factory.resources.executionSkillCandidates();
  const models: ExecutionModelOption[] = [];
  const issues = [...skills.issues];
  const config = (() => {
    try { return { value: factory.modelSettingsStore.read() }; }
    catch (error) { return { error }; }
  })();
  if (config.value) for (const item of config.value.models) {
    models.push({ ref: managedExecutionModel(item), provider: item.protocol, modelId: item.modelId,
      endpointHost: new URL(item.baseUrl).host });
  }
  const defaultsFor = async (role: ExecutionRole) => {
    try {
      if (!config.value) throw config.error;
      const { skillIds, projectSkillIds } = skills.defaults[role];
      const resolved = await factory.resolveModel(role, role, config.value);
      const model = executionModelReference(resolved);
      // A Pi default needs to be usable as an explicit selection too.
      if (model.source === "legacy") {
        await factory.resolveModel(role, role, config.value, model);
        return { choice: { skillIds, projectSkillIds, model }, option: { ref: model, provider: model.provider, modelId: model.modelId } };
      }
      return { choice: { skillIds, projectSkillIds, model } };
    } catch (error) {
      return { choice: { ...skills.defaults[role], model: null }, issue: modelIssue(role, error) };
    }
  };
  const [lead, worker] = await Promise.all([defaultsFor("taskLead"), defaultsFor("worker")]);
  for (const result of [lead, worker]) {
    if (result.issue) issues.push(result.issue);
    const option = result.option;
    if (option && !models.some(existing => existing.ref.fingerprint === option.ref.fingerprint && existing.ref.source === "legacy")) models.push(option);
  }
  return { models, skills: skills.skills, defaults: { taskLead: lead.choice, worker: worker.choice }, issues };
}

async function modelIssues(factory: AgentFactory, models: Record<ExecutionRole, ExecutionModel>) {
  let config;
  try { config = factory.modelSettingsStore.read(); }
  catch (error) { return executionRoles.map(role => modelIssue(role, error)); }
  const checked = await Promise.all(executionRoles.map(async role => {
    try { await factory.resolveModel(role, role, config, models[role]); }
    catch (error) { return modelIssue(role, error); }
  }));
  return checked.filter(issue => issue !== undefined);
}

/** Resolve omission once; later revalidate by passing back the exact returned team. Never apply a stored preset here. */
export async function resolveExecutionTeam(factory: AgentFactory, selected?: ExecutionTeam): Promise<ExecutionTeam> {
  if (selected === undefined) {
    const { defaults, issues } = await executionCandidates(factory);
    if (issues.length) {
      // Preserve the old omitted-input error contract for a single unavailable
      // default model; role details are still available to the caller.
      const first = issues[0]!;
      const status = first.kind === "model" && issues.length === 1 ? ({
        MODEL_CONFIGURATION_REQUIRED: 400, MODEL_INTERFACE_UNSUPPORTED: 400,
        MODEL_SETTINGS_UNAVAILABLE: 503, INLINE_PROMPT_MIGRATION_REQUIRED: 400,
      } as Record<string, number>)[first.code] : undefined;
      throw new ExecutionSelectionError(issues, status && first.kind === "model" ? { status, code: first.code } : undefined);
    }
    return executionTeamSchema.parse({
      taskLead: { model: defaults.taskLead.model, skillIds: defaults.taskLead.skillIds },
      worker: { model: defaults.worker.model, skillIds: defaults.worker.skillIds },
    });
  }
  const team = executionTeamSchema.parse(selected);
  const [models, skills] = await Promise.all([
    modelIssues(factory, { taskLead: team.taskLead.model, worker: team.worker.model }),
    factory.resources.validateExecutionSkills({ taskLead: team.taskLead.skillIds, worker: team.worker.skillIds }),
  ]);
  if (models.length || skills.length) throw new ExecutionSelectionError([...models, ...skills]);
  return team;
}

export async function validateExecutionPreset(factory: AgentFactory, preset: ExecutionPresetFields): Promise<void> {
  const [models, skills] = await Promise.all([
    modelIssues(factory, preset.models),
    preset.skills ? factory.resources.validateExecutionSkills(preset.skills, true) : [],
  ]);
  if (models.length || skills.length) throw new ExecutionSelectionError([...models, ...skills]);
}
