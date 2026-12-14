<p align="center">
  <img src="docs/assets/pidone-logo.jpg" width="112" alt="PiDone logo" />
</p>

# PiDone

**A local workbench for AI-assisted software development.**

Plan changes with Main. Once you approve a plan, TaskLead coordinates Workers to implement and verify it in a separate Git worktree. Run independent tasks in parallel while keeping their progress and results in one place.

[简体中文](https://github.com/pphboy/pidone/blob/main/README.zh-CN.md) · [Quick start](#quick-start) · [Download a release](https://github.com/pphboy/pidone/releases)

![The PiDone task board alongside a Main conversation](docs/assets/screenshots/01-workbench.png)

> These screenshots show the actual PiDone interface in English, using a sample notes project and controlled execution records. They are not evidence of autonomous model delivery or performance.

## Quick start

You need **Node.js 24** with npm and **Git 2.43.0 or newer** on your `PATH` (Git for Windows on Windows). The npm package supports **Linux x64**, **Windows x64**, **macOS Intel (x64)**, and **macOS Apple Silicon (arm64)**.

```sh
npx @pphboy/pidone
```

Open [http://127.0.0.1:4310](http://127.0.0.1:4310). To use another port, run `npx @pphboy/pidone serve --port 4400`. Press `Ctrl+C` in the terminal to stop PiDone.

1. **Connect a model.** When the home page confirms no model is configured, it first opens **Global settings → Models** automatically. You can also open settings from the home page or configure a model later. Enter the API type, API address, API Key, and model ID; optionally select **Test connection**, then **Save default model**. You do not need to open a project first.
2. **Open a project.** Add the root of a local Git repository or open a registered project. Different projects can be opened in separate browser tabs. Before creating a Task, the repository needs a usable branch, an initial commit, and a committed `openspec/config.yaml`.
3. **Create your first task.** Describe the change to Main. Review the scope, select **Draft proposal for this scope**, then **View proposal**. When the plan is ready, select **Create and run**. Follow progress on the task board and open the delivered result from the original Main conversation.

Model settings are shared across projects for the current OS user; usage is tracked per project. Existing supported Pi model configurations can still be used when global model settings have not been enabled. Without model configuration, you can still manage projects and view history. You can also ask Main to start, stop, or restart an existing project.

<details>
<summary>Prepare a target repository or install Chromium for browser checks</summary>

A Git repository can be registered and opened before it has an initial commit or OpenSpec configuration, but creating a Task requires the prerequisites above. If OpenSpec is not configured, npm users can run:

```sh
npx @fission-ai/openspec@2.0.0 init "<path-to-your-project>" --tools none
```

From an extracted release or source checkout, you can also run the bundled CLI from the PiDone directory:

```sh
node node_modules/@fission-ai/openspec/bin/openspec.js init "<path-to-your-project>" --tools none
```

Replace the placeholder with the repository root, review the generated files, commit the OpenSpec configuration and other files that belong in version control, then reopen the project. Already configured projects do not need to be initialized again.

Install the matching Playwright Chromium before running browser checks on task results:

```sh
npx playwright@1.65.0 install chromium
```

</details>

<details>
<summary>Run a release archive or build from source</summary>

**Release archives for Linux x64 and Windows x64.** Get `pidone-<version>-linux-x64.tar.gz` or `pidone-<version>-win32-x64.zip` from [GitHub Releases](https://github.com/pphboy/pidone/releases). Extract it (`tar -xzf` on Linux), then run this command from the extracted `pidone/` directory:

```sh
node dist/server/cli.js serve
```

The archive includes the built app, production dependencies, and the pinned OpenSpec CLI. You still need Node.js and Git on the host, but no separate installation of dependencies, pnpm, or OpenSpec is required.

**Source checkout.** From the PiDone repository root, use the pnpm 10 version specified in [package.json](https://github.com/pphboy/pidone/blob/main/package.json):

```sh
pnpm install
pnpm build
pnpm start
```

Both methods use `http://127.0.0.1:4310` by default. To change the port, run `node dist/server/cli.js serve --port <port>`.

</details>

## How it works

### 1. Discuss the change and approve a plan

Use Main to clarify the goal, try a prototype, and review the scope. The OpenSpec proposal exposes the task checklist and relevant designs, specifications, or reference materials. Formal implementation starts after you approve the proposal and create the task.

![Reviewing an OpenSpec proposal in Main](docs/assets/screenshots/02-planning.png)

### 2. Run tasks in parallel and follow the work

Each Task gets an OpenSpec change and a separate Git worktree. TaskLead assigns work to Workers by dependency and file ownership, so independent work can run in parallel. Follow the checklist, public logs, and token usage; talk to TaskLead or pause the task from the workbench.

<p align="center">
  <img src="docs/assets/screenshots/03-execution.png" width="520" alt="TaskLead, Workers, and the task's public execution logs" />
</p>

### 3. Verify delivery and see what changed

After verification and integration, Main provides an entry to the running result. Task evolution shows where work diverged and what merged based on actual Git history, not activity logs.

![Task evolution showing delivered, parallel, and paused tasks](docs/assets/screenshots/04-evolution.png)

## Data and runtime boundaries

- **Local by default.** PiDone listens on `127.0.0.1` by default and validates the host and browser origin. The app and workbench data stay on your machine; the server sends model requests to your configured provider and does not return saved API keys to the browser in plaintext.
- **Multiple projects.** One local service can manage several Git repositories. Project data is stored under `~/.pidone/projects/<ProjectID>/`. Model settings, global Skills, and Global memory are shared by the OS user; browser preferences are stored separately.
- **Worktrees are not a sandbox.** When a confirmed Task is created, PiDone creates a worktree under `.pidone/worktrees/<TaskID>` in the target repository before showing the task card. Agents retain native file and command access.
- **Reference files.** Chat accepts PNG, JPEG, and WebP images when the model supports them, and UTF-8 text and code files. PDF, Office, and archive files are not supported.
- **Restart behavior.** A normal shutdown stops managed result processes but retains code and reports. On restart, interrupted Tasks are marked accordingly and are not resumed automatically; the user must decide how to proceed.

## Documentation

The detailed guides are currently in Chinese.

| Looking for | Where to go |
| --- | --- |
| Projects, model setup, tasks, and chat | [User guide](https://github.com/pphboy/pidone/blob/main/docs/usage.md) |
| Repository structure and development commands | [Developer guide](https://github.com/pphboy/pidone/blob/main/AGENTS.md) |
| Agent roles, Harness packages, and resource loading | [Harness guide](https://github.com/pphboy/pidone/blob/main/docs/harness.md) |
| Checks, packaging, and live model validation | [Validation guide](https://github.com/pphboy/pidone/blob/main/docs/validation.md) |
| Historical model settings validation | [Model settings validation records](https://github.com/pphboy/pidone/blob/main/docs/model-settings-validation.md) |
| Formal product requirements | [OpenSpec specifications](https://github.com/pphboy/pidone/tree/main/openspec/specs/) |

## License

PiDone is licensed under the [Apache License 2.0](LICENSE).

## Acknowledgments and Community

Thanks to [LinuxDo](https://linux.do/).
