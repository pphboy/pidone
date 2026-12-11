import { it, expect } from "vitest";
import { mkdir, writeFile, symlink } from "node:fs/promises";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { Runtime } from "../src/server/runtime.js";
import { searchProjectFiles } from "../src/server/project-files.js";
import { buildFixtureServer as buildServer } from "./project-server.js";
import { attachFixtureRuntime as registerRuntimeRoutes } from "./project-server.js";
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
  await mkdir(join(root, "hidden-dir"));
  await writeFile(join(root, "hidden-dir", "hidden.txt"), "hidden");
  await writeFile(join(root, ".gitignore"), "ignored/\nhidden-dir/\nsecret.txt\n");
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
  await mkdir(join(root, ".pidone"));
  for (const dir of [".git", ".pidone", "private-data", "task-checkout", "pi-credentials", "global-skills", "ignored"]) {
    await writeFile(join(root, dir, "search-private-marker.txt"), "private");
  }
  await writeFile(join(root, "search-private-marker.txt"), "public");
  await writeFile(join(outside, "search-private-marker.txt"), "outside");
  await symlink(join(root, "search-private-marker.txt"), join(root, "link-search-private-marker.txt"));
  await writeFile(join(root, "task-checkout", "private.txt"), "task");
  store.insertTask(taskFixture(store, { worktree: join(root, "task-checkout") }));
  const controlled = controlledFactory(config, store, async () => "unused");
  const runtime = new Runtime(config, store, controlled.factory);
  const app = await buildServer(config, store, { logger: false });
  registerRuntimeRoutes(app, runtime);
  const call = (endpoint: string, path = "") => app.inject({ url: `/api/projects/P-000000000001/project/${endpoint}?path=${encodeURIComponent(path)}`, headers: { host: "127.0.0.1:4310" } });
  const search = (q: string) => app.inject({ url: `/api/projects/P-000000000001/project/search?q=${encodeURIComponent(q)}`, headers: { host: "127.0.0.1:4310" } });
  try {
    expect((await search("  ")).json()).toEqual({ entries: [], limited: false });
    expect((await search("IGNORED/TRACK")).json()).toEqual({ entries: [{ name: "tracked.txt", path: "ignored/tracked.txt" }], limited: false });
    const allSearch = (await search("t")).json();
    expect(allSearch.limited).toBe(false);
    expect(allSearch.entries.map((e: { path: string }) => e.path)).toEqual(expect.arrayContaining(["hello.txt", "ignored/tracked.txt"]));
    for (const path of ["ignored/hidden.txt", "secret.txt", "task-checkout/private.txt", "pi-credentials/auth.json", "global-skills/skill.txt", "model-settings.sqlite", "model-settings.sqlite-wal", "file-link", "link/secret"]) {
      const result = (await search(path)).json();
      expect(result.entries.map((e: { path: string }) => e.path)).not.toContain(path);
    }
    const privateMarker = (await search("search-private-marker.txt")).json();
    expect(privateMarker.limited).toBe(false);
    expect(privateMarker.entries.map((e: { path: string }) => e.path)).toEqual(["search-private-marker.txt"]);
    expect((await search("x".repeat(257))).statusCode).toBe(400);
    expect((await app.inject({ url: "/api/projects/P-000000000001/project/search?q=hello", headers: { host: "evil.test" } })).statusCode).toBe(403);
    expect((await app.inject({ url: "/api/projects/P-000000000001/project/search?q=hello", headers: { host: "127.0.0.1:4310", origin: "http://evil.test" } })).statusCode).toBe(403);
    const entries = (await call("files")).json().entries;
    expect(entries.map((e: { name: string }) => e.name)).toEqual(expect.arrayContaining(["hello.txt", "empty", "ignored"]));
    expect(entries.find((e: { name: string }) => e.name === "ignored")).toEqual({ name: "ignored", path: "ignored", kind: "directory", gitIgnored: true });
    expect(entries.find((e: { name: string }) => e.name === "empty")).toEqual({ name: "empty", path: "empty", kind: "directory" });
    expect(entries.find((e: { name: string }) => e.name === ".gitignore")).toEqual({ name: ".gitignore", path: ".gitignore", kind: "file" });
    expect(entries.map((e: { name: string }) => e.name)).not.toContain("hidden-dir");
    for (const name of [".git", ".pidone", "link", "secret.txt", "private-data", "task-checkout", "pi-credentials", "global-skills", "model-settings.sqlite", "model-settings.sqlite-wal"]) {
      expect(entries.map((e: { name: string }) => e.name)).not.toContain(name);
    }
    expect((await call("files", "empty")).json().entries).toEqual([]);
    expect((await call("files", "ignored")).json().entries).toEqual([{ name: "tracked.txt", path: "ignored/tracked.txt", kind: "file" }]);
    expect((await call("files", "hidden-dir")).statusCode).toBe(404);
    expect((await search("hidden-dir/hidden.txt")).json().entries).toEqual([]);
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
    expect((await app.inject({ url: "/api/projects/P-000000000001/project/files", headers: { host: "evil.test" } })).statusCode).toBe(403);
    expect((await app.inject({ url: "/api/projects/P-000000000001/project/files", headers: { host: "127.0.0.1:4310", origin: "http://evil.test" } })).statusCode).toBe(403);
  } finally { await runtime.close(); await app.close(); store.close(); }
});

it("limits search results without rejecting a large directory", async () => {
  const root = await tempDir();
  await exec("git", ["init", root]);
  await Promise.all(Array.from({ length: 1001 }, (_, i) => writeFile(join(root, `match-${i}.txt`), "")));
  const result = await searchProjectFiles(testConfig(root, join(root, "data"), 4310), "match-");
  expect(result.entries).toHaveLength(200);
  expect(result.limited).toBe(true);
  const specific = await searchProjectFiles(testConfig(root, join(root, "data"), 4310), "match-1000.txt");
  expect(specific.entries).toEqual([{ name: "match-1000.txt", path: "match-1000.txt" }]);
  expect(specific.limited).toBe(false);
});
