# Workbench update baseline · `58609ce`

These are measurements of the unmodified product tree at `58609ced4b0162fdd5d7720a3e2e38d225e85eb1`, which includes the session-deletion focus fix. Only the isolated fixture and browser diagnostics were added. This is a synthetic local production-frontend build, not a replay of user content or CPU telemetry, not an upstream model test, and not a candidate acceptance result.

## Reproduce

Use the same fixture/spec on the baseline and candidate checkouts. Install matching dependencies, use the same machine and versions, and do not run unrelated benchmarks concurrently. The recorded run used Node 24.20.0, pnpm 10.29.2, Playwright 1.65.0, headless Chromium 158.0.8127.18, Linux 6.18.5 / x64, Ryzen 9 9900X, 1440×1000, zh-CN.

```sh
pnpm install --frozen-lockfile
pnpm typecheck
pnpm build
# Baseline only; before implementation, this should exit 0.
git diff HEAD --exit-code -- src
PIDONE_WORKBENCH_BENCH=1 PIDONE_WORKBENCH_BENCH_BASELINE=1 \
  pnpm test:e2e tests/browser/workbench-updates-benchmark.spec.ts --workers=1
```

Omit `PIDONE_WORKBENCH_BENCH_BASELINE` for the candidate to exercise the deterministic request, work-count and same-value storage checks. The benchmark is opt-in; it uses the regular workspace and production frontend assets via the loopback-only controlled server. It does not load a user's data or send model prompts. For the baseline, the web assets were `index-BpYvVv8a.js` (SHA-256 `2e2bd6525f1759621a3dfd08eab45e6dc87d01e97e67c9b41adfd12467405cf2`) and `index-DFJ9Pl1J.css` (`1c676af4a4e1940a2005e1d6bd8387ae48e68af03563f488b5b9b0648823c2f5`).

## Samples and boundaries

- Each of three rounds per CPU setting starts with a fresh context/local query cache and disabled HTTP cache. The seed restores standalone Chat, never forces the sidebar open: the test checks the desktop default and counts 124 Main rows and 15 rendered persisted messages. It browses 100 Task rows, searches both categories, and checks the selected real TaskLead avatar against the seeded execution. The task API must expose 500 public log records. Only six task cards are normally mounted by the baseline (one active, five completed); the extra Task rows allow avatar-only reads to be distinguished from card reads.
- Replay dispatches synthetic messages into the installed listeners on a connected native `EventSource`. Unpaced means separate event-loop tasks with no deliberate wait; paced means browser timers targeting the specified schedule. The 1/90 text cases carry the same 2,597 characters. The 41-task-event cases contain seven tool lifecycles and six Worker output records and vary only the six *extra* Worker activity notifications. A slow renderer can miss the desired pace; use each `deliveryMs` as the actual replay span. The visible-board test starts from a new document to clear any browser-only replay state.
- `rendererBusyMs` is the delta of Chromium CDP `TaskDuration` (renderer main-thread scheduled task time). Each phase includes other renderer work and, after the action, a 600 ms drain plus waiting for monitored HTTP quiescence. The quiet control shows some idle-period work; results do not subtract it. The cold-navigation phase does not report a CDP delta across renderer documents. Long-task entries are page `longtask` observations (≥50 ms) with relative start and duration; cold long tasks are separate from steady-state results. There were no ordinary steady replay long tasks in the timing rounds; the probe round is diagnostic, not part of the timing distribution.
- Keys are trusted Playwright keyboard events: event timestamp to a frame after the edited contents can be observed. Switch time uses keyboard activation of a session row and the target history becoming visible plus a frame opportunity. Neither is a physical-display timestamp. Input samples and switch observations are retained individually.
- Detail and snapshot groups count browser GET starts including canceled requests. Completed response-body bytes use Playwright `Request.sizes().responseBodySize` (no headers); incomplete/canceled bodies are not counted as completed bytes and any unavailable size is flagged. The raw rows contain classifications, relative timing and statuses, not URL parameters, completed response bodies or user content. Cold detail read count can change if SSE-open refetch races initial reads; six cards do not imply six requests.
- Structural probes run **outside** timing. They count inputs seen by session/history array filtering, session-row full date formatting, and splits of synthetic task output. These are diagnostic sentinels, not generic React render counts. If implementation changes move work outside a probe, check the positive control and add candidate coverage as needed; keep the same timing mode. `storage.same` counts actual attempts to set identical strings for the project workbench key; changed values are separate and may be legitimate drafts/selection.
- Native SSE has its own file. It uses production Store → SSE → app listeners for an intermediate foreground segment, completion without duplication, real socket loss/recovery with hidden board, and visible task outputs. It is not modeled as source coverage for every concentrated replay or a latency guarantee. Fixed in-flight detail overlap, broader lifecycle/IME/scroll/regression coverage, and the existing ≤100 ms warm team first-open check are separate follow-up acceptance work.

## Recorded results

| Phase | 1× median renderer busy | 4× median renderer busy |
| --- | ---: | ---: |
| Quiet control | 21.7 ms | 59.3 ms |
| 1 text fragment | 45.7 ms | 138.4 ms |
| 90 text fragments, burst | 850.0 ms | 3467.2 ms |
| 90 text fragments, 30 Hz target | 1015.6 ms | 3374.3 ms |
| 41 task events, burst (without / with Worker notifications) | 93.8 / 156.0 ms | 716.8 / 814.1 ms |
| 41 task events, 251 ms target (without / with Worker notifications) | 191.2 / 248.6 ms | 673.8 / 929.3 ms |
| Visible detail, tool ends paced | 463.9 ms | 2265.6 ms |

At 1× the steady timing rounds had no ≥50 ms replay long tasks, but the 90-fragment burst occupied about 850 ms of renderer time through short tasks, and each fragment attempted the same storage write. In the 90-fragment probe, 11,160 dates, 4,050 history filter inputs and 45,000 log body splits were counted. At 4× the 90-fragment burst had long tasks of 101 ms and 51 ms in separate rounds. Slow mixed and switching rounds missed replay cadence and the latter had additional long tasks (up to 198 ms), retained in the JSON. Cold navigation had long tasks at both settings, separately from the steady criterion. Press-to-paint median / max during sustained replay: 11.8 / 33.3 ms at 1×; 112.1 / 209.1 ms at 4×. Warm keyboard switch medians were 27.5 ms and 93.9 ms respectively. These are local observations, not cross-machine limits.

At 1×, cold standalone Chat started 11 detail GETs (1,949,178 completed body bytes) and two snapshots (292,452 bytes). At 4× the timing race produced six details and the same two snapshots. Browsing/searching Task sessions added 101 detail starts per round in both settings (4,067,732 bytes). A hidden workbench accepted seven detail starts per task burst at 1×, six canceled when unpaced, so counting only finished responses would hide the amplification. Visible paced bursts started seven completed detail GETs per round (13,494,166 bytes), no snapshot. The separate real reconnect started six details and two snapshots while in standalone Chat.

Raw published reports (same contents as the Playwright JSON attachments):

- [Ordinary CPU: three rounds](58609ce-1x.json) — `test-results/ba48e886-2fba-4657-8efd-4a2609339664/1/results/workbench-updates-benchmar-c3d26-ction-measurement-at-1x-CPU/attachments/workbench-updates-1x-json-4de57d5062ef9899a1aaba66f309fa9de6867a03.json`
- [4× CPU: three rounds](58609ce-4x.json) — `test-results/6ad1c1d6-114d-49ac-bc5d-ccee0698c8fc/1/results/workbench-updates-benchmar-98ded-ction-measurement-at-4x-CPU/attachments/workbench-updates-4x-json-5592621b31fb02f4e81d50f31e6a72ca2d1b5585.json`
- [Structural probes: one round](58609ce-probes.json) — `test-results/6ad1c1d6-114d-49ac-bc5d-ccee0698c8fc/1/results/workbench-updates-benchmar-30efc-obes-outside-timing-rounds-/attachments/workbench-updates-probes-json-658227491205b4564a3c82baa353335c7f98fb44.json`
- [Native SSE and reconnection: one scenario](58609ce-real-sse.json) — `test-results/6ad1c1d6-114d-49ac-bc5d-ccee0698c8fc/1/results/workbench-updates-benchmar-29d69-at-before-showing-the-board/attachments/workbench-updates-real-sse-json-973b59a28c9b4b143d0a47537d410e4e6541b8bd.json`

The full command recorded the 4×, structural and real SSE cases successfully. Its 1× case rejected a six-completion assumption because SSE-open refetched five cards; after replacing that assertion with the six mounted cards and task-classification checks, repeat with `--grep 'at 1x'` recorded three successful rounds without changing the load, probes, or measurements. Earlier development attempts are not represented as samples. `pnpm typecheck`, `pnpm build`, and `git diff --check` passed. The isolated servers stopped after their runs.
