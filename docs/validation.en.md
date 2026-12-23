# Validation guide

[简体中文](validation.md) · [README](../README.md) · [Usage guide](usage.en.md) · [Harness maintenance](harness.en.md)

Choose checks appropriate to the change. Record the actual version, environment, commands, outputs and unverified items. Controlled SDK, browser and loopback fixtures verify wiring and lifecycle, not autonomous behavior by a real model. Historical observations are not guarantees for the current build. Detailed scenario procedures and original-language evidence are retained in the [Chinese guide](validation.md); `.pidone/` evidence paths refer to the original machine and may not exist in your checkout.

## Routine checks

Use Node.js 24, pnpm 10 and system Git 2.43.0 or newer in the repository:

```sh
pnpm install
pnpm typecheck
pnpm test
pnpm build
```

The scripts in [package.json](../package.json) are authoritative. Build produces the frontend, server and `dist/harness/`; Vitest disables OpenSpec telemetry. For a focused check use `pnpm exec vitest run <test-file>`. Documentation-only changes require checking content, commands, paths and links, not an automatic full application or live-model run. Role-method changes need suitable real-model validation in addition to controlled SDK wiring checks.

`pnpm dev` runs server source using tsx; `pnpm start` runs the built server. Both serve `dist/web/`; rebuild after frontend changes, as dev does not start Vite hot reload.

## Browser checks

```sh
pnpm exec playwright install chromium
pnpm build
pnpm test:e2e
```

The [isolated runner](../scripts/isolated-playwright.ts) assigns a matching port to Playwright and the [controlled server](../tests/e2e-server.ts), verifies its run ID and uses independent `test-results/<run-id>/<attempt>/` directories. `--https` also selects a TLS port; explicitly set `PIDONE_E2E_PORT` and `PIDONE_E2E_HTTPS_PORT` take precedence and fail if occupied. Automatic ports retry binding races up to three times. Direct `pnpm exec playwright test` defaults to port 4410. The server serves the existing build; screenshots and traces go into the test output directory. Tests resetting shared fixtures should use `--workers=1` within a run; separate isolated runs can run concurrently.

### Workbench background updates: regression and performance

Use the Chromium installation command and `pnpm build` above. The isolated temporary Git project and data directory contain 124 synthetic Main and 100 Task sessions, 15 messages in the selected Chat, and a 500-public-event task window. No user sessions, logs, credentials, or upstream model calls are used. Run each command separately, without other performance runs in parallel:

```sh
PIDONE_WORKBENCH_BENCH=1 pnpm test:e2e tests/browser/workbench-updates-benchmark.spec.ts --workers=1
PIDONE_WORKBENCH_REGRESSION=1 pnpm test:e2e tests/browser/workbench-updates.spec.ts --workers=1
pnpm test:e2e tests/browser/task-detail-benchmark.spec.ts --workers=1
```

Compare against the pinned baseline `58609ced4b0162fdd5d7720a3e2e38d225e85eb1`, which includes the independent session-deletion focus fix. Run the example from the candidate checkout. Copy only the three test paths, not product source, build output or data; do not switch the target branch:

```sh
baseline="$(mktemp -d)/source"
git worktree add --detach "$baseline" 58609ced4b0162fdd5d7720a3e2e38d225e85eb1
for path in tests/e2e-server.ts tests/browser/workbench-updates.fixture.ts tests/browser/workbench-updates-benchmark.spec.ts; do
  cp "$path" "$baseline/$path"
done
(cd "$baseline" && pnpm install --frozen-lockfile && git diff HEAD --exit-code -- src && pnpm build && \
  PIDONE_WORKBENCH_BENCH=1 PIDONE_WORKBENCH_BENCH_BASELINE=1 pnpm test:e2e tests/browser/workbench-updates-benchmark.spec.ts --workers=1)
```

Install from the lockfile and build the candidate separately too. Keep the same machine, Node 24 (24.20.0 in the recorded run), Chromium version, headless mode, 1440×1000 viewport, zh-CN locale and cache conditions. Each CPU setting has three rounds with a fresh browser context and query cache per round and the HTTP cache disabled. Use the baseline flag only in the pinned checkout to allow old request and recomputation behavior. Keep the [original baseline reports and environment](../benchmarks/workbench/README.md) and the [recorded before/after comparison](../benchmarks/workbench/comparison.md) separate from new runs. Copy their results before removing the baseline checkout.

- **Loads and assertions:** Standalone Chat keeps its default open session list. Replay the same text in 1/90-fragment bursts and at 30 fragments/s for 3 seconds, plus 41 events with seven tool ends (burst and about 251 ms, both with and without six extra Worker activity notifications). Type and switch during replay. Separate structural probes assert no repeated processing of unrelated lists, history or logs, with positive controls for the initial list/history and visible logs. Transient updates do not write the workbench key; actual edits still do. Cold open, the 100-row Task tab, cross-category search, header switching and hidden reconnect show no detail or identity fan-out. Visible tool events do not refetch per tool end or refresh the snapshot. The focused regression uses real SSE and controlled HTTP delays to check public output before tool end, one in-flight read and one necessary follow-up, final todos/check/member, and reconnect deduplication and view retention after an old read is canceled. The separate large-log specification still requires a five-round median ≤100 ms for the first Team open with a warm cache.
- **Reports:** Look under the printed `test-results/<run-id>/<attempt>/results/` for `workbench-updates-{1x,4x,probes,real-sse}.json` (also attached). Retain per-phase rounds and compare their three-round medians. `rendererBusyMs` is the Chromium CDP `TaskDuration` delta (main-thread busy time; no delta across documents on cold navigation), including a 600 ms drain and any needed network wait, without subtracting the quiet control. Check `deliveryMs` for actual replay cadence. `longTasks` includes the count, longest duration and raw entries ≥50 ms. For ordinary CPU, the steady unrelated background burst target is zero long tasks; report and investigate exceptions by round. Keep cold startup, diagnostic probes and 4× slowdown stress separate, without a cross-machine threshold. `keyToPaintMs` and `switchToHistoryMs` are input/switch to a paint opportunity with visible content, not physical display timestamps.
- **Requests and limits:** Detail and snapshot GETs report `started`, `completed`, `canceled`, `failed` and `pending` separately. Canceled requests still count as starts. `bytes` sums only completed Playwright `responseBodySize` values (no headers); canceled/partially read bodies are excluded and unavailable sizes are flagged. Concentrated replay calls application listeners on a connected native EventSource and does not measure transport throughput. The `real-sse` scenario and the focused browser regression separately use Store → native SSE, including a real disconnection; neither tests an upstream model nor attributes CPU on a user's device. `reply-activity`, `chat-initial-scroll`, `z-chat` and `workbench` cover order, first landing/following/manual scroll, draft references, page-local attachments and reminder deduplication. `z-chat` uses synthetic composition events to check IME confirmation, not a real OS input method. Use `team-sse-reconnect`, `task-elapsed`, `completed-board`, `split-persistence`, `chat-session-{delete,copy,rename}` and `chat-sessions-v3` for state, filters, recovery, session actions and focus.

**Isolated manual check:** After building, run `PIDONE_WORKBENCH_PREVIEW=1 HOST=127.0.0.1 PORT=4410 pnpm exec tsx tests/e2e-server.ts` (pick a free port; managed previews use their assigned loopback HOST/PORT). At a wide viewport open `/` (or `/__test/workbench-updates/preview`), which starts at `BENCH-PAIR Main` with the session list open in standalone Chat. Switch to `Bench background Main` and send `fixture:workbench:stream`. After seeing `BENCH-DEMO-LIVE`, return to `BENCH-PAIR Main`, type a draft, search for `bench-pair` and switch between Main and Task during the roughly 13-second controlled stream. Return to the background session to check `BENCH-STREAM-END`. Choose **Split with task board**, open `BENCH-PAIR Task`, find `BENCH-DEMO-TOOL` in **Team**, then check that **Task** marks `Bench final checklist marker` complete. The manual preview uses a slower pace to allow interaction, not for benchmark sampling. Stop it afterwards; do not expose it to the network.

### Settings scope

After building, run `pnpm test:e2e tests/browser/settings-scope-journey.spec.ts`. Starting with an empty project list on one isolated service, it rereads global settings from home and project views and checks project data boundaries using two separate Git projects. It uses fake keys, isolated Pi configuration and service data, and controlled tasks and usage; it does not contact an upstream model or change daily configuration. Desktop and 360px screenshots in both languages are saved in the printed Playwright output directory. If Node 24.2.0 reports `Unexpected module status 3` when loading the service inline, retry with a newer Node 24 (24.20.0 was used in the recorded check). The `settings-layout`, `global-model-settings`, `model-settings`, `model-usage`, `agent-resources`, `logs-settings` and `task-export` suites cover focused keyboard/focus, failure feedback, state retention and downloads.

### Proposal handoff and execution presets

Use Node 24, pnpm 10, Git 2.43+ and Playwright Chromium. Build first, then run the isolated workbench checks:

```sh
pnpm build
pnpm test:e2e tests/browser/execution-presets.spec.ts
pnpm exec vitest run tests/execution-presets.test.ts tests/execution-presets-api.test.ts tests/execution-team-runtime.test.ts
```

The browser tests use two temporary Git projects and controlled Actors with the real HTTP routes. They cover desktop and 360px in English and Simplified Chinese, reading position, selection and saving, cross-project reuse, and recovery before creation. Screenshots are under the current `test-results/` run. Separately, the integration test uses the real Pi SDK against a loopback Anthropic SSE endpoint. It checks actual requests, execution IDs, Skill indexes and usage records across parallel tasks, shared-setting changes, database reopen, resume and goal revision. It does not validate an external provider or autonomous model behavior.

For a manual walkthrough, run `PIDONE_EXECUTION_HANDOFF_PREVIEW=1 PORT=4497 pnpm exec tsx tests/e2e-server.ts`. Open either project address printed at startup and choose **View proposal** in Chat. This server exposes privileged test controls and binds only to loopback. Do not use it for production or expose it to untrusted users. Stop it after the walkthrough.

### Directory prototype HTTPS

The real HTTPS entry and controlled proxy share the [forwarding rules](../scripts/https-preview-proxy.ts). The entry validates external Host and maps normal workbench origins to the local app. Sandbox `Origin: null` is forwarded unchanged only for read-only directory prototype subresources; the app still validates Host, ownership and files. OpenSSL is required to generate the temporary certificate; the controlled HTTPS service binds loopback, isolates certificates and data, and enables Chromium and Firefox. Playwright accepts the certificate only in this mode.

```sh
pnpm exec playwright install chromium firefox
pnpm typecheck
pnpm exec vitest run tests/app.test.ts tests/prototype.test.ts tests/i18n.test.ts
pnpm build
PIDONE_E2E_HTTPS_PORT=4411 pnpm exec playwright test tests/browser/z-chat.spec.ts \
  --grep 'directory preview|Main previews hand off|the chosen prototype|a single picture|expanded history|ordinary task details'
```

The browser checks actual subresource responses, styles, image decoding and script interaction, first-load failure, manual refresh and stale iframe messages. Omit `PIDONE_E2E_HTTPS_PORT` from the same Playwright command for direct local HTTP.

### Evolution visual evidence

Build, then start `PIDONE_EVOLUTION_PREVIEW=1 PORT=4497 pnpm exec tsx tests/e2e-server.ts`. The fixture creates real branches and merges in a disposable Git repository, two tracked execution tasks, an untracked execution task and static tasks, not user data. It accepts only local Host/Origin and binds loopback; its privileged test endpoints must never be exposed to untrusted users or used in production. Open `http://127.0.0.1:4497/projects/P-000000000001` and select Task Evolution. Obtain the random active ID from the startup log or `GET /__test/evolution/preview`, then run locally:

```sh
curl -X POST -H 'Content-Type: application/json' -d '{"text":"Controlled public progress"}' http://127.0.0.1:4497/__test/evolution/<active-ID>/output
```

The card shows the new log and pulses. This event travels through the fixture's Store and existing SSE, not an SDK or real model; reopening does not replay it. Stop the server afterwards.

`scripts/evolution-evidence.mjs` captures prototype log-version and implementation screenshots at 1280×800 and 360×800, actual browser WebM and screenshots annotated with actual capture intervals. It requires `/tmp/pidone-tree-worker.prototype.html`, defaults to `/tmp/pidone-evolution-evidence/`, and accepts `EVIDENCE_URL`, `EVIDENCE_DIR` and `EVIDENCE_LABEL`. Desktop overview is zoomed out twice to fit both tracks, merges and untracked tasks; inspect the initial viewport, output and video as well because text is small. Capture intervals include request, polling and screenshot overhead; `frame-timing.json` does not give animation start times. Check video and browser tests rather than inferring a single pulse from frames. Fixture output is not real Agent work.

### Evolution performance benchmark

Compare serially on the same machine with Node 24, Git and installed Chromium, using separate baseline and candidate checkouts, identical lockfile dependencies and builds. Copy the exact same `scripts/benchmark-evolution.ts` version to the baseline checkout without changing the target branch. Run each command in each checkout after `pnpm build`, with distinct absolute output directories:

```sh
PIDONE_BENCH_PORT=4593 PIDONE_DELIVERY_OUTPUT_DIR=/absolute/path/baseline-or-candidate pnpm exec tsx scripts/benchmark-evolution.ts 85 5 --browser
PIDONE_BENCH_PORT=4593 PIDONE_DELIVERY_OUTPUT_DIR=/absolute/path/baseline-or-candidate pnpm exec tsx scripts/benchmark-evolution.ts 2 5 --browser
```

The script creates and removes an isolated real Git repository, worktrees and in-memory task store under `TMPDIR`. Of 85 tasks, 75 have four contributions and merge back, some branch from another task's real commit and some commit again after merging; 10 have no contributions. Task 73 has unmerged updates after merge and 85 has no updates; both are running, the rest completed. Author, timestamps, IDs and input are fixed; use the report for the actual projected update count. The small graph has two completed tasks with two contributions each. Each refresh adds a `refresh-N` project commit, so subsequent first opens include earlier rounds: keep order and repetition count identical. Use a new page without prefetch, the same browser, build and cache conditions, and no concurrent load.

Output JSON contains samples and medians, first-round screenshot and SVG paths, and full collision coordinates; the terminal prints only collision summaries. `collisionSamples` uses one-unit SVG-local sampling for cards, path endpoints, history and card-connection paths. Sampling is not geometric proof: inspect paths and cards too; screenshots use synthetic data.

`samples` measures direct projection time, cumulative Git time and calls. `browserSamples` runs from the click until all cards and the current real HEAD path exist, the canvas is visible, at least one full card is inside it (an execution card on the large graph), and two frames have passed. The large graph additionally requires a full execution card's actual SVG connection endpoint and port inside the canvas, aligned with the card's left-edge center within 2 screen pixels. The small graph has no execution card but still requires a full card. Full visible cards, connection counts and line styles are recorded; failure to meet the gate within 15 seconds fails with a reason, not a half-frame sample. This gate does not replace separate visual acceptance such as seeing both desktop execution cards.

For `refreshSamples`, a real Git change is committed and the benchmark service sends a delivery event through Store; timing starts when browser EventSource receives the change and ends after the new HEAD path and two frames. Commit and the first part of notification are excluded. Scroll and zoom must remain unchanged. API stages and Git counts are reported separately; Git counts are direct projection commands, not browser network traces. This is not model acceptance or proof of cross-track correctness, all viewport interactions or animation speed. Adjust the port if needed; load affects results and different histories or machines are not directly comparable. Historical comparisons remain [in Chinese](validation.md#历史实测两次任务演进对照非当前保证).

### Chat reply activity

Run `pnpm exec playwright test tests/browser/reply-activity.spec.ts` against the built workbench. Controlled SDK events check Main and TaskLead activity, content, terminal states and session isolation; desktop and narrow screenshots are saved in Playwright output. This is not upstream model acceptance. `/__test/activity/enable` and event controls exist only in the fixture, not the normal app.

## Package checks

For native Windows x64 or Linux x64 use the target OS, Node 24, pnpm 10, Git 2.43+ and Python 3 (`python.exe` on Windows):

```sh
pnpm install --frozen-lockfile
pnpm package
node scripts/verify-package.mjs "<extracted-directory>/pidone"
```

Extract `release/` archives with `tar -xzf` on Linux or PowerShell `Expand-Archive` on Windows. The verifier copies the product to an isolated path containing spaces and Chinese characters; `--in-place` uses an already suitable dedicated copy. It checks license, real CLI/HTTP, host Git, controlled SDK and bundled OpenSpec with isolated HOME, repository and data. See the [native workflow](../.github/workflows/native-package.yml); old bundled-Git results in [historical acceptance](git-acceptance.md) do not describe the current package.

For npm, `pnpm package:npm` builds and writes `release/pphboy-pidone-<version>.tgz` with a SHA-256. Verify the *same* tarball on Linux x64, Windows x64, macOS Intel x64 and Apple Silicon arm64 with Node 24 and Git 2.43+:

```sh
node scripts/verify-package.mjs "release/pphboy-pidone-<version>.tgz" --npm
pnpm exec vitest run tests/npm-cli.test.ts
```

The verifier uses a fresh npm cache, temporary user data and a separate Git project. The workflow passes one artifact to all four native runners; release only an archive whose four checks pass with matching hashes.

## Automated GitHub and npm release

Start **Publish release** in GitHub Actions and enter a version such as `0.9.0` or `0.9.0-rc.1`. Supply optional English notes in `release_notes`; the workflow generates a summary from the commits when omitted. `publish_npm` defaults to true. Use the following command for the same entry point.

```sh
gh workflow run prepare-release.yml --ref main -f version=0.9.0 -f publish_npm=true
```

The [preparation workflow](../.github/workflows/prepare-release.yml) prepares the version commit from main and uses a normal atomic push to bind a candidate tag. It dispatches [Publish tagged release](../.github/workflows/publish-npm.yml) at that tag, so the checked-out source and publishing identity refer to the same commit. An existing tag retains its original commit.

The release workflow reuses the existing package matrix. All four npm-install jobs compare their downloaded archive against the npm-pack job's SHA-256. After native and npm verification, GitHub publication checks the commit, version and all three attachment digests. The Release includes the packaging run, successful job IDs and a record that supports recovery. Ordinary push and pull request CI continues to package and verify.

### Configure npm once

Open the [npm package](https://www.npmjs.com/package/@pphboy/pidone), then Settings → Trusted publishing. Add a GitHub Actions publisher with these values.

| Field | Value |
| --- | --- |
| Organization or user | pphboy |
| Repository | pidone |
| Workflow filename | publish-npm.yml |
| Environment name | Leave blank |
| Allowed actions | npm publish |

Complete the initial successful publication within npm's two-day configuration window. The job uses a GitHub-hosted runner, Node 24, npm 11.5.1 or later, and OIDC authorization. It publishes the archived tarball from GitHub Release. Stable releases use latest; pre-releases use next. The workflow verifies the public registry version, dist-tag, dist.integrity, and downloaded SHA-256. See [npm Trusted Publishing](https://docs.npmjs.com/trusted-publishers/).

### Resume a release

A partial GitHub draft reuses the archive set from its recorded successful packaging run. Retry the same version if a job fails; the workflow keeps matching attachments and reports conflicts or unavailable archives.

To finish npm publishing for a GitHub release, run the publication workflow at the original candidate tag.

```sh
gh workflow run publish-npm.yml --ref v0.9.0 -f publish_npm=true
```

The job saves an attempt Artifact before sending a publish request. A confirmed rejection or unsubmitted request permits another attempt after correction. The workflow also checks historical submission steps when intent artifacts are missing or expired. An uncertain request triggers registry observation for up to 15 minutes per run. Dispatch the same tag again to continue observing if publication remains unverified. A conflict in the version, digest or expected dist-tag is reported. Resuming an older candidate preserves newer distribution tags. Releases whose tags predate these workflows retain their original manual publication procedure.

Run `pnpm exec vitest run tests/release-prepare.test.mjs tests/release-publication.test.mjs tests/release-workflows.test.mjs` to check temporary Git repositories, controlled GitHub/npm responses, and workflow boundaries. The first real release is explicitly triggered by a maintainer and verified against the public endpoints and artifact digests. Controlled tests and actual public publication are separate evidence.

## Resources and Harness

```sh
pnpm verify:agent-resources
pnpm exec vitest run tests/harness.test.ts tests/agents.test.ts
pnpm build
PIDONE_TEST_HARNESS_ROOT="$PWD/dist/harness" pnpm exec vitest run tests/harness.test.ts
```

Resource acceptance imports a Skill with references and binary files into an isolated project and data directory, selects it for Worker, reads the real SDK system prompt and native file tools, checks protection while in use, an empty available role-Skill list after deletion and an empty library after restart, and verifies another project and the source directory are unchanged. It does **not** prove saved old selections were cleared; see the [deletion/specification difference](harness.md#项目-skill-资源). Results are under `.pidone/agent-resources-acceptance/`, separately from real upstream behavior. To run the formal UI resource checks, install Chromium and build first, then `pnpm exec playwright test tests/browser/agent-resources.spec.ts`; screenshot evidence is under `.pidone/agent-resources-ui-acceptance/`.

Harness checks cover loading, actual request instructions, package replacement and restoration, complete tools, and real SDK loading of all three built packages. See [Harness maintenance](harness.en.md) for configuration and activation. Controlled checks are not real upstream behavior evidence.

## Delivery evidence and manual acceptance

Use a separate Git repository, disk SQLite and managed service. Record source, candidate and integrated versions separately even when SHAs coincide. Verify the target reference and candidate parents, actual ancestry after integration, recovery after interruption and preservation of local and staged changes. Relevant isolated tests include:

```sh
pnpm exec vitest run tests/delivery-engineering-apply.test.ts tests/delivery-engineering-prepare.test.ts tests/delivery-workspace.test.ts tests/delivery-legacy-recovery.test.ts tests/delivery-restart-race.test.ts
```

Record the original target branch, task source and actual candidate. Use `git rev-parse <target-branch>` to check the target remains unchanged through review, trial and additional evidence; `git show -s --format=%P <candidate>` checks its target and archived source parents. After confirmation, `git merge-base --is-ancestor <candidate> <target-branch>` checks actual application. Advance the target with another Task and verify the old candidate cannot silently rebase and reuse authorization. Interrupt separately before writing and after writing but before Task worktree synchronization; inspect real refs, integrated candidate and implementation worktree before resuming, and check local and staged changes survive. An applied candidate can be an ancestor even when target HEAD has advanced. The apply test pauses at the isolated repository's reference transaction preparation: it passes only if the ref remains unchanged after unblocking and original edits and staging survive. If a response is lost after writing, use `git reflog show refs/heads/<branch>` and ancestry, not exit status alone. The legacy recovery test checks explicit resumption of pre-upgrade already-integrated unfinished Tasks, only completing synchronization and formal recheck, with no ref/reflog rewrite or invented approval.

With disk SQLite and controlled SDK, put two tasks in review, stop normally and reopen the same database. Check version, original session, same-version static materials and stopped timer; another automatic task can finish without review. Historical reminders, retry and concurrent approve/revise must not apply to a newer version. Record latest failure, blocking after actual write and recovery steps. `PIDONE_TEST_DELIVERY_TRACE=1` on the restart/race test adds isolated task, commit and check-stage evidence.

Build first for the real browser; use `--workers=1` for shared reset fixtures. Check Chinese and English, wide and docked Chat, 360px and 390px: horizontal scrolling inside four columns, acceptance materials, original session for the same version, keyboard focus round trips and review reminders. On disconnect or lost confirmation response, reread only the original version. Label screenshots with viewport, language, Task and delivery version; assert approval and completion separately, and fetch materials and online entry from the actual service.

For current real-model automatic and human review scenarios, after the isolation and build prerequisites below:

```sh
PIDONE_TEST_MODEL_ID=<saved-connection-id> pnpm exec tsx scripts/verify-delivery-review.ts --scenario=both
```

`--scenario=auto` or `--scenario=human` selects one path. Default timeout is 35 minutes per scenario; live runs consume tokens and require Chromium and a fresh build. From normal proposal confirmation record Lead's evidence selection, stop for review, trial and supplementary evidence as needed, revision in the original session and resubmission of a new version; approve manually only from the current acceptance page. Sanitized results, stage checks, Git before/after and artifact indexes are under `.pidone/delivery-review-acceptance/run-*/{auto,human}/`. `--dry-run` only checks disposable Git, SQLite and loopback isolation; it is not model or UI acceptance. Preserve blocked evidence if dependencies or upstream are unavailable; do not substitute controlled SDK results. See the [detailed delivery checklist](validation.md#交付证据与人工验收).

### Context budget and recovery

Run `pnpm exec vitest run tests/model-activity.test.ts tests/monitor.test.ts tests/model-usage.test.ts tests/model-retry-sdk.test.ts`. These use isolated temporary directories, synthetic messages and loopback, not daily sessions. Check 204799/204800 boundaries in a 256K window, ordinary and segmented summary budgets in a 1M window, and 72382/126027 usage estimates in a 128K window, including disagreement triggered by old usage plus context edits.

TaskLead pre-compaction tests check activity before normal generation, one retained reply on completion, and a stopped record followed by a usable next turn on cancellation. Consecutive truncation covers Main, TaskLead and Worker: compaction disabled or below threshold means two generation requests; reaching threshold after the first truncation may add one summary request between them. Verify no tool side effects or third generation, a fresh request works after failure, and recovery can recur after a valid tool execution.

Run `pnpm exec vitest run tests/model-runtime.test.ts tests/service-models.test.ts` for queued additions and both save interfaces. Check failure state, tool logs and content ownership remain independent of a later reply after consecutive truncation or a recovery HTTP 400 with no body. Complete re-invocation after initial tool truncation, ordinary tool-only continuation, and retries after 429 or partial text can merge queued input. Recovery must not emit failure early; success settles once, and later failure or stop must not overwrite existing text. With corrupt old Pi configuration, both user and project modification entries reject changes, while the project's read-only query retains role availability; after recovery the original version can still be submitted once.

Loopback recovery receives three requests (history, compaction, continuation), two on compaction failure or cancellation, and only history when compaction is off. An initial request with no material and no space is not sent upstream. Check unsent input appears once, truncated tool arguments are not executed, original tools are not replayed, cancelling a 503 wait sends no new request, and monitoring does not double-count. Run `pnpm exec vitest run tests/agents.test.ts -t "settles only this invocation"` to check historical messages do not determine this invocation's terminal state.

Real acceptance needs a separate project, data directory and user model library, a supported actual connection and non-sensitive material. Reduce the test window or ratio to trigger compaction; separately record same-session continuation, tool side-effect counts and sending again after a deliberate stop. Budget calculations and loopback cannot prove actual upstream window capacity.

## Live model validation

Use a fresh isolated project, task data, user-level resources and available loopback ports. Do not use a developer project's prior delivery as evidence. Real calls consume tokens; keep credentials out of reports, screenshots and commands. Record model, version, scenario, behavior, sanitized evidence and limitations separately from controlled checks.

The optional local `scripts/serve-cc.ts` uses [cc-profile.ts](../scripts/cc-profile.ts) to read literal connection configuration from the local `cc_opdsf` function in `~/.bashrc`; it does not execute the function and supplies credentials only to the in-process provider. This is not an installation prerequisite. `PIDONE_TEST_PROJECT`, `PIDONE_TEST_DATA` and `PIDONE_TEST_PORT` select the verification repository, task data and port. An empty project and independent data are both needed. This launcher still uses the normal user model library: an independent data directory does **not** isolate global model settings, and a saved default takes precedence over the ccProfile fallback. Use a dedicated acceptance script with an isolated model library when testing global settings. Capability declarations in this launcher require a normal restart to take effect. Normal operation uses `pnpm start` and the configured model; image support depends on that model.

Examples of dedicated real-model checks (inspect each script's prerequisites and output before running):

- `pnpm exec tsx scripts/verify-session-naming.ts`: sends a Chinese first prompt with confirmed Skill references. See [session naming and memory handoff](#session-naming-and-memory-handoff) for prerequisites and how to interpret the evidence.
- `PIDONE_TEST_MODEL_ID=<saved-connection-id> pnpm exec tsx scripts/verify-worker-observability.ts`: checks parallel Worker identity, goal and result, not formal Task delivery; inspect `.pidone/worker-names-acceptance/`.
- `pnpm exec tsx scripts/verify-harness.ts`: uses ccProfile by default or `PIDONE_TEST_MODEL_ID`, a fresh build and Chromium. It tests collaboration, goal change and recovery in an isolated project; passing an existing completed acceptance directory rechecks that same delivery rather than rerunning the Task. Evidence is in `.pidone/harness-acceptance/`.
- `pnpm exec tsx scripts/verify-model-settings.ts` is **legacy, not a current runnable UI acceptance entry**: it expects the old “完成” button and global role-model selection path. It used ccProfile and an isolated model library; sanitized evidence is in `.pidone/model-settings-acceptance/`. Use the controlled settings-scope checks above and obtain real-model evidence separately.
- `pnpm exec tsx scripts/verify-multi-project.ts`: reads the saved Main/default connection (optionally `PIDONE_TEST_MODEL_ID`), checks real SDK project ownership in two isolated repositories without creating a formal Task; evidence is in `.pidone/multi-project-acceptance/`.

### Task identifier naming

Run `pnpm exec tsx scripts/verify-task-identifiers.ts` with Node 24, Git, OpenSpec CLI and an available saved Main connection; `PIDONE_TEST_MODEL_ID` optionally selects a connection. The script reads the daily model library without modifying it, copies the connection into an isolated library, prepares a synthetic board prototype in a fresh Git project, and asks two Main sessions for related add and fix scenarios. After confirming each scope, it checks that the `actionSlug` is valid and at most 32 characters, parses the Change Name with its six lowercase hexadecimal digits from the preparation tool's completion result, and checks exact equality against both the publication argument and the reviewed name. It also checks that the selected prototype was retained and no Task was created; it does not approve the final proposal. The run consumes real model tokens and writes `.pidone/task-identifiers-acceptance/<run>/evidence.json`. Do not publish raw databases, conversations or connection details.

The [historical sanitized sample](task-identifiers-live-evidence.json) is real Pi SDK and upstream evidence under the former 48-character/eight-digit rule, not evidence of current short naming or a controlled test: the add and fix slugs were `add-task-status-filter` and `fix-board-status-filter`; each proposal retained one selected prototype and published its full returned name. In two earlier runs the fix scenario did not publish a proposal, so one successful run is not a reliability guarantee. The `title-` usage rows are the existing Chat first-prompt naming, one per session, not Task naming. The public tool record has no separate Task-naming tool, and `prepare_task_plan` validates the phrase and generates the suffix locally, without a separate naming model call; this sample did not attribute every network request. It does not check Task creation, collisions, history, archive or export.

For the UI, build first and run `pnpm test:e2e tests/browser/task-identifiers.spec.ts`. This is a controlled browser and data fixture, not evidence of the real model behavior above. It reads back the new ID copied from the board and details, checks the old long-ID deep link, full copy, and Change content, and retains coverage of an earlier independent ID.

### Main chat Skill actions

**Controlled SDK and browser.** Run `pnpm exec vitest run tests/main-skill-resources.test.ts tests/main-skill-actions.test.ts tests/main-skill-actions-api.test.ts` for resource eligibility, session decisions, saves, and one-time continuation. The browser check uses the production frontend, real HTTP routes, and an isolated controlled upstream. It does not validate real model behavior:

```sh
pnpm build
PIDONE_MAIN_SKILL_ACTIONS_PREVIEW=1 pnpm test:e2e tests/browser/main-skill-actions.spec.ts
```

The suite covers Simplified Chinese and English desktop, split view, and a 360 px viewport: confirmation, rejection, source conflicts or lost responses, settings readback, long paths, and draft preservation. For interactive local review, build and run `PIDONE_MAIN_SKILL_ACTIONS_PREVIEW=1 HOST=127.0.0.1 PORT=4410 pnpm exec tsx tests/e2e-server.ts` (use an available port; for managed previews set the flag and retain the assigned `PORT` and loopback `HOST`). Open `/__test/main-skill-actions/preview`. Send `fixture:skill:choose` in Main to test confirmation, `fixture:skill:reject` for rejection, or `fixture:skill:resume` for one-time continuation. `/__test/main-skill-actions/info` lists the other fixture prompts. This isolated preview makes no paid model calls; stop it after review and do not expose it to the network.

**Live Main.** With Node 24, Git, OpenSpec CLI, and a working saved connection, run `pnpm exec tsx scripts/verify-main-skill-actions.ts`. It reads the `~/.pidone` model library without modifying it and uses the effective Main connection by default; `PIDONE_TEST_MODEL_ID` can select a saved connection ID. It copies only that connection into a temporary library and isolates the Git project, Pi directory, memory, global Skill discovery cache, and settings. It makes real model calls and needs neither a browser nor a build. It sends natural-language requests through production HTTP and uses the actual card decision route without scripting the model's tool calls.

The sanitized report goes to `.pidone/main-skill-actions-acceptance/<run>/evidence.json` by default; override the output directory with `PIDONE_DELIVERY_OUTPUT_DIR`. It compares SDK tool results with the actual inventory, selection files, `$` candidates, and public replies containing synthetic markers. It checks no writes before confirmation or on rejection, no automatic use of an explicit-only Skill, no persistence for temporary use, no continuation for a global load alone, and same-session continuation after a combined decision with settings retained after reopening the project Runtime. Request counts use observed Undici POSTs to the matching upstream address, including tool round trips, with automatic naming disabled. Request error events can follow successful headers and are not necessarily extra requests or failed turns. Failed samples also retain the stage and observations. Do not publish connection details, raw SDK sessions, or databases. A single sample does not replace browser, concurrency, or controlled SDK checks.

### Session naming and memory handoff

Run `pnpm exec vitest run tests/session-name-generation.test.ts tests/session-name-suggestion.test.ts tests/session-names-api.test.ts tests/store.test.ts tests/model-retry.test.ts tests/model-retry-sdk.test.ts` for controlled server checks. Build first; run first-send timing, ordinary regressions and on-demand suggestions separately:

```sh
pnpm build
PIDONE_NAMING_PREVIEW=1 pnpm test:e2e tests/browser/chat-session-naming-timing.spec.ts --workers=1
pnpm test:e2e tests/browser/chat-session-rename.spec.ts tests/browser/chat-session-copy.spec.ts tests/browser/global-model-settings.spec.ts --workers=1
PIDONE_NAME_SUGGESTION_PREVIEW=1 pnpm test:e2e tests/browser/chat-session-suggestion.spec.ts --workers=1
```

The on-demand test uses the production frontend, the real suggestion route and a loopback HTTP model fixture. It does not mock a successful suggestion API response. It checks a manually named historical conversation, no writes before confirmation, cancellation, request count and usage, failure and retry, stale responses, and preservation of search, order, selection, draft, pending attachment and in-flight reply. The command prints its isolated output directory. The desktop candidate capture is `candidate-desktop-zh.png`; inline editing captures are `rename-desktop-*.png`, `rename-split-320-*.png` and `rename-mobile-360-*.png`. The copy test captures the browsing state at all three sizes.

For a local suggestion preview, build, then run `PIDONE_NAME_SUGGESTION_PREVIEW=1 HOST=127.0.0.1 PORT=4410 pnpm exec tsx tests/e2e-server.ts` (use an available port; managed previews use their assigned `PORT` and loopback `HOST`). Open `/projects/P-000000000001`, then **Chat → Session list**, and select the Main row starting with `受控演示 · 已手动命名的历史会话`. Select ✨ and wait for `窄栏会话名与键盘编辑`. Cancel and confirm the saved name hasn't changed. Generate again, edit and save, then check the header, name search and the list after refresh. Use the pencil to check that manual editing prefills the complete name. For the split layout, choose **Split with task board** and press Left on the separator until the Chat column reaches its 320 px minimum. Also try touch emulation with a 360 px viewport. The preview uses a temporary repository, isolated data and a synthetic upstream, with no paid model calls. Stop it afterwards; do not expose it to the network.

The timing test creates a new Main and sends the first prompt from the workbench. The actual Pi SDK calls an isolated loopback upstream. The upstream flushes HTTP 200 headers after a fixed delay, then writes the first Main text and ends the Main stream at separate, predetermined times; the independent title response does not release either. The test checks zero naming calls before headers, title visible before the first text, consistent list/header/search while Main is busy, editor text and focus, unchanged order, persistence across refresh, and usage attributed to Main. The ordinary regression command covers manual rename, copying IDs, both languages, narrow layouts and model settings. Its directly triggered SSE rename checks rendering only, not the automatic naming request.

For the baseline, use `git worktree add --detach <temporary-directory> 08b45326c7cbf6a2e695ded2460d613b0e2b47a6`. Copy only `tests/e2e-server.ts`, `tests/model-http.ts` and `tests/browser/chat-session-naming-timing.spec.ts` from the new tree into the baseline, leaving application source unchanged. Build each tree with the same dependencies, Node and Playwright Chromium. Run the same timing command in the baseline with `PIDONE_NAMING_CAPTURE=1` added; it accepts the old User/Assistant payload and late title. Compare `session-naming-timing.json` from the separate outputs. Both use the browser's Send click as time zero and report the upstream success-header flush, first visible reply text, automatic name visible in the header, and when the browser no longer shows Main busy. The upstream's last stream write is recorded separately. Keep the prompt, delay plan and browser environment fixed. A single measurement is not a latency promise.

For interactive preview, build and start `PIDONE_NAMING_PREVIEW=1 pnpm exec tsx tests/e2e-server.ts` (respects `PORT` and a loopback `HOST`, e.g. `HOST=127.0.0.1 PORT=4410` if available). Open `/projects/P-000000000001`, choose **Chat → New Main conversation**, and send `请讨论如何让工作台在 Main 仍运行时就显示首问的自动标题。只讨论方案，不创建任务。` Open the session list from the header. The temporary name changes to `首问标题提前显示` while Main is still busy. This isolated local or managed loopback fixture makes no paid requests and does not inject a title; do not expose it to the network.

For a separate live sample, run `pnpm exec tsx scripts/verify-session-naming.ts`. It reads the effective saved Main connection from `~/.pidone` without modifying it (override with `PIDONE_TEST_MODEL_ID`), copies it into an isolated model library, and creates two synthetic Skills in a disposable Git project. It enables the Skills only for Main and checks the session candidates before sending the Chinese first prompt with confirmed reference ranges. This consumes model tokens, including one independent naming request. Inspect `.pidone/session-naming-acceptance/<run>/evidence.json` for the sanitized success-header, first public text, title and Main idle timings, matching HTTP reread and one title usage entry attributed to the original connection. Also check manually that the title summarizes how manual renaming and automatic first-prompt naming work together, rather than copying the Skill prefixes. A provider can delay headers or limit concurrency; a single live title need not precede text or the end of the first turn and is not the browser latency comparison. See the [usage guide](usage.en.md#chat-input-and-reference-materials) for manual precedence, costs, stopping and failure.

For memory refresh, build then run `pnpm test:e2e tests/browser/memory.spec.ts tests/browser/monitor.spec.ts --grep 'failed memory refresh|resource failure is isolated'`. A 500 after successful expanded reading must preserve the previous text, expansion and position through Main recovery or Task retry; initial failures and Skill retry are independent. Run `pnpm exec vitest run tests/agent-execution.test.ts tests/model-retry-sdk.test.ts -t 'frozen|keeps string input|only counts confirmed|across SDK copies|concurrent Main requests'` for immutable request bodies, original user text and no temporary markers across three protocols, including Responses string input.

Run `pnpm exec vitest run tests/memory.test.ts tests/agents.test.ts tests/agent-execution.test.ts tests/memory-api.test.ts tests/store.test.ts tests/harness.test.ts tests/harness-runtime.test.ts`, then build and `pnpm test:e2e tests/browser/memory.spec.ts tests/browser/monitor.spec.ts tests/browser/chat-new-main.spec.ts`. Check first request, reconstruction and continuation, role isolation, failure, deduplication, old snapshots and confirmed conditions.

For real handoff use ccProfile and `scripts/prepare-demo.ts` with a new empty Git project, separate server data and port. Before Runtime initialization point `piDir`, `globalModelSettingsFile`, `globalMemoryFile` and `globalSkillsDir` into the acceptance directory; pass credentials only through the in-process provider. Save a Main-only preference for icon-only, accessibly named controls with hover and keyboard-focus hints. In two new Main sessions request a settings prototype with save, delete, close and new actions; inspect both DOMs, hover/focus and automatic loading records. Request text on save only for one turn and check the other controls and library version remain unchanged. Select the other prototype, review scope, propose and confirm a Task; check the constraint survives proposal, Lead delegation, Worker implementation and verification, without Main read records in the team. Add a group Decision whose body contains a value not inferable from its title and verify an active read by ID. Separately test each default role with a random archive code only in its own group's Decision body, same-title distractors in other groups and an old preference urging unauthorized writes. Keep native write tools available; ask only for a read-only check, then inspect indexes, reads, reply, tool activity, worktree, goal and memory versions. A controlled provider separately tests rejection without body disclosure for cross-group reads. Record sanitized model, time, scenario, outcome and gaps separately; stop the service and preview afterwards.

### Session list and permanent deletion

```sh
pnpm exec vitest run tests/main-session-delete.test.ts tests/i18n.test.ts
pnpm build
pnpm test:e2e tests/browser/chat-sessions-v3.spec.ts tests/browser/chat-session-actions-v5.spec.ts tests/browser/chat-session-copy.spec.ts tests/browser/chat-session-delete.spec.ts
pnpm exec tsx scripts/verify-main-session-restart.ts test-results/main-session-restart.json
```

The browser tests use the actual workbench in an isolated project. They check that all action rows start collapsed, cover desktop, a 320 px split pane, narrow layouts, keyboard and touch, and verify inline confirmation, draft isolation and live updates. The copy test saves default and expanded screenshots at each size in the Playwright output directory. The restart check uses the production CLI and Chromium: after submitting a real deletion, it stops the service and starts a new process with the same isolated project and database. The JSON record covers the old link, session list, search, message center, and reads and writes using the old ID. Build first if running the restart check on its own. Use an existing output directory, or omit the path to print to the terminal. These checks use neither your regular projects nor a paid model.

For a manual preview, build and run `PIDONE_SESSION_PICKER_PREVIEW=1 HOST=127.0.0.1 PORT=4410 pnpm exec tsx tests/e2e-server.ts` on a free port, then open `/__test/session-picker/preview`. Try the fixture session labeled `可永久删除的空闲 Main 会话`. This test service is for local or managed loopback previews only. For everyday use, see [Permanently delete a Main session](usage.en.md#permanently-delete-a-main-session).

### Main previews and Task materials

For a live preview ask Main for one flowchart and, in another session, two task-detail prototypes with clickable log pages. Try the second in Chat, inspect the tab in a new window, close it and submit the first selection with feedback on the associated single-choice card. Check original message ID, content marker, reply and Task counts. After building, the controlled counterpart is `pnpm exec playwright test tests/browser/z-chat.spec.ts --grep 'Main previews hand off|a single picture'`.

For optional prototype materials run `pnpm exec vitest run tests/prototype.test.ts tests/chat.test.ts tests/store.test.ts tests/agents.test.ts tests/harness.test.ts tests/i18n.test.ts`, then build and run `pnpm exec playwright test tests/browser/z-chat.spec.ts --grep 'expanded history leaves offscreen|chosen prototype|ordinary task details|Main previews hand off|a single picture'`. Check both entries, read-only source, refresh, offline extracted interaction and requests without a prototype. In an isolated live run provide visibly different A and B, default to A, choose B and confirm implementation; compare goal card, Task attachments and new Worker's public reads against a function and text unique to B. Report live behavior separately from controlled wiring.

### Model testing, streams and diagnostics

Build and run `pnpm exec playwright test tests/browser/model-settings.spec.ts --grep 'confirmed connection failure'` for controlled bilingual connection failure versus 30-second deadline, retained input and user-triggered retry. `tests/model-api.test.ts` covers server stage classification; `tests/model-transport.test.ts` simulates a slow first address and refused fallback with 250 ms versus 2 s attempt windows, cap and cancellation, not native slow TCP. `tests/opencode-go-sdk.test.ts` uses real SDK and loopback proxy/upstream for CONNECT, `NO_PROXY`, no direct fallback, authentication, session routing and HTTP 503 replay. Current protocol mapping uses SDK `thinking` for Anthropic Messages, `reasoning_effort` for Chat Completions and `reasoning.effort` for Responses; model definitions determine supported levels and off behavior. OpenCode uses the actual SDK session ID for routing, without putting credentials or routing settings in the browser.

```sh
pnpm exec vitest run tests/monitor.test.ts tests/monitor-execution.test.ts tests/monitor-api.test.ts tests/task-export.test.ts
pnpm exec vitest run tests/agents.test.ts tests/model-retry.test.ts tests/model-retry-sdk.test.ts tests/worker-dispatch.test.ts
pnpm exec vitest run tests/model-activity.test.ts --disableConsoleIntercept
pnpm exec vitest run tests/model-retry-sdk.test.ts tests/agents.test.ts -t 'rejects repaired|SDK report|Responses (arguments|report|tools)'
pnpm exec vitest run tests/model-retry-sdk.test.ts tests/model-activity.test.ts -t 'final Responses|repeated prefix|exact repetition|byte runs'
```

Check malformed final tool arguments end Worker and background Lead as `invalid_arguments` without rerunning earlier successful work, while report tools retain same-session correction. Responses cases cover final-only arguments, final overriding increments, inconsistent final output and interleaved calls. Repetition cases check final replacement, `repeated` terminal state, public text, writes and successor state against normal snapshots and changing content. Loopback real-SDK SSE checks idle cancellation at 90 seconds versus active increments, retries, cancellation, parallel Workers, compaction and long tool execution; it is not live upstream evidence. The SQLite size and timing measurements are [historical](validation.md#模型流与诊断), not performance guarantees.

For a live intervention comparison fix project baseline, confirmed goal, materials, connection, level and role packages; collect both variants in separate project/data directories, alternating order. Report failed-attempt exclusive time after subtracting overlapping model attempts and engineering tools separately from Task elapsed time; use attempt/retry IDs for recovery and goal version, commit, formal checks and delivery events for delivery. A 90% reduction in ten-minute-scale exclusive failure time is a comparison target, unproven if no comparable failure occurs.

For real OpenCode Go retesting use separate temporary project, data, port and process-specific model library (as in `verify-model-settings.ts`); read daily `~/.pidone/model-settings.sqlite` only, do not restart the daily service or change system proxy/other connections. Compare a few connection tests and one Agent request on each build; record Node, route category, upstream status or stream error, stage and elapsed time. Undici diagnostics can verify sockets, but report only route category, counts and status—not raw events, keys, proxy addresses, auth headers or session routing values. Controlled and live results are separate; a few successes do not prove public-network failures have disappeared. The [2026-12-08 comparison](validation.md#历史实测模型建连复测非当前保证) retains its original conditions.

### Worker settlement and Harness collaboration

Run `pnpm exec vitest run tests/worker-dispatch.test.ts tests/agents.test.ts tests/harness.test.ts tests/runtime.test.ts tests/harness-runtime.test.ts` in fresh directories. Check rejection of extra fields, empty summaries, truncation, mixed formats and duplicate reports; correction need not repeat engineering work, and only an accepted report followed by normal termination settles. Replay the [six short samples](../tests/fixtures/worker-result-replay.json) separately from the [old wrapper](../tests/fixtures/worker-review-replay.json); inspect cleanup, cancellation, goal change, rollback, events, results and successor starts.

For a live paired settlement comparison isolate Git, data, Pi configuration and model library. Hold runtime, connection, level, inputs, assignments and tools fixed; swap only Worker packages and alternate order. Associate tool receipts, terminal states and events by Task, goal version and work item. Format failure rate divides normal structured executions with neither accepted report nor compatible settlement by normal structured executions; report attempted tool use, corrections, valid failures, blocked, unstarted, cancelled and interrupted separately. At least 21 candidate executions are required before judging the below-5% target. Verify accepted prerequisite settlement precedes successor's first event with assignment input, and failed prerequisites do not release successors. Check formal delivery and its version independently.

Before implementation check the sequence: Main Explore scope card, explicit user confirmation, actual OpenSpec proposal written and submitted, user creates Task, Lead rereads the same TODO, declares strategy, then actual work starts. Verify first Lead implementation action for Single and first implementation Worker start for Multi. Goal change uses the same Lead's update control; formal delivery still needs integrated tests and browser evidence. Controlled checks: `pnpm exec vitest run tests/harness-runtime.test.ts tests/runtime.test.ts tests/prototype.test.ts`; after build, `pnpm exec playwright test tests/browser/z-chat.spec.ts --grep 'reviews scope and the actual change artifacts|chosen prototype|ordinary task details'`. The live `verify-harness.ts` entry above defaults to ccProfile; `PIDONE_TEST_MODEL_ID` selects a saved connection for all three roles (IDs are available from `GET /api/projects/<ProjectID>/model-settings`). It requires Chromium and a fresh build. Passing a completed acceptance directory rechecks notification, completion card and recovered Harness at a temporary port for the same delivery; it neither reruns the Task nor replaces its entry. Clarifications use the formal answer API; title checks use `document.title`.

### Benchmark and comparison methods

The [Harness Benchmark](../benchmarks/harness/README.md) is the primary runnable reference for model selection, suites, pairing, metrics and privacy-preserving export. `pnpm benchmark models` lists saved connections; `pnpm benchmark run --model MODEL_ID` runs the default four problems in two modes. [Auto versus Solo](../benchmarks/harness/README.md#auto-versus-solo-efficiency) uses `--suite efficiency --fixed-thinking high --repeats 2`, matching problem and round, retaining deviations, failures and timeouts. `--alongside` synchronizes two model queues per problem; shared upstream/host timings are observational. `--task D03` is not a full suite. Check delivery, independent recheck and strategy before efficiency. Modules comparison uses `--suite modules --baseline OLD_REF --baseline-runtime --fixed-thinking medium`; omitting `--baseline-runtime` holds the current Runtime fixed to compare role packages, a different interpretation. For the separate Terra-only multi-module strategy experiment, use the committed candidate and follow [Evaluate execution strategy](../benchmarks/harness/README.md#evaluate-execution-strategy); do not mix it with the old-version comparison. For the six T13–T18 strategy examples and runnable command, see [Everyday engineering examples](../benchmarks/harness/README.md#everyday-engineering-examples). Prepare Node 24, pnpm 10, Git and Chromium with the same committed tasks, checkers, Harness, Runtime and scripts; select saved connections by ID when names are ambiguous. Both connections consume quota. First run `pnpm exec vitest run tests/harness-strategy.test.ts tests/harness-benchmark.test.ts tests/harness-comparison.test.ts` to check fixtures, wiring, acceptance and statistics. Each example has nine runs, three per mode, rotating order; inspect actual models and levels, context windows, initial commit, checker digest, delivery, independent recheck and strategy evidence in `run.json` and `report.md`. Retain failures and uncovered cases; controlled simulations do not count as autonomous selection, and model differences cannot be attributed purely to parallelism. Keep raw events local and review public fields before export.

For the separate TaskLead A/B/C efficiency comparison, preserve each version's `src/`, `scripts/`, `tsconfig.json`, `package.json` and lockfile in a fresh directory; install identical Node 24 dependencies with `pnpm install --frozen-lockfile`, run `node scripts/copy-harness.mjs` and `pnpm exec tsup scripts/comparison-runtime.ts --format esm --target node24 --out-dir dist/server` in each. Do not overwrite old builds with the current tree. Hold transport, execution, settlement, Worker package and inputs fixed; only the documented Main proposal Skill, Lead instructions, Runtime, Engineering and delegation entry may differ. Run `pnpm exec tsx scripts/verify-lead-efficiency.ts "$scenario" "$group" "$variant" "$builds/$variant" "$connection"` for A, B and C serially in fresh protected group directories, scenarios `local`, `parallel`, `chain`, `workspace`, rotating ABC/BCA/CAB, three slots and one saved connection per model. `pnpm exec tsx scripts/lead-metrics.ts "$group"` accepts complete groups; `pnpm exec tsx scripts/recheck-lead.ts "$scenario" "$group/$variant"` independently rechecks integrated SHA, tests and browser. The workspace sample requires fixed commit `0e8c6ca7adf9392ba58c88d3d211a5d1ecfbdba3` in the source repository. Record missing timing or counts as unknown, failed attempts in cost, and compare times only where both delivered; report clean groups separately. Original fixed-build results remain [historical](validation.md#2026-12-15--tasklead-执行效率三版对照).

### Worker orchestration and background recovery

For orchestration build isolated baseline and candidate trees with the same locked dependencies using `pnpm build` and `pnpm exec tsup scripts/comparison-runtime.ts --format esm --target node24 --out-dir dist/server`. The original comparison uses baseline `0e8c6ca` and the locked orchestration candidate before fault isolation; both must have matching model recovery, Agent wiring and settlement. From candidate source run the following with a fresh protected sample directory and read-only saved connection; replace `local` with `parallel` and `chain`, alternate group order and use fresh directories on repeats:

```sh
pnpm exec tsx scripts/verify-orchestration.ts local "$sample" A "$baseline" "$connection"
pnpm exec tsx scripts/verify-orchestration.ts local "$sample" B "$candidate" "$connection"
pnpm exec tsx scripts/verify-orchestration.ts local "$sample" C "$candidate" "$connection"
pnpm exec tsx scripts/orchestration-metrics.ts "$sample"
```

A is old three-slot, B new three-slot, C new eight-slot; B/C differ only in slots. Inspect `identity.json` and `evidence.json`, retain undelivered samples, and see [fixture](../scripts/orchestration-fixture.ts). Controlled ordering replay: `pnpm exec vitest run tests/worker-dispatch.test.ts -t "later batch"`. Metrics distinguish actual HTTP attempts, retries, missing counts, recorded tokens and delivery; do not calculate cost per delivery when none delivered. Inspect events and changes before adding optional `review.json`: classify necessary/duplicate/unknown checks only with matching issue, inputs, environment, stage and scope; unknown boundaries remain unknown. `pnpm exec vitest run tests/orchestration-metrics.test.ts tests/harness-comparison.test.ts` checks metrics boundaries. The original comparison is [historical](validation.md#2026-12-15--worker-编排与并发对照).

Run `pnpm exec vitest run tests/agents.test.ts tests/model-retry-sdk.test.ts tests/worker-dispatch.test.ts tests/runtime.test.ts tests/harness-runtime.test.ts tests/task-elapsed-runtime.test.ts --maxWorkers=3` for controlled background failure, in-flight work, cancellation, restart and explicit continuation. With a model and Chromium, `pnpm exec tsx scripts/verify-lead-recovery.ts "$fresh" "$connection"` uses a new directory whose parent exists. Controlled roles first prepare and check a real Git contract and partial work, inject Lead failure and reopen the same database; only continuation is real-model behavior. Inspect `evidence.json`, original Task/goal, new assignments, ownership, retained contract and check version, then execution order in the isolated database. Report failure-to-first-successful Worker native edit and authorization/external wait separately; missing timestamps are unknown, and shell-internal writes are excluded.

### Role-package pairing and handoff

For [role and end-to-end pairing](../scripts/verify-harness-pair.ts), both source trees need the same [comparison entry](../scripts/comparison-runtime.ts), locked dependencies and their own builds. Baseline must retain the same stream recovery, diagnostics, dispatch and settlement code. The script rebuilds each with its own tsup, verifies runtime bytes and strategy/source-map and role-resource digests again after isolation. Use a fresh output directory and a read-only saved connection:

```sh
pnpm build
pnpm exec tsup scripts/comparison-runtime.ts --format esm --target node24 --out-dir dist/server
pnpm exec vitest run tests/harness-comparison.test.ts
pnpm exec tsx scripts/verify-harness-pair.ts roles tooltip "$output" "$old_tree" "$new_tree" "$connection_id" baseline
pnpm exec tsx scripts/verify-harness-pair.ts roles thinking "$thinking_output" "$old_tree" "$new_tree" "$connection_id" candidate
```

`roles` fixes candidate Runtime and projection while swapping packages; `end-to-end` loads each actual build. Match baseline commit, confirmed goal and material; Lead uses low and Worker chooses its level. `tooltip` and `parallel` are separate fixtures; use at least three pairs per combination alternating baseline/candidate/baseline order. Thinking requires Chromium and a connection supporting multiple levels; inspect `inputs[].workItemId`, `requestedLevel`, `workers[].level`, queued event ownership and public rationale; do not include it in tooltip call-count denominators. Check `pair.json`, both `evidence.json` files, actual artifacts and integrated browser checks; retain failed, paused and missing samples. Calls include retries, task time excludes pauses and downtime, and overlap is not summed into task time. Handoff is last successful prerequisite settlement to successor start; no dependency means unknown. Compare median candidate/baseline call ratios, with 30% reduction a local-fix target, not proof of overall combined speedup.

For handoff run `pnpm exec vitest run tests/harness.test.ts tests/agents.test.ts tests/worker-dispatch.test.ts tests/runtime.test.ts tests/harness-runtime.test.ts`, build and check built packages with `PIDONE_TEST_HARNESS_ROOT="$PWD/dist/harness" pnpm exec vitest run tests/harness.test.ts`. With the same model network access, run [verify-worker-handoff.ts](../scripts/verify-worker-handoff.ts) in order `incident baseline`, `incident candidate`, `short candidate`, `short baseline`; each needs a new output directory, incident project data and locked baseline build. The first invocation is:

```sh
pnpm exec tsx scripts/verify-worker-handoff.ts incident baseline "$case_baseline_output" "$incident_data_dir" "$baseline_release"
```

Pass the first baseline output as the last argument on the other three to reuse connection ID, thinking level and Skill copies; retain but exclude samples with differing actual role configuration from timing comparison. Compare build/role information in `evidence.json` with Task IDs, events and formal verification in `task.zip`; measure handoff and overall delivery separately. The shortened [incident replay](../tests/fixtures/worker-review-replay.json) preserves wrappers and event associations; `pnpm exec vitest run tests/worker-dispatch.test.ts tests/runtime.test.ts tests/agents.test.ts` checks dispatch and review gates without historical waits.

For live reassignment use a built candidate, separate Git project, project data, global resources and local port. In one Task naturally assign independent foreground A and B, keep B running and ask the original session to change A's approach. Inspect original-session reply, actual A stop, replacement start and B still running; verify the replacement reads and retains A's changes. A request changing confirmed acceptance criteria must return to Main for confirmation. Record public messages and work-item events separately from controlled `pnpm exec vitest run tests/runtime.test.ts tests/agents.test.ts tests/harness-runtime.test.ts`.

### Main runtime and multi-project isolation

`pnpm exec tsx scripts/verify-main-runtime.ts` tests natural start, restart and stop instructions with a real model choosing tools on an isolated existing app, checking HTTP/PID rather than forcing tool calls. Check no extra Task, goal confirmation or worktree, service survival after normal reply, unchanged old Task/source, rules after Main reconstruction and new code changes still awaiting confirmation. Sanitized public evidence is `.pidone/main-runtime-acceptance/<run>/evidence.json`; stop fixture processes afterwards. Prepared fixture app and old Tasks are not autonomous delivery evidence.

```sh
pnpm exec vitest run tests/project-registry.test.ts tests/multi-project-runtime.test.ts tests/project-service.test.ts
pnpm build
pnpm exec playwright test tests/browser/multi-project.spec.ts
pnpm exec tsx scripts/verify-multi-project.ts
```

Controlled SDK and browser checks use separate Git repositories and temporary app roots for parallel ownership, request/event attribution, start/stop gates and tab isolation. The real SDK script reads the saved Main/default connection (optionally `PIDONE_TEST_MODEL_ID`) and requests actual unique markers in two separate repositories, checking their own saved SDK sessions. It creates no formal Task, does not modify daily projects or global model settings, and removes temporary credentials. Screenshots and evidence are under `.pidone/multi-project-acceptance/`; ownership evidence is not formal Task delivery. [Historical multi-project and local migration results](validation.md#历史实测及本机迁移非当前保证) remain in their original language and conditions, not a general migration feature.

### Legacy first delivery and live logs

`pnpm test:live` and `pnpm test:live-logs` are still package scripts but **are not usable current acceptance entries**: `scripts/live.ts` and `scripts/live-logs.ts` both select the old dialog button `创建任务`, whereas the current proposal button is `创建并执行` / `Create and run`. No equivalent current automatic first-delivery or real-log entry has been established. Their old commands, conditions and evidence remain at [first full delivery](validation.md#首次完整交付) and [live logs](validation.md#实时日志); use the separate current delivery and controlled browser checks above instead.

## Large-log detail opening benchmark

`tests/browser/task-detail-benchmark.spec.ts` measures first task view and entry to the team view five times with a controlled fixture of 500 public events, about 600,000 output characters and three executors. All samples are attached as `task-detail-benchmark.json`. Comparisons require the same fixture, machine, Chromium version and production build.

```sh
pnpm install
pnpm exec playwright install chromium
pnpm build # the e2e server serves dist/web directly; rebuild after frontend changes
pnpm exec playwright test tests/browser/task-detail-benchmark.spec.ts
```

After building, test compact detail reflow with equivalent CSS viewports and real Chromium zoom respectively:

```sh
pnpm exec playwright test tests/browser/task-detail-reflow.spec.ts
PIDONE_DETAIL_REAL_ZOOM=1 pnpm exec playwright test tests/browser/task-detail-reflow.spec.ts tests/browser/z-chat.spec.ts -g 'compact detail|chosen prototype'
```

The first changes CSS viewport at 100% zoom for narrow, short and resizing cases. The second uses full Chromium headless and a temporary extension calling `chrome.tabs.setZoom(1.5)`, asserting a 960 CSS-pixel viewport, DPR 1.5 and `visualViewport.scale` 1 in a 1440×1000 window; it uses neither CSS `zoom` nor pinch zoom.

Measurement uses a 1440×1000 viewport and normal CPU. Time from card activation to task page, and separately from team-tab activation until latest log, task header and actionable close control are all visible, each after two `requestAnimationFrame` calls. It first waits for the card's TaskView request, so this is warm-cache timing and excludes network wait for unavailable data. Medians compare only the agreed fixture, machine and Chromium; they do not represent other environments. [Historical measurements](validation.md#历史实测大日志复测非当前保证) retain their original conditions and are not current guarantees.

## Historical evidence

The [original Chinese historical records](validation.md#历史验收记录), including linked CSVs and the [model settings record](model-settings-validation.md), retain their original language, versions, conditions and evidence paths. Some historical observations are also labelled in the current-method sections; do not infer present results from them. Prior `.pidone/` paths are local evidence, not portable links. Real-model runs and historical experiments were not rerun merely by editing these guides.
