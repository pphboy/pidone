<p align="center">
  <img src="docs/assets/pidone-logo.svg" width="112" alt="PiDone logo" />
</p>

# PiDone

**A local workbench for AI-assisted software development.**

Plan changes with Main. Once you approve a plan, TaskLead delegates implementation to one or more Workers in a separate Git worktree, then independently verifies the result. Run independent tasks in parallel while keeping their progress and results in one place.

[简体中文](https://github.com/pphboy/pidone/blob/main/README.zh-CN.md) · [Quick start](#quick-start) · [Download a release](https://github.com/pphboy/pidone/releases)

![The PiDone task board alongside a Main conversation](docs/assets/screenshots/01-workbench.png)

> These screenshots show the actual PiDone interface in English, using a sample notes project and controlled execution records. They are not evidence of autonomous model delivery or performance.

## Quick start

You need **Node.js 24** with npm and **Git 2.43.0 or newer** on your `PATH` (Git for Windows on Windows). The npm package supports **Linux x64**, **Windows x64**, **macOS Intel (x64)**, and **macOS Apple Silicon (arm64)**.

```sh
npx @pphboy/pidone
```

Open [http://127.0.0.1:14310](http://127.0.0.1:14310). To use another port, run `npx @pphboy/pidone serve --port 4400`. Press `Ctrl+C` in the terminal to stop PiDone.

If you used `http://127.0.0.1:4310`, update your bookmarks and any proxy settings that point to it. Changing the port does not move or change server data, but browser-local drafts and preferences do not carry over automatically to the new origin. Save any unsent drafts before switching. To keep using the old origin, run `npx @pphboy/pidone --port 4310` if that port is free.

1. **Choose global Skills and connect a model.** When the home page first confirms there is neither a global default model nor a usable user-level Pi model configuration, onboarding opens **Global Skills** first. Select discovered external Skills to load, or switch to **Connect model** and enter the API type, API address, and API Key. The Key field accepts a plain key or a whole environment reference such as `${OPENAI_API_KEY}`; see [API key references](docs/usage.en.md#api-key-references). Type the model ID yourself or use the icon at the end of the field to fetch suggestions and filter them in place. Skills loading and model setup work independently. Optionally test the connection, then save the default model. No project is needed; you can also configure this later in global settings. See [how to get a model list on demand](https://github.com/pphboy/pidone/blob/main/docs/usage.en.md#get-a-model-list-on-demand).
2. **Open a project.** Use + on the Projects table to add the root of a local Git repository, or use a row icon to open a registered project in this tab or a new one. Project-local external Skills are also discovered; discovery or loading does not assign them to a role. Use [Skills settings](https://github.com/pphboy/pidone/blob/main/docs/usage.en.md#project-skills-and-agent-settings) to assign Skills, or [ask Main in Chat](https://github.com/pphboy/pidone/blob/main/docs/usage.en.md#find-and-use-skills-in-main-chat) to find a Skill and confirm one-time use or enable it for this project. Projects can open in separate browser tabs. Before creating a Task, the repository needs a usable branch, an initial commit, and a committed `openspec/config.yaml`.
3. **Create your first task.** Describe the change to Main. [Review the scope](docs/usage.en.md#tasks-and-communication), select the **Draft proposal for this scope** icon, then **View proposal**. When the plan is ready, select **Create and run**. Follow progress on the task board and open the delivered result from the original Main conversation. Task details keep the complete, copyable Task ID in a shared compact header. In Review, use the header chat icon to open the original TaskLead conversation without leaving the evidence; see [Review and accept delivery](docs/usage.en.md#review-and-accept-delivery).

From a workbench or project status page, select the PiDone brand to return home in this tab; the adjacent project name opens the project dialog. Unsent attachments are protected by a warning before same-tab navigation; text drafts restore in the same project and session. See [project navigation](docs/usage.en.md#project-dashboard-and-lifecycle). In the Chat session list, open a Main row’s `⋯` (or tap its time on touch) to find its actions. Before removing an idle Main conversation, see [permanent session deletion and its limits](docs/usage.en.md#permanently-delete-a-main-session).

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

Install the matching Playwright Chromium before running browser checks on task results; see [browser checks](https://github.com/pphboy/pidone/blob/main/docs/validation.en.md#browser-checks):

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

The release archive, `pnpm start`, and `pnpm dev` all use `http://127.0.0.1:14310` by default. To keep using the old port with the built app, run `node dist/server/cli.js serve --port 4310`.

</details>

## How it works

### 1. Discuss the change and approve a plan

Use Main to clarify the goal, try a prototype, and review the scope. The OpenSpec proposal exposes the task checklist and relevant designs, specifications, or reference materials. Before creating the task, use the project defaults or [choose a TaskLead and Worker team](docs/usage.en.md#execution-presets-and-task-handoff). You can save reusable presets for your other projects. Formal implementation starts only after confirmation. For an existing task, [open the sliders beside Team → Members](docs/usage.en.md#change-the-execution-preset-for-an-existing-task) to review and apply a configuration for future work.

Read task materials side by side where space permits, or enlarge them in a centered dialog. Proposals still enlarge to fill the workbench. Try Chat prototypes in place or in a centered dialog; **↗** runs the current prototype in a separate browser window or tab, directly from Chat or from a task’s preview or read-only source. See [reading materials and prototypes](docs/usage.en.md#prototypes-in-main-chat) for navigation and version boundaries.

![Reviewing an OpenSpec proposal in Main](docs/assets/screenshots/02-planning.png)

### 2. Run tasks in parallel and follow the work

Each Task gets an OpenSpec change and a separate Git worktree. TaskLead keeps related work with one Worker whenever possible and can bring in more Workers as independent work emerges. Follow the checklist, public logs, and token usage. You can talk to TaskLead or pause the task from the workbench.

![TaskLead, Workers, and the task's public execution logs](docs/assets/screenshots/03-execution.png)

### 3. Verify delivery and see what changed

After verification and integration, Main provides a running entry for application deliveries; non-application deliveries are inspected through their actual artifacts and records. Task evolution shows where work diverged and what merged based on actual Git history, not activity logs.

See [automatic delivery and review](docs/usage.en.md#review-and-accept-delivery) for how the team repairs and rechecks in-scope failures, and when a user decision is still needed.

![Task evolution showing delivered, parallel, and paused tasks](docs/assets/screenshots/04-evolution.png)

**Managed MCP.** Add and test STDIO or Streamable HTTP servers in global settings, or confirm a proposal on the original Main message. Grant exact tools per project and role. Narrow MCP at task creation, or explicitly adjust it for an existing task separately from models and Skills. See [MCP setup](docs/usage.en.md#mcp-servers) and the [isolated preview](docs/validation.en.md#native-mcp-validation).

## Data and runtime boundaries

- **Local by default.** PiDone listens on `127.0.0.1` by default and validates the host and browser origin. The app and workbench data stay on your machine; the server sends model requests to your configured provider and does not return saved API keys to the browser in plaintext.
- **Multiple projects.** One local service can manage several Git repositories. Project data is stored under `~/.pidone/projects/<ProjectID>/`. Model settings, the MCP server library, global Skills, and Global memory are shared by the OS user; browser preferences are stored separately.
- **Worktrees are not a sandbox.** When a confirmed Task is created, PiDone creates a worktree under `.pidone/worktrees/<TaskID>` in the target repository before showing the task card. Agents retain native file and command access.
- **Reference files.** Chat accepts PNG, JPEG, and WebP images when the model supports them, and UTF-8 text and code files. PDF, Office, and archive files are not supported.
- **Restart behavior.** A normal shutdown stops managed result processes but retains code and reports. On restart, interrupted Tasks are marked accordingly and are not resumed automatically; the user must decide how to proceed.

## Documentation

| Looking for | Where to go |
| --- | --- |
| Projects, model setup, tasks, and chat | [User guide](https://github.com/pphboy/pidone/blob/main/docs/usage.en.md) · [Workbench hints, feedback and ID copying](docs/usage.en.md#workbench-feedback-and-id-copying) |
| Repository structure and development commands | [Developer guide](https://github.com/pphboy/pidone/blob/main/AGENTS.md) |
| Agent roles, Harness packages, and resource loading | [Harness guide](https://github.com/pphboy/pidone/blob/main/docs/harness.en.md) |
| Checks, packaging, and live model validation | [Validation guide](https://github.com/pphboy/pidone/blob/main/docs/validation.en.md) · [Workbench interaction checks](docs/validation.en.md#workbench-interaction-checks) |
| Run and compare models and Harness versions | [Harness Benchmark](https://github.com/pphboy/pidone/blob/main/benchmarks/harness/README.md) |
| Historical model settings validation | [Model settings validation records](https://github.com/pphboy/pidone/blob/main/docs/model-settings-validation.md) |
| Formal product requirements | [OpenSpec specifications](https://github.com/pphboy/pidone/tree/main/openspec/specs/) |

## License

PiDone is licensed under the [Apache License 2.0](LICENSE).

## Acknowledgments and Community

Thanks to [LinuxDo](https://linux.do/).
