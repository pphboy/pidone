import { expect, it } from "vitest";
import { join } from "node:path";
import Database from "better-sqlite3";
import {
  applyExecutionPreset, executionPresetFieldsSchema, executionTeamSchema, portableExecutionPreset,
  type ExecutionSkillDefaults, type ExecutionSkillOption, type ExecutionTeam,
} from "../src/shared/execution-presets.js";
import { confirmInput } from "../src/shared/contracts.js";
import { ModelSettingsStore, managedExecutionModel } from "../src/server/model-settings.js";
import { tempDir } from "./helpers.js";

const model = (connectionId: string) => ({ source: "managed" as const, fingerprint: "a".repeat(64), connectionId });
const models = { taskLead: model("MC-000000000001"), worker: model("MC-000000000002") };
const skillId = (i: number) => `S-${String(i).padStart(12, "0")}`;
const [sharedA, sharedB, privateA, privateB, privateC, sharedC] = [1, 2, 3, 4, 5, 6].map(skillId) as [string, string, string, string, string, string];

it("requires a complete strict team and distinguishes models-only from empty shared lists", () => {
  const team = { taskLead: { model: models.taskLead, skillIds: [] }, worker: { model: models.worker, skillIds: [] } };
  expect(executionTeamSchema.parse(team)).toEqual(team);
  expect(executionTeamSchema.safeParse({ taskLead: team.taskLead }).success).toBe(false);
  expect(executionTeamSchema.safeParse({ ...team, main: team.taskLead }).success).toBe(false);
  expect(executionTeamSchema.safeParse({ ...team, worker: { ...team.worker, skillIds: [sharedA, sharedA] } }).success).toBe(false);
  expect(executionTeamSchema.safeParse({ ...team, worker: { ...team.worker, model: { ...team.worker.model, apiKey: "private" } } }).success).toBe(false);
  const legacy = { source: "legacy", provider: "pi", modelId: "model", fingerprint: "b".repeat(64) };
  expect(executionTeamSchema.safeParse({ ...team, worker: { ...team.worker, model: legacy } }).success).toBe(true);
  expect(executionPresetFieldsSchema.safeParse({ name: "portable", models: { ...models, worker: legacy } }).success).toBe(false);
  expect(executionPresetFieldsSchema.safeParse({ name: "portable", models, skills: { taskLead: [] } }).success).toBe(false);
  expect(confirmInput.parse({ proposalId: "Q-1" })).not.toHaveProperty("team");
  expect(confirmInput.parse({ proposalId: "Q-1", team, approval: "human" })).toEqual({ proposalId: "Q-1", team, approval: "human", action: "confirm" });
  expect(confirmInput.safeParse({ proposalId: "Q-1", action: "reject", team }).success).toBe(false);
});

it("expands both roles in the destination and saves the portable subset without resetting the draft", () => {
  const a: ExecutionSkillDefaults = {
    taskLead: { skillIds: [sharedA, privateA], projectSkillIds: [privateA] }, worker: { skillIds: [sharedB], projectSkillIds: [] },
  };
  const b: ExecutionSkillDefaults = {
    taskLead: { skillIds: [sharedB], projectSkillIds: [] }, worker: { skillIds: [privateB, sharedA], projectSkillIds: [privateB] },
  };
  const fields = { name: "Team", models };
  expect(applyExecutionPreset(fields, a)).toEqual({ taskLead: { model: models.taskLead, skillIds: [sharedA, privateA] }, worker: { model: models.worker, skillIds: [sharedB] } });
  expect(applyExecutionPreset(fields, b)).toEqual({ taskLead: { model: models.taskLead, skillIds: [sharedB] }, worker: { model: models.worker, skillIds: [privateB, sharedA] } });
  const full = { ...fields, skills: { taskLead: [], worker: [sharedC] } };
  expect(applyExecutionPreset(full, a)).toEqual({ taskLead: { model: models.taskLead, skillIds: [privateA] }, worker: { model: models.worker, skillIds: [sharedC] } });
  const combined = applyExecutionPreset(full, b);
  expect(combined).toEqual({ taskLead: { model: models.taskLead, skillIds: [] }, worker: { model: models.worker, skillIds: [sharedC, privateB] } });
  const draft: ExecutionTeam = { ...combined, worker: { ...combined.worker, skillIds: [sharedB, privateC] } };
  const option = (id: string, scope: ExecutionSkillOption["scope"]): ExecutionSkillOption => ({ id, name: `skill-${id}`, description: "", scope, available: true, sources: [] });
  const options = [option(sharedB, "global"), option(privateB, "project"), option(privateC, "project")];
  expect(portableExecutionPreset("Adjusted", draft, true, options)).toEqual({ name: "Adjusted", models, skills: { taskLead: [], worker: [sharedB] } });
  expect(portableExecutionPreset("Adjusted models", draft, false, options)).toEqual({ name: "Adjusted models", models });
  expect(draft.worker.skillIds).toEqual([sharedB, privateC]);
  expect(full.skills.worker).toEqual([sharedC]);
});

it("persists versions independently from model settings and preserves saved values on failures", async () => {
  const path = join(await tempDir(), "models.sqlite");
  const a = new ModelSettingsStore(path), b = new ModelSettingsStore(path);
  const connection = { protocol: "anthropic" as const, modelId: "same-name", baseUrl: "https://one.test/v1?key=endpoint-secret", apiKey: "connection-secret" };
  const unmanagedFile = new ModelSettingsStore(join(await tempDir(), "isolated.sqlite"));
  try {
    a.save({ ...connection, expectedRevision: 0 });
    a.save({ ...connection, expectedRevision: 1, baseUrl: "https://two.test/api", assignTo: "worker" });
    const baseline = a.read();
    const [lead, worker] = baseline.models.map(managedExecutionModel);
    const fields = { name: "  Example  ", models: { taskLead: lead!, worker: worker! } };
    const one = a.saveExecutionPreset(fields);
    expect(one).toMatchObject({ name: "Example", version: 1 });
    expect(one).not.toHaveProperty("skills");
    expect(b.listExecutionPresets()).toEqual([one]);
    expect(unmanagedFile.listExecutionPresets()).toEqual([]);
    expect(() => b.saveExecutionPreset({ ...fields, name: "example" })).toThrow(/同名/);
    const two = b.saveExecutionPreset({ ...fields, skills: { taskLead: [], worker: [] } }, { id: one.id, expectedVersion: 1 });
    expect(two).toMatchObject({ version: 2, skills: { taskLead: [], worker: [] } });
    expect(() => a.saveExecutionPreset({ ...fields, name: "different" }, { id: one.id, expectedVersion: 1 })).toThrow(/修改或删除/);
    expect(() => a.deleteExecutionPreset(one.id, 1)).toThrow(/修改或删除/);
    expect(a.read()).toEqual(baseline);
    a.close(); b.close();
    expect(a.listExecutionPresets()).toEqual([two]);
    const raw = new Database(path);
    try {
      const rows = raw.prepare("SELECT * FROM execution_presets").all();
      expect(JSON.stringify(rows)).not.toMatch(/secret|https:|baseUrl|apiKey|modelConnectionKey/);
      raw.exec("CREATE TRIGGER fail_edit BEFORE UPDATE ON execution_presets BEGIN SELECT RAISE(ABORT, 'write failure'); END");
      expect(() => a.saveExecutionPreset({ ...fields, name: "Cannot save" }, { id: one.id, expectedVersion: 2 })).toThrow(/无法读取或保存/);
      expect(b.listExecutionPresets()).toEqual([two]);
    } finally { raw.close(); }
    a.deleteExecutionPreset(two.id, 2);
    expect(b.listExecutionPresets()).toEqual([]);
    expect(() => b.saveExecutionPreset(fields, { id: two.id, expectedVersion: 2 })).toThrow(/修改或删除/);
    expect(b.read()).toEqual(baseline);
    const retained = a.saveExecutionPreset(fields);
    const unassigned = a.assign({ expectedRevision: baseline.revision, roles: { worker: null } });
    a.delete({ id: baseline.models[1]!.id, expectedRevision: unassigned.revision });
    expect(b.listExecutionPresets()).toEqual([retained]);
    a.close(); b.close();
    expect(a.listExecutionPresets()).toEqual([retained]);
  } finally { a.close(); b.close(); unmanagedFile.close(); }
});
