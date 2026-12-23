import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Runtime } from "../src/server/runtime.js";
import { Store } from "../src/server/store.js";
import { ExternalSkillCache } from "../src/server/external-skill-cache.js";
import { ExternalSkillsDiscovery, externalRoots } from "../src/server/external-skills.js";
import type { MainSkillAction, MainSkillActionCard, MainSkillSearchResult } from "../src/shared/main-skill-actions.js";
import { buildFixtureServer, attachFixtureRuntime, fixtureApi } from "./project-server.js";
import { controlledFactory } from "./fakes.js";
import { taskFixture, tempDir, testConfig } from "./helpers.js";

async function fixture() {
  const root = await tempDir(), project = join(root, "project"), data = join(root, "data"), home = join(root, "home");
  await mkdir(project);
  const config = { ...testConfig(project, data, 4310), globalSkillCache: new ExternalSkillCache(
    new ExternalSkillsDiscovery("global", externalRoots({ scope: "global", home, env: {} })),
  ) };
  const database = join(data, "test.sqlite");
  const open = async () => {
    const store = new Store(database);
    const controlled = controlledFactory(config, store, async () => "plain response");
    const runtime = new Runtime(config, store, controlled.factory);
    const app = await buildFixtureServer(config, store, { logger: false });
    attachFixtureRuntime(app, runtime, { closeWithServer: true });
    return { store, controlled, runtime, app };
  };
  let state = await open();
  const shutdown = async () => { await state.app.close(); state.store.close(); };
  const id = state.store.sessions()[0]!.id;
  const another = state.store.createSession("Another Main").id;
  const path = (session = id, projectApi = fixtureApi) => `${projectApi}/sessions/${session}/skill-actions`;
  const host = `127.0.0.1:${config.port}`;
  const headers = { host, origin: `http://${host}`, "sec-fetch-site": "same-origin" };
  const get = (url = path()) => state.app.inject({ method: "GET", url, headers: { host } });
  const submit = (url: string, payload: object, override: Record<string, string | undefined> = headers) => state.app.inject({ method: "POST", url, headers: override, payload });
  const decisionPath = (cardId: string, session = id, projectApi?: string) => `${path(session, projectApi)}/${cardId}/decision`;
  const decide = (cardId: string, payload: object) => submit(decisionPath(cardId), payload);
  const projectSelections = join(state.controlled.factory.resources.root, "skill-selections.json");
  const globalSelections = join(config.globalSkillsDir, "external-selection.json");
  const external = async (name: string, scope: "project" | "global") => {
    const source = join(scope === "project" ? project : home, ".agents", "skills", name);
    await mkdir(source, { recursive: true });
    await writeFile(join(source, "SKILL.md"), `---\nname: ${name}\ndescription: Isolated Skill fixture.\n---\n\nPRIVATE BODY ${name}\n`);
    const resources = state.controlled.factory.resources;
    const search = await resources.searchMainSkills(await resources.snapshot("main"), { scope: "all", refresh: true, query: name });
    return (search satisfies MainSkillSearchResult).skills.find(skill => skill.name === name && skill.scope === scope)!;
  };
  // Seed a card at the real persistence boundary; SDK input provenance is
  // separately exercised by the controlled-provider tests.
  const seed = async (skillId: string, action: MainSkillAction, resume = false, sessionId = id) => {
    const request = state.store.message(sessionId, "user", "Original Main request");
    const origin = { requestId: request.id, sdkSessionFile: "PRIVATE_SDK_SESSION_PATH", sdkEntryId: "PRIVATE_SDK_ENTRY" };
    const plan = await state.controlled.factory.resources.prepareMainSkillAction({ skillId, action, resume });
    return state.store.mainSkillActions.create(sessionId, origin, plan);
  };
  const close = async () => { await shutdown(); await rm(root, { recursive: true, force: true }); };
  return { id, another, headers, path, decisionPath, get, decide, submit, seed, external, projectSelections, globalSelections,
    get store() { return state.store; }, get runtime() { return state.runtime; }, get controlled() { return state.controlled; },
    get resources() { return state.controlled.factory.resources; }, close,
    async restart() { await shutdown(); state = await open(); },
  };
}
let f: Awaited<ReturnType<typeof fixture>>;
beforeEach(async () => { f = await fixture(); });
afterEach(async () => { await f.close(); });

it("scopes cards and decisions to Main, validates original workbench origin and strict body, and consumes rejection once", async () => {
  const local = await f.external("local-guide", "project");
  const card = await f.seed(local.id, "enable_main");
  const unchanged = await readFile(f.projectSelections, "utf8");
  const task = f.store.insertTask(taskFixture(f.store));
  const taskChat = f.store.createSession(task.title, task.id).id;
  const list = await f.get();
  expect(list.statusCode).toBe(200);
  expect(list.headers["cache-control"]).toBe("private, no-store");
  expect(list.json()).toEqual([card]);
  expect(list.body).not.toMatch(/PRIVATE BODY|PRIVATE_SDK|globalRevision|selectionVersion|entryPath|projectKey/);
  expect((await f.get(f.path(f.another))).json()).toEqual([]);
  expect((await f.get(f.path(taskChat))).statusCode).toBe(403);
  expect((await f.get(f.path() + "?project=other")).statusCode).toBe(400);
  const body = { action: "enable_main" };
  for (const headers of [{ host: f.headers.host }, { ...f.headers, origin: "null" }, { ...f.headers, origin: "http://localhost:4310" },
    { ...f.headers, origin: "https://untrusted.example" }, { ...f.headers, "sec-fetch-site": "same-site" },
    { host: f.headers.host, origin: f.headers.origin }])
    expect((await f.submit(f.decisionPath(card.id), body, headers)).statusCode).toBe(403);
  expect((await f.submit(f.decisionPath(card.id, f.another), body)).statusCode).toBe(404);
  expect((await f.submit(f.decisionPath(card.id, f.id, "/api/projects/P-ffffffffffff"), body)).statusCode).toBe(404);
  for (const payload of [{ action: "use_once" }, { ...body, reject: true }, { ...body, role: "main" }, { ...body, projectId: "other" }, { ...body, id: card.id }])
    expect((await f.decide(card.id, payload)).statusCode).toBe(400);
  expect((await f.submit(f.decisionPath(card.id) + "?path=/elsewhere", body)).statusCode).toBe(400);
  expect((await f.get()).json()).toEqual([card]);
  expect((await f.decide(card.id, { reject: true })).json()).toMatchObject({ status: "rejected" });
  expect((await f.decide(card.id, body)).statusCode).toBe(409);
  expect(await readFile(f.projectSelections, "utf8")).toBe(unchanged);
  await expect(readFile(f.globalSelections)).rejects.toMatchObject({ code: "ENOENT" });
  expect(f.controlled.runs).toEqual([]);
});

it("expires an undecided card, refuses a changed resource, and removes cards with their session", async () => {
  const first = await f.external("expired-guide", "project");
  const expired = await f.seed(first.id, "enable_main");
  f.store.raw.prepare("UPDATE main_skill_actions SET createdAt = ? WHERE id = ?").run(new Date(Date.now() - 31 * 60_000).toISOString(), expired.id);
  expect((await f.get()).json()[0]).toMatchObject({ status: "expired" });
  expect((await f.decide(expired.id, { action: "enable_main" })).statusCode).toBe(409);
  const second = await f.external("changed-guide", "project");
  const changed = await f.seed(second.id, "enable_main", true);
  const unchanged = await readFile(f.projectSelections, "utf8");
  await writeFile(join(second.directory!, "SKILL.md"), "---\nname: changed-guide\ndescription: Changed after proposal.\n---\n");
  expect((await f.decide(changed.id, { action: "enable_main" })).json()).toMatchObject({
    result: { steps: [{ step: "enable_main", status: "failed" }] },
  });
  expect((await f.get()).json()[1].continuation).toBeUndefined();
  expect(await readFile(f.projectSelections, "utf8")).toBe(unchanged);
  expect(f.controlled.runs).toEqual([]);
  f.runtime.deleteMainSession(f.id);
  expect((await f.get()).statusCode).toBe(404);
  expect((await f.decide(changed.id, { action: "enable_main" })).statusCode).toBe(404);
  expect(f.store.raw.prepare("SELECT * FROM main_skill_actions").all()).toEqual([]);
});

it("applies one concurrent confirmation, preserves other global choices, and tolerates notification errors", async () => {
  const first = await f.external("already-loaded", "global");
  const second = await f.external("add-and-enable", "global");
  const discovered = await f.resources.discovered();
  await f.resources.loadGlobal([first.id], discovered.revision);
  const card = await f.seed(second.id, "load_and_enable_main");
  const apply = vi.spyOn(f.resources, "applyMainSkillAction");
  const event = f.store.event.bind(f.store);
  const notify = vi.spyOn(f.store, "event").mockImplementation((input) => {
    if (input.data?.agentResources) throw new Error("fixture settings notification failed");
    return event(input);
  });
  const responses = await Promise.all([0, 1].map(() => f.decide(card.id, { action: "load_and_enable_main" })));
  expect(responses.map(r => r.statusCode).sort()).toEqual([200, 409]);
  expect(apply).toHaveBeenCalledTimes(1);
  expect(notify.mock.calls.some(([input]) => input.data?.agentResources)).toBe(true);
  expect(responses.find(r => r.statusCode === 200)!.json()).toMatchObject({ status: "resolved", result: { steps: [
    { step: "load_global", status: "succeeded" }, { step: "enable_main", status: "succeeded" },
  ] } });
  expect((await f.resources.snapshot("main")).skillIds).toEqual([second.id]);
  expect((await f.resources.snapshot("taskLead")).skillIds).toEqual([]);
  expect((await f.resources.snapshot("worker")).skillIds).toEqual([]);
  const globalBefore = await readFile(f.globalSelections, "utf8");
  expect(globalBefore).toContain(first.id);
  expect(globalBefore).toContain(second.id);
  expect(f.controlled.runs).toEqual([]);
  notify.mockRestore();
  await f.restart();
  expect((await f.get()).json()[0]).toMatchObject({ id: card.id, status: "resolved" });
  expect((await f.resources.snapshot("main")).skillIds).toEqual([second.id]);
  expect(await readFile(f.globalSelections, "utf8")).toBe(globalBefore);
  expect((await f.decide(card.id, { action: "load_and_enable_main" })).statusCode).toBe(409);
  expect(f.controlled.runs).toEqual([]);
});

it("recovers interrupted writes and continuations without replay or converting uncertainty into success", async () => {
  const local = await f.external("restart-guide", "project");
  const writing = await f.seed(local.id, "enable_main", true);
  f.store.mainSkillActions.claim(f.id, writing.id, { action: "enable_main" });
  const createContinuation = async (state: MainSkillActionCard["continuation"]) => {
    const card = await f.seed(local.id, "use_once");
    const claim = f.store.mainSkillActions.claim(f.id, card.id, { action: "use_once" });
    f.store.mainSkillActions.resolve(claim.card, { steps: [{ step: "use_once", status: "succeeded" }] }, state);
  };
  await createContinuation({ status: "queued" });
  await createContinuation({ status: "running" });
  await f.restart();
  expect((await f.get()).json()).toMatchObject([
    { status: "resolved", result: { steps: [{ status: "unknown" }] } },
    { status: "resolved", continuation: { status: "failed", code: "SKILL_CONTINUATION_INTERRUPTED" } },
    { status: "resolved", continuation: { status: "failed", code: "SKILL_CONTINUATION_UNKNOWN" } },
  ]);
  expect((await f.decide(writing.id, { action: "enable_main" })).statusCode).toBe(409);
  expect((await f.resources.snapshot("main")).skillIds).toEqual([]);
  expect(f.controlled.runs).toEqual([]);
});
