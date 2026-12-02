import { it, expect } from "vitest";
import { mkdir, writeFile, symlink } from "node:fs/promises";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { Runtime } from "../src/server/runtime.js";
import { buildServer } from "../src/server/app.js";
import { registerRuntimeRoutes } from "../src/server/routes.js";
import { loadSettings } from "../src/server/config.js";
import { Store } from "../src/server/store.js";
import { controlledFactory } from "./fakes.js";
import { exec, tempDir, testConfig, taskFixture } from "./helpers.js";

it("browses only the bound project with tracked-aware ignores and bounded safe text", async () => {
  const root = await tempDir(), outside = await tempDir();
  const config = testConfig(root, join(root, "private-data"), 4310);
  config.piDir = join(root, "pi-credentials");
  config.globalModelSettingsFile = join(root, "model-settings.sqlite");
  config.globalSkillsDir = join(root, "global-skills");
  await mkdir(config.piDir);
  await mkdir(config.globalSkillsDir);
  await writeFile(join(config.piDir, "auth.json"), "credentials");
  await writeFile(join(config.globalSkillsDir, "skill.txt"), "private skill");
  await writeFile(config.globalModelSettingsFile, "private database");
  await writeFile(`${config.globalModelSettingsFile}-wal`, "private database journal");
  await exec("git", ["init", root]);
  await mkdir(join(root, "ignored"));
  await mkdir(join(root, "empty"));
  await writeFile(join(root, ".gitignore"), "ignored/\nsecret.txt\n");
  await writeFile(join(root, "ignored", "tracked.txt"), "tracked");
  await writeFile(join(root, "ignored", "hidden.txt"), "hidden");
  await exec("git", ["add", "-f", "ignored/tracked.txt"], { cwd: root });
  await writeFile(join(root, "hello.txt"), "\ufeff你好\n");
  await writeFile(join(root, "secret.txt"), "secret");
  await writeFile(join(root, "binary"), Buffer.from([0, 1]));
  await writeFile(join(root, "invalid"), Buffer.from([0xff]));
  await writeFile(join(root, "large"), Buffer.alloc(1024 * 1024 + 1, 65));
  await writeFile(join(outside, "secret"), "outside");
  await symlink(outside, join(root, "link"));
  await symlink(join(root, "hello.txt"), join(root, "file-link"));
  await mkdir(join(root, "nested"));
  await symlink(join(root, "private-data"), join(root, "nested", "private-link"));
  if (process.platform !== "win32") execFileSync("mkfifo", [join(root, "pipe")]);
  await loadSettings(config);
  const store = new Store(":memory:");
  await mkdir(join(root, "task-checkout"));
  await writeFile(join(root, "task-checkout", "private.txt"), "task");
  store.insertTask(taskFixture(store, { worktree: join(root, "task-checkout") }));
  const controlled = controlledFactory(config, store, async () => "unused");
  const runtime = new Runtime(config, store, controlled.factory);
  const app = await buildServer(config, store, { logger: false });
  registerRuntimeRoutes(app, runtime);
  const call = (endpoint: string, path = "") => app.inject({ url: `/api/project/${endpoint}?path=${encodeURIComponent(path)}`, headers: { host: "127.0.0.1:4310" } });
  try {
    const entries = (await call("files")).json().entries;
    expect(entries.map((e: { name: string }) => e.name)).toEqual(expect.arrayContaining(["hello.txt", "empty", "ignored"]));
    expect(entries.map((e: { name: string }) => e.name)).not.toEqual(expect.arrayContaining([".git", "link", "secret.txt", "private-data", "task-checkout", "pi-credentials", "global-skills", "model-settings.sqlite", "model-settings.sqlite-wal"]));
    expect((await call("files", "empty")).json().entries).toEqual([]);
    expect((await call("files", "ignored")).json().entries.map((e: { name: string }) => e.name)).toEqual(["tracked.txt"]);
    expect((await call("file", "hello.txt")).json()).toEqual({ text: "\ufeff你好\n" });
    expect((await call("file", "ignored/tracked.txt")).json().text).toBe("tracked");
    for (const path of ["ignored/hidden.txt", "secret.txt", "link/secret", "file-link", "nested/private-link/config.json", ".git/config", "private-data/config.json", "task-checkout/private.txt", "pi-credentials/auth.json", "global-skills/skill.txt", "model-settings.sqlite", "model-settings.sqlite-wal", "../secret"]) {
      expect((await call("file", path)).statusCode).toBeGreaterThanOrEqual(400);
    }
    for (const path of ["/etc/passwd", "../secret", "nested/../hello.txt", "nested//hello.txt", "nested\\hello.txt"]) {
      expect((await call("file", path)).json().code).toBe("PROJECT_FILE_INVALID_PATH");
    }
    for (const path of ["link", "nested/private-link", "private-data", "task-checkout", "pi-credentials", "global-skills"]) {
      expect((await call("files", path)).statusCode).toBeGreaterThanOrEqual(400);
    }
    if (process.platform !== "win32") {
      expect(entries.map((e: { name: string }) => e.name)).not.toContain("pipe");
      expect((await call("file", "pipe")).json().code).toBe("PROJECT_FILE_NOT_FOUND");
    }
    for (const path of ["binary", "invalid"]) expect((await call("file", path)).json().code).toBe("PROJECT_FILE_UNSUPPORTED");
    expect((await call("file", "large")).json().code).toBe("PROJECT_FILE_TOO_LARGE");
    expect((await call("file", "missing")).json().code).toBe("PROJECT_FILE_NOT_FOUND");
    expect((await app.inject({ url: "/api/project/files", headers: { host: "evil.test" } })).statusCode).toBe(403);
    expect((await app.inject({ url: "/api/project/files", headers: { host: "127.0.0.1:4310", origin: "http://evil.test" } })).statusCode).toBe(403);
  } finally { await runtime.close(); await app.close(); store.close(); }
});
