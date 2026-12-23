import { expect, it, vi } from "vitest";
import Database from "better-sqlite3";
import { join } from "node:path";
import { readFile, stat, writeFile } from "node:fs/promises";
import { ModelSettingsStore } from "../src/server/model-settings.js";
import { modelSaveSchema, modelAssignmentsSchema } from "../src/shared/model-settings.js";
import { tempDir, testConfig } from "./helpers.js";

const connection = { protocol: "anthropic" as const, baseUrl: "https://gateway.example.test", apiKey: "private-model-key", modelId: "multimodal-thinking" };
it("validates connection contracts and isolates the global test path", async () => {
  const root = await tempDir(), config = testConfig(root, root, 4310);
  expect(config.globalModelSettingsFile.startsWith(root)).toBe(true);
  expect(modelSaveSchema.safeParse({ ...connection, expectedRevision: 0 }).success).toBe(true);
  for (const patch of [{ protocol: "google" }, { baseUrl: "not-a-url" }, { baseUrl: "file:///tmp/key" }, { baseUrl: "https://name:password@example.test" }, { modelId: "" }])
    expect(modelSaveSchema.safeParse({ ...connection, ...patch, expectedRevision: 0 }).success).toBe(false);
  expect(modelAssignmentsSchema.safeParse({ expectedRevision: 0, roles: { invented: null } }).success).toBe(false);
});
it("shares durable settings, assigns atomically, and rejects stale and invalid updates", async () => {
  const path = join(await tempDir(), "global", "settings.sqlite");
  const first = new ModelSettingsStore(path), second = new ModelSettingsStore(path);
  expect(first.public().source).toBe("unconfigured");
  const one = first.save({ ...connection, expectedRevision: 0 });
  expect(one.revision).toBe(1);
  expect(one.defaultModelId).toBe(one.models[0]!.id);
  expect(one.roles).toEqual({ main: null, taskLead: null, worker: null });
  expect(second.public()).toEqual(one);
  expect(() => second.save({ ...connection, modelId: "stale", expectedRevision: 0 })).toThrow("其他项目已更新");
  const two = second.save({ ...connection, protocol: "openai", baseUrl: "https://other.example.test/v1", expectedRevision: 1, assignTo: "worker" });
  expect(two.roles.worker).toBe(two.models[1]!.id);
  const prior = first.read();
  expect(() => first.assign({ expectedRevision: 2, roles: { main: "absent" } })).toThrow("引用无效");
  expect(first.read()).toEqual(prior);
  const updated = first.assign({ expectedRevision: 2, defaultModelId: two.models[1]!.id });
  expect(updated.roles.worker).toBe(two.models[1]!.id);
  const inherited = first.assign({ expectedRevision: 3, roles: { worker: null } });
  expect(inherited.roles.worker).toBe(null);
  first.close(); second.close();
  const reopened = new ModelSettingsStore(path);
  expect(reopened.public()).toEqual(inherited);
  expect((await stat(path)).mode & 0o777).toBe(0o600);
  expect((await stat(join(path, ".."))).mode & 0o777).toBe(0o700);
  reopened.close();
});
it("never returns keys, preserves a key when editing, and does not save test drafts", async () => {
  const store = new ModelSettingsStore(join(await tempDir(), "models.sqlite"));
  const saved = store.save({ ...connection, expectedRevision: 0 });
  expect(JSON.stringify(saved)).not.toContain(connection.apiKey);
  expect(saved.models[0]!.hasApiKey).toBe(true);
  const id = saved.defaultModelId!;
  const next = store.save({ id, expectedRevision: 1, protocol: "openai", baseUrl: "https://new.example.test/v1", modelId: "updated" });
  expect(store.read().models[0]!.apiKey).toBe(connection.apiKey);
  const draft = store.draft({ id, protocol: "anthropic", baseUrl: connection.baseUrl, modelId: "not-saved" });
  expect(draft.connection.apiKey).toBe(connection.apiKey);
  const replacement = store.draft({ ...connection, id, apiKey: "x" });
  expect(replacement.connection.apiKey).toBe("x");
  expect(() => store.save({ ...connection, id, apiKey: "x", expectedRevision: 1 })).toThrow("其他项目已更新");
  expect(store.read().models[0]!.apiKey).toBe(connection.apiKey);
  expect(store.public()).toEqual(next);
  expect(() => store.save({ ...connection, apiKey: undefined, expectedRevision: 2 })).toThrow("请填写 API Key");
  expect(store.public()).toEqual(next);
  store.close();
});
it("reopens saved references and plain keys from SQLite without resolving or returning them", async () => {
  const path = join(await tempDir(), "models.sqlite");
  const store = new ModelSettingsStore(path);
  const name = "_gateway2", reference = "${_gateway2}", actual = "sqlite-env-fixture";
  vi.stubEnv(name, undefined);
  const db = new Database(path);
  try {
    store.save({ ...connection, expectedRevision: 0 });
    const created = store.save({ ...connection, apiKey: ` ${reference} `, expectedRevision: 1, assignTo: "worker" });
    const id = created.roles.worker!;
    const updated = store.save({ ...connection, id, apiKey: undefined, modelId: "renamed", expectedRevision: 2 });
    expect(JSON.stringify([created, updated])).not.toContain(reference);
    expect(updated.models[1]).toMatchObject({ id, modelId: "renamed", hasApiKey: true });
    for (const apiKey of ["${}", "${9X}", "${A", "$NAME", "${A:-B}", "${${A}}", "pre${A}", "${A}${B}",
      "$(fixture)", "prefix`fixture`", "!invalid fixture", "$[1+2]", "${A}post"]) {
      expect(() => store.save({ ...connection, id, apiKey, expectedRevision: 3 })).toThrow(expect.objectContaining({ code: "API_KEY_INVALID_SYNTAX" }));
    }
    store.close();
    vi.stubEnv(name, actual);
    const row = db.prepare("SELECT value FROM settings WHERE id = 1").get() as { value: string };
    expect(JSON.parse(row.value).models.map((record: { apiKey: string }) => record.apiKey)).toEqual([connection.apiKey, reference]);
    expect((await readFile(path)).includes(actual)).toBe(false);
    expect(store.public()).toEqual(updated);
  } finally { db.close(); store.close(); vi.unstubAllEnvs(); }
});

it("reports corrupt configuration without overwriting it", async () => {
  const path = join(await tempDir(), "corrupt.sqlite");
  await writeFile(path, "original unreadable configuration");
  const store = new ModelSettingsStore(path);
  expect(() => store.read()).toThrow("无法读取或保存");
  expect(await readFile(path, "utf8")).toBe("original unreadable configuration");
  store.close();
});
it("rolls back a failed write without replacing a saved key", async () => {
  const path = join(await tempDir(), "models.sqlite"), store = new ModelSettingsStore(path);
  const previous = store.save({ ...connection, expectedRevision: 0 });
  const db = new Database(path);
  db.exec("CREATE TRIGGER reject_update BEFORE UPDATE ON settings BEGIN SELECT RAISE(ABORT, 'write failed'); END");
  expect(() => store.save({ ...connection, id: previous.defaultModelId!, apiKey: "replacement-key", expectedRevision: 1 })).toThrow("无法读取或保存");
  expect(store.public()).toEqual(previous);
  expect(store.read().models[0]!.apiKey).toBe(connection.apiKey);
  db.close(); store.close();
});

it("upgrades old settings on read and validates atomic context edits", async () => {
  const path = join(await tempDir(), "old.sqlite");
  const store = new ModelSettingsStore(path);
  const saved = store.save({ ...connection, expectedRevision: 0, assignTo: "worker" });
  const db = new Database(path);
  try {
    db.exec("UPDATE settings SET value=json_remove(value,'$.context')");
    expect(store.public()).toMatchObject({ roles: saved.roles, defaultModelId: saved.defaultModelId,
      context: { defaultWindow: 256000, autoCompact: true, thresholdPercent: 80 },
      models: [{ effectiveWindow: 256000, windowSource: "default" }] });
    db.exec("UPDATE settings SET value=json_set(value, '$.context', json('{\"autoCompact\":false}'))");
    const before = store.read();
    expect(before.context).toEqual({ defaultWindow: 256000, autoCompact: false, thresholdPercent: 80 });
    for (const defaultWindow of [0, -1, 1.25, Number.MAX_SAFE_INTEGER + 1]) {
      expect(() => store.assign({ expectedRevision: 1, context: { defaultWindow } })).toThrow();
      expect(() => store.save({ ...connection, expectedRevision: 1, contextWindow: defaultWindow })).toThrow();
    }
    for (const thresholdPercent of [0, 100, -1, 85.5])
      expect(() => store.assign({ expectedRevision: 1, context: { thresholdPercent } })).toThrow();
    expect(store.read()).toEqual(before);
    const updated = store.assign({ expectedRevision: 1, context: { defaultWindow: 350000, thresholdPercent: 85 } });
    expect(() => store.assign({ expectedRevision: 1, context: { autoCompact: false } })).toThrow("其他项目已更新");
    expect(store.public()).toEqual(updated);
    expect(updated.models[0]?.effectiveWindow).toBe(350000);
    expect(store.read().models).toEqual(before.models);
  } finally { db.close(); store.close(); }
});


it("deletes only the confirmed unassigned identity atomically and survives reopen", async () => {
  const path = join(await tempDir(), "models.sqlite"), store = new ModelSettingsStore(path);
  try {
    const first = store.save({ ...connection, expectedRevision: 0 });
    const id = first.models[0]!.id;
    expect(() => store.delete({ id, expectedRevision: 1 })).toThrowError(expect.objectContaining({ code: "MODEL_DELETE_LAST" }));
    const second = store.save({ ...connection, baseUrl: "https://another.example.test", apiKey: "other-secret", expectedRevision: 1 });
    const other = second.models[1]!.id;
    expect(() => store.delete({ id, expectedRevision: 2 })).toThrowError(expect.objectContaining({ code: "MODEL_DELETE_ASSIGNED" }));
    for (const role of ["main", "taskLead", "worker"] as const) {
      const assigned = store.assign({ expectedRevision: store.read().revision, roles: { [role]: other } });
      expect(() => store.delete({ id: other, expectedRevision: assigned.revision })).toThrowError(expect.objectContaining({ code: "MODEL_DELETE_ASSIGNED" }));
      store.assign({ expectedRevision: assigned.revision, roles: { [role]: null } });
    }
    const before = store.public();
    expect(() => store.delete({ id: other, expectedRevision: before.revision - 1 })).toThrowError(expect.objectContaining({ code: "MODEL_SETTINGS_CONFLICT" }));
    expect(() => store.delete({ id: "missing", expectedRevision: before.revision })).toThrowError(expect.objectContaining({ code: "MODEL_NOT_FOUND" }));
    const db = new Database(path);
    db.exec("CREATE TRIGGER reject_delete BEFORE UPDATE ON settings BEGIN SELECT RAISE(ABORT, 'write failed'); END");
    expect(() => store.delete({ id: other, expectedRevision: before.revision })).toThrowError(expect.objectContaining({ code: "MODEL_SETTINGS_UNAVAILABLE" }));
    expect(store.public()).toEqual(before);
    db.exec("DROP TRIGGER reject_delete"); db.close();
    const after = store.delete({ id: other, expectedRevision: before.revision });
    expect(after.models.map(row => row.id)).toEqual([id]);
    expect(JSON.stringify(after)).not.toContain("secret");
    expect(store.read().models.map(row => row.apiKey)).toEqual([connection.apiKey]);
    expect(() => store.delete({ id: other, expectedRevision: before.revision })).toThrowError(expect.objectContaining({ code: "MODEL_SETTINGS_CONFLICT" }));
    expect(() => store.delete({ id: other, expectedRevision: after.revision })).toThrowError(expect.objectContaining({ code: "MODEL_NOT_FOUND" }));
    store.close();
    const reopened = new ModelSettingsStore(path);
    try { expect(reopened.public()).toEqual(after); } finally { reopened.close(); }
  } finally { store.close(); }
});
