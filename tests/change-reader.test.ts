import { it, expect } from "vitest";
import { mkdir, rename, rm, symlink, unlink, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { Runtime } from "../src/server/runtime.js";
import { buildFixtureServer as buildServer } from "./project-server.js";
import { attachFixtureRuntime as registerRuntimeRoutes } from "./project-server.js";
import { loadSettings } from "../src/server/config.js";
import { Store } from "../src/server/store.js";
import {
  changeFileDigest,
  listChangeDirectory,
  listTaskChangeDirectory,
  readChangeEntry,
  readTaskChangeFile,
  taskChangeSource,
} from "../src/server/change-reader.js";
import { changeReaderLimits, changeSnapshotLimits, type ChangeFile } from "../src/shared/change-reader.js";
import { controlledFactory } from "./fakes.js";
import { tempDir, testConfig, taskFixture } from "./helpers.js";

const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=",
  "base64",
);

async function setup() {
  const project = await tempDir();
  const worktree = await tempDir();
  const data = join(project, "private-data");
  const config = testConfig(project, data, 4311);
  await loadSettings(config);
  const store = new Store(":memory:");
  const controlled = controlledFactory(config, store, async () => "unused");
  const runtime = new Runtime(config, store, controlled.factory);
  const app = await buildServer(config, store, { logger: false });
  registerRuntimeRoutes(app, runtime);
  const changeName = "task-" + Math.random().toString(16).slice(2, 10);
  const root = join(worktree, "openspec", "changes", changeName);
  const task = store.insertTask(taskFixture(store, {
    worktree,
    changeName,
    changeRoot: root,
    artifacts: { tasks: [join(root, "tasks.md")] },
  }));
  const host = "127.0.0.1:4311";
  const directory = (id = task.id, headers: Record<string, string> = {}) =>
    app.inject({ url: `/api/projects/P-000000000001/tasks/${id}/change`, headers: { host, ...headers } });
  const file = (path: string, version: string, id = task.id) => app.inject({
    url: `/api/projects/P-000000000001/tasks/${id}/change/file?${new URLSearchParams({ path, version })}`,
    headers: { host },
  });
  return {
    project, worktree, data, config, store, runtime, app, task, root, changeName, directory, file,
    close: async () => { await runtime.close(); await app.close(); store.close(); },
  };
}

async function seedChange(root: string) {
  await mkdir(join(root, "specs", "task-runtime"), { recursive: true });
  await mkdir(join(root, "assets"), { recursive: true });
  await mkdir(join(root, ".hidden"), { recursive: true });
  await mkdir(join(root, ".git"), { recursive: true });
  await mkdir(join(root, ".pidone"), { recursive: true });
  await writeFile(join(root, ".openspec.yaml"), "schema: spec-driven\n");
  await writeFile(join(root, "proposal.md"), "# Proposal\n\nRead the actual change.\n");
  await writeFile(join(root, "design.md"), "# Design\n");
  await writeFile(join(root, "tasks.md"), "# Tasks\n\n- [ ] Verify the change\n");
  await writeFile(join(root, "specs", "task-runtime", "spec.md"), "# Nested spec\n");
  await writeFile(join(root, ".hidden", "meta.json"), "{\"hidden\":true}\n");
  await writeFile(join(root, "code.ts"), "export const evidence = true;\n");
  await writeFile(join(root, "page.html"), "<!doctype html><script>alert(1)</script>\n");
  await writeFile(join(root, "icon.svg"), "<svg xmlns=\"http://www.w3.org/2000/svg\"></svg>\n");
  await writeFile(join(root, "assets", "image.png"), png);
  await writeFile(join(root, "assets", "fake.png"), "not an image\n");
  await writeFile(join(root, "assets", "binary.bin"), Buffer.from([0, 1, 2, 3]));
  await writeFile(join(root, ".git", "config"), "private git data\n");
  await writeFile(join(root, ".pidone", "private.txt"), "private runtime data\n");
}

it("lists and reads a real Task Change without Git or OpenSpec commands", async () => {
  const f = await setup();
  try {
    await seedChange(f.root);
    f.runtime.factory.modelSettingsStore.save({
      protocol: "anthropic", baseUrl: "http://127.0.0.1:9", modelId: "test", apiKey: "a", expectedRevision: 0,
    });
    await writeFile(join(f.root, "usage.txt"), "Main / Task / Chat\n");
    const outside = await tempDir();
    await writeFile(join(outside, "outside.txt"), "outside content\n");
    await symlink(join(outside, "outside.txt"), join(f.root, "outside-link.txt"));
    await symlink(outside, join(f.root, "outside-dir"));
    if (process.platform !== "win32") execFileSync("mkfifo", [join(f.root, "pipe")]);

    const listing = await f.directory();
    expect(listing.statusCode).toBe(200);
    expect(listing.headers["cache-control"]).toBe("no-store");
    const directory = listing.json();
    expect(directory).toMatchObject({
      source: "worktree",
      trackedPath: "tasks.md",
      limited: false,
    });
    expect(directory.version).not.toContain(f.worktree);
    expect(directory.version).not.toContain(f.project);
    const paths = directory.files.map((entry: { path: string }) => entry.path);
    expect(paths).toEqual([...paths].sort());
    expect(paths).toEqual(expect.arrayContaining([
      ".hidden/meta.json", ".openspec.yaml", "assets/binary.bin", "assets/fake.png",
      "assets/image.png", "code.ts", "design.md", "icon.svg", "page.html", "proposal.md",
      "usage.txt", "specs/task-runtime/spec.md", "tasks.md",
    ]));
    expect(paths).not.toContain(".git/config");
    expect(paths).not.toContain(".pidone/private.txt");
    expect(paths).not.toContain("outside-link.txt");
    expect(paths).not.toContain("outside-dir/outside.txt");
    if (process.platform !== "win32") expect(paths).not.toContain("pipe");

    const read = async (path: string, version = directory.version) => {
      const response = await f.file(path, version);
      expect(response.statusCode).toBe(200);
      return response.json() as ChangeFile;
    };
    expect(await read("tasks.md")).toEqual({
      path: "tasks.md", kind: "markdown", content: "# Tasks\n\n- [ ] Verify the change\n",
    });
    expect(await read("code.ts")).toEqual({
      path: "code.ts", kind: "text", content: "export const evidence = true;\n",
    });
    expect(await read("page.html")).toMatchObject({ kind: "text" });
    expect(await read("icon.svg")).toMatchObject({ kind: "text" });
    expect(await read(".openspec.yaml")).toMatchObject({ kind: "text" });
    expect(await read(".hidden/meta.json")).toMatchObject({ kind: "text" });
    expect(await read("assets/image.png")).toEqual({
      path: "assets/image.png", kind: "image", mimeType: "image/png",
      base64: png.toString("base64"),
    });
    const source = await taskChangeSource(f.task);
    const entry = await readChangeEntry(source, "tasks.md", directory.version);
    expect(entry.bytes?.toString("utf8")).toBe("# Tasks\n\n- [ ] Verify the change\n");
    expect(changeFileDigest(entry.bytes!)).toMatch(/^[a-f0-9]{64}$/);
    expect(changeSnapshotLimits.maxBytes).toBeGreaterThan(changeReaderLimits.maxImageBytes);
    const legacy = await listChangeDirectory({
      source: "proposal", root: f.root, version: "proposal:P-deadbeef",
      trackedPaths: ["tasks.md"], legacy: true,
    }, { protectedPaths: [join(f.root, "assets")] });
    expect(legacy).toMatchObject({
      source: "proposal", version: "proposal:P-deadbeef", trackedPath: "tasks.md",
      limited: false, legacy: true,
    });
    expect(legacy.files.map(file => file.path)).not.toContain("assets/image.png");
    expect(legacy.files.map(file => file.path)).toContain("specs/task-runtime/spec.md");
    expect(await read("assets/fake.png")).toEqual({
      path: "assets/fake.png", kind: "unavailable", reason: "unsupported",
    });
    expect(await read("assets/binary.bin")).toEqual({
      path: "assets/binary.bin", kind: "unavailable", reason: "unsupported",
    });
    expect(await read("outside-link.txt")).toMatchObject({ kind: "unavailable", reason: "unsupported" });
    expect(await read("specs")).toMatchObject({ kind: "unavailable", reason: "unsupported" });
    expect(await read("missing.md")).toMatchObject({ kind: "unavailable", reason: "unreadable" });
    expect(await read("usage.txt")).toEqual({
      path: "usage.txt", kind: "text", content: "Main / Task / Chat\n",
    });

    await writeFile(join(f.root, "large.md"), Buffer.alloc(changeReaderLimits.maxTextBytes + 1, 65));
    expect(await read("large.md")).toEqual({
      path: "large.md", kind: "unavailable", reason: "too-large",
    });
    expect(await readTaskChangeFile(f.task, "assets/image.png", directory.version,
      { limits: { maxImageBytes: 8 } })).toEqual({
      path: "assets/image.png", kind: "unavailable", reason: "too-large",
    });

    for (const path of [
      "../outside.txt", "/etc/passwd", "specs/../tasks.md", "specs//spec.md",
      ".git/config", ".pidone/private.txt", "specs\\spec.md", ".",
    ]) {
      const response = await f.file(path, directory.version);
      expect(response.statusCode).toBe(400);
      expect(response.json().code).toBe("CHANGE_FILE_INVALID_PATH");
    }
    const stale = await f.file("tasks.md", "worktree:T-other:openspec/changes/other");
    expect(stale.statusCode).toBe(409);
    expect(stale.json().code).toBe("CHANGE_VERSION_STALE");
    expect(stale.body).not.toContain(f.worktree);

    // The directory can be enumerated concurrently with real file changes.
    await writeFile(join(f.root, "new-evidence.md"), "# New\n");
    const added = (await f.directory()).json();
    expect(added.version).toBe(directory.version);
    expect(added.files.map((entry: { path: string }) => entry.path)).toContain("new-evidence.md");
    await writeFile(join(f.root, "tasks.md"), "# Tasks\n\n- [x] Updated\n");
    expect(await read("tasks.md", added.version)).toMatchObject({ content: "# Tasks\n\n- [x] Updated\n" });
    await unlink(join(f.root, "code.ts"));
    expect(await read("code.ts", added.version)).toMatchObject({ kind: "unavailable", reason: "unreadable" });

    const partial = await listTaskChangeDirectory(f.task, { limits: { maxEntries: 3 } });
    expect(partial.limited).toBe(true);
    expect(partial.files.length).toBeLessThanOrEqual(3);

    const otherWorktree = await tempDir();
    const foreign = f.store.insertTask(taskFixture(f.store, {
      worktree: otherWorktree,
      changeName: f.changeName,
      changeRoot: f.root,
      artifacts: { tasks: [join(f.root, "tasks.md")] },
    }));
    const foreignListing = await f.directory(foreign.id);
    expect(foreignListing.statusCode).toBe(409);
    expect(foreignListing.json().code).toBe("CHANGE_SOURCE_UNAVAILABLE");
    expect(foreignListing.body).not.toContain(f.root);

    const noSource = f.store.insertTask(taskFixture(f.store, { worktree: otherWorktree }));
    expect((await f.directory(noSource.id)).json().code).toBe("CHANGE_SOURCE_UNAVAILABLE");

    expect((await f.app.inject({
      url: `/api/projects/P-000000000001/tasks/${f.task.id}/change`, headers: { host: "evil.test" },
    })).statusCode).toBe(403);
    expect((await f.app.inject({
      url: `/api/projects/P-000000000001/tasks/${f.task.id}/change`,
      headers: { host: "127.0.0.1:4311", origin: "http://evil.test" },
    })).statusCode).toBe(403);
  } finally {
    await f.close();
  }
});

it("binds versions to the Task and actual root without a linked intermediate", async () => {
  const f = await setup();
  try {
    await seedChange(f.root);
    const first = (await f.directory()).json();
    expect(first.version).toMatch(/^worktree:T-[a-f0-9]+:[a-f0-9]{16}$/);
    expect((await f.directory()).json().version).toBe(first.version);

    // Same change name and source type on another Task must not share a version.
    const secondWorktree = await tempDir();
    const secondRoot = join(secondWorktree, "openspec", "changes", f.changeName);
    await seedChange(secondRoot);
    await writeFile(join(secondRoot, "tasks.md"), "# Tasks\n\n- [ ] Second task\n");
    const second = f.store.insertTask(taskFixture(f.store, {
      worktree: secondWorktree,
      changeName: f.changeName,
      changeRoot: secondRoot,
      artifacts: { tasks: [join(secondRoot, "tasks.md")] },
    }));
    const secondListing = (await f.directory(second.id)).json();
    expect(secondListing.version).not.toBe(first.version);
    expect(await f.file("tasks.md", first.version, second.id).then(r => r.json()))
      .toMatchObject({ code: "CHANGE_VERSION_STALE" });
    expect(await f.file("tasks.md", secondListing.version, second.id).then(r => r.json()))
      .toMatchObject({ kind: "markdown", content: "# Tasks\n\n- [ ] Second task\n" });

    // Re-registering the same Task at another actual root invalidates the old version.
    f.store.patchTask(f.task.id, { worktree: secondWorktree, changeRoot: secondRoot });
    const moved = (await f.directory()).json();
    expect(moved.version).not.toBe(first.version);
    expect((await f.file("tasks.md", first.version)).json().code).toBe("CHANGE_VERSION_STALE");

    if (process.platform !== "win32") {
      // A linked worktree leaf or an intermediate link cannot redirect the Task source.
      const realWorktree = await tempDir();
      const realRoot = join(realWorktree, "openspec", "changes", f.changeName);
      await seedChange(realRoot);
      const linkedWorktree = join(await tempDir(), "linked-worktree");
      await symlink(realWorktree, linkedWorktree);
      const linkedTask = f.store.insertTask(taskFixture(f.store, {
        worktree: linkedWorktree,
        changeName: f.changeName,
        changeRoot: join(linkedWorktree, "openspec", "changes", f.changeName),
        artifacts: { tasks: [join(linkedWorktree, "openspec", "changes", f.changeName, "tasks.md")] },
      }));
      const linked = await f.directory(linkedTask.id);
      expect(linked.statusCode).toBe(409);
      expect(linked.json().code).toBe("CHANGE_SOURCE_UNAVAILABLE");

      const workthrough = await tempDir();
      const outside = await tempDir();
      const outsideRoot = join(outside, "changes", f.changeName);
      await seedChange(outsideRoot);
      await writeFile(join(outsideRoot, "tasks.md"), "# Tasks\n\n- [ ] Linked outside\n");
      await mkdir(join(workthrough, "openspec"), { recursive: true });
      await symlink(join(outside, "changes"), join(workthrough, "openspec", "changes"));
      const linkedRootTask = f.store.insertTask(taskFixture(f.store, {
        worktree: workthrough,
        changeName: f.changeName,
        changeRoot: join(workthrough, "openspec", "changes", f.changeName),
        artifacts: { tasks: [join(workthrough, "openspec", "changes", f.changeName, "tasks.md")] },
      }));
      const linkedRoot = await f.directory(linkedRootTask.id);
      expect(linkedRoot.statusCode).toBe(409);
      expect(linkedRoot.json().code).toBe("CHANGE_SOURCE_UNAVAILABLE");
      expect(linkedRoot.body).not.toContain("Linked outside");
      expect(linkedRoot.body).not.toContain(outside);
    }
  } finally {
    await f.close();
  }
});

it("reads the recorded archive and invalidates stale versions when the source moves or reopens", async () => {
  const f = await setup();
  try {
    await seedChange(f.root);
    const active = (await f.directory()).json();
    expect(active).toMatchObject({ source: "worktree", trackedPath: "tasks.md" });

    const archiveParent = join(f.worktree, "openspec", "changes", "archive");
    await mkdir(archiveParent, { recursive: true });
    const archive = join(archiveParent, `2026-01-02-${f.changeName}`);
    await rename(f.root, archive);

    const missing = await f.directory();
    expect(missing.statusCode).toBe(409);
    expect(missing.json().code).toBe("CHANGE_SOURCE_UNAVAILABLE");

    f.store.patchTask(f.task.id, { changeRoot: archive });
    const archived = (await f.directory()).json();
    expect(archived).toMatchObject({ source: "archive", trackedPath: "tasks.md" });
    expect(archived.version).not.toBe(active.version);
    expect(archived.version).not.toContain(f.worktree);
    expect((await f.file("tasks.md", archived.version)).json()).toMatchObject({
      kind: "markdown", content: expect.stringContaining("Verify the change"),
    });
    const staleActive = await f.file("tasks.md", active.version);
    expect(staleActive.statusCode).toBe(409);
    expect(staleActive.json().code).toBe("CHANGE_VERSION_STALE");

    f.store.patchTask(f.task.id, { artifacts: { tasks: [join(archive, "tasks.md")] } });
    expect((await f.directory()).json().trackedPath).toBe("tasks.md");

    await rename(archive, f.root);
    f.store.patchTask(f.task.id, { changeRoot: f.root });
    const reopened = (await f.directory()).json();
    expect(reopened.source).toBe("worktree");
    expect(reopened.version).toBe(active.version);
    expect(reopened.trackedPath).toBe("tasks.md");
    expect((await f.file("tasks.md", archived.version)).json().code).toBe("CHANGE_VERSION_STALE");

    const rearchive = join(archiveParent, `2026-02-03-${f.changeName}`);
    await rename(f.root, rearchive);
    f.store.patchTask(f.task.id, { changeRoot: rearchive });
    const again = (await f.directory()).json();
    expect(again.source).toBe("archive");
    expect(again.trackedPath).toBe("tasks.md");
    expect(again.version).not.toBe(archived.version);
    expect((await f.file("tasks.md", archived.version)).json().code).toBe("CHANGE_VERSION_STALE");
  } finally {
    await f.close();
  }
});

it("isolates semantic archives from same-suffix changes and keeps bound historical archives readable", async () => {
  const f = await setup();
  try {
    const name = "fix-chat-focus-ce581404";
    const parent = join(f.worktree, "openspec", "changes", "archive");
    const exact = join(parent, `2026-01-02-${name}`);
    const other = join(parent, `2026-01-02-revert-${name}`);
    await seedChange(exact);
    await seedChange(other);
    const task = { ...f.task, changeName: name, changeRoot: exact, artifacts: { tasks: [join(exact, "tasks.md")] } };
    expect((await taskChangeSource(task)).root).toBe(exact);
    await expect(taskChangeSource({ ...task, changeRoot: other })).rejects.toMatchObject({ code: "CHANGE_SOURCE_UNAVAILABLE" });
    const historical = join(parent, `old-custom-${f.changeName}`);
    await seedChange(historical);
    expect((await taskChangeSource({ ...f.task, changeRoot: historical })).root).toBe(historical);
  } finally { await f.close(); }
});

it("rejects a recorded root outside the Task workspace and never falls back", async () => {
  const f = await setup();
  try {
    await seedChange(f.root);
    const outside = await tempDir();
    await mkdir(join(outside, "openspec", "changes", f.changeName), { recursive: true });
    await writeFile(join(outside, "openspec", "changes", f.changeName, "tasks.md"), "- [ ] foreign\n");
    f.store.patchTask(f.task.id, {
      changeRoot: join(outside, "openspec", "changes", f.changeName),
      artifacts: { tasks: [join(outside, "openspec", "changes", f.changeName, "tasks.md")] },
    });
    const response = await f.directory();
    expect(response.statusCode).toBe(409);
    expect(response.json().code).toBe("CHANGE_SOURCE_UNAVAILABLE");
    expect(response.body).not.toContain(outside);
    const file = await f.file("tasks.md", "worktree:anything");
    expect(file.statusCode).toBe(409);
    expect(file.json().code).toBe("CHANGE_SOURCE_UNAVAILABLE");

    await rm(join(outside, "openspec", "changes", f.changeName), { recursive: true });
    expect((await f.directory()).json().code).toBe("CHANGE_SOURCE_UNAVAILABLE");
  } finally {
    await f.close();
  }
});
