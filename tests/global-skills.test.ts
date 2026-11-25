import { it, expect } from "vitest";
import { mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { AgentResources } from "../src/server/agent-resources.js";
import { tempDir, testConfig } from "./helpers.js";

const md = (description: string) => `---\nname: shared-kit\ndescription: ${description}\n---\n`;
async function setup() {
  const global = await tempDir(), a = testConfig(await tempDir(), await tempDir(), 4310), b = testConfig(await tempDir(), await tempDir(), 4311);
  a.globalSkillsDir = b.globalSkillsDir = global;
  return { global, a, b, A: new AgentResources(a), B: new AgentResources(b) };
}
async function legacy(data: string, id: string, description: string) {
  const root = join(data, "agent-resources", "skills", id);
  await mkdir(join(root, "content", "shared-kit", "references"), { recursive: true });
  await writeFile(join(root, "resource.json"), JSON.stringify({ id, name: "shared-kit", sourceDirectory: "shared-kit", roles: { main: true, taskLead: false, worker: false }, version: 1 }));
  await writeFile(join(root, "content", "shared-kit", "SKILL.md"), md(description));
  await writeFile(join(root, "content", "shared-kit", "references", "guide.md"), "guide");
}
it("shares complete imports but keeps role state project-local across restart and deletion", async () => {
  const { a, b, A, B } = await setup();
  const skill = await A.importSkill({ files: Object.entries({ "SKILL.md": md("Shared."), "references/guide.md": "guide" }).map(([path, content]) => ({ path: `shared-kit/${path}`, data: Buffer.from(content).toString("base64") })) });
  expect((await B.readFile(skill.id, "references/guide.md")).content).toBe("guide");
  expect((await B.list()).roles.every(r => !r.skillIds.length)).toBe(true);
  await B.setRoleSkill("worker", skill.id, true, (await B.list()).skills[0]!.selectionVersion);
  const worker = (await B.list()).roles.find(r => r.role === "worker")!;
  await B.writeInstruction("worker", "B only", worker.instructionVersion);
  expect((await A.list()).roles.every(r => !r.skillIds.length && !r.instruction)).toBe(true);
  const restarted = new AgentResources(b);
  expect((await restarted.snapshot("worker")).skillIds).toEqual([skill.id]);
  expect((await restarted.snapshot("main")).skillIds).toEqual([]);
  expect((await restarted.list()).roles.find(r => r.role === "worker")!.instruction).toBe("B only");
  await A.deleteSkill(skill.id, (await A.detail(skill.id)).contentVersion);
  expect((await restarted.list()).skills).toEqual([]);
  expect((await restarted.snapshot("worker")).skillIds).toEqual([]);
  const replacement = await new AgentResources(a).createSkill({ name: "shared-kit", description: "Again." });
  expect(replacement.id).not.toBe(skill.id);
  expect((await restarted.snapshot("worker")).skillIds).toEqual([]);
});
it("migrates identical legacy content once and leaves conflicts unbound and on disk", async () => {
  const { a, b, A, B } = await setup();
  await legacy(a.dataDir, "S-aaaa", "Original.");
  await legacy(b.dataDir, "S-bbbb", "Original.");
  const first = await A.list(), second = await B.list();
  expect(second.skills).toHaveLength(1);
  expect(second.skills[0]!.id).toBe(first.skills[0]!.id);
  expect(second.roles.find(r => r.role === "main")!.skillIds).toEqual([first.skills[0]!.id]);
  const c = testConfig(await tempDir(), await tempDir(), 4312); c.globalSkillsDir = a.globalSkillsDir;
  await legacy(c.dataDir, "S-cccc", "Different.");
  const conflict = await new AgentResources(c).list();
  expect(conflict.roles.find(r => r.role === "main")!.skillIds).toEqual([]);
  expect(JSON.stringify(conflict)).toMatch(/冲突/);
  expect(await readFile(join(c.dataDir, "agent-resources/skills/S-cccc/content/shared-kit/SKILL.md"), "utf8")).toBe(md("Different."));
});
it("preserves and warns about malformed or unsafe legacy entries without blocking valid migration", async () => {
  const { a, A } = await setup();
  await legacy(a.dataDir, "S-aaaa", "Valid.");
  await legacy(a.dataDir, "S-bbbb", "Bad.");
  const root = join(a.dataDir, "agent-resources/skills");
  await writeFile(join(root, "S-bbbb/resource.json"), "{");
  await legacy(a.dataDir, "S-cccc", "Bad.");
  const path = join(root, "S-cccc/resource.json");
  const record = JSON.parse(await readFile(path, "utf8"));
  record.name = "../../outside";
  await writeFile(path, JSON.stringify(record));
  await legacy(a.dataDir, "S-dddd", "Bad.");
  await symlink(join(root, "S-aaaa/content/shared-kit/SKILL.md"), join(root, "S-dddd/content/shared-kit/references/link"));
  const result = await A.list();
  expect(result.skills).toHaveLength(1);
  expect(result.roles.find(r => r.role === "main")!.skillIds).toEqual([result.skills[0]!.id]);
  expect(result.migrationWarnings).toHaveLength(3);
  expect(await readFile(join(root, "S-bbbb/resource.json"), "utf8")).toBe("{");
  expect((await new AgentResources(a).list()).migrationWarnings).toEqual(result.migrationWarnings);
});
it("writes project state when the global library is on a different filesystem", async (context) => {
  let global: string;
  try { global = await mkdtemp("/dev/shm/pidone-skills-"); }
  catch { context.skip(); return; }
  try {
    const config = testConfig(await tempDir(), await tempDir(), 4313);
    config.globalSkillsDir = global;
    if ((await stat(global)).dev === (await stat(config.dataDir)).dev) { context.skip(); return; }
    const resources = new AgentResources(config);
    const skill = await resources.createSkill({ name: "separate-fs", description: "Test." });
    await resources.setRoleSkill("main", skill.id, true, skill.selectionVersion);
    const role = (await resources.list()).roles.find(r => r.role === "main")!;
    await resources.writeInstruction("main", "project", role.instructionVersion);
    expect((await new AgentResources(config).snapshot("main")).instruction).toBe("project");
  } finally { await rm(global, { recursive: true, force: true }); }
});
it("rejects edits and deletion while another Node process holds a project lease", async () => {
  const { global, a, A, B } = await setup();
  const skill = await A.createSkill({ name: "shared-kit", description: "Held." });
  await A.setRoleSkill("main", skill.id, true, skill.selectionVersion);
  const child = spawn(process.execPath, ["--import", "tsx", "tests/skill-lease-child.ts", a.dataDir, global], { stdio: ["pipe", "pipe", "pipe"] });
  try {
    const ready = await Promise.race([once(child.stdout, "data").then(([data]) => String(data)), once(child, "exit").then(() => "exited"), new Promise<string>(resolve => setTimeout(() => resolve("timeout"), 10000))]);
    expect(ready).toContain("ready");
    const detail = await B.detail(skill.id), file = await B.readFile(skill.id, "SKILL.md");
    await expect(B.saveFile(skill.id, "SKILL.md", md("Changed."), file.version)).rejects.toMatchObject({ code: "SKILL_IN_USE" });
    await expect(B.deleteSkill(skill.id, detail.contentVersion)).rejects.toMatchObject({ code: "SKILL_IN_USE" });
    child.stdin.write("release\n");
    await once(child, "exit");
    await B.deleteSkill(skill.id, detail.contentVersion);
  } finally { child.kill(); }
});
