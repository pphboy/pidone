import { it, expect } from "vitest";
import { mkdir, readFile, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { AgentResources } from "../src/server/agent-resources.js";
import { loadSettings } from "../src/server/config.js";
import type { ResourceFileNode } from "../src/shared/agent-resources.js";
import { tempDir, testConfig } from "./helpers.js";

const b64 = (value: string | Buffer) => Buffer.from(value).toString("base64");

async function fixture() {
  const config = testConfig(await tempDir(), await tempDir(), 4310);
  await loadSettings(config);
  return { config, resources: new AgentResources(config) };
}
async function imported(
  resources: AgentResources,
  root: string,
  files: Record<string, string | Buffer>,
) {
  return resources.importSkill({
    files: Object.entries(files).map(([path, data]) => ({
      path: `${root}/${path}`,
      data: b64(data),
    })),
  });
}
function node(tree: ResourceFileNode, path: string) {
  return tree.children?.find((child) => child.path === path);
}
function findNode(tree: ResourceFileNode, path: string): ResourceFileNode | undefined {
  if (tree.path === path) return tree;
  for (const child of tree.children ?? []) {
    const found = findNode(child, path);
    if (found) return found;
  }
  return undefined;
}

it("keeps an isolated, durable project library with stable ids", async () => {
  const { config, resources } = await fixture();
  const empty = await resources.list();
  expect(empty.skills).toEqual([]);
  expect(empty.roles.map((role) => [role.role, role.skillIds, role.instruction])).toEqual([
    ["main", [], ""],
    ["taskLead", [], ""],
    ["worker", [], ""],
  ]);
  const created = await resources.createSkill({
    name: "api-conventions",
    description: "Use the project API conventions.",
  });
  expect(created.id).toMatch(/^S-/);
  expect(created.roles).toEqual([]);
  const reopened = new AgentResources(config);
  const library = await reopened.list();
  expect(library.skills.map((skill) => [skill.id, skill.name, skill.roles])).toEqual([
    [created.id, "api-conventions", []],
  ]);
  const another = new AgentResources(testConfig(await tempDir(), await tempDir(), 4311));
  expect((await another.list()).skills).toEqual([]);
});

it("imports a complete native Skill directory without publishing partial resources", async () => {
  const { resources } = await fixture();
  const binary = Buffer.from([0, 1, 2, 255, 254, 0]);
  const skill = await imported(resources, "design-kit", {
    "SKILL.md": "---\nname: design-kit\ndescription: Design methods.\n---\n\n# Design Kit\n",
    "references/nested/checklist.md": "# Checklist\n\n- Keep paths relative.\n",
    "assets/logo.bin": binary,
  });
  expect(skill.name).toBe("design-kit");
  expect(skill.roles).toEqual([]);
  expect(skill.sourceDirectory).toBe("design-kit");
  const detail = await resources.detail(skill.id);
  expect(node(detail.tree, "references")).toMatchObject({ kind: "directory" });
  const file = await resources.readFile(skill.id, "assets/logo.bin");
  expect(file.encoding).toBe("base64");
  expect(Buffer.from(file.content, "base64").equals(binary)).toBe(true);
  const checklist = await resources.readFile(skill.id, "references/nested/checklist.md");
  expect(checklist.content).toContain("Keep paths relative.");

  await expect(
    imported(resources, "broken", { "notes.md": "# no skill" }),
  ).rejects.toThrow(/SKILL\.md/);
  await expect(
    imported(resources, "design-kit", {
      "SKILL.md": "---\nname: design-kit\ndescription: Duplicate.\n---\n",
    }),
  ).rejects.toThrow(/已有/);
  await expect(
    resources.importSkill({ files: [{ path: "bad/../SKILL.md", data: b64("x") }] }),
  ).rejects.toThrow();
  expect((await resources.list()).skills.map((item) => item.name)).toEqual(["design-kit"]);
  expect((await resources.readFile(skill.id, "references/nested/checklist.md")).content)
    .toContain("Keep paths relative.");
});

it("scopes file paths, rejects stale saves and keeps the skill identity", async () => {
  const { resources } = await fixture();
  const skill = await resources.createSkill({
    name: "review-method",
    description: "Review changes.",
  });
  await resources.createFile(skill.id, "references/notes.md", "first");
  const first = await resources.readFile(skill.id, "references/notes.md");
  expect(first.content).toBe("first");
  const saved = await resources.saveFile(skill.id, "references/notes.md", "second", first.version);
  expect(saved.version).not.toBe(first.version);
  await expect(
    resources.saveFile(skill.id, "references/notes.md", "stale", first.version),
  ).rejects.toThrow(/更新/);
  expect((await resources.readFile(skill.id, "references/notes.md")).content).toBe("second");
  await expect(resources.readFile(skill.id, "../../etc/passwd")).rejects.toThrow();
  await expect(resources.readFile(skill.id, "/etc/passwd")).rejects.toThrow();
  await expect(
    resources.createFile(skill.id, "references", "conflict"),
  ).rejects.toThrow(/已存在/);
  await resources.createFile(skill.id, "references/child.txt", "nested");
  await expect(
    resources.createFile(skill.id, "references/child.txt/inside.md", "conflict"),
  ).rejects.toThrow(/上级路径/);

  const root = join(resources.config.globalSkillsDir!, "skills", skill.id, "content", "review-method");
  const outside = join(resources.root, "outside.txt");
  await writeFile(outside, "outside");
  await symlink(outside, join(root, "escape.txt"));
  await expect(resources.readFile(skill.id, "escape.txt")).rejects.toThrow(/链接/);
  const detail = await resources.detail(skill.id);
  expect(node(detail.tree, "escape.txt")).toBeUndefined();

  const main = node(detail.tree, "SKILL.md")!;
  const original = await resources.readFile(skill.id, "SKILL.md");
  await expect(
    resources.saveFile(
      skill.id,
      "SKILL.md",
      "---\nname: renamed\ndescription: Changed identity.\n---\n",
      main.version,
    ),
  ).rejects.toThrow(/固定名称/);
  expect((await resources.readFile(skill.id, "SKILL.md")).content).toBe(original.content);
  const valid = await resources.saveFile(
    skill.id,
    "SKILL.md",
    "---\nname: review-method\ndescription: Updated review method.\n---\n\n# Review\n",
    main.version,
  );
  expect(valid.content).toContain("Updated review method");
});

it("commits deletion before cleanup and preserves references and sources", async () => {
  const { resources } = await fixture();
  const source = await tempDir();
  await mkdir(join(source, "safe-skill", "references"), { recursive: true });
  await writeFile(
    join(source, "safe-skill", "SKILL.md"),
    "---\nname: safe-skill\ndescription: Safe skill.\n---\n",
  );
  await writeFile(join(source, "safe-skill", "references", "guide.md"), "guide");
  const files = await Promise.all(
    ["SKILL.md", "references/guide.md"].map(async (path) => ({
      path: `safe-skill/${path}`,
      data: b64(await readFile(join(source, "safe-skill", path))),
    })),
  );
  const skill = await resources.importSkill({ files });
  await resources.setRoleSkill("main", skill.id, true, skill.selectionVersion);
  const workerVersion = (await resources.list()).skills.find((item) => item.id === skill.id)!
    .selectionVersion;
  await resources.setRoleSkill("worker", skill.id, true, workerVersion);
  const detail = await resources.detail(skill.id);
  const guide = findNode(detail.tree, "references/guide.md")!;

  await resources.deleteTarget(skill.id, "references/guide.md", guide.version);
  expect((await resources.detail(skill.id)).tree.children?.map((child) => child.path))
    .not.toContain("references/guide.md");
  const roles = (await resources.list()).roles;
  expect(roles.find((role) => role.role === "main")!.skillIds).toEqual([skill.id]);
  expect(roles.find((role) => role.role === "worker")!.skillIds).toEqual([skill.id]);

  const current = await resources.detail(skill.id);
  const references = node(current.tree, "references")!;
  await resources.deleteTarget(skill.id, "references", references.version);
  expect((await resources.detail(skill.id)).tree.children?.map((child) => child.path))
    .toEqual(["SKILL.md"]);

  const latest = await resources.detail(skill.id);
  const mainNode = node(latest.tree, "SKILL.md")!;
  await expect(
    resources.deleteTarget(skill.id, "SKILL.md", mainNode.version),
  ).rejects.toThrow(/主说明/);
  await expect(
    resources.deleteSkill(skill.id, references.version),
  ).rejects.toThrow(/更新/);
  expect((await resources.list()).skills).toHaveLength(1);

  // A failed cleanup still reports the namespace commit, never a full delete.
  const failing = resources as unknown as {
    cleanup(): Promise<{ committed: true; cleanup: { ok: boolean; message: string } }>;
  };
  failing.cleanup = async () => ({
    committed: true,
    cleanup: { ok: false, message: "删除已生效，但磁盘清理失败" },
  });
  const result = await resources.deleteSkill(skill.id, latest.contentVersion);
  expect(result).toEqual({
    committed: true,
    cleanup: { ok: false, message: "删除已生效，但磁盘清理失败" },
  });
  expect((await resources.list()).skills).toEqual([]);
  expect((await resources.list()).roles.every((role) => role.skillIds.length === 0)).toBe(true);
  expect((await readFile(join(source, "safe-skill", "references", "guide.md"), "utf8"))).toBe("guide");
});

it("saves independent role selections and instructions across restarts", async () => {
  const { config, resources } = await fixture();
  const first = await resources.createSkill({ name: "first-skill", description: "First." });
  const second = await resources.createSkill({ name: "second-skill", description: "Second." });
  const main = await resources.setRoleSkill("main", first.id, true, first.selectionVersion);
  expect(main.skillIds).toEqual([first.id]);
  await expect(
    resources.setRoleSkill("main", first.id, false, first.selectionVersion),
  ).rejects.toThrow(/更新/);
  await resources.setRoleSkill("worker", second.id, true, second.selectionVersion);

  expect((await resources.writeInstruction("main", "MAIN_ONLY", main.instructionVersion)).instruction)
    .toBe("MAIN_ONLY");
  await resources.writeInstruction("taskLead", "TASK_LEAD_ONLY", main.instructionVersion);
  const worker = (await resources.list()).roles.find((role) => role.role === "worker")!;
  const withWorkerText = await resources.writeInstruction(
    "worker",
    "WORKER_INITIAL",
    worker.instructionVersion,
  );
  await expect(
    resources.writeInstruction("worker", "stale", worker.instructionVersion),
  ).rejects.toThrow(/更新/);
  await resources.writeInstruction("worker", "", withWorkerText.instructionVersion);
  const reopened = new AgentResources(config);
  const roles = (await reopened.list()).roles;
  expect(roles.find((role) => role.role === "main")).toMatchObject({
    skillIds: [first.id],
    instruction: "MAIN_ONLY",
  });
  expect(roles.find((role) => role.role === "taskLead")).toMatchObject({
    instruction: "TASK_LEAD_ONLY",
  });
  expect(roles.find((role) => role.role === "worker")).toMatchObject({
    skillIds: [second.id],
    instruction: "",
  });

  const mainResources = await reopened.snapshot("main");
  const workerResources = await reopened.snapshot("worker");
  expect(mainResources.key).not.toBe(workerResources.key);
  await reopened.writeInstruction("main", "MAIN_CHANGED", (await reopened.list()).roles[0]!.instructionVersion);
  expect((await reopened.snapshot("main")).key).not.toBe(mainResources.key);
});
