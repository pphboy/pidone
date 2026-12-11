import { expect, it, vi } from "vitest";
import { chmod, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { loadSettings, saveMainThinkingLevel, saveTaskLeadThinkingLevel } from "../src/server/config.js";
import { buildFixtureServer as buildServer } from "./project-server.js";
import { attachFixtureRuntime as registerRuntimeRoutes } from "./project-server.js";
import { Runtime } from "../src/server/runtime.js";
import { Store } from "../src/server/store.js";
import { controlledFactory } from "./fakes.js";
import { tempDir, testConfig } from "./helpers.js";

it("defaults legacy configurations, persists per project, and serializes both roles' updates", async () => {
  const a = testConfig(await tempDir(), await tempDir(), 4310);
  const b = testConfig(await tempDir(), await tempDir(), 4310);
  await loadSettings(a);
  await loadSettings(b);
  await writeFile(a.settingsFile, JSON.stringify({ roles: { main: {}, taskLead: {}, worker: {} } }));
  expect((await loadSettings(a)).roles.taskLead.thinkingLevel).toBe("high");
  await Promise.all([saveMainThinkingLevel(a, "medium"), saveTaskLeadThinkingLevel(a, "max")]);
  expect((await loadSettings(a)).roles).toMatchObject({ main: { thinkingLevel: "medium" }, taskLead: { thinkingLevel: "max" } });
  expect((await loadSettings(b)).roles).toMatchObject({ main: { thinkingLevel: "low" }, taskLead: { thinkingLevel: "high" } });
  const before = await readFile(a.settingsFile, "utf8");
  await expect(saveTaskLeadThinkingLevel(a, "invalid" as never)).rejects.toThrow();
  expect(await readFile(a.settingsFile, "utf8")).toBe(before);
});

it.skipIf(process.getuid?.() === 0)("retains the old file if an atomic write fails", async () => {
  const config = testConfig(await tempDir(), await tempDir(), 4310);
  await loadSettings(config);
  const before = await readFile(config.settingsFile, "utf8");
  try {
    await chmod(config.dataDir, 0o500);
    await expect(saveTaskLeadThinkingLevel(config, "max")).rejects.toThrow();
    expect(await readFile(config.settingsFile, "utf8")).toBe(before);
  } finally { await chmod(config.dataDir, 0o700); }
});

it("validates TaskLead API selections without modifying Main, including unavailable models and save errors", async () => {
  const config = testConfig(await tempDir(), await tempDir(), 4310);
  await loadSettings(config);
  const store = new Store(join(config.dataDir, "test.sqlite"));
  const { factory } = controlledFactory(config, store, async () => "Done");
  let available: Array<"off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max"> = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];
  let model: string | null = "fixture/model";
  vi.spyOn(factory, "taskLeadSettings").mockImplementation(async () => {
    const thinkingLevel = (await loadSettings(config)).roles.taskLead.thinkingLevel;
    return { thinkingLevel, effectiveThinkingLevel: model ? (available.includes(thinkingLevel) ? thinkingLevel : "off") : null, availableThinkingLevels: available, model, reason: model ? null : "unavailable" };
  });
  const runtime = new Runtime(config, store, factory);
  const app = await buildServer(config, store, { logger: false, snapshot: () => runtime.snapshot() });
  registerRuntimeRoutes(app, runtime);
  const headers = { host: "127.0.0.1:4310", origin: "http://127.0.0.1:4310" };
  const request = (method: "GET" | "PUT", payload?: unknown) => app.inject({ method, url: "/api/projects/P-000000000001/tasklead/settings", payload: payload as never, headers });
  try {
    expect((await request("GET")).json().thinkingLevel).toBe("high");
    for (const thinkingLevel of available) expect((await request("PUT", { thinkingLevel })).statusCode).toBe(200);
    const before = await readFile(config.settingsFile, "utf8");
    expect((await request("PUT", { thinkingLevel: "bad" })).statusCode).toBe(400);
    available = ["off", "low"];
    expect((await request("GET")).json()).toMatchObject({ thinkingLevel: "max", effectiveThinkingLevel: "off" });
    expect((await request("PUT", { thinkingLevel: "high" })).statusCode).toBe(400);
    model = null;
    expect((await request("GET")).json()).toMatchObject({ thinkingLevel: "max", effectiveThinkingLevel: null });
    expect((await request("PUT", { thinkingLevel: "off" })).statusCode).toBe(400);
    expect(await readFile(config.settingsFile, "utf8")).toBe(before);
    model = "fixture/model";
    available = ["off", "max"];
    expect((await request("GET")).json().effectiveThinkingLevel).toBe("max");
    expect((await loadSettings(config)).roles.main.thinkingLevel).toBe("low");
    // A missing destination forces a read failure regardless of filesystem privileges.
    const original = config.settingsFile;
    config.settingsFile = join(config.dataDir, "missing", "config.json");
    // Keep the model/settings lookup independent of the failed write.
    vi.mocked(factory.taskLeadSettings).mockResolvedValue({ thinkingLevel: "max", effectiveThinkingLevel: "max", availableThinkingLevels: ["max"], model, reason: null });
    const failed = await request("PUT", { thinkingLevel: "max" });
    expect(failed.statusCode).toBe(500);
    expect(failed.json().code).toBe("SETTINGS_NOT_SAVED");
    config.settingsFile = original;
    expect(await readFile(original, "utf8")).toBe(before);
  } finally { await runtime.close(); await app.close(); store.close(); }
});
