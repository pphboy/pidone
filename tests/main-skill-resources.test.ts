import { afterEach, expect, it, vi } from "vitest";
import { mkdir, readFile, rename, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { AgentResources, type RoleResources } from "../src/server/agent-resources.js";
import { readSkillMaterial, skillCandidates } from "../src/server/chat-candidates.js";
import { ExternalSkillCache } from "../src/server/external-skill-cache.js";
import { ExternalSkillsDiscovery, externalRoots } from "../src/server/external-skills.js";
import { proposeSkillActionSchema, searchSkillsSchema, skillActionDecisionSchema } from "../src/shared/main-skill-actions.js";
import { tempDir, testConfig } from "./helpers.js";

const resourcesToClose: AgentResources[] = [];
const dirsToRemove: string[] = [];
const tmp = async () => { const dir = await tempDir(); dirsToRemove.push(dir); return dir; };
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(resourcesToClose.splice(0).map(resource => resource.close()));
  await Promise.all(dirsToRemove.splice(0).map(dir => rm(dir, { recursive: true, force: true })));
});
const sourceText = (name: string, description: string, body: string, explicit = false) =>
  `---\nname: ${name}\ndescription: ${description}\n${explicit ? "disable-model-invocation: true\n" : ""}---\n\n${body}\n`;
async function fixture() {
  const [project, data, home] = await Promise.all([tmp(), tmp(), tmp()]);
  const globalSkillCache = new ExternalSkillCache(new ExternalSkillsDiscovery("global", externalRoots({ scope: "global", home, env: {} })));
  const config = { ...testConfig(project, data, 4310), globalSkillCache };
  const open = (settings = config) => { const resource = new AgentResources(settings); resourcesToClose.push(resource); return resource; };
  const closeAndReopen = async (resource: AgentResources) => { await resource.close(); return open(); };
  const resources = open();
  const addExternal = async (scope: "global" | "project", folder: string, text: string) => {
    const directory = join(scope === "global" ? home : project, ".agents", "skills", folder);
    await mkdir(directory, { recursive: true });
    await writeFile(join(directory, "SKILL.md"), text);
    return directory;
  };
  const scan = async (query = "") => resources.searchMainSkills(emptySnapshot, { scope: "all", query, refresh: true });
  const selectionsPath = join(resources.root, "skill-selections.json");
  const globalPath = join(config.globalSkillsDir, "external-selection.json");
  return { config, project, home, resources, globalSkillCache, open, closeAndReopen, addExternal, scan, selectionsPath, globalPath };
}
const emptySnapshot: RoleResources = {
  role: "main", key: "test", skillIds: [], skillDirs: [], instruction: "PRIVATE_ROLE_INSTRUCTIONS", instructionVersion: "test",
};

it("strictly validates model parameters and the two exclusive user decisions", () => {
  expect(searchSkillsSchema.parse({ query: " name ", refresh: true })).toEqual({ query: "name", refresh: true });
  expect(searchSkillsSchema.safeParse({ path: "/root", scope: "all" }).success).toBe(false);
  expect(searchSkillsSchema.safeParse({ scope: "other_project" }).success).toBe(false);
  for (const extra of [{ project: "private" }, { role: "worker" }, { path: "/root" }, { approved: true }, { action: "load_all" }]) {
    expect(proposeSkillActionSchema.safeParse({ skillId: "S-123", ...extra }).success).toBe(false);
  }
  expect(proposeSkillActionSchema.parse({ skillId: "S-123" })).toEqual({ skillId: "S-123" });
  expect(skillActionDecisionSchema.parse({ action: "use_once" })).toEqual({ action: "use_once" });
  expect(skillActionDecisionSchema.parse({ reject: true })).toEqual({ reject: true });
  for (const value of [{}, { reject: false }, { action: "use_once", reject: true }, { action: "use_once", resume: true }]) {
    expect(skillActionDecisionSchema.safeParse(value).success).toBe(false);
  }
});

it("compares accepted Main state to saved choices, unavailable resources, and native explicit-only metadata", async () => {
  const { resources, addExternal, scan, selectionsPath, globalPath } = await fixture();
  const projectDir = await addExternal("project", "local", sourceText("same-name", "Local description.", "LOCAL_BODY", true));
  const globalDir = await addExternal("global", "installed", sourceText("same-name", "Installed description.", "GLOBAL_BODY"));
  const freshSearch = await scan("same-name");
  const local = freshSearch.skills.find(skill => skill.scope === "project")!;
  const external = freshSearch.skills.find(skill => skill.scope === "global")!;
  expect(local).toMatchObject({ directory: projectDir, assignable: true, invocation: "explicit_only", discovered: true, inLibrary: false });
  expect(external).toMatchObject({ directory: globalDir, assignable: false, invocation: "on_demand", discovered: true, available: true, inLibrary: false });
  await expect(readFile(selectionsPath)).rejects.toMatchObject({ code: "ENOENT" });
  await expect(readFile(globalPath)).rejects.toMatchObject({ code: "ENOENT" });
  expect(JSON.stringify(freshSearch)).not.toMatch(/LOCAL_BODY|GLOBAL_BODY|PRIVATE_ROLE_INSTRUCTIONS/);
  expect((await resources.searchMainSkills(emptySnapshot, {})).skills).toEqual([]);
  expect((await scan("Installed description")).skills.map(skill => skill.id)).toEqual([external.id]);
  expect((await scan(globalDir)).skills.map(skill => skill.id)).toEqual([external.id]);
  await resources.setRoleSkill("main", local.id, true, 0);
  const accepted = await resources.snapshot("main");
  expect(skillCandidates(accepted, "same").map(skill => skill.id)).toEqual([local.id]);
  expect((await resources.searchMainSkills(accepted, {})).skills).toMatchObject([{
    current: { directory: projectDir, invocation: "explicit_only", indexed: false }, assignedToMain: true, pending: null,
  }]);
  await writeFile(join(projectDir, "SKILL.md"), sourceText("same-name", "Now on demand.", "UPDATED_BODY"));
  expect((await resources.searchMainSkills(accepted, {})).skills).toMatchObject([{
    current: { invocation: "explicit_only" }, invocation: "on_demand", pending: "update",
  }]);
  const other = await resources.createSkill({ name: "managed", description: "Managed choice." });
  await resources.setRoleSkill("main", other.id, true, 0);
  const before = await readFile(selectionsPath, "utf8");
  await rm(projectDir, { recursive: true });
  const after = await resources.searchMainSkills(accepted, { refresh: true });
  expect(after.skills.find(skill => skill.id === local.id)).toMatchObject({
    current: { directory: projectDir, invocation: "explicit_only" }, assignedToMain: true, available: false, pending: "disable",
  });
  expect(after.skills.find(skill => skill.id === other.id)).toMatchObject({ assignedToMain: true, current: null, pending: "enable" });
  expect(await readFile(selectionsPath, "utf8")).toBe(before);
  expect(JSON.stringify(after)).not.toMatch(/PRIVATE_ROLE_INSTRUCTIONS|UPDATED_BODY/);
});

it("returns bounded matches and reports a real partial scan without loading candidates", async () => {
  const { addExternal, globalSkillCache, scan, selectionsPath, globalPath, home } = await fixture();
  await Promise.all(Array.from({ length: 43 }, async (_, i) => {
    const name = `bounded-${String(i).padStart(2, "0")}`;
    await addExternal("global", name, sourceText(name, "Bounded result.", "PRIVATE_LARGE_BODY"));
  }));
  // Inject an actual filesystem read failure into the real scanner; this also works as root.
  const fs = (await import("node:fs")).promises;
  const readdir = fs.readdir;
  const unreadable = join(home, ".claude", "skills");
  await mkdir(unreadable, { recursive: true });
  vi.spyOn(fs, "readdir").mockImplementation((...args: Parameters<typeof readdir>) => {
    if (args[0] === unreadable) return Promise.reject(Object.assign(new Error("unreadable"), { code: "EACCES" }));
    return readdir(...args);
  });
  const search = await scan("bounded-");
  expect(search.scanStatus).toEqual({ global: "partial", project: "ready" });
  expect(search.moreMatches).toBe(true);
  expect(search.skills).toHaveLength(40);
  expect(search.skills[0]).toMatchObject({ name: "bounded-00", discovered: true, loadedGlobally: false, assignable: false });
  expect(JSON.stringify(search)).not.toContain("PRIVATE_LARGE_BODY");
  await expect(readFile(selectionsPath)).rejects.toMatchObject({ code: "ENOENT" });
  await expect(readFile(globalPath)).rejects.toMatchObject({ code: "ENOENT" });
  expect((await globalSkillCache.read()).skills).toHaveLength(43);
});

it("loads incrementally, restores exact old references, and atomically replaces only Main on an enabled target", async () => {
  const { resources, addExternal, scan, selectionsPath, globalPath, closeAndReopen } = await fixture();
  await addExternal("global", "install", sourceText("shared-check", "External choice.", "EXTERNAL_BODY"));
  await addExternal("global", "kept", sourceText("kept", "Another global resource.", "KEPT_BODY"));
  const managed = await resources.createSkill({ name: "shared-check", description: "Managed choice." });
  const { skills } = await scan();
  const target = skills.find(skill => skill.name === "shared-check" && skill.ownership === "external")!;
  const kept = skills.find(skill => skill.name === "kept")!;
  await resources.loadGlobal([kept.id], 0);
  await resources.setRoleSkill("main", managed.id, true, 0);
  await resources.setRoleSkill("worker", managed.id, true, 1);
  const before = await readFile(selectionsPath, "utf8");
  const globalBefore = await readFile(globalPath, "utf8");
  const plan = await resources.prepareMainSkillAction({ skillId: target.id, resume: true });
  expect(plan.options).toEqual([
    { action: "load_global", resume: false },
    { action: "load_and_enable_main", resume: true, replacement: expect.objectContaining({ id: managed.id, directory: managed.directory }) },
  ]);
  expect(plan.target.directory).toBe(target.directory);
  expect(await readFile(globalPath, "utf8")).toBe(globalBefore);
  expect(await resources.applyMainSkillAction(plan, "enable_main")).toMatchObject({ result: { steps: [{ status: "failed" }] } });
  expect(await resources.applyMainSkillAction(plan, "load_global")).toEqual({ result: { steps: [{ step: "load_global", status: "succeeded" }] } });
  expect(await readFile(selectionsPath, "utf8")).toBe(before);
  await expect(resources.prepareMainSkillAction({ skillId: target.id, action: "load_global" })).rejects.toMatchObject({ code: "SKILL_ACTION_UNAVAILABLE" });
  const loaded = await resources.discovered();
  expect(loaded.loadedIds).toEqual([kept.id, target.id]);
  const persistedGlobal = await readFile(globalPath, "utf8");
  const enable = await resources.prepareMainSkillAction({ skillId: target.id, action: "enable_main", resume: true });
  expect(enable.options).toEqual([{ action: "enable_main", resume: true, replacement: expect.objectContaining({ id: managed.id }) }]);
  const result = await resources.applyMainSkillAction(enable, "enable_main");
  expect(result.result.steps).toEqual([{ step: "enable_main", status: "succeeded" }]);
  expect(await readFile(globalPath, "utf8")).toBe(persistedGlobal);
  const active = await resources.snapshot("main");
  const material = await resources.acquireMainSkillMaterial(result.authorization!, active);
  expect(material.material).toMatchObject({ id: target.id, directory: target.directory, content: expect.stringContaining("EXTERNAL_BODY") });
  material.release();
  const reopened = await closeAndReopen(resources);
  expect((await reopened.discovered()).loadedIds).toEqual([kept.id, target.id]);
  expect((await reopened.snapshot("main")).skillIds).toEqual([target.id]);
  expect((await reopened.snapshot("worker")).skillIds).toEqual([managed.id]);
  expect((await reopened.snapshot("taskLead")).skillIds).toEqual([]);
  await reopened.loadGlobal([kept.id], loaded.revision);
  const retained = await readFile(selectionsPath, "utf8");
  const reload = await reopened.prepareMainSkillAction({ skillId: target.id, action: "load_and_enable_main" });
  expect((await reopened.applyMainSkillAction(reload, "load_and_enable_main")).result.steps).toEqual([
    { step: "load_global", status: "succeeded" }, { step: "enable_main", status: "succeeded", unchanged: true },
  ]);
  expect(await readFile(selectionsPath, "utf8")).toBe(retained);
  expect((await reopened.snapshot("main")).skillIds).toEqual([target.id]);
});

it("rejects stale global or local selections, both replacement identities, and a foreign project", async () => {
  const { resources, addExternal, scan, config, open, globalPath } = await fixture();
  const externalDir = await addExternal("global", "same", sourceText("same", "Discovered.", "BODY"));
  await addExternal("global", "other", sourceText("other", "Another.", "OTHER"));
  const old = await resources.createSkill({ name: "same", description: "Original." });
  await resources.setRoleSkill("main", old.id, true, 0);
  const found = await scan();
  const target = found.skills.find(skill => skill.ownership === "external" && skill.name === "same")!;
  const other = found.skills.find(skill => skill.name === "other")!;
  const propose = () => resources.prepareMainSkillAction({ skillId: target.id, action: "load_and_enable_main" });
  const check = (result: Awaited<ReturnType<AgentResources["applyMainSkillAction"]>>) => {
    expect(result.result.steps).toMatchObject([{ status: "failed" }, { status: "skipped" }]);
    expect(result.authorization).toBeUndefined();
  };
  const saved = await propose();
  const foreign = open({ ...config, project: await tmp(), dataDir: await tmp() });
  check(await foreign.applyMainSkillAction(saved, "load_and_enable_main"));
  await resources.loadGlobal([other.id], 0);
  const globalBefore = await readFile(globalPath, "utf8");
  check(await resources.applyMainSkillAction(saved, "load_and_enable_main"));
  const changeOld = await propose();
  await resources.setRoleSkill("worker", old.id, true, 1);
  check(await resources.applyMainSkillAction(changeOld, "load_and_enable_main"));
  const editOld = await propose();
  await resources.createFile(old.id, "guide.md", "Changed companion file.");
  check(await resources.applyMainSkillAction(editOld, "load_and_enable_main"));
  const rebind = await propose();
  const outside = await tmp();
  await writeFile(join(outside, "SKILL.md"), sourceText("same", "Discovered.", "BODY"));
  await rename(externalDir, `${externalDir}-former`);
  await symlink(outside, externalDir, "dir");
  check(await resources.applyMainSkillAction(rebind, "load_and_enable_main"));
  expect(await readFile(globalPath, "utf8")).toBe(globalBefore);
  expect((await resources.snapshot("main")).skillIds).toEqual([old.id]);
});

it("lets only one concurrent stale-revision global load commit across resource instances", async () => {
  const { resources, open, addExternal, scan, globalPath, selectionsPath } = await fixture();
  for (const name of ["first", "second"]) await addExternal("global", name, sourceText(name, "Test skill.", "TEST_BODY"));
  const { skills } = await scan();
  const [a, b] = await Promise.all(skills.map(skill => resources.prepareMainSkillAction({ skillId: skill.id, action: "load_global" })));
  const peer = open();
  const results = await Promise.all([resources.applyMainSkillAction(a!, "load_global"), peer.applyMainSkillAction(b!, "load_global")]);
  const states = results.map(result => result.result.steps[0]?.status);
  expect(states.toSorted()).toEqual(["failed", "succeeded"]);
  expect(JSON.parse(await readFile(globalPath, "utf8"))).toMatchObject({ revision: 1, skills: [{ id: skills[states.indexOf("succeeded")]!.id }] });
  await expect(readFile(selectionsPath)).rejects.toMatchObject({ code: "ENOENT" });
});

it("does not save Main when the source vanishes between the two commits", async () => {
  const { resources, addExternal, scan, selectionsPath, globalPath } = await fixture();
  const source = await addExternal("global", "changes-mid-action", sourceText("changes-mid-action", "Test skill.", "TEST_BODY"));
  const { skills: [skill] } = await scan();
  const plan = await resources.prepareMainSkillAction({ skillId: skill!.id, action: "load_and_enable_main", resume: true });
  const writer = resources as unknown as { saveGlobalSelection: (value: unknown) => Promise<void> };
  const save = writer.saveGlobalSelection.bind(writer);
  vi.spyOn(writer, "saveGlobalSelection").mockImplementationOnce(async value => {
    await save(value);
    await rm(source, { recursive: true });
  });
  expect((await resources.applyMainSkillAction(plan, "load_and_enable_main"))).toMatchObject({ result: { steps: [
    { step: "load_global", status: "succeeded" }, { step: "enable_main", status: "failed" },
  ] } });
  expect(JSON.parse(await readFile(globalPath, "utf8"))).toMatchObject({ skills: [{ id: skill!.id }] });
  await expect(readFile(selectionsPath)).rejects.toMatchObject({ code: "ENOENT" });
});

it("records partial success, handles a lost write response, and does not replay writes", async () => {
  const { resources, addExternal, scan, closeAndReopen } = await fixture();
  for (const name of ["first", "second", "third"]) await addExternal("global", name, sourceText(name, "Test skill.", "TEST_BODY"));
  const { skills } = await scan();
  const [first, second, third] = skills;
  const prepare = (id: string) => resources.prepareMainSkillAction({ skillId: id, action: "load_and_enable_main", resume: true });
  const apply = (plan: Awaited<ReturnType<typeof prepare>>) => resources.applyMainSkillAction(plan, "load_and_enable_main");
  const writes = resources as unknown as {
    saveSelections: (value: unknown) => Promise<void>;
    saveGlobalSelection: (value: unknown) => Promise<void>;
    readSelections: () => Promise<unknown>;
  };
  const fail = vi.spyOn(writes, "saveSelections").mockRejectedValueOnce(new Error("project write failed before rename"));
  const partial = await apply(await prepare(first!.id));
  expect(partial).toEqual({ result: { steps: [
    { step: "load_global", status: "succeeded" }, { step: "enable_main", status: "failed", code: "RESOURCE_SAVE_FAILED" },
  ] } });
  expect(fail).toHaveBeenCalledTimes(1);
  fail.mockRestore();
  const original = writes.saveGlobalSelection.bind(writes);
  const lost = vi.spyOn(writes, "saveGlobalSelection").mockImplementationOnce(async value => {
    await original(value);
    throw new Error("lost response after global rename");
  });
  expect((await apply(await prepare(second!.id))).result.steps.map(step => step.status)).toEqual(["succeeded", "succeeded"]);
  expect(lost).toHaveBeenCalledTimes(1);
  const unknownPlan = await prepare(third!.id);
  const unknown = vi.spyOn(writes, "saveSelections").mockImplementationOnce(async () => {
    vi.spyOn(writes, "readSelections").mockRejectedValueOnce(new Error("read-back failed"));
    throw new Error("commit status missing");
  });
  expect(await apply(unknownPlan)).toEqual({ result: { steps: [
    { step: "load_global", status: "succeeded" }, { step: "enable_main", status: "unknown", code: "RESOURCE_SAVE_UNKNOWN" },
  ] } });
  expect(unknown).toHaveBeenCalledTimes(1);
  const reopened = await closeAndReopen(resources);
  expect((await reopened.discovered()).loadedIds).toEqual(skills.map(skill => skill.id));
  expect((await reopened.snapshot("main")).skillIds).toEqual([second!.id]);
});

it("reads exact once-only materials with a releasable lease, never expands ordinary references, and refuses stale identities", async () => {
  const { resources, addExternal, scan, selectionsPath, globalPath, config, open } = await fixture();
  const localDir = await addExternal("project", "other-copy", sourceText("chosen", "Other source.", "PROJECT_COPY_BODY"));
  await addExternal("global", "missing-auth", sourceText("missing-auth", "Not loaded.", "NOT_LOADED_BODY"));
  const { skills } = await scan();
  const local = skills.find(skill => skill.name === "chosen")!;
  const notLoaded = skills.find(skill => skill.name === "missing-auth")!;
  const managed = await resources.createSkill({ name: "chosen", description: "Managed intended source." });
  await resources.setRoleSkill("main", local.id, true, 0);
  const snapshot = await resources.snapshot("main");
  const before = await readFile(selectionsPath, "utf8");
  const plan = await resources.prepareMainSkillAction({ skillId: managed.id, action: "use_once" });
  expect(plan.options).toEqual([{ action: "use_once", resume: true }]);
  await expect(resources.prepareMainSkillAction({ skillId: notLoaded.id, action: "use_once" })).rejects.toMatchObject({ code: "SKILL_ACTION_UNAVAILABLE" });
  const { authorization } = await resources.applyMainSkillAction(plan, "use_once");
  const foreign = open({ ...config, project: await tmp(), dataDir: await tmp() });
  await expect(foreign.acquireMainSkillMaterial(authorization!)).rejects.toMatchObject({ code: "RESOURCE_VERSION_CONFLICT" });
  // Simulate a read failure after the lease has been reserved in the same lock.
  const reader = resources as unknown as {
    readTargetFile: (target: string, path: string) => ReturnType<AgentResources["readFile"]>;
  };
  const originalRead = reader.readTargetFile.bind(reader);
  let reads = 0;
  const fail = vi.spyOn(reader, "readTargetFile").mockImplementation((target, path) => {
    if (++reads === 3) throw new Error("I/O failed after reserve");
    return originalRead(target, path);
  });
  await expect(resources.acquireMainSkillMaterial(authorization!, snapshot)).rejects.toMatchObject({ code: "INVALID_REFERENCE" });
  expect(fail).toHaveBeenCalledTimes(3);
  fail.mockRestore();
  const leaseProbe = await foreign.createFile(managed.id, "lease-probe.md", "Checks that failed acquisition released its lease.");
  await foreign.deleteTarget(managed.id, "lease-probe.md", leaseProbe.version);
  const leased = await resources.acquireMainSkillMaterial(authorization!, snapshot);
  expect(leased.material).toEqual({ id: managed.id, directory: managed.directory, name: managed.name,
    content: (await resources.readFile(managed.id, "SKILL.md")).content });
  expect(leased.material.content).not.toContain("PROJECT_COPY_BODY");
  expect(skillCandidates(snapshot, "chosen").map(skill => skill.id)).toEqual([local.id]);
  expect((await readSkillMaterial(snapshot, local.id)).directory).toBe(localDir);
  await expect(readSkillMaterial(snapshot, managed.id, "chosen")).rejects.toMatchObject({ code: "INVALID_REFERENCE" });
  await expect(foreign.createFile(managed.id, "extra.md", "Forbidden while in use.")).rejects.toMatchObject({ code: "SKILL_IN_USE" });
  leased.release();
  leased.release();
  // Wait for queued release on this instance before testing the shared coordination DB.
  await resources.searchMainSkills(snapshot, {});
  await foreign.createFile(managed.id, "extra.md", "Allowed after release.");
  await expect(resources.acquireMainSkillMaterial(authorization!)).rejects.toMatchObject({ code: "RESOURCE_VERSION_CONFLICT" });
  expect(await readFile(selectionsPath, "utf8")).toBe(before);
  await expect(readFile(globalPath)).rejects.toMatchObject({ code: "ENOENT" });
  expect((await resources.snapshot("main")).skillIds).toEqual([local.id]);
});
