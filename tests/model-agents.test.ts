import { expect, it } from "vitest";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { AgentFactory } from "../src/server/agents.js";
import { createManagedModelRuntime, managedProviderId } from "../src/server/model-runtime.js";
import { loadSettings } from "../src/server/config.js";
import { Store } from "../src/server/store.js";
import { tempDir, testConfig } from "./helpers.js";

const main = { protocol: "anthropic" as const, baseUrl: "https://main.example.test", apiKey: "model-main-test-key", modelId: "shared-id" };
it("uses global inheritance for all roles and legacy custom role configuration without changing their methods", async () => {
  const root = await tempDir(), config = testConfig(root, root, 4310), store = new Store(":memory:");
  const settings = await loadSettings(config);
  settings.roles.reviewer = { packages: [], skillPaths: [], provider: "old", model: "old-model" };
  await writeFile(config.settingsFile, JSON.stringify(settings));
  const original = await readFile(config.settingsFile, "utf8");
  const factory = new AgentFactory(config, store);
  const one = factory.modelSettingsStore.save({ ...main, expectedRevision: 0 });
  for (const role of ["main", "taskLead", "worker"] as const) {
    const result = await factory.resolveModel(role);
    expect(result.model.provider).toBe(`pidone-${one.defaultModelId}`);
    expect(result.model.input).toContain("image"); expect(result.model.reasoning).toBe(true);
  }
  const oldMain = await factory.resolveModel("main");
  const two = factory.modelSettingsStore.save({ ...main, protocol: "openai", baseUrl: "https://worker.example.test/v1", apiKey: "model-worker-test-key", expectedRevision: 1, assignTo: "worker" });
  const worker = await factory.resolveModel("reviewer", "worker"), lead = await factory.resolveModel("taskLead");
  expect(worker.model.provider).toBe(`pidone-${two.roles.worker}`);
  expect(worker.model.baseUrl).toBe("https://worker.example.test/v1");
  expect(worker.model.api).toBe("openai-completions");
  expect(worker.profile.model).toBe("old-model");
  expect(lead.model.provider).toBe(oldMain.model.provider);
  expect((await factory.resolveModel("main")).key).toBe(oldMain.key);
  expect(worker.modelRuntime).not.toBe(oldMain.modelRuntime);
  expect(oldMain.model.baseUrl).toBe(main.baseUrl);
  expect((await oldMain.modelRuntime.getAuth(oldMain.model))?.auth.apiKey).toBe(main.apiKey);
  factory.modelSettingsStore.assign({ expectedRevision: 2, roles: { worker: null } });
  expect((await factory.resolveModel("reviewer", "worker")).model.provider).toBe(oldMain.model.provider);
  expect(await readFile(config.settingsFile, "utf8")).toBe(original);
  factory.modelSettingsStore.close(); store.close();
});
it("requires an explicit legacy model and preserves existing supported auth and interface choices", async () => {
  const root = await tempDir(), config = testConfig(root, root, 4310), store = new Store(":memory:");
  await loadSettings(config); await mkdir(config.piDir, { recursive: true });
  const models = await createManagedModelRuntime([{ ...main, id: "legacy" }]);
  const factory = new AgentFactory(config, store);
  factory.models = () => Promise.resolve(models);
  await expect(factory.resolveModel("main")).rejects.toMatchObject({ code: "MODEL_CONFIGURATION_REQUIRED" });
  await writeFile(join(config.piDir, "settings.json"), JSON.stringify({ defaultProvider: "pidone-legacy", defaultModel: main.modelId }));
  expect((await factory.resolveModel("main")).model.id).toBe(main.modelId);
  expect((await factory.modelSettings()).source).toBe("legacy");
  models.registerProvider("other-interface", { api: "google-generative-ai", baseUrl: "http://127.0.0.1:9", apiKey: "unsupported-test-key",
    models: [{ id: "other", name: "Other", reasoning: false, input: ["text"], contextWindow: 1000, maxTokens: 100, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }] });
  await writeFile(join(config.piDir, "settings.json"), JSON.stringify({ defaultProvider: "other-interface", defaultModel: "other" }));
  await expect(factory.resolveModel("main")).rejects.toMatchObject({ code: "MODEL_INTERFACE_UNSUPPORTED" });
  factory.modelSettingsStore.close(); store.close();
});
it("keeps same-named models and credentials in separate SDK connections", async () => {
  const other = { ...main, id: "second", baseUrl: "https://other.example.test", apiKey: "second-managed-key" };
  const first = { ...main, id: "first" };
  const runtime = await createManagedModelRuntime([first, other]);
  const one = runtime.getModel(managedProviderId(first), main.modelId)!;
  const two = runtime.getModel(managedProviderId(other), main.modelId)!;
  expect(one.baseUrl).not.toBe(two.baseUrl);
  expect((await runtime.getAuth(one))?.auth.apiKey).toBe(first.apiKey);
  expect((await runtime.getAuth(two))?.auth.apiKey).toBe(other.apiKey);
});
