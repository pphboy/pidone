import { copyFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { pathToFileURL } from "node:url";
import { expect, it, vi } from "vitest";
import { createAgentSession, ModelRuntime } from "@earendil-works/pi-coding-agent";
import { initializeAgentProcessEnvironment } from "../src/server/agent-environment.js";
import { AgentFactory } from "../src/server/agents.js";
import { loadSettings } from "../src/server/config.js";
import { executeGit } from "../src/server/git-executor.js";
import { resolveGitRuntime } from "../src/server/git-runtime.js";
import { Store } from "../src/server/store.js";
import { taskFixture, testConfig } from "./helpers.js";

it("runs role shells, pi.exec and the SDK Git package loader against the same native Git", async () => {
  const dir = await mkdtemp(join(tmpdir(), "PiDone Agent 中文 "));
  const repo = join(dir, "project");
  const data = join(dir, "data");
  const config = testConfig(repo, data, 4310);
  const runtime = resolveGitRuntime();
  const sdkBin = join(config.piDir, "bin");
  const store = new Store(":memory:");
  let factory: AgentFactory | undefined;
  try {
    await mkdir(sdkBin, { recursive: true });
    const windows = process.platform === "win32";
    if (windows) {
      await copyFile(join(process.env.SystemRoot!, "System32", "where.exe"), join(sdkBin, "git.exe"));
    } else {
      await writeFile(join(sdkBin, "git"), "#!/bin/sh\nexit 99\n", { mode: 0o755 });
    }
    // Pi ordinarily promotes this bin directory even ahead of the host PATH.
    vi.stubEnv("PI_CODING_AGENT_DIR", config.piDir);
    vi.stubEnv("PATH", [sdkBin, process.env.PATH].join(delimiter));
    vi.stubEnv("GIT_EXEC_PATH", sdkBin);
    vi.stubEnv("GIT_DIR", join(dir, "wrong-repository"));
    vi.stubEnv("GIT_CONFIG_GLOBAL", join(dir, "gitconfig"));
    await writeFile(join(dir, "startup.sh"), "git() { return 98; }\n");
    vi.stubEnv("BASH_ENV", join(dir, "startup.sh"));
    vi.stubEnv("BASH_FUNC_git%%", "() { return 97; }");
    initializeAgentProcessEnvironment();

    const git = async (cwd: string, ...args: string[]) => {
      const result = await executeGit(args, { cwd });
      expect(result.exitCode, result.stderr.toString()).toBe(0);
      return result.stdout.toString().trim();
    };
    await git(dir, "init", "-qb", "main", repo);
    const commit = (cwd: string) => git(cwd, "-c", "user.name=PiDone", "-c", "user.email=test@localhost",
      "-c", "commit.gpgSign=false", "commit", "--allow-empty", "-qm", "fixture");
    await commit(repo);
    // Clone a real SDK resource package through the native file transport.
    // The normal SDK Git source syntax still exercises package-manager spawn.
    const source = join(dir, "resource package");
    await git(dir, "init", "-q", source);
    await mkdir(join(source, "extensions"));
    await writeFile(join(source, "extensions", "git-probe.ts"), `
      export default pi => pi.registerTool({
        name: "git_probe", label: "Git probe", description: "Read current native branch",
        parameters: { type: "object", properties: {} },
        execute: async () => {
          const result = await pi.exec("git", ["branch", "--show-current"]);
          return { content: [{ type: "text", text: result.stdout.trim() }], details: {} };
        }
      });
    `);
    await git(source, "add", ".");
    await commit(source);
    const url = "https://fixture.invalid/role/git-probe";
    await git(dir, "config", "--global", `url.${pathToFileURL(source).href}.insteadOf`, url);
    const settings = await loadSettings(config);
    const roles = ["main", "taskLead", "worker"] as const;
    for (const role of roles) settings.roles[role]!.packages = ["git:" + url];
    await writeFile(config.settingsFile, JSON.stringify(settings));

    const models = await ModelRuntime.create({ refreshOnCreate: false });
    models.registerProvider("git-test", {
      baseUrl: "http://127.0.0.1:9", apiKey: "offline", api: "anthropic-messages",
      models: [{ id: "fixture", name: "Fixture", reasoning: false, input: ["text"],
        contextWindow: 32000, maxTokens: 1000,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }],
    });
    factory = new AgentFactory(config, store, createAgentSession, { models, provider: "git-test", model: "fixture" });
    const exercise = async (role: typeof roles[number]) => {
      const cwd = role === "main" ? repo : join(dir, role);
      const branch = role === "main" ? "main" : "pidone/" + role;
      if (role !== "main") await git(repo, "worktree", "add", "-qb", branch, cwd);
      const task = store.insertTask(taskFixture(store));
      const session = role === "main" ? store.session(task.originMainSessionId) : store.createSession("Task", task.id);
      const actor = await factory!.createActor({
        cwd, role, name: role, sessionId: session.id, taskId: role === "main" ? null : task.id, tools: [],
      });
      const invoke = async (name: string, args: unknown) => {
        const tool = actor.sdk.getToolDefinition(name)!;
        const result = await tool.execute("git-runtime", args, undefined, undefined, {
          cwd, sessionManager: actor.sdk.sessionManager,
        } as never);
        return result.content.map(item => item.type === "text" ? item.text : "").join("").replaceAll("\\", "/");
      };
      try {
        const output = await invoke("bash", { command: 'command -v git && git --exec-path && git branch --show-current' });
        const program = output.split(/\r?\n/)[0]!.toLowerCase();
        expect(program).toMatch(windows ? /\/(?:cmd|ucrt64\/bin)\/git(?:\.exe)?$/ : /\/runtime\/git\/linux-x64\/bin\/git$/);
        expect(output).toContain(runtime.execPath.replaceAll("\\", "/"));
        expect(output.trim().endsWith(branch)).toBe(true);
        expect(await invoke("git_probe", {})).toBe(branch);
        const file = role + ".txt";
        const committed = await invoke("bash", { command: [
          `printf '%s' ${role} > ${file}`, "git status --porcelain", `git add -- ${file}`,
          "git diff --cached --name-only",
          `git -c user.name=PiDone -c user.email=test@localhost -c commit.gpgSign=false commit -qm ${role}`,
          "git log -1 --format=%s", "git worktree list --porcelain",
        ].join(" && ") });
        expect(committed).toContain("?? " + file);
        expect(committed).toContain("branch refs/heads/" + branch);
        expect(await git(cwd, "log", "-1", "--format=%s")).toBe(role);
        if (windows) {
          if (role === "main") await actor.sdk.reload();
          expect(actor.sdk.settingsManager.getShellPath()).toBe(join(runtime.root, "usr", "bin", "sh.exe"));
          expect(await invoke("bash", { command: 'printf "%s" "$BASH_VERSION"' })).toMatch(/^5\./);
          const powershell = await invoke("powershell", { command: "(Get-Command git).Path; git branch --show-current" });
          expect(powershell.toLowerCase()).toContain(runtime.executable.replaceAll("\\", "/").toLowerCase());
          expect(powershell.trim().endsWith(branch)).toBe(true);
        }
        if (role === "main") {
          const explicitShell = windows ? join(runtime.root, "usr", "bin", "dash.exe") : "/bin/sh";
          const settingsFile = join(config.piDir, "settings.json");
          await writeFile(settingsFile, JSON.stringify({ shellPath: explicitShell }));
          await actor.sdk.reload();
          expect(actor.sdk.settingsManager.getShellPath()).toBe(explicitShell);
          expect((await invoke("bash", { command: "git branch --show-current" })).trim()).toBe(branch);
          await rm(settingsFile);
        }
      } finally {
        actor.dispose();
      }
    };
    await exercise("main");
    const parallel = await Promise.allSettled([exercise("taskLead"), exercise("worker")]);
    for (const result of parallel) if (result.status === "rejected") throw result.reason;
    await git(repo, "merge", "--ff-only", "pidone/taskLead");
    await git(repo, "-c", "user.name=PiDone", "-c", "user.email=test@localhost", "-c", "commit.gpgsign=false",
      "merge", "--no-edit", "pidone/worker");
    expect((await git(repo, "ls-files")).split("\n").sort()).toEqual(["main.txt", "taskLead.txt", "worker.txt"]);
  } finally {
    await factory?.resources.close();
    factory?.modelSettingsStore.close();
    vi.unstubAllEnvs();
    store.close();
    await rm(dir, { force: true, recursive: true });
  }
});
