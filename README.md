<p align="center">
  <picture>
    <source srcset="docs/assets/pidone-logo.svg" type="image/svg+xml" />
    <img src="https://raw.githubusercontent.com/pphboy/pidone/main/docs/assets/pidone-logo.svg" width="112" alt="PiDone logo" />
  </picture>
</p>

# PiDone

**Turn your models into an AI dev team.**

Give PiDone a feature to build in your local Git repo. Review the plan, then let the team implement and test it. You get a version you can inspect and the checks that ran on it. For a web change, choose manual review at task creation to try the result before merging.

[Quick start](#quick-start) · [简体中文](https://github.com/pphboy/pidone/blob/main/README.zh-CN.md) · [Website](https://pphboy.github.io/pidone/) · [GitHub repository](https://github.com/pphboy/pidone) · [Download a release](https://github.com/pphboy/pidone/releases)

<a href="docs/assets/screenshots/01-workbench.png"><picture>
  <source srcset="docs/assets/screenshots/01-workbench.png" type="image/png" />
  <img src="https://raw.githubusercontent.com/pphboy/pidone/main/docs/assets/screenshots/01-workbench.png" alt="PiDone chat beside the Notebook task board, with work in progress, in review, and completed" />
</picture></a>

*Discuss a feature while keeping other work in view. The screenshots show PiDone 0.16.0 in English with controlled Notebook examples. The board and saved-search review come from separate runs. Select a screenshot to see it full size, or [browse the originals on GitHub](https://github.com/pphboy/pidone/tree/main/docs/assets/screenshots).*

## From a request to something you can try

Say you open the same Notebook search every morning. Ask to **save the current query and tags under a name**, reopen it from the sidebar, and see the same matches after a reload. You review the scope first, then the proposal and its checklist. To try the working feature before it changes your target branch, tick **Require human review before merge** before choosing **Create and run**.

<a href="docs/assets/screenshots/02-planning.png"><picture>
  <source srcset="docs/assets/screenshots/02-planning.png" type="image/png" />
  <img src="https://raw.githubusercontent.com/pphboy/pidone/main/docs/assets/screenshots/02-planning.png" alt="Notebook's Saved Searches proposal, showing the checklist and the option to require review before merging" />
</picture></a>

*The proposal is a plan, not a delivery. In this planning example the review checkbox is still off.*

While the team implements and tests the change, you can follow progress and ask about the work. In the manual-review path, open the pending delivery from the board and inspect its checks. Choose **Open preview**, save a search with a tag, reload, and reopen it. Check that the query, tag, and matching notes are restored. Then choose **Request changes** with concrete feedback or **Approve and merge** for that version. Trying the preview leaves the decision open.

<a href="docs/assets/screenshots/08-preview.png"><picture>
  <source srcset="docs/assets/screenshots/08-preview.png" type="image/png" />
  <img src="https://raw.githubusercontent.com/pphboy/pidone/main/docs/assets/screenshots/08-preview.png" alt="The Notebook preview restores the onboarding query, the Launch tag and two matching notes" />
</picture></a>

*Reopening “Launch onboarding” restores the query, tag and two matching notes in the preview. The [review panel for the same candidate](https://github.com/pphboy/pidone/blob/main/docs/assets/screenshots/07-review.png) shows the saved-search tests and Chromium check passed for v1. The candidate is still awaiting a decision.*

## Why PiDone?

- **Delegate the whole change, not just the next edit.** Keep your usual coding assistant for a quick fix or an interactive debugging session. PiDone is useful when getting a feature done would otherwise mean splitting the work yourself, repeating the brief, coordinating parallel edits, chasing test results, and assembling a handoff.
- **Keep decisions and results together.** The agreed scope, project conventions, and checks tied to each version give you somewhere to pick up the work. Even with better models, it matters what you agreed to ship and which version passed its checks.

<a name="4-configure-models-and-review-changes"></a>

**Bring the model API you already use.** PiDone runs agents on its own Pi SDK runtime and connects directly to compatible APIs. It doesn't need Claude Code or the Codex CLI. One default connection is enough to try every role. Later you can override the model for Main (your point of contact), TaskLead (the engineering lead), or Worker (implementation). Workers on the same task share that task's Worker model and Skills selection; PiDone doesn't automatically choose a different model for each Worker.

<a href="docs/assets/screenshots/05-settings.png"><picture>
  <source srcset="docs/assets/screenshots/05-settings.png" type="image/png" />
  <img src="https://raw.githubusercontent.com/pphboy/pidone/main/docs/assets/screenshots/05-settings.png" alt="Global Models settings showing GPT as the default and overrides of GPT for Main, Claude for TaskLead, and DeepSeek for Worker" />
</picture></a>

*Saved example assignments with sample endpoints, not a test of the three providers working together. See [model setup and connection limits](https://github.com/pphboy/pidone/blob/main/docs/usage.en.md#model-settings).*

## Quick start

Use **Node.js 24** with npm and **Git 2.43.0 or newer** on your `PATH` (Git for Windows on Windows). The npm package supports Linux x64, Windows x64, and macOS x64 and arm64.

```sh
npx @pphboy/pidone
```

Open [http://127.0.0.1:14310](http://127.0.0.1:14310). Press `Ctrl+C` in the launching terminal to stop PiDone.

1. **Connect one model.** In first-run setup, switch from **Global Skills** to **Connect model** (or use **Global settings → Models** after setup). Choose a model that supports tool calling. Enter its API type, base URL, key, and exact model ID. Choose **Save as default model**. Back on **Global Skills**, choose **Set up later** to go to **Projects**. Connection testing is optional and doesn't verify tool support. See the [model guide](https://github.com/pphboy/pidone/blob/main/docs/usage.en.md#model-settings) and [key references](https://github.com/pphboy/pidone/blob/main/docs/usage.en.md#api-key-references) such as `${OPENAI_API_KEY}`.
2. **Prepare a web repo you can safely change.** Use an existing app you can run locally. In another terminal, go to that repo's root and check Git:

   ```sh
   git status --short
   git branch --show-current
   git log -1 --oneline
   ```

   Start from a clean working tree on the branch you want to update. A blank branch name may mean you're on a detached HEAD; switch to a branch before continuing. PiDone can open a repo before it's ready for a task, but drafting a proposal needs an initial commit and a committed `openspec/config.yaml`. If Git has no commits yet, review and commit only the intended app files first. Git may prompt you to set your author identity. Don't add credentials or unrelated changes.

   If OpenSpec isn't configured, initialize it and review the new files. Stage `openspec/` only after confirming it contains just the files you want to commit:

   ```sh
   npx @fission-ai/openspec@2.0.0 init . --tools none
   git status --short --untracked-files=all
   ```

   ```sh
   git add -- openspec
   git diff --cached
   ```

   If the staged diff is right, run `git commit -m "Configure OpenSpec"`. If the config already exists, check that it's committed with `git show HEAD:openspec/config.yaml` instead of reinitializing.

   For web delivery checks, install the Chromium build that matches your PiDone release. For [v0.17.0](https://github.com/pphboy/pidone/releases/tag/v0.17.0):

   ```sh
   npx playwright@1.65.0 install chromium
   ```

   In **Projects**, select **+**, enter the full path to the repo root in **Repository directory**, and select **Add and open**.
3. **Give Main a small feature to deliver.** For a web app you can already run locally, paste this into **Main** chat:

   > Add a Help button to the app header. Clicking it should open a panel that explains the app's main action in two sentences. The close button and Escape should both dismiss it. Use the existing UI components where possible. Add a focused test, run the app, and verify both ways of closing the panel in a browser.

4. **Try the result before merging.** Review the scope and choose **Draft proposal for this scope**. Open **View proposal**, check the intended behavior, tick **Require human review before merge**, and select **Create and run**. When the task reaches **In review**, open its card, check the evidence, and use **Open preview**. Confirm that Help opens and that either control closes it after reopening. Request a revision if it doesn't, or select **Approve and merge**. PiDone checks the merged result separately before reporting delivery to the originating Main conversation. See [the review guide](https://github.com/pphboy/pidone/blob/main/docs/usage.en.md#review-and-accept-delivery).

<details>
<summary>Release archives, source builds, and the old port</summary>

**Release archive.** Download the Linux x64 `pidone-<version>-linux-x64.tar.gz` or Windows x64 `pidone-<version>-win32-x64.zip` from [GitHub Releases](https://github.com/pphboy/pidone/releases). With Node.js 24 and system Git installed, extract it and run this from the extracted `pidone/` directory. The archive includes the app, production dependencies, and the pinned OpenSpec CLI.

```sh
node dist/server/cli.js serve
```

**From source.** In the PiDone repository root, use the pnpm 10 version in [package.json](https://github.com/pphboy/pidone/blob/main/package.json):

```sh
pnpm install
pnpm build
pnpm start
```

With an extracted archive or installed source checkout, you can also run the bundled OpenSpec CLI from the PiDone directory: `node node_modules/@fission-ai/openspec/bin/openspec.js init "<target-repo-root>" --tools none`.

**Switch ports.** `npx @pphboy/pidone serve --port 4400` uses port `4400`. Releases, `pnpm start`, and `pnpm dev` default to `14310`. If you used `4310`, update bookmarks and any proxy settings. Server data stays put; browser drafts and preferences don't move to another origin. Save unsent drafts before switching, or keep the old origin with `npx @pphboy/pidone --port 4310` (built app: `node dist/server/cli.js serve --port 4310`) if the port is free.

</details>

## How it works

```mermaid
flowchart TD
    U[You] --> M["Main: discuss scope"]
    M --> S["Confirm scope, then draft proposal"]
    S --> C[Create task and choose review mode]
    C --> T["TaskLead: coordinate"]
    T --> W["One or more Workers: build and test"]
    W --> V[Verify candidate]
    V --> H{Manual review?}
    H -->|No, default| G[Merge]
    H -->|Yes| R[You review this version]
    R -->|Revise| T
    R -->|Approve| G
    G --> I[Recheck merged result]
    I --> D[Deliver in Main]
```

<a name="1-discuss-the-change-and-approve-a-plan"></a>

You confirm the scope so Main can draft an OpenSpec proposal. Work starts only when you create the task from that proposal. Each task has its own OpenSpec change and Git worktree, so different tasks can run in parallel. In the team workflow, TaskLead coordinates one or more Workers in that same task workspace, not one branch per Worker. Assignments run in parallel only when their prerequisites are met and their write scopes don't overlap.

<a name="2-run-tasks-in-parallel-and-follow-the-work"></a>

The left rail has four entries: **Chat**, **Task board**, **Project files**, and **Memory library**. Use the board to see how many Workers are active across the project and what’s happening on each task. Open a task card for its [goal, materials and progress](https://github.com/pphboy/pidone/blob/main/docs/usage.en.md#live-execution), or select **Team** to see its members and public logs. [See how the board and Chat work side by side](https://github.com/pphboy/pidone/blob/main/docs/usage.en.md#navigation-and-chat-layout).

<a href="docs/assets/screenshots/03-execution.png"><picture>
  <source srcset="docs/assets/screenshots/03-execution.png" type="image/png" />
  <img src="https://raw.githubusercontent.com/pphboy/pidone/main/docs/assets/screenshots/03-execution.png" alt="Notebook's separate Search and Tags task, with Index and Filters Workers and a public command log open" />
</picture></a>

*In the separate Search & Tags task, the Team tab shows who's working on indexing and filtering and what the logged command reported.*

<a name="3-verify-delivery-and-see-what-changed"></a>

TaskLead checks the candidate and submits evidence before either merge path. PiDone merges a verified candidate automatically by default. If you chose manual review at creation, only the version you approve is authorized to merge; requesting changes sends the task back to the team to implement and verify a new candidate. PiDone independently rechecks the merged result before reporting delivery. For web work, both versions need tests, a running app, and browser checks of the actual behavior. For work such as documentation or scripts, verification checks the files or command output instead.

Open **Review** on the task to inspect evidence for the submitted or delivered version.

## Built with PiDone

PiDone's own repository links requirements, implementation, verification, and releases. Two changes you can trace:

- **[v0.9.0](https://github.com/pphboy/pidone/releases/tag/v0.9.0) — Reuse an execution preset at handoff.** The [proposal](https://github.com/pphboy/pidone/blob/v0.9.0/openspec/changes/archive/2026-12-18-task-dcfa26222ea2/proposal.md) called for choosing a team without changing other tasks. The [implementation](https://github.com/pphboy/pidone/commit/89a81ad) saved the chosen TaskLead and Worker models and Skills with each new task. The [checklist and verification record](https://github.com/pphboy/pidone/blob/v0.9.0/openspec/changes/archive/2026-12-18-task-dcfa26222ea2/tasks.md#实施检查记录) separates workbench checks from real SDK requests to a controlled local endpoint.
- **[v0.13.0](https://github.com/pphboy/pidone/releases/tag/v0.13.0) — Adjust an existing team and manage its MCP access.** The [team-switching proposal and checklist](https://github.com/pphboy/pidone/tree/v0.13.0/openspec/changes/archive/2026-12-25-switch-task-execution-plans-764476) led to [switching for future work](https://github.com/pphboy/pidone/commit/aed4b5f). That branch was [integrated into the MCP task](https://github.com/pphboy/pidone/commit/923e5a4526a790d7408f059d3a41462f4f4bc356). The [MCP proposal and checklist](https://github.com/pphboy/pidone/tree/v0.13.0/openspec/changes/archive/2026-12-25-add-native-mcp-d3a9cc) cover [separate tool grants](https://github.com/pphboy/pidone/commit/98b5339); the [verification record](https://github.com/pphboy/pidone/blob/v0.13.0/openspec/changes/archive/2026-12-25-add-native-mcp-d3a9cc/validation.md) includes real local STDIO and HTTP calls with controlled model responses. A [keyboard-focus fix](https://github.com/pphboy/pidone/commit/25495ce) followed before release.

<a name="data-and-runtime-boundaries"></a>

## Technical highlights

- **Models & presets.** PiDone uses the [Pi SDK](https://github.com/pphboy/pidone/blob/main/docs/harness.en.md#default-packages-and-configuration) for agent sessions and native tools. Managed connections accept OpenAI- or Anthropic-compatible APIs. Reuse [TaskLead and Worker presets](https://github.com/pphboy/pidone/blob/main/docs/usage.en.md#execution-presets-and-task-handoff) across projects, or [change a task's models and Skills](https://github.com/pphboy/pidone/blob/main/docs/usage.en.md#change-the-execution-preset-for-an-existing-task) for future work without switching in-flight calls.
- **Files in Main replies.** Ask Main to send a report, a visible project file, or a task’s review evidence in one reply, with previews and downloads in Chat. See [sources and limits](https://github.com/pphboy/pidone/blob/main/docs/usage.en.md#receive-files-from-main).
- **Project context.** Assign [Skills](https://github.com/pphboy/pidone/blob/main/docs/usage.en.md#project-skills-and-agent-settings) by project and role, grant exact [MCP tools](https://github.com/pphboy/pidone/blob/main/docs/usage.en.md#mcp-servers) separately (STDIO or Streamable HTTP), and browse or edit [project and global memory](https://github.com/pphboy/pidone/blob/main/docs/usage.en.md#memory) from one searchable list. Saved preferences and memory titles for the role can be included in model requests; memory isn't learned automatically.
- **Local workbench, not a sandbox.** The server defaults to loopback, keeps [project data](https://github.com/pphboy/pidone/blob/main/docs/usage.en.md#data-and-configuration) under `~/.pidone/projects/<ProjectID>/`, and doesn't return saved model keys to the browser. Models and some libraries are shared by the OS user. Model requests go to the configured provider and may incur charges. Agents retain native file and command access; Git worktrees separate task changes, not OS permissions.
- **Recovery.** Pause work from the board. A normal shutdown stops managed result processes and keeps code and reports. After restart, interrupted tasks do not resume automatically. See [project and recovery controls](https://github.com/pphboy/pidone/blob/main/docs/usage.en.md#project-dashboard-and-lifecycle).

## Vision

We want people to spend more time creating and making decisions, and less time relaying instructions. Over time, we'd like the team to carry more of a project's context forward, build on what people decide to keep, and take responsibility for more of the work between an idea and a usable result.

## Documentation

- [User guide](https://github.com/pphboy/pidone/blob/main/docs/usage.en.md) — [system Git](https://github.com/pphboy/pidone/blob/main/docs/usage.en.md#system-git), [projects and navigation](https://github.com/pphboy/pidone/blob/main/docs/usage.en.md#project-dashboard-and-lifecycle), [task board](https://github.com/pphboy/pidone/blob/main/docs/usage.en.md#workbench-and-project-files), [prototypes](https://github.com/pphboy/pidone/blob/main/docs/usage.en.md#prototypes-in-main-chat), and [chat files and limits](https://github.com/pphboy/pidone/blob/main/docs/usage.en.md#chat-input-and-reference-materials).
- **Theme.** From the home gear, or from the project gear after switching to **Global settings**, open [Appearance](https://github.com/pphboy/pidone/blob/main/docs/usage.en.md#appearance) to choose **Follow system**, **Light**, or **Dark**.
- Workbench controls: [feedback and IDs](https://github.com/pphboy/pidone/blob/main/docs/usage.en.md#workbench-feedback-and-id-copying), [deleting a model connection](https://github.com/pphboy/pidone/blob/main/docs/usage.en.md#usage-and-settings), and [permanent session deletion](https://github.com/pphboy/pidone/blob/main/docs/usage.en.md#permanently-delete-a-main-session).
- [Harness guide](https://github.com/pphboy/pidone/blob/main/docs/harness.en.md) · [Developer guide](https://github.com/pphboy/pidone/blob/main/AGENTS.md) · [OpenSpec specifications](https://github.com/pphboy/pidone/tree/main/openspec/specs/)
- [Validation guide](https://github.com/pphboy/pidone/blob/main/docs/validation.en.md) · [Workbench interaction checks](https://github.com/pphboy/pidone/blob/main/docs/validation.en.md#workbench-interaction-checks) · [Unified hover hints (repository version)](https://github.com/pphboy/pidone/blob/main/docs/validation.en.md#unified-hover-hints) · [Harness Benchmark](https://github.com/pphboy/pidone/blob/main/benchmarks/harness/README.md) · [Historical model validation](https://github.com/pphboy/pidone/blob/main/docs/model-settings-validation.md)

## License

[Apache License 2.0](https://github.com/pphboy/pidone/blob/main/LICENSE).

## Acknowledgments and Community

Thanks to [LinuxDo](https://linux.do/).
