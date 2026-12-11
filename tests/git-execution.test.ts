import { once } from "node:events";
import { delimiter, join } from "node:path";
import { copyFile, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { expect, it, vi } from "vitest";
import { gitEnvironment } from "../src/server/git-environment.js";
import { executeGit, findSystemGit, gitDiagnostic, spawnGit } from "../src/server/git-executor.js";

it("retains host configuration, explicit task bindings and protects the parent environment", () => {
  const before = process.env.PATH;
  try {
    vi.stubEnv("GIT_INDEX_FILE", "parent-index");
    vi.stubEnv("GIT_TRACE_CURL", "parent-trace");
    vi.stubEnv("GCM_TRACE_SECRETS", "1");
    const env = gitEnvironment({
      LOCAL_GIT_DIRECTORY: "host", GIT_CONFIG_SYSTEM: "host-config", GIT_EXEC_PATH: "unrelated-helpers",
      GIT_TEMPLATE_DIR: "host-templates", GIT_SSL_CAINFO: "host", GIT_DIR: "task",
      ...(process.platform === "win32" ? { Path: "host-path" } : { PATH: "host-path" }),
    });
    expect(env.PATH).toBe("host-path");
    expect(gitEnvironment(env).PATH).toBe(env.PATH);
    expect(env.GIT_DIR).toBe("task");
    expect(env.GIT_INDEX_FILE).toBeUndefined();
    expect(env.GIT_TRACE_CURL).toBeUndefined();
    expect(env.GCM_TRACE_SECRETS).toBeUndefined();
    expect(env.GIT_TERMINAL_PROMPT).toBe("0");
    expect(env.GIT_EXEC_PATH).toBeUndefined();
    expect(env.GIT_TEMPLATE_DIR).toBe("host-templates");
    expect(env.GIT_CONFIG_SYSTEM).toBe("host-config");
    expect(env.GIT_SSL_CAINFO).toBeUndefined();
    expect(process.env.PATH).toBe(before);
  } finally { vi.unstubAllEnvs(); }
});

it("uses the system Git rather than a repository-local executable and respects native config scopes", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "PiDone Git 中文 "));
  const executable = findSystemGit();
  const baseline = await executeGit(["--version"], { cwd });
  try {
    if (process.platform === "win32") {
      await copyFile(join(process.env.SystemRoot!, "System32", "where.exe"), join(cwd, "git.exe"));
    } else {
      await writeFile(join(cwd, "git"), "#!/bin/sh\nexit 99\n", { mode: 0o755 });
    }
    expect(await executeGit(["--version"], { cwd, env: { PATH: [cwd, process.env.PATH].join(delimiter) } })).toEqual(baseline);
    expect(findSystemGit()).toBe(executable);

    const system = join(cwd, "system.gitconfig");
    const global = join(cwd, "global.gitconfig");
    const env = { GIT_CONFIG_SYSTEM: system, GIT_CONFIG_GLOBAL: global };
    await writeFile(system, "[http]\nsslCAInfo = system-ca.pem\n");
    await writeFile(global, "[http]\nsslCAInfo = global-ca.pem\n");
    const git = async (...args: string[]) => {
      const result = await executeGit(args, { cwd, env });
      expect(result.exitCode, result.stderr.toString()).toBe(0);
      return result.stdout.toString().trim();
    };
    await git("init", "-q");
    expect(await git("config", "--system", "--get", "http.sslCAInfo")).toBe("system-ca.pem");
    expect(await git("config", "--get", "http.sslCAInfo")).toBe("global-ca.pem");
    await git("config", "--local", "http.sslCAInfo", "project-ca.pem");
    expect(await git("config", "--get", "http.sslCAInfo")).toBe("project-ca.pem");
    expect(await realpath(await git("rev-parse", "--show-toplevel"))).toBe(await realpath(cwd));
  } finally { await rm(cwd, { recursive: true, force: true }); }
});

it("keeps command timeout and cancellation distinct", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "PiDone Git stop "));
  try {
    const controller = new AbortController();
    const running = spawnGit(["hash-object", "--stdin"], { cwd, signal: controller.signal });
    await once(running.child, "spawn");
    controller.abort();
    expect(await running.closed).toBe(130);
    expect(await spawnGit(["hash-object", "--stdin"], { cwd, timeoutMs: 100 }).closed).toBe(124);
  } finally { await rm(cwd, { recursive: true, force: true }); }
});

it("keeps binary content and diffs larger than the former command buffer intact", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "PiDone 二进制 "));
  try {
    const git = (args: string[], stdin?: Uint8Array) => executeGit(args, { cwd, stdin });
    expect((await git(["init", "-q"])).exitCode).toBe(0);
    const content = Buffer.from([0, 255, 2, 128, 10]);
    const blob = await git(["hash-object", "-w", "--stdin"], content);
    expect((await git(["cat-file", "blob", blob.stdout.toString().trim()])).stdout).toEqual(content);
    await writeFile(join(cwd, "large.txt"), "a\n".repeat(1_500_000));
    expect((await git(["add", "large.txt"])).exitCode).toBe(0);
    const diff = await git(["diff", "--cached", "--exit-code"]);
    expect(diff.exitCode).toBe(1);
    expect(diff.stdout.length).toBeGreaterThan(4_000_000);
    expect(diff.stdout.subarray(-3).toString()).toBe("+a\n");
  } finally { await rm(cwd, { recursive: true, force: true }); }
});

it("keeps credentials out of diagnostics", () => {
  const text = gitDiagnostic("https://name:secret@example.test/r\nAuthorization: Bearer token\npassword=passwd");
  for (const secret of ["name:secret", "Bearer token", "passwd"]) expect(text).not.toContain(secret);
});
