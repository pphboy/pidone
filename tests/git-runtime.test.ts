import { delimiter, join } from "node:path";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { expect, it, vi } from "vitest";
import { gitEnvironment, gitTarget, resolveGitRuntime } from "../src/server/git-runtime.js";
import { executeGit, gitDiagnostic } from "../src/server/git-executor.js";

it("accepts only the two packaged targets", () => {
  expect(gitTarget("win32", "x64")).toBe("win32-x64");
  expect(gitTarget("linux", "x64")).toBe("linux-x64");
  expect(() => gitTarget("darwin", "x64")).toThrow("darwin-x64");
  expect(() => gitTarget("linux", "arm64")).toThrow("linux-arm64");
});

it("uses owned resources, retains explicit task bindings and keeps host state intact", () => {
  const runtime = resolveGitRuntime();
  const before = process.env.PATH;
  try {
    vi.stubEnv("GIT_INDEX_FILE", "parent-index");
    vi.stubEnv("GIT_TRACE_CURL", "parent-trace");
    vi.stubEnv("GCM_TRACE_SECRETS", "1");
    const env = gitEnvironment({
      LOCAL_GIT_DIRECTORY: "host", GIT_CONFIG_SYSTEM: "host", GIT_EXEC_PATH: "host",
      GIT_TEMPLATE_DIR: "host", GIT_SSL_CAINFO: "host", GIT_DIR: "task",
      ...(process.platform === "win32" ? { Path: "decoy" } : { PATH: "decoy" }),
    });
    expect(env.PATH!.split(delimiter)).toEqual([...runtime.binDirs, "decoy"]);
    expect(gitEnvironment(env).PATH).toBe(env.PATH);
    expect(env.GIT_DIR).toBe("task");
    expect(env.GIT_INDEX_FILE).toBeUndefined();
    expect(env.GIT_TRACE_CURL).toBeUndefined();
    expect(env.GCM_TRACE_SECRETS).toBeUndefined();
    expect(env.GIT_TERMINAL_PROMPT).toBe("0");
    expect(env.GIT_EXEC_PATH).toBe(runtime.execPath);
    expect(env.GIT_TEMPLATE_DIR).toBe(runtime.templates);
    expect(env.GIT_CONFIG_SYSTEM).toBe(runtime.config);
    expect(env.GIT_SSL_CAINFO).toBe(process.platform === "win32" ? undefined : runtime.caBundle);
    expect(process.env.PATH).toBe(before);
  } finally { vi.unstubAllEnvs(); }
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
