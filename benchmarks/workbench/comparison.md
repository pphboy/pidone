# Workbench production-build comparison

Paired same-host comparison of the [original pre-change `58609ce` measurements](README.md) and the final implementation measured on 2026-12-20, before the delivery checkpoint. The candidate reports correctly identify the parent as `58609ce` and `srcDirty: true`: the product changes were in the worktree. Production JS was `index-BknVgzYH.js` (CSS unchanged, `index-DFJ9Pl1J.css`). Baseline and candidate use Node 24.20.0, pnpm 10.29.2, Playwright 1.65.0, headless Chromium 158.0.8127.18, Ryzen 9 9900X / Linux 6.18.5, 1440×1000 and zh-CN, with three fresh contexts per rate and HTTP cache disabled. A detached clean-source baseline rerun also passed all four scenarios; the tables retain the original measurements captured before product changes. See the [Chinese](../../docs/validation.md) and [English](../../docs/validation.en.md) guides for the isolated commands and fixture.

## Timing

Values are baseline → candidate. Busy time is the median CDP renderer `TaskDuration` in ms, including the 600 ms tail and network settle. Long tasks are the total count across three rounds / longest in ms; no cold cross-document CDP delta is reported.

| Phase | 1× busy | 1× long count / max | 4× busy | 4× long count / max |
| --- | ---: | ---: | ---: | ---: |
| Cold standalone Chat | n/a | 3 / 64 → 0 / 0 | n/a | 12 / 241 → 9 / 171 |
| Task tab, search and switch | 315.1 → 216.4 | 0 / 0 → 0 / 0 | 1190.0 → 854.6 | 9 / 152 → 9 / 83 |
| Quiet control | 21.7 → 16.8 | 0 / 0 → 0 / 0 | 59.3 → 61.3 | 0 / 0 → 0 / 0 |
| Equal text, 1 fragment | 45.7 → 28.7 | 0 / 0 → 0 / 0 | 138.4 → 92.2 | 0 / 0 → 0 / 0 |
| Equal text, 90 fragments burst | 850.0 → 30.4 | 0 / 0 → 0 / 0 | 3467.2 → 130.4 | 2 / 101 → 0 / 0 |
| 90 fragments, 30 Hz target | 1015.6 → 50.2 | 0 / 0 → 0 / 0 | 3374.3 → 116.0 | 1 / 52 → 0 / 0 |
| 41 task events, burst, without added Worker activity | 93.8 → 35.0 | 0 / 0 → 0 / 0 | 716.8 → 90.4 | 0 / 0 → 0 / 0 |
| 41 task events, burst, with 6 added Worker updates | 156.0 → 45.4 | 0 / 0 → 0 / 0 | 814.1 → 91.0 | 0 / 0 → 0 / 0 |
| 41 task events, 251 ms target, without added Worker activity | 191.2 → 33.9 | 0 / 0 → 0 / 0 | 673.8 → 92.1 | 0 / 0 → 0 / 0 |
| 41 task events, 251 ms target, with 6 added Worker updates | 248.6 → 34.8 | 0 / 0 → 0 / 0 | 929.3 → 95.0 | 0 / 0 → 0 / 0 |
| Typing during 30 Hz | 1178.6 → 181.8 | 0 / 0 → 0 / 0 | 4581.5 → 542.1 | 1 / 50 → 0 / 0 |
| Typing only | 180.4 → 106.0 | 0 / 0 → 0 / 0 | 546.9 → 299.9 | 0 / 0 → 0 / 0 |
| Keyboard session switch during 30 Hz | 1363.6 → 275.1 | 0 / 0 → 0 / 0 | 4497.4 → 814.7 | 13 / 198 → 6 / 96 |
| Open split and Team | 148.2 → 166.6 | 0 / 0 → 0 / 0 | 613.6 → 624.8 | 6 / 125 → 6 / 111 |
| Visible paced tool ends | 463.9 → 240.2 | 0 / 0 → 0 / 0 | 2265.6 → 1566.2 | 0 / 0 → 0 / 0 |

- **Input to paint opportunity during 30 Hz (median/max):** 1× 11.8/33.3 → 20.4/33.0 ms; 4× 112.1/209.1 → 19.0/33.9 ms. Ordinary-CPU median input latency did not improve in this sample; the large background-work reduction is not a claim about every keystroke. **Keyboard switch to visible history (median/max):** 1× 27.5/29.9 → 10.4/24.6 ms; 4× 93.9/106.0 → 35.0/36.0 ms. These are paint opportunities, not physical display timestamps.
- No ≥50 ms long tasks in the candidate's 1× timing rounds. The 4× long tasks remain in cold mount, session tab/search, real switching and opening split/Team; they are not long tasks in the unrelated background phases. The paced visible 251 ms target was not attained under slowdown: actual delivery spans were 1,431/1,478/1,440 ms, versus 2,052/2,171/2,112 ms before. At 1× the candidate delivered in 280/284/278 ms. All 41 change events and six Worker updates were received. The separate warm Team test with 500 events measured 66.0/59.8/60.0/60.5/60.9 ms, median **60.5 ms** (limit ≤100 ms).

## Network

Per round: request starts / completed body bytes, no headers. A canceled request counts as a start. Ranges are observed variation across rounds. Zero is written as 0 / 0. Each text, quiet, input or keyboard-switch phase had zero detail and snapshot reads at both rates on both versions.

| Phase | 1× detail before → after | 4× detail before → after | Snapshots before → after (both rates) |
| --- | --- | --- | --- |
| Cold standalone Chat | 11 / 1,949,178 → 0 / 0 | 6 / 1,938,458 → 0 / 0 | 2 / 292,452 → 2 / 292,576 |
| 100 Task rows + cross-category search and top-bar switch | 101 / 4,067,732 → 0 / 0 | 101 / 4,067,732 → 0 / 0 | 0 / 0 → 0 / 0 |
| Hidden task burst without Worker notifications | 7 / 1,927,738 → 0 / 0 | 7 / 13,494,166 → 0 / 0 | 0 / 0 → 0 / 0 |
| Hidden task burst with Worker notifications | 7 / 1,927,738 → 0 / 0 | 7 / 9,638,690–11,566,428 → 0 / 0 | 0 / 0 → 0 / 0 |
| Hidden paced task events, either Worker setting | 7 / 13,494,166 → 0 / 0 | 7 / 13,494,166 → 0 / 0 | 0 / 0 → 0 / 0 |
| First visible split and Team | 1 / 1,927,738 → 7 / 3,866,329 | 1 / 1,927,738 → 7 / 3,866,329 | 0 / 0 → 0 / 0 |
| Visible paced tool ends | 7 / 13,494,166 → 2 / 3,855,514 | 7 / 13,494,166 → 4 / 7,711,028 | 0 / 0 → 0 / 0 |

The first visible phase includes reads no longer paid during hidden startup: six cards load when shown; this scenario also opens the large task detail after that task's initial card read completes, producing a sequential refresh. It is not an overlapping duplicate. The fixed, held-request overlap browser regression checks that the card and explicit detail share one in-flight read, then make only one necessary tail read; public output is already visible before tool end, and final checklist, check, member and reconnect facts are asserted. The paced 4× rounds are separate from that bounded-overlap test; the first implementation sent 7/6/7 reads under this slowdown. The final implementation formats only the card's displayed output line, reuses row time formatting and shares matching log entries by sequence rather than comparing offset windows. The read window and workload did not change.

## What the evidence proves

- **Structural diagnostic, outside timing:** the 90-fragment probe changed 11,160 row-date operations, 40,320 list-filter inputs, 4,050 history-filter inputs, 45,000 log splits and 90 same-value storage writes to zero. Typing-only still writes five changed draft values while unrelated list/history/log sentinels are zero. The candidate's visible initial log control splits one output line, so the probe still detects real work.
- **Real Store → native EventSource, separate from listener replay:** hidden reconnect details 6 / 1,938,458 → 0 / 0; snapshots 2 / 146,226 → 1 / 146,288 (before had an incomplete snapshot). Visible tools detail 7 / 12,973,112 → 2 / 3,626,463, no snapshot. The cold/identity and overlap Playwright tests also force real transport loss and validate reconciliation. The controlled production fixture uses no upstream model or private user data. Synthetic composition exercises browser IME handling, not a real OS IME. Neither source supports attribution of the user's screenshot or a cross-machine CPU threshold.
- **Raw candidate attachments:** [1× timing](candidate-1x.json), [4× timing](candidate-4x.json), [structural probes](candidate-probes.json), [native SSE](candidate-real-sse.json). These copies match the JSON attachments under `test-results/7a9969ad-be7c-4427-9daf-1ca5ae5e1f8c/1/results/` byte-for-byte. Keep them separate from the managed candidate and integrated browser evidence for the actual delivered version.
