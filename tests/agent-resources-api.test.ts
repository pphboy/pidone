import { it, expect } from "vitest";
import { writeFile, symlink } from "node:fs/promises";
import { join } from "node:path";
import { Runtime } from "../src/server/runtime.js";
import { buildFixtureServer as buildServer } from "./project-server.js";
import { attachFixtureRuntime as registerRuntimeRoutes } from "./project-server.js";
import { loadSettings } from "../src/server/config.js";
import { Store } from "../src/server/store.js";
import { controlledFactory } from "./fakes.js";
import { exec, taskFixture, tempDir, testConfig } from "./helpers.js";
import type { AgentResourcesView, ProjectSkillDetail, SkillFileView } from "../src/shared/agent-resources.js";

async function fixture() {
  const port = 4310;
  const config = testConfig(await tempDir(), await tempDir(), port);
  await loadSettings(config);
  const store = new Store(":memory:");
  const controlled = controlledFactory(config, store, async (_input) => "unused");
  const runtime = new Runtime(config, store, controlled.factory);
  const app = await buildServer(config, store, { logger: false });
  registerRuntimeRoutes(app, runtime);
  const call = async (
    method: "GET" | "POST",
    url: string,
    payload?: Record<string, unknown>,
  ) => {
    const response = await app.inject({
      method,
      url,
      headers: { host: `127.0.0.1:${port}` },
      ...(payload === undefined ? {} : { payload }),
    });
    return response;
  };
  return { config, store, runtime, app, call };
}
const b64 = (value: string | Buffer) => Buffer.from(value).toString("base64");

it("searches files in each session workspace and excludes ignored and escaping files", async () => {
  const { config, store, runtime, app, call } = await fixture();
  try {
    const taskRoot = await tempDir();
    for (const root of [config.project, taskRoot]) {
      await exec("git", ["init", root]);
      await writeFile(join(root, "common.txt"), root);
      await writeFile(join(root, ".gitignore"), "ignored.txt\n");
      await writeFile(join(root, "ignored.txt"), "ignored");
      await exec("git", ["add", "common.txt", ".gitignore"], { cwd: root });
    }
    await writeFile(join(taskRoot, "new.txt"), "new");
    await symlink(join(config.project, "common.txt"), join(taskRoot, "escape.txt"));
    const task = store.insertTask(taskFixture(store, { worktree: taskRoot }));
    const session = store.createSession(task.title, task.id);
    const main = store.sessions().find((item) => item.target === "main")!;
    const mainItems = (await call("GET", `/api/projects/P-000000000001/sessions/${main.id}/candidates?kind=file`)).json<{ path: string; workspace: string }[]>();
    const taskItems = (await call("GET", `/api/projects/P-000000000001/sessions/${session.id}/candidates?kind=file`)).json<{ path: string; workspace: string }[]>();
    expect(mainItems.map((item) => item.path)).toContain("common.txt");
    expect(mainItems.map((item) => item.path)).not.toContain("new.txt");
    expect(taskItems.map((item) => item.path)).toContain("new.txt");
    expect(taskItems.map((item) => item.path)).not.toContain("ignored.txt");
    expect(taskItems.map((item) => item.path)).not.toContain("escape.txt");
    expect(taskItems.every((item) => item.workspace === taskRoot)).toBe(true);
    const skill = await runtime.factory.resources.createSkill({ name: "lead-only", description: "Task only." });
    await runtime.factory.resources.setRoleSkill("taskLead", skill.id, true, skill.selectionVersion);
    expect((await call("GET", `/api/projects/P-000000000001/sessions/${main.id}/candidates?kind=skill`)).json()).toEqual([]);
    expect((await call("GET", `/api/projects/P-000000000001/sessions/${session.id}/candidates?kind=skill&q=lead`)).json()).toMatchObject([{ id: skill.id, name: "lead-only" }]);
  } finally { await runtime.close(); await app.close(); store.close(); }
});

it("serves the project resource API without requiring a configured model", async () => {
  const { config, store, runtime, app, call } = await fixture();
  try {
    const before = {
      sessions: store.sessions().length,
      tasks: store.listTasks().length,
      executions: store.executions().length,
    };
    const library = await call("GET", "/api/projects/P-000000000001/agent-resources");
    expect(library.statusCode).toBe(200);
    const emptyLibrary = library.json<AgentResourcesView>();
    expect(emptyLibrary.skills).toEqual([]);
    expect(emptyLibrary.roles.map((role) => role.instruction)).toEqual(["", "", ""]);

    const imported = await call("POST", "/api/projects/P-000000000001/agent-resources/import", { files: [
      { path: "browser-skill/SKILL.md", data: b64(
        "---\nname: browser-skill\ndescription: Imported from the browser.\n---\n\n# Browser\n") },
      { path: "browser-skill/references/guide.md", data: b64("Choose a folder.") },
      { path: "browser-skill/scripts/setup.sh", data: b64("echo should-not-run") },
    ] });
    expect(imported.statusCode).toBe(200);
    const skill = imported.json<{ id: string; name: string }>();
    expect(skill.name).toBe("browser-skill");

    const detail = await call("GET", `/api/projects/P-000000000001/agent-resources/skills/${skill.id}`);
    expect(detail.statusCode).toBe(200);
    expect(detail.json<ProjectSkillDetail>().roles).toEqual([]);
    const file = await call("GET", `/api/projects/P-000000000001/agent-resources/skills/${skill.id}/file?path=${encodeURIComponent("references/guide.md")}`);
    expect(file.json<SkillFileView>().content).toBe("Choose a folder.");

    const created = await call("POST", `/api/projects/P-000000000001/agent-resources/skills/${skill.id}/files`, {
      path: "references/notes.md", content: "draft",
    });
    expect(created.statusCode).toBe(200);
    const version = created.json<SkillFileView>().version;
    const saved = await call("POST", `/api/projects/P-000000000001/agent-resources/skills/${skill.id}/file`, {
      path: "references/notes.md", content: "saved", expectedVersion: version,
    });
    expect(saved.json<SkillFileView>().content).toBe("saved");
    const stale = await call("POST", `/api/projects/P-000000000001/agent-resources/skills/${skill.id}/file`, {
      path: "references/notes.md", content: "stale", expectedVersion: version,
    });
    expect(stale.statusCode).toBe(409);
    expect((await call("GET", `/api/projects/P-000000000001/agent-resources/skills/${skill.id}/file?path=${encodeURIComponent("references/notes.md")}`))
      .json<SkillFileView>().content).toBe("saved");

    const selection = await call("POST", "/api/projects/P-000000000001/agent-resources/roles/main/skills", {
      skillId: skill.id, selected: true, expectedVersion: 0,
    });
    expect(selection.statusCode).toBe(200);
    const current = (await call("GET", "/api/projects/P-000000000001/agent-resources")).json<AgentResourcesView>()
      .roles.find((role) => role.role === "main")!;
    const instructions = await call("POST", "/api/projects/P-000000000001/agent-resources/roles/main/instructions", {
      content: "MAIN_API_INSTRUCTION", expectedVersion: current.instructionVersion,
    });
    expect(instructions.statusCode).toBe(200);
    expect(instructions.json<{ instruction: string }>().instruction).toBe("MAIN_API_INSTRUCTION");
    const staleInstruction = await call("POST", "/api/projects/P-000000000001/agent-resources/roles/main/instructions", {
      content: "overwritten", expectedVersion: current.instructionVersion,
    });
    expect(staleInstruction.statusCode).toBe(409);
    expect((await call("GET", "/api/projects/P-000000000001/agent-resources")).json<AgentResourcesView>()
      .roles.find((role) => role.role === "main")!.instruction).toBe("MAIN_API_INSTRUCTION");

    await writeFile(join(config.project, "AGENTS.md"), "PROJECT_RULE_SENTINEL");
    const project = await call("GET", "/api/projects/P-000000000001/agent-resources/project-instructions");
    expect(project.json<{ content: string }>().content).toBe("PROJECT_RULE_SENTINEL");

    expect({
      sessions: store.sessions().length,
      tasks: store.listTasks().length,
      executions: store.executions().length,
    }).toEqual(before);
  } finally {
    await app.close();
    await runtime.close();
    store.close();
  }
});

it("validates local access, paths, encoding, versions and request size", async () => {
  const { store, runtime, app, call } = await fixture();
  try {
    const foreign = await app.inject({
      method: "GET", url: "/api/projects/P-000000000001/agent-resources",
      headers: { host: "evil.example:4310" },
    });
    expect(foreign.statusCode).toBe(403);

    const missing = await call("POST", "/api/projects/P-000000000001/agent-resources/import", { files: [
      { path: "no-skill/notes.md", data: b64("no main description") },
    ] });
    expect(missing.statusCode).toBe(400);
    expect((await call("GET", "/api/projects/P-000000000001/agent-resources")).json<AgentResourcesView>().skills).toEqual([]);

    const traversal = await call("POST", "/api/projects/P-000000000001/agent-resources/import", { files: [
      { path: "skill/../SKILL.md", data: b64("---\nname: skill\ndescription: x\n---\n") },
    ] });
    expect(traversal.statusCode).toBe(400);
    const encoding = await call("POST", "/api/projects/P-000000000001/agent-resources/import", { files: [
      { path: "skill/SKILL.md", data: "not base64!" },
    ] });
    expect(encoding.statusCode).toBe(400);

    const unknown = await call("GET", "/api/projects/P-000000000001/agent-resources/skills/S-000000000000");
    expect(unknown.statusCode).toBe(404);

    const tooLarge = await call("POST", "/api/projects/P-000000000001/agent-resources/import", {
      files: [{ path: "big/SKILL.md", data: "A".repeat(17 * 1024 * 1024) }],
    });
    expect(tooLarge.statusCode).toBe(413);
  } finally {
    await app.close();
    await runtime.close();
    store.close();
  }
});

it("deletes files and whole Skills through the API with confirmed versions", async () => {
  const { store, runtime, app, call } = await fixture();
  try {
    const created = await call("POST", "/api/projects/P-000000000001/agent-resources/skills", {
      name: "delete-me", description: "Temporary skill.",
    });
    const skill = created.json<{ id: string }>();
    const add = await call("POST", `/api/projects/P-000000000001/agent-resources/skills/${skill.id}/files`, {
      path: "references/extra.md", content: "temporary",
    });
    const fileVersion = add.json<SkillFileView>().version;
    const detail = (await call("GET", `/api/projects/P-000000000001/agent-resources/skills/${skill.id}`))
      .json<ProjectSkillDetail>();
    await call("POST", "/api/projects/P-000000000001/agent-resources/roles/worker/skills", {
      skillId: skill.id, selected: true, expectedVersion: detail.selectionVersion,
    });
    const removed = await call("POST", `/api/projects/P-000000000001/agent-resources/skills/${skill.id}/delete`, {
      path: "references/extra.md", expectedVersion: fileVersion, confirmed: true,
    });
    expect(removed.statusCode).toBe(200);
    expect(removed.json<{ committed: true }>().committed).toBe(true);
    const worker = (await call("GET", "/api/projects/P-000000000001/agent-resources")).json<AgentResourcesView>()
      .roles.find((role) => role.role === "worker")!;
    expect(worker.skillIds).toEqual([skill.id]);

    const latest = (await call("GET", `/api/projects/P-000000000001/agent-resources/skills/${skill.id}`))
      .json<ProjectSkillDetail>();
    const whole = await call("POST", `/api/projects/P-000000000001/agent-resources/skills/${skill.id}/delete-skill`, {
      expectedVersion: latest.contentVersion, confirmed: true,
    });
    expect(whole.statusCode).toBe(200);
    expect((await call("GET", "/api/projects/P-000000000001/agent-resources")).json<AgentResourcesView>().skills).toEqual([]);
    expect((await call("GET", "/api/projects/P-000000000001/agent-resources")).json<AgentResourcesView>()
      .roles.find((role) => role.role === "worker")!.skillIds).toEqual([]);
  } finally {
    await app.close();
    await runtime.close();
    store.close();
  }
});
