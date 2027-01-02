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

### Run details fixture

After `pnpm build`, run `PIDONE_RUN_DETAILS_PREVIEW=1 HOST=127.0.0.1 PORT=4410 pnpm exec tsx tests/e2e-server.ts` for a disposable synthetic project. Open `/projects/P-000000000001`, select the run-details fixture task, then Team: the waveform opens task usage and either member opens its execution. Stop the server afterwards. No model is called. For reproducible screenshots and measurements, set an absolute `PIDONE_RUN_DETAILS_EVIDENCE` directory when running `pnpm exec playwright test tests/browser/worker-execution-detail.spec.ts`; it saves the completed desktop and narrow persisted-member cases there.

### Whole-row selection fixture

After building, run `PIDONE_SOFT_ROW_SELECTION_PREVIEW=1 HOST=127.0.0.1 PORT=4410 pnpm exec tsx tests/e2e-server.ts` (choose a free port; managed previews use their assigned loopback `HOST` and `PORT`). Open `/`, select the **整行选中 · 受控样例** task and open **Team**. Under **Execution log**, open the long record beginning with `pnpm exec vitest`. Use **Next log** to read the short **已核对当前记录** entry and then the error, and return to the list. Compare the current and neighboring hovered rows on desktop, and check that you can return one level at a time on a narrow screen.

Close details and open Chat. In the session list, select **整行选中 · Main**, or open **整行选中 · 受控样例** under **Task sessions**. Send `fixture:question:single` or `fixture:question:multi` from the regular composer to generate the matching question card. In either chat you can select, change, and add a note without submitting an answer. This fixture uses isolated data and a controlled SDK, not a real model. Stop the service afterward; do not expose it to the network.

### Workbench interaction checks

Use Node 24, pnpm 10, Git 2.43+ and matching Playwright Chromium. Build the actual workbench in a separate checkout and use an isolated browser and temporary HOME with separate XDG directories. If the browser is already installed, `PLAYWRIGHT_BROWSERS_PATH` can point to its absolute location. Each `test:e2e` command below assigns its own loopback port and output directory. The service uses disposable Git projects, synthetic data and controlled SDK and HTTP fixtures. Do not connect daily projects, keys, MCP servers or paid models. Stop any manual preview service when finished.

```sh
pnpm typecheck
pnpm exec vitest run tests/i18n.test.ts
pnpm build
pnpm test:e2e tests/browser/task-identifiers.spec.ts tests/browser/chat-session-copy.spec.ts tests/browser/task-detail-context.spec.ts tests/browser/trash.spec.ts --workers=1
pnpm test:e2e tests/browser/interaction-toast.spec.ts tests/browser/first-run-skills.spec.ts tests/browser/global-model-settings.spec.ts tests/browser/model-settings.spec.ts tests/browser/agent-resources.spec.ts tests/browser/tasklead-thinking.spec.ts tests/browser/mcp-settings.spec.ts tests/browser/mcp-role-team.spec.ts tests/browser/task-execution-team.spec.ts --workers=1
pnpm test:e2e tests/browser/chat-new-main.spec.ts tests/browser/workbench.spec.ts tests/browser/delivery-review.spec.ts tests/browser/message-center.spec.ts tests/browser/project-home-flow.spec.ts tests/browser/project-switcher.spec.ts tests/browser/model-usage.spec.ts tests/browser/memory.spec.ts --workers=1
git diff --check
```

Run affected Vitest suites as well. While the OpenSpec change is active, use the bundled CLI: `pnpm exec openspec validate <change-name> --strict` (replace the placeholder with the actual name).

- Follow the [user guide paths](usage.en.md#workbench-feedback-and-id-copying) and read back the actual clipboard to compare with the full ID. Waiting, rejection and switching objects must not show false copy success. Ordinary settings success is evident from confirmed values. The actual import count, where to restore a task, and which team group was applied are announced once. Refusals, first-read failures, partial cleanup and lost receipts stay with the affected area; checking rereads without resubmitting. Distinguish actual browser actions from controlled faults: replacing a receipt after a real deletion is not a real disk fault. A DOM live region is not evidence of a screen-reader test.
- Capture baseline, candidate and integrated versions with the same project sample, language, window and layout. Build each independently and record the commit or patch, browser version and commands. Use long names in both languages, desktop, 360 and 390px, an actual split view, keyboard and mouse, and touch emulation. Compare control geometry, overlap, focus and scroll before, during and after feedback. Check layered Escape, composition keys, and that unrelated drafts and attachments survive. Save screenshots and measurements from the isolated output. Synthetic composition events do not replace testing an OS input method.

After building, run the targeted layout, shared feedback, Team filter copy and native zoom checks separately:

```sh
pnpm test:e2e tests/browser/interaction-layout.spec.ts tests/browser/interaction-toast.spec.ts --workers=1
pnpm test:e2e tests/browser/task-team.spec.ts --workers=1 --grep '42 executions stay compact'
PIDONE_DETAIL_REAL_ZOOM=125 pnpm test:e2e tests/browser/interaction-layout.spec.ts --workers=1 --grep 'at browser zoom'
PIDONE_DETAIL_REAL_ZOOM=150 pnpm test:e2e tests/browser/interaction-layout.spec.ts --workers=1 --grep 'at browser zoom'
PIDONE_DETAIL_REAL_ZOOM=1 pnpm test:e2e tests/browser/task-detail-reflow.spec.ts --grep 'compact detail keeps its filtered log' --workers=1
```

### Unified hover hints

See [Hover and keyboard hints](usage.en.md#hover-and-keyboard-hints) for current behavior and the [workbench hover-hint audit](workbench-native-hints/README.md) for the migration and each disposition. The [earlier action hint audit](workbench-action-hints-audit.md) is historical. Run the source guard, then build and run browser checks with a separate output directory per version. The AST guard checks explicit or statically traceable title writes and reviewed Markdown entry points. It does not prove arbitrary prop spreads, rendered content or isolated prototypes have no titles. In the browser, inspect the hit-tested node and its ancestors for native hint sources (including inline SVG `<title>`), and positively verify the styled hint, accessible semantics and original operation. Keep tab titles, accessible iframe names, isolated prototypes and browser system controls outside this migration.

```sh
pnpm exec vitest run tests/hover-intent.test.ts tests/native-hints-source.test.ts tests/i18n.test.ts
pnpm build
pnpm test:e2e tests/browser/native-hints.spec.ts tests/browser/native-hints-task-readers.spec.ts tests/browser/native-hints-settings.spec.ts --workers=1
```

The audit above lists focused reruns for models, MCP, tasks, projects and sessions. For reader hints, also run the [seeded prototype walkthrough](#materials-and-prototype-reader) separately from suites that clean up shared reader fixtures. `native-hints.spec.ts` saves Chat reference, long project path and nested avatar screenshots plus `hint-measurement.json` under the isolated runner's `results/native-hints-*`. Interpret screenshots alongside actual pointer hit and timing assertions: the controlled clock verifies the 449/450 ms boundary, while browser computed styles verify 160 ms. The checks below also sample computed styles, rectangles, focus and scroll:

```sh
SOFT_HOVER_EVIDENCE_DIR=/tmp/pidone-hover-candidate pnpm test:e2e tests/browser/soft-hover-evidence.spec.ts --workers=1
pnpm test:e2e tests/browser/soft-hover-actions.spec.ts tests/browser/soft-hover-settings.spec.ts tests/browser/message-center.spec.ts tests/browser/settings-layout.spec.ts --workers=1
pnpm test:e2e tests/browser/soft-hover-surfaces.spec.ts tests/browser/soft-hover-ordinary.spec.ts tests/browser/soft-hover-handoff.spec.ts tests/browser/chat-session-actions-v5.spec.ts tests/browser/task-details-reader.spec.ts tests/browser/task-team.spec.ts --workers=1
PIDONE_MAIN_SKILL_ACTIONS_PREVIEW=1 pnpm test:e2e tests/browser/main-skill-actions.spec.ts --workers=1
```

`soft-hover-handoff` also checks that clicking Messages and moving within the same button does not restart the dwell, and that hiding or removing a tool clears its positioned hint. For manual checks, start the default isolated `pnpm exec tsx tests/e2e-server.ts` service and use `/` for Global settings. For seeded Main Chat, start a separate instance with `PIDONE_CHAT_SCROLL_PREVIEW=1` and open `/__test/chat-scroll/preview` (that mode redirects `/` to the project). Start at the project switcher: move between the folder, project name and arrow to see one full-path hint; click or activate by keyboard, then close the dashboard to verify focus returns without a new hint. In Main Chat, compare styles and timing with Split and New Main: brief passes show nothing, 450 ms on the same target starts the 160 ms fade, switching targets restarts the dwell, and Tab shows hints immediately. Check nested identities and row actions, dynamic text, attachments and editor references, Markdown with and without titles, exact values, reader tools, search clearing, team filters and Skill approval. Repeat on desktop, actual split, 360/390px, both languages, touch, and reduced motion. Check one unclipped hint without changes to hit targets, unread state or scroll; information completion is not a duplicate action hint. `soft-hover-settings` attaches frame-by-frame timing and narrow dialog geometry as JSON; `soft-hover-actions` saves representative screenshots in its test output directory. Verify candidate and integrated builds in a real browser; automated samples alone are not acceptance.

The [Chromium zoom fixture](../tests/browser/task-detail-zoom.fixture.ts) uses a 1440px browser window and checks native zoom via `tabs.getZoom`, DPR (1.25 or 1.5), CSS viewport width (1152 or 960px), and `visualViewport.scale` (1). At 125%, it opens a real split view and sets Chat to 320 CSS px. At 150%, the viewport is below the split breakpoint, so it tests standalone Chat. The existing detail log command still uses `1` to mean 150%. CSS `zoom` and reducing the CSS viewport are not substitutes for this check.

**Isolated manual walkthrough:** After building, in a separate shell set `HOME`, `TMPDIR`, `XDG_CONFIG_HOME`, `XDG_DATA_HOME`, `XDG_CACHE_HOME`, `XDG_STATE_HOME` and `PI_CODING_AGENT_DIR` to fresh temporary directories, keeping the `TMPDIR` path short. Use a fresh browser profile. Do not copy everyday configuration or credentials or connect to a real upstream. With the port available, run:

```sh
HOST=127.0.0.1 PORT=4179 PIDONE_TASK_EXECUTION_TEAM_PREVIEW=1 pnpm exec tsx tests/e2e-server.ts
```

Open `http://127.0.0.1:4179/__test/task-execution-team/preview`. In **执行方案试用 · Task execution presets → Team**, find **Historical execution** records, switch the execution filter, and copy a filter option's full ID. Compare the clipboard with the ID in the details. Close the details to return to the original card and check focus. In Chat, switch between standalone and split views, open a task and return, and check drafts, attachments and reading position. Then try Models, Skills and MCP in global settings, Agent in project settings, and move a synthetic task to Trash, copy its ID and restore it. Use the controlled regression checks above for failures or partial success; do not touch real resources. Start each version with the same fixture seed and record the same steps and viewport. The server exposes privileged test routes: bind only to loopback, then stop the service before removing the temporary directories.

### Materials and prototype reader

Check types, translations, prototypes and access validation, then build and run the task and proposal reader tests and the relevant Chat and execution-preset cases. These tests do not replace a browser walkthrough.

```sh
pnpm typecheck
pnpm exec vitest run tests/i18n.test.ts tests/prototype.test.ts tests/app.test.ts tests/preview-window.test.ts
pnpm build
pnpm test:e2e tests/browser/task-details-reader.spec.ts tests/browser/task-detail-reflow.spec.ts tests/browser/change-reader-chapters.spec.ts tests/browser/prototype-reader-layout.spec.ts --workers=1
pnpm test:e2e tests/browser/z-chat.spec.ts --workers=1 --grep 'proposal reading|docked Chat fills|directory preview|Main previews|HTML preview dialog|historical single-file|English 390px preview|single picture|the chosen prototype|no prototype requests|expanded history|attachment-only messages'
pnpm test:e2e tests/browser/execution-presets.spec.ts --workers=1
pnpm test:e2e tests/browser/delivery-board.spec.ts --workers=1 --grep 'compact proposal footer|review policy is keyboard-selectable|replacement proposal resets selection'
PIDONE_PROTOTYPE_READER_PREVIEW=1 pnpm test:e2e tests/browser/prototype-reader-walkthrough.spec.ts --workers=1
```

The last command looks up the sample IDs through the isolated preview route, opens the task, proposal and new Main message card, and saves screenshots in the Playwright output directory. Set `PIDONE_DELIVERY_OUTPUT_DIR` to a separate absolute directory for each build (managed checks supply it) to also export the four `proposal-{pending,history}-{tasks,preview}-after.png` screenshots, `proposal-after-measurements.json`, `proposal-{pending,history}-external-paths.json`, `proposal-external-failures.json` and screenshots of the external and unavailable previews. For the manual walkthrough, use a temporary project, separate data and controlled replies. Do not use everyday sessions or credentials, external models or paid services. The service exposes privileged test endpoints: bind only to `127.0.0.1` and never expose it externally. After building, start it in the managed environment on a free port (replace 4179 if busy and leave `PIDONE_E2E_PORT` unset so it does not override `PORT`):

```sh
HOST=127.0.0.1 PORT=4179 PIDONE_PROTOTYPE_READER_PREVIEW=1 pnpm exec tsx tests/e2e-server.ts
```

Open `/` to go directly to the seeded Chat with the pending and past proposals, or open `/__test/prototype-reader/task` to go straight to the current sample task details. `GET /__test/prototype-reader/preview` returns the current sample IDs: use `/projects/P-000000000001?task=<task.id>` for the same task details and `/projects/P-000000000001?chat=<session.id>` to reopen the sample Chat. Send `fixture:visual-preview` in a new isolated Main to display the prototype message card.

**Task details comparison.** With each build, use the same fixture to capture the overview and side-by-side reading in Simplified Chinese at 1440 × 900, and single-column reading in English at 390 × 844. For both reading shots, open the first prototype, `任务资料原型` v1, in ordinary preview mode without enlargement or scrolling. This check exports `task-details-{overview,wide,narrow}.png` and `task-details-scenes.json` to the output directory:

```sh
HOST=127.0.0.1 pnpm test:e2e tests/browser/task-detail-context.spec.ts tests/browser/task-details-reader.spec.ts tests/browser/task-detail-reflow.spec.ts tests/browser/task-elapsed-layout.spec.ts --workers=1
HOST=127.0.0.1 PIDONE_PROTOTYPE_READER_PREVIEW=1 PIDONE_DRAWER_CAPTURE_VERSION="$(git rev-parse HEAD)" \
  PIDONE_DELIVERY_OUTPUT_DIR=/absolute/path/to/evidence \
  pnpm test:e2e tests/browser/prototype-reader-walkthrough.spec.ts --grep 'seeded task|task detail same-scene comparison' --workers=1
```

Check the title, copy action, tags, elapsed time and segmented tabs. Switching ordinary tabs must not move the header or the top of the body. Verify that the progress reflects the read-only checklist. Open the prototype or Change to check independent scrolling, the white selected row and collapse on reactivation. Resize to check tools beside the tabs, on a separate row and with a back button in single-column reading. Check that changing tabs, enlarging and restoring preserve reading position. Test Simplified Chinese and English on desktop and at 360 and 390 CSS px, using touch emulation for the narrow viewports.

1. **Six existing Chat and task new-window paths:** Select **↗** directly from the Chat prototype card, the task prototype preview and task read-only source. Then enlarge each and select **↗** in the dialog header. The source action should say **Run prototype in new window**. In a real browser window or tab, verify the current source, version and option. Verify that a valid short view identifier restores the declared location; without one, the prototype starts at its entry point. Check that only the runtime canvas is present, `window.opener` is `null`, there are no source, option or workbench tools, no inputs or drafts are copied, and each window operates independently. Opening a window does not change the original mode or close its dialog. Invalid, expired, missing or mismatched references report failure without showing substitute content.
2. **Eight proposal new-window paths:** From the sample Chat, open both a pending and a past proposal via **View proposal**. Selecting a prototype row previews it in place; include a non-first option from a proposal with multiple prototypes. For each proposal state, select **↗** between **More** and **Enlarge** or **Restore** from ordinary preview, ordinary source, enlarged preview and enlarged source. Verify in a real new window that the project, conversation, selected option and version match the published proposal. The window contains only the full-viewport sandboxed canvas, with `window.opener` set to `null` and no workbench, source, file tree, toolbar or simulated window bar. Try with and without a valid short view declaration, and verify that refresh or switching references does not reuse a stale view. Interact separately in both windows, close the new window, and verify that the original dialog, enlargement, mode, source file, scroll position, scale, canvas input and choices are unchanged. In the temporary fixture only, remove a file, change the contents so the digest no longer matches, and test a mismatched source as separate cases. Record that the real new window reports each as unavailable without falling back to another option or version.
3. **State and recovery:** Use a controlled task fixture with a scrollable `style.css` and read partway down the file at 125%. Enlarge, open in a new window and restore, then verify the same file, scale and position. Use Esc through a menu or temporary directory, dialog and origin in order, with focus restored at each step. Exiting from inside the canvas must not skip a layer. Verify that enlargement and restoration keep live canvas input, that a Chat option change carries back to its card, and that Chat and question drafts, unsent attachments and message position are preserved. Switch among actual task materials inside the dialog. OpenSpec has no **↗** and retains read-only source, version, chapter navigation and reading position. Check independent 75%–150% scaling and 100% reset for all three reading modes, available manual refresh and failure recovery, and a real ZIP export that runs after extraction.
4. **Layout and unchanged flows:** Check both languages on desktop, standalone and actual side-by-side Chat, and long titles at 360/390 CSS px. The centered Chat dialog is at most 1040 × 720 CSS px. Measure the task toolbar, directory rows and chapter rows against the 38, 26 and 28 CSS px references, respectively, and check that icons and scale values are vertically centered. Controls must not overlap or cause page overflow, and the body text must not shrink. Check bilingual accessible names, hover and keyboard hints, visible focus and touch targets for the icons. Compare proposal screenshots and dimensions for the same scene before and after: when wide enough, the single header row is about 38 CSS px with vertically centered controls and more room for the body and canvas. At narrow widths, rows wrap according to the dialog width, trailing controls align, the full title is available and ↗ is still directly accessible. Check the past label on the card and in the reader, without a gray notice box or action footer. Open ⓘ with mouse, keyboard and touch; verify the snapshot version, reference-only status and actual verification type. Esc should close that explanation first and restore focus. Recheck the default task file, old snapshot scope, enlargement, team and human-review choices, the confirmation boundary, diagrams and ordinary attachments. Trying a prototype must not answer, send or create a task.

Run `pnpm build` separately for the candidate and the actual merged version. For each version, start a separate fixture using the command above, fetch fresh sample IDs, and walk through the isolated workbench in a real browser. Record versions, commands and actual results, representative implementation screenshots, key measurements, new-window and mismatch evidence, and validation limits such as emulated touch. A design prototype or simulated new window is not implementation evidence. Stop each service after its walkthrough.

<a id="main-outgoing-browser"></a>

### Main mixed attachments: controlled browser checks and preview

In separate candidate and integrated checkouts, use Node 24, the locked dependencies, system Git, OpenSpec and the matching Playwright Chromium:

```sh
pnpm build
pnpm test:e2e tests/browser/main-outgoing.spec.ts --workers=1
```

The [suite](../tests/browser/main-outgoing.spec.ts) sends one input through the actual workbench in English at 1440 px and Simplified Chinese at 360 px. Controlled Main uses the real `send_message` tool to publish one normal reply with body text and five ordered items: screenshot, generated report, project copy, recording and acceptance report. Both widths check long names, real download filenames and bytes, reopening the same temporary database after changes to the sources, refresh, original review v1, failures without downloads or substitution, and draft, scroll and focus after closing previews. No upstream is used. Screenshots go to the Playwright results directory. Set an absolute `PIDONE_DELIVERY_OUTPUT_DIR` to also export `desktop.png` and `narrow.png`; use `run_check.outputs` to register them separately for each managed candidate or integrated check.

Build before starting a manual preview on a free port, for example:

```sh
HOST=127.0.0.1 PORT=4179 PIDONE_MAIN_OUTGOING_PREVIEW=1 pnpm exec tsx tests/e2e-server.ts
```

For managed previews use `PIDONE_MAIN_OUTGOING_PREVIEW=1 pnpm exec tsx tests/e2e-server.ts` with the assigned loopback `HOST` and `PORT`, without `PIDONE_E2E_PORT`. Open `/` to enter **Cedar Trail · Main** directly; no model setup or input is needed. Click the leading thumbnail or icon to enlarge, read or play, then try the trailing download icon and **Original review v1** (the fixture also has v2). Use `.outgoing-materials > .outgoing-material` to locate rows in managed browser checks. Keep the fixture on loopback and stop it after review. This demonstrates controlled sending of synthetic material, not [live Main behavior](#main-outgoing-live).

<a id="native-mcp-validation"></a>

### Native MCP validation

From the repository root, use the versions in [`.node-version`](../.node-version) and [`package.json`](../package.json), with system Git and OpenSpec on `PATH` for the isolated Main project. Build once, then select a preview mode:

```sh
pnpm build
pnpm exec tsx scripts/preview-native-mcp.ts global
# Or, as a separate run with its own temporary data:
pnpm exec tsx scripts/preview-native-mcp.ts controlled-main
```

For a managed preview use one of the two entry commands after building. They use the supplied `PORT` (otherwise a free port) and require loopback `HOST=127.0.0.1` if set. Open the URL printed by the command. They use temporary PiDone and Pi directories, not your normal libraries. Keep previews on loopback; isolation of app data and Git does not sandbox native tools.

- **Global, no model or project:** defer onboarding, open **Global settings → MCP → Import JSON**, and paste the contents of the two generated files from the printed `examples` directory. The repository's [STDIO](../tests/fixtures/mcp-native/examples/stdio.json) and [Streamable HTTP](../tests/fixtures/mcp-native/examples/http.json) templates are rendered with real absolute paths and the live loopback address; do not test the literal placeholders or sample port. For each row, click **Test connection**, verify its target, then **Confirm and test**. Expect three tools: `fixture_read`, `fixture_write`, `fixture_echo`. The STDIO process starts only when confirmed and exits after listing. The preview starts the independent HTTP fixture before import; PiDone makes no MCP connection to it until confirmed and closes its MCP session after listing.
- **Controlled Main:** opens a temporary Git project with a scripted loopback model. Startup tests two local STDIO inventories (`native-fixture-team` and `capture-tools`) and grants specific tools to TaskLead and Worker only. It prepares one pending proposal, two paused task records, the `web-testing` Skill and the model-only `Preview alternate models` preset. `native-fixture-fail` and `native-fixture-slow` are saved but not tested or granted; the Main card uses another server. The preview does not contact an upstream model. Setup does not start task execution; the proposal's **Create and run** uses the scripted model.

**Controlled browser walkthrough:** keep the same project and browser context. The exact accessible names below use English (set **Global settings → Language** to **English** if needed).

1. **Settings → Global settings → MCP**. Select `native-fixture-team` in **MCP servers**; the **3 tools** list contains `fixture_read` without another test.
2. Select `native-fixture-fail` → **Test connection** → **Confirm and test**. The test dialog's alert starts with `Test failed: Could not complete the handshake`. Click **Done**. Select `native-fixture-slow` and confirm its test; when the dialog reports `Connecting and reading the tool list`, click **Cancel test** and assert `Test cancelled and the connection is closed.` Click **Done → Close settings**.
3. Open **Chat**. In `#chat-draft`, enter `Add and test the local Main MCP preview fixture, then let me review Main and Worker tool grants.` and press Enter. In the original card (`[data-mcp-action-id]` immediately after the user message), click **Confirm save and test**. Assert that the same card switches to `data-action="grant"` and its `[data-step="test"]` has `data-status="success"`. Open **Main** under **Roles in this request**, check **Select fixture_read for Main**, and click **Confirm selected tool grants**. Assert `[data-step="grant"][data-status="success"]` on the same card.
4. **New task.** In **Chat**, find the `Review task MCP scope` card (`.goal-question[data-proposal-id]`) → **View proposal → Adjust team for this task**. In **Search Skills, servers or tools**, enter `browser` (or `浏览器` in Chinese). Select **Worker: web-testing** and uncheck **Worker: select browser_take_screenshot**. The Skill and screenshot are the matching rows, and neither TaskLead selection changes. Check **Only selected** to hide the unchecked screenshot; turn it back off to see the row again. Back out with **Back to proposal, keep this selection** and reopen to confirm the draft. Return and click **Create and run** once. The new task has Worker’s Skill but not Worker’s screenshot grant, and retains TaskLead’s `page_snapshot` grant.
5. **First MCP grant and mixed changes.** Open the printed **Legacy task** URL (`Matrix · Legacy task`). In **Team → Members**, use **Switch execution preset** (`.task-details-sheet [data-task-execution-team="trigger"]`). The popover (`dialog.ep-task-picker`) reports that MCP has never been saved and the task has no access. With **Adjust team for this task**, search `browser` and check the two Worker boxes above. In **Apply only one group**, choose **MCP**, verify that **Changes to apply** shows the screenshot, not the Skill, and click **Apply only MCP to this task** (✓). Models and Skills still inherit project configuration; the Skill is an unapplied draft. Click **Apply to this task** to save the remaining group, then reopen to check both saved choices. Refresh the task to verify they persist.
6. **Configured task, preset and reverse order.** Open the printed **Configured task** URL (`Matrix · Configured task`); it already has both role models and one MCP tool (`capture-tools / page_snapshot` for TaskLead). In the same editor select the Worker screenshot. **Back to presets, keep this selection** → choose `Preview alternate models`, then **Undo switch and restore adjustments**. Verify the MCP draft is still selected. In the editor, **Save as execution preset** → enter a unique **Preset name** → **Save execution preset**; this neither applies either group nor stores MCP. Return to presets and pick `Preview alternate models` again. Choose **Models and Skills** under **Apply only one group** and click **Apply only Models and Skills to this task**. The screenshot remains an unapplied draft; now click **Apply only MCP to this task**. Reopen and verify TaskLead’s saved tool is unchanged, Worker has the screenshot and both roles show the alternate model.
7. **Project revocation in another tab.** After step 6, open the configured task editor in tab A, with no filter, and **Expand capture-tools**. Keep Worker’s screenshot selected, add **Worker: select page_snapshot** and **Worker: web-testing**, and choose the MCP group. In tab B on the same project, use **Settings → Agent → Select MCP for Worker**. Select the `capture-tools` name in **MCP servers**, uncheck **Select tool browser_take_screenshot** in **Server details**, then **Save role grants**. Back in A the live update may already show the screenshot as unavailable and disable Apply. If A still has the old view, applying MCP returns `409 MCP_SCOPE_UNAVAILABLE` without writing either group. To reliably exercise the stale-submit branch, open a fresh A with only `*/api/projects/*/events?*` blocked in browser DevTools before loading the editor (leave GET/POST and tab B untouched). After the failure, choose **Reload this task’s MCP**. Remove the unavailable screenshot (focus its checkbox and press Space); verify the Skill stays checked and is not submitted when you manually apply MCP. Restore the connection if blocked. Run this last or restart the preview before repeating: the project revoke also affects the other task and the proposal's reviewed scope.

Both modes use real local [MCP fixtures](../tests/fixtures/mcp-native/README.md) as the browser suite. Ctrl+C/SIGTERM closes PiDone, reaps the companion HTTP fixture and removes the generated examples, logs and project. Never use daily settings or production secrets to reproduce this setup.

```sh
pnpm exec tsx scripts/verify-native-mcp.ts --fixtures
pnpm exec vitest run tests/{mcp-library-api,mcp-test,mcp-transport,mcp-native-probe,mcp-session-policy,mcp-runtime-actors,task-export,i18n}.test.ts
pnpm test:e2e tests/browser/{mcp-settings,mcp-role-team,main-mcp-actions}.spec.ts --workers=1
```

Run the grouped commands in a shell with brace expansion (or list each path explicitly). The import check uses the production HTTP routes; it asserts no implicit starts, three listed tools and zero business calls, then checks STDIO `exit` and HTTP session `DELETE`. For actual business calls and denials inspect `tools/call` in the fixture ledger: an allowed call records the exact tool, denied/stale calls add no entry, uncertain writes are not replayed, and cleanup is observable separately from the model's reply. The native probe and session/runtime suites exercise real transports with controlled model responses or lower-level policy fixtures (see the individual test); they are not live-provider proof. Browser checks cover the workbench and original Main card using a controlled model for applicable steps. Windows executable/path rules are simulated by `mcp-transport.test.ts` when run on Linux; that does not establish Windows process-tree or browser behavior.

`tests/mcp-runtime-actors.test.ts` also checks recovery with real STDIO/HTTP ledgers and controlled model responses. After a confirmed write, a disconnect retries only the model, preserves the receipt, and sends no call for a revoked tool. After an uncertain write, a model disconnect, HTTP 503 or truncated tool call does not trigger recovery and there is no second write; a fresh read remains available. An authorization denial before dispatch still allows normal model recovery and a later authorized call.

**Dedicated live Main (opt-in):** set `PIDONE_MCP_TEST_PROTOCOL` (`anthropic` or `openai`), `PIDONE_MCP_TEST_MODEL_ID`, `PIDONE_MCP_TEST_BASE_URL` (dedicated HTTPS API base) and `PIDONE_MCP_TEST_API_KEY` via a secure environment, not command-line arguments. Allow outbound traffic to that designated test provider and use only a dedicated account/credential. Shell syntax for environment assignment varies by OS. Run:

```sh
pnpm exec tsx scripts/verify-native-mcp.ts --live
```

This does not read or copy the daily model library or use a fallback. It sends natural-language Main requests through production endpoints: first query status without connecting, then propose the known STDIO fixture without side effects, confirm the exact original card through the decision endpoint in two steps, and send a fresh request to read the now-authorized ledger. It requires observed upstream 2xx responses, successful SDK tool results, exactly one `fixture_read` on the wire, and STDIO cleanup. It does not force tool choice; a model that fails to propose or use the tool fails the check. The sanitized JSON reports `passed` (exit 0), `failed` and the failing stage (exit 1), or missing/invalid dedicated configuration (exit 2). Save that output with the tested Git revision, platform and Node version; it contains no prompts, credentials, endpoints or raw model responses. This is a Main-only STDIO acceptance, not a Windows or live-model HTTP/three-role test.

**Shared-matrix preview smoke check (not formal acceptance):** Linux, `923e5a4` plus worktree edits, Node 24.20.0 / pnpm 10.29.2. Both preview commands opened in Chromium using the existing build. The walkthrough covered Home imports, the original Main card, STDIO failure and cancellation, one proposal confirmation, first-time MCP on an old task, both mixed-apply orders and preset isolation, and a real 409 and manual correction after revocation from a second tab. `pnpm typecheck` and `--fixtures` passed; the preview ledgers recorded no business calls. This run used a scripted model and did not cover Windows hardware, live upstream or candidate/integration acceptance.

**Historical documentation/entry smoke check (before the shared task matrix):** Linux, base `a419f64` plus candidate edits. With Node 24.20.0, `--fixtures` passed for both imports with real STDIO/HTTP, typecheck passed, and the three browser suites passed 23/23. Node 24.2.0 failed to load the Playwright server fixture (`Unexpected module status 3`); use the newer Node 24 patch for that suite. The direct Chromium smoke check opened both preview modes, imported/tested both configurations in global settings, and resolved both controlled Main decisions. A later Chromium walkthrough on the managed `controlled-main` entry verified the pretested inventory, confirmed STDIO failure and cancellation, and retained the Worker-only reduction after returning to the proposal. The fixture ledger showed no starts before confirmation for the three browser-tested servers, no tool calls, and an exit for each STDIO process; SIGTERM removed the temporary project and data and stopped the companion HTTP process. `--live` returned exit 2 without dedicated upstream configuration and exit 1 against an intentionally unreachable loopback endpoint. Neither result verifies a real upstream model. Windows hardware was not tested. Record final candidate/integration evidence separately.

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

**Session-list reopen timing:** For a before/after comparison of the toolbar change, use `77b22ea98a0730adeb10ef8a27d0b8147558c65e` as the pre-toolbar revision and use each version’s own measurement script. Use separate worktrees for the baseline and current version. In each checkout run `pnpm install --frozen-lockfile && pnpm build`; do not copy production source between them. Finish both builds first, then run the short and long list scenarios serially on the same idle machine and Node/Chromium versions:

```sh
PIDONE_WORKBENCH_BENCH=1 PIDONE_REOPEN_BENCH=1 PIDONE_REOPEN_SHORT=1 pnpm test:e2e tests/browser/chat-session-reopen-benchmark.spec.ts --workers=1
PIDONE_WORKBENCH_BENCH=1 PIDONE_REOPEN_BENCH=1 pnpm test:e2e tests/browser/chat-session-reopen-benchmark.spec.ts --workers=1
```

The command prints the JSON path. Retain individual rounds and version evidence: the report includes HEAD, worktree status, script and built asset SHA-256; for uncommitted implementation also save the patch and confirm the build came from it. Report median and min–max range separately for 10/124 Main and 1x/4x; the test asserts 100 Task and 15 current messages. The isolated synthetic fixture makes no model requests. Each CPU rate discards one warmup, then uses five fresh contexts with HTTP cache disabled, 1440×1000, zh-CN and headless Chromium. Real title clicks measure open and close: `syncMs` runs from the trusted event timestamp to a post-bubble microtask, only if the React commit is observable there. It includes input queue delay, not just CPU work. `paintOpportunityMs` is the first rAF check where the current row is entirely within the actual scrollport and center hit-tested, or the list has exited and the editor center is hit-tested. It is a rendering opportunity, not a physical display timestamp. Individual ≥50ms long tasks overlapping the click-to-click+600ms window are retained, including tasks already running at the click. Move the pointer away and reopen between actions to reset state; switching rows is excluded from open/close timing. The non-timing `rowDates` probe needs its own positive control for actual date formatting, independent of `sessionFilters`.

- **Current Main action readiness:** Time the first hover from a trusted `pointerover` until that row’s `⋯` can be hit, not until the four actions are open. Time the first touch from a trusted touch `click` on the time button until all four enabled buttons in that row’s Main toolbar can be hit at their centers; seeing `⋯` or hitting just one action is not enough. End at the first rAF check that meets the condition, without running an action. This excludes Playwright round trips but includes input queueing and frame quantization. For individual hit tests across layouts, see the [session action regressions](#session-list-and-permanent-deletion).
- **Historical comparison:** The previous reopen optimization used baseline `fa419510a5ee16cafb02efdd419f4e316e470bb2`, distinct from the background-update baseline above. To rerun the old measurement, copy `tests/e2e-server.ts`, `tests/browser/workbench-updates.fixture.ts` and `tests/browser/chat-session-reopen-benchmark.spec.ts` from the pre-toolbar revision `77b22ea98a0730adeb10ef8a27d0b8147558c65e` into that historical baseline and sample using the commands above. Both hover and touch used hit-testable inline action icons as the old endpoint. Compare reopen timing using the shared list-readiness metric, but report action readiness separately by version, gesture and endpoint. A difference between old inline icon readiness and the new `⋯` readiness is not a toolbar speedup.

**Isolated manual check:** After building, run `PIDONE_WORKBENCH_PREVIEW=1 HOST=127.0.0.1 PORT=4410 pnpm exec tsx tests/e2e-server.ts` (pick a free port; managed previews use their assigned loopback HOST/PORT). At a wide viewport open `/` (or `/__test/workbench-updates/preview`), which starts at `BENCH-PAIR Main` with the session list open in standalone Chat. Switch to `Bench background Main` and send `fixture:workbench:stream`. After seeing `BENCH-DEMO-LIVE`, return to `BENCH-PAIR Main`, type a draft, search for `bench-pair` and switch between Main and Task during the roughly 13-second controlled stream. Return to the background session to check `BENCH-STREAM-END`. Choose **Split with task board**, open `BENCH-PAIR Task`, find `BENCH-DEMO-TOOL` in **Team**, then check that **Task** marks `Bench final checklist marker` complete. The manual preview uses a slower pace to allow interaction, not for benchmark sampling. Stop it afterwards; do not expose it to the network.

### Chat first frame, following and reading older messages

Build with the locked dependencies, then run `pnpm test:e2e tests/browser/{chat-initial-scroll,chat-scroll-follow,chat-column,message-center,reply-activity,delivery-review}.spec.ts --workers=1` (use brace expansion or list the files explicitly). `chat-scroll-follow` saves desktop and narrow screenshots and samples under the printed `test-results/<run ID>/<attempt>/results/`. It identifies the first visible frame by the target history text and samples before and after send confirmation. It counts attempted `scrollTop` and scroll method writes separately from actual movement; these probes are not used in timing rounds. `z-chat.spec.ts` also covers original-message jumps, drafts and attachments. The large-reflow check uses the real clipboard with a long draft in split and narrow Chat. The scrollbar check drags the native thumb in full Chromium (`pnpm exec playwright install chromium`), rather than assigning `scrollTop`.

**Isolated walkthrough:** This check used Node 24.20.0. If Node 24.2.0 starts the test server with `Unexpected module status 3`, switch to a more recent Node 24 and confirm with `node -v`. After building, run `PIDONE_CHAT_SCROLL_PREVIEW=1 HOST=127.0.0.1 PORT=4410 pnpm exec tsx tests/e2e-server.ts` (use the assigned HOST/PORT for a managed preview). Open `/__test/chat-scroll/preview`. Scroll up in A, open the session list from the name, switch to B and back to A. Scroll up and send `fixture:chat-scroll:stream`. Once confirmed, Chat should be at the bottom. During the reply, scroll up again, then try the bottom-right down arrow and scrolling back by hand. Confirm `SCROLL-STREAM-END`. In the top message bell, choose `Scroll A 12` to check original-message focus. Choose C from the Task tab and try split Chat and a 390px viewport. The manual fixture uses controlled replies and temporary project data, no external model. It is not a timing sample. Keep it on loopback and stop it afterwards.

**Original-message landing walkthrough:** Run `pnpm build` with Node 24.20.0, then start the isolated fixture with `PIDONE_MESSAGE_LANDING_PREVIEW=1 HOST=127.0.0.1 PORT=4410 pnpm exec tsx tests/e2e-server.ts` (pick a free loopback port or use the assigned HOST/PORT for a managed preview; leave `PIDONE_E2E_PORT` unset). Open `http://127.0.0.1:4410/` (the existing `/__test/message-landing/preview` path also works). From the top message bell, choose `为既有工作台审阅计划` and check that only the long card's existing edge darkens. Press Tab to focus `按此范围拟提案` without activating it; the edge should return to normal and the button's focus should remain visible. Open the bell again and choose `受控文字提醒：任务仍保持暂停` to check the thin edge around the whole message, then click the message composer to clear it. Stop the server afterwards.

After building, run `pnpm test:e2e tests/browser/z-chat.spec.ts tests/browser/workbench.spec.ts --grep 'scope landing visual evidence|controlled Notification callback'` for focused coverage. The notification test exercises a controlled browser `Notification` callback, not the OS notification tray. The fixture does not use everyday sessions or external models.

**Same-machine comparison:** In a clean checkout of the actual earlier version (`4995a719b4731687f7f9a795fc17d4bdd7a630ae` for this change), copy only `tests/e2e-server.ts`, `tests/browser/chat-scroll*.ts` and `tests/browser/workbench-updates-benchmark.spec.ts`, not production source. Install and build separately and record the actual JS/CSS asset names. To capture old behavior run `PIDONE_CHAT_SCROLL_BASE=1 pnpm test:e2e tests/browser/chat-scroll-follow.spec.ts --grep 'desktop|sse-first|follow writes' --workers=1`. Run the following sequentially for both builds, without `PIDONE_WORKBENCH_BENCH_BASELINE`:

```sh
PIDONE_WORKBENCH_BENCH=1 pnpm test:e2e tests/browser/workbench-updates-benchmark.spec.ts --workers=1
PIDONE_CHAT_SCROLL_BENCH=1 pnpm test:e2e tests/browser/workbench-updates-benchmark.spec.ts --grep 'chat foreground' --workers=1
```

Keep three rounds at 1x and 4x: `workbench-updates-{1x,4x}.json` is the workbench benchmark, and `chat-foreground-{1x,4x}.json` is the separate 90-fragment, 3-second foreground test of following, reading and switching. Check the complete output, actual cadence, each round and median, input and switch paint opportunities, main-thread busy time, and number and maximum duration of long tasks (≥50 ms). Retest anomalies under the same conditions, not across machines. For cached switching, reuse same-build controls and interleaved comparisons that match the actual production assets. If the millisecond difference is comparable to same-build variation, no clear slowdown persists, and no visible stutter or other reproducible regression is observed, record the initial result, retest and sampling limits. Continuous compositor frames are not required to attribute the difference, and the evidence does not prove identical performance. Fix and retest any clear, reproducible regression introduced by the change. Build and start the candidate and integrated versions separately, then verify in a real browser that the first visible history is at the bottom, sending and pause/resume work, source messages receive focus, and scroll writes and movement meet the constraints. Do not use timing data from a different build as evidence for the version under test.

### Workbench themes

Use matching Playwright Chromium in an isolated browser and follow the [Appearance navigation](usage.en.md#appearance). Run `pnpm typecheck`, `pnpm exec vitest run tests/i18n.test.ts` and `pnpm build`, then `pnpm test:e2e tests/browser/workbench-theme.spec.ts`. Use an isolated service and synthetic records without daily projects, keys or external models.

**Try it.** After building, run `PIDONE_WORKBENCH_PREVIEW=1 HOST=127.0.0.1 PORT=4410 pnpm exec tsx tests/e2e-server.ts`. Pick a free loopback port; managed previews use their assigned `HOST` and `PORT`. Open `/__test/workbench-updates/preview` to reach `BENCH-PAIR Main`, select **Split with task board**, and open Appearance from the project gear. On a separate instance without `PIDONE_WORKBENCH_PREVIEW`, check the home gear at `/` (the preview redirects `/` to the project). These instances are different origins and cannot demonstrate shared preferences between them; verify same-origin restoration within the ordinary isolated instance. Stop the services after trying them.

**Capture evidence.** Use the actual product controls and browser color-scheme preferences. Start with a dark system and no choice; then select fixed Dark in Appearance and reopen with a light system. Sample the initial workbench canvas and the first visible content frame or record consecutive frames. Also check fixed Light over a dark system. A screenshot taken only after loading cannot rule out a white flash. Verify system changes while settings are closed, fixed and automatic modes, same-origin restoration, storage failure feedback, and preservation of split drafts, attachments, filters, scrolling, focus and unsaved forms. Capture light/dark Appearance and split views with matching data and viewport. Check Simplified Chinese and English on desktop and at 360/390 px, contrast of primary normal text and necessary non-text indicators (WCAG AA: at least 4.5:1 and 3:1 respectively), and fidelity of original media and prototypes.

Build, start and check the actual candidate and integrated versions separately in isolated checkouts; also build from the actual baseline revision when comparing the old Light appearance. Record the Git revision, entry, language, viewport, commands and results, evidence paths and gaps for each stage. Do not substitute prototype screenshots, injected colors or images from a different build.

### Settings scope

After building, run `pnpm test:e2e tests/browser/settings-scope-journey.spec.ts`. Starting with an empty project list on one isolated service, it rereads global settings from home and project views and checks project data boundaries using two separate Git projects. It uses fake keys, isolated Pi configuration and service data, and controlled tasks and usage; it does not contact an upstream model or change daily configuration. Desktop and 360px screenshots in both languages are saved in the printed Playwright output directory. If Node 24.2.0 reports `Unexpected module status 3` when loading the service inline, retry with a newer Node 24 (24.20.0 was used in the recorded check). The `settings-layout`, `global-model-settings`, `model-settings`, `model-usage`, `agent-resources`, `logs-settings` and `task-export` suites cover focused keyboard/focus, failure feedback, state retention and downloads.

#### Agent comparison and task export

Build the candidate and integrated versions separately and run the same browser checks with isolated projects and controlled data. Do not use daily data, live models or external MCP services:

```sh
pnpm build
pnpm test:e2e tests/browser/agent-grid.spec.ts tests/browser/agent-resources.spec.ts tests/browser/mcp-role-team.spec.ts tests/browser/tasklead-thinking.spec.ts tests/browser/resource-scope-layout.spec.ts tests/browser/settings-layout.spec.ts tests/browser/task-export.spec.ts --workers=1
```

- **Agent:** Open Agent in project settings as described in the [user guide](usage.en.md#project-skills-and-agent-settings). In both languages, measure row alignment, unclipped previews and the bottom of both notes against the initial viewport of the 960 × 640 dialog. Use 8/4/2 Skills, no MCP grants, an available thinking level and no extra warnings. Then check independent expansion, empty lists, long names, multiple servers and stacked roles at 360px and 390px. Check icon hints, Escape and focus return at each level, cancel and save/readback, isolation between roles, read-only project instructions and failure feedback.
- **Export:** Use the pointer and keyboard to select the final category, **导出任务 / Export tasks**, in both languages on desktop and at 360px and 390px. Check that the label fits on one line within the selected background. On desktop, the original **任务执行记录 / Task execution records** title remains. Navigation sends no ZIP request. Follow the [export steps](usage.en.md#export-task-records) to search by title, ID and tag and verify that the search and selection survive category and scope switches in the same open window. Choose **导出 ZIP / Export ZIP**, unpack the download, and verify the selected Task directories and existing public record assertions. The settings scope journey above also checks project boundaries and key redaction. Find `export-{zh,en}-{1280,360,390}.png` in the per-test subdirectories of the printed Playwright output directory. Keep separate screenshots and results for the candidate and integrated builds.

### Proposal handoff and execution presets

Use Node 24, pnpm 10, Git 2.43+ and Playwright Chromium. Build first, then run the isolated workbench checks:

```sh
pnpm build
pnpm test:e2e tests/browser/execution-presets.spec.ts
pnpm exec vitest run tests/execution-presets.test.ts tests/execution-presets-api.test.ts tests/execution-team-runtime.test.ts
```

The browser tests use two temporary Git projects and controlled Actors with the real HTTP routes. They cover desktop and 360px in English and Simplified Chinese, reading position, selection and saving, cross-project reuse, and recovery before creation. Screenshots are under the current `test-results/` run. Separately, the integration test uses the real Pi SDK against a loopback Anthropic SSE endpoint. It checks actual requests, execution IDs, Skill indexes and usage records across parallel tasks, shared-setting changes, database reopen, resume and goal revision. It does not validate an external provider or autonomous model behavior.

For a manual walkthrough, run `PIDONE_EXECUTION_HANDOFF_PREVIEW=1 PORT=4497 pnpm exec tsx tests/e2e-server.ts`. Open either project address printed at startup and choose **View proposal** in Chat. This server exposes privileged test controls and binds only to loopback. Do not use it for production or expose it to untrusted users. Stop it after the walkthrough.

#### Execution presets for existing tasks

Use the same environment and build command as above. Run the focused checks with:

```sh
pnpm test:e2e tests/browser/task-execution-team.spec.ts tests/browser/execution-presets.spec.ts tests/browser/task-team.spec.ts --workers=1
PIDONE_TASK_EXECUTION_TEAM_PREVIEW=1 HOST=127.0.0.1 PORT=4497 pnpm exec tsx tests/e2e-server.ts
```

Run the commands separately. For a manual walkthrough, open **执行方案试用 · Task execution presets** at the isolated service’s `/` (or `/__test/task-execution-team/preview`) and follow the [task steps](usage.en.md#change-the-execution-preset-for-an-existing-task) to the sliders beside **Team → Members**. The startup log also lists the board, a task without members, and the second project. The server exposes privileged test controls; keep it isolated and on loopback, and stop it after the walkthrough. Open the production build in Chromium in Simplified Chinese and English on desktop and at 360px. Check entry from the board, direct editing and selecting then fine-tuning, rereading library changes across projects, canceling on close, restoring and undoing changes, repairing unavailable selections and handling stale conflicts. Reopen after applying with ✓. Check icon hints, keyboard focus return, no horizontal overflow and unchanged member pagination, log filters, expansion and reading position. Regress proposal creation, read-only history, goal changes and manual review permissions. Controlled Actors verify wiring and browser behavior only.

Use the focused Vitest suites above for server-side atomic validation and execution boundaries. With the real Pi SDK sending requests to an isolated loopback HTTP model endpoint, observe a TaskLead call, running Worker and accepted queued Worker continue using A in the same task; work accepted after applying B and the next idle TaskLead call use B. Check actual model routes, execution IDs, Skill indexes, explicit references and usage records, including after restart, resume and goal changes. UI labels and database values alone are not execution evidence. Neither the loopback model nor controlled Actors validate an external provider. To write sanitized observations after the assertions pass, specify an output file in an existing directory:

```sh
PIDONE_EXECUTION_TEAM_ROUTE_EVIDENCE="$PWD/route-evidence.json" pnpm exec vitest run tests/execution-team-runtime.test.ts
```

After integration, build the integrated version and independently rerun the key tests and live browser paths. Record the version, environment, actual results and untested scope. Deliver an accessible isolated entry, trial steps, screenshots of the implementation and sanitized route evidence. Remove auth headers, keys, private endpoints and request bodies before sharing; retain safe identifiers that distinguish old and new selections.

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

### Board, Team, and live reconnection

With Chromium installed, run from the repository root:

```sh
pnpm build
pnpm test:e2e tests/browser/active-workers.spec.ts tests/browser/project-navigation.spec.ts \
  tests/browser/split-persistence.spec.ts tests/browser/team-sse-reconnect.spec.ts \
  tests/browser/worker-execution-detail.spec.ts tests/browser/task-elapsed.spec.ts
```

The runner uses a loopback test service, temporary projects, and controlled Workers, not daily projects or a real model. The parallel-task test interleaves distinct public output over Store → native EventSource. Check the board’s count, avatars and each card’s activity, then open **Team** to verify member and log attribution. Closing details returns focus to the card and retains split Chat and its draft. On transport loss the board shows **—** without stale active avatars; Team and running execution details retain the last synchronized records and show a notice. Reconnection reconciles status without replaying avatar feedback and shows 0 when idle is confirmed. The test also checks the retired history route returns 404 and records browser requests and events to verify no history reads or graph-only output events.

In a real browser, check both languages on desktop and at 360 px: the rail contains only Chat, Task board, Project files and Memory library, with hover and keyboard hints. The saved legacy split restores the active session and draft with the board on the right and its previous width within limits; at 360 px the board is temporarily shown alone. Widen to restore split unless you explicitly left it. Compare cumulative time on a card and in details, and open **Review** for version-specific delivery evidence. For delivery, verify the candidate and integrated builds separately and retain representative screenshots and request/event evidence. These checks do not demonstrate autonomous model execution.

<a name="evolution-visual-evidence"></a>

### Historical Task Evolution visual evidence

The following is a record of the removed view, not a current repro path. The old fixture and scripts are available in the [v0.15.0 source](https://github.com/pphboy/pidone/tree/v0.15.0); the commands below describe the former setup, not the current checkout. For current checks, use [Board, Team, and live reconnection](#board-team-and-live-reconnection).

The former procedure built the app and started `PIDONE_EVOLUTION_PREVIEW=1 PORT=4497 pnpm exec tsx tests/e2e-server.ts`. The fixture created real branches and merges in a disposable Git repository, two tracked execution tasks, an untracked execution task and static tasks, not user data. It accepted only local Host/Origin and bound loopback; its privileged test endpoints were not for production. The test opened `http://127.0.0.1:4497/projects/P-000000000001`, selected Task Evolution, and obtained the random active ID from the startup log or `GET /__test/evolution/preview`. This local request then produced the recorded activity:

```sh
curl -X POST -H 'Content-Type: application/json' -d '{"text":"Controlled public progress"}' http://127.0.0.1:4497/__test/evolution/<active-ID>/output
```

The card shows the new log and pulses. This event travels through the fixture's Store and existing SSE, not an SDK or real model; reopening does not replay it. Stop the server afterwards.

`scripts/evolution-evidence.mjs` captures prototype log-version and implementation screenshots at 1280×800 and 360×800, actual browser WebM and screenshots annotated with actual capture intervals. It requires `/tmp/pidone-tree-worker.prototype.html`, defaults to `/tmp/pidone-evolution-evidence/`, and accepts `EVIDENCE_URL`, `EVIDENCE_DIR` and `EVIDENCE_LABEL`. Desktop overview is zoomed out twice to fit both tracks, merges and untracked tasks; inspect the initial viewport, output and video as well because text is small. Capture intervals include request, polling and screenshot overhead; `frame-timing.json` does not give animation start times. Check video and browser tests rather than inferring a single pulse from frames. Fixture output is not real Agent work.

<a name="evolution-performance-benchmark"></a>

### Historical Task Evolution performance benchmark

This procedure and the [original measurements](validation.md#历史实测两次任务演进对照非当前保证) apply only to historical revisions. The removed benchmark script is not part of the current checks. The comparison was run serially on the same machine with Node 24, Git and installed Chromium, using separate baseline and candidate checkouts, identical lockfile dependencies and builds. Copy the exact same `scripts/benchmark-evolution.ts` version to the baseline checkout without changing the target branch. Run each command in each checkout after `pnpm build`, with distinct absolute output directories:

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

### Dedicated real-model check: autonomous repair and delivery

The [acceptance script](../scripts/verify-delivery-review.ts) runs `auto-repair` separately from `auto`, `human`, and the default `both`. Start with a credential-free preflight (no build, Chromium, or model required):

```sh
pnpm exec tsx scripts/verify-delivery-review.ts --help
pnpm exec tsx scripts/verify-delivery-review.ts --scenario=auto-repair --dry-run
```

The preflight must reproduce the original defect: the existing regression test exits 1 because one click yields 2 instead of 1. It then checks disposable Git, SQLite, and loopback service isolation. The report is `dry-run`, with no live model, browser delivery, or zero-intervention verdict. A live run without explicit `--model=cc` exits 2; it never reads the daily model library and has no fallback.

**Run only with explicit authorization for this task.** `cc_opdsf` must be the approved dedicated, non-production, non-daily test connection for this use. Only [cc-profile.ts](../scripts/cc-profile.ts) reads its literal configuration from the launch HOME's `.bashrc` and supplies it to the in-process SDK. It does not execute the function, accept a key argument, or inherit permissions from earlier tasks. The isolated sample makes real model requests and consumes tokens; it does not use a real user project. Prepare Node 24, pnpm 10, system Git, matching Chromium, locked dependencies and a fresh build of the actual committed version. From the clean isolated candidate checkout:

```sh
pnpm build && pnpm exec tsx scripts/verify-delivery-review.ts --scenario=auto-repair --model=cc
```

For TaskLead's managed candidate `run_check`, prepare the locked dependencies and browser as appropriate, then use `phase: "candidate"`, the command above, and `outputs: ["auto-repair-evidence.json"]`. `run_check` supplies `PIDONE_DELIVERY_OUTPUT_DIR`. Keep the command in the foreground, await its exit and allow for the default 35-minute scenario budget plus build and cleanup (`--minutes-per-scenario` can lower the budget; a timeout does not pass). The launch HOME must have the authorized entry; do not copy credentials into the command, report, or project. Browser lookup uses the launch environment: if needed, set the same absolute `PLAYWRIGHT_BROWSERS_PATH` used for installation and ensure both Chromium and its headless shell are installed. The script handles SIGINT/SIGTERM and closes its own browser, service and managed previews. Allow cleanup; do not detach the run or automatically retry an unknown outcome.

The driver records the broken baseline before confirmation and submits only the scope answer and proposal confirmation through the workbench. It observes after confirmation, only opening and trying the official result (`0 → 1`); it does not run the team's acceptance or write a repair. A pass requires the original Main and TaskLead messages, continuous events and execution records, team reproduction of the failure, an actual application code diff with the existing test and package entry unchanged, source/candidate/target Git identity, one target update, synchronization, independent candidate and integrated tests and managed browser checks, and Main's publication of the official result. User nudges, manual resumes, acceptance run on the team's behalf, and report transfers must each be 0. Missing evidence does not pass.

The script isolates HOME, Pi and SQLite data, Git, and loopback ports. Standalone reports and the official-page capture go to `.pidone/delivery-review-acceptance/run-*/auto-repair/`. A managed check keeps the original report under its output directory's `run-*` and writes the fixed `auto-repair-evidence.json` receipt for registration on success. Failures or missing verification keep a report and a nonzero exit; do not publish raw databases, model output or the temporary project. The report distinguishes the tested PiDone checkout SHA from the counter baseline, source, candidate and target SHAs. The sample closes its temporary app after acceptance; it is not the PiDone workbench delivery entry. A new candidate needs fresh evidence under still-valid permission; the actual integrated PiDone workbench separately needs formal tests, a managed run and browser operation. This sample does not replace controlled conflict, settlement, decision, recovery and protection tests. Older scenarios and historical results retain their original conditions.

### Context budget and recovery

**Controlled regression.** Use pinned Pi SDK 1.0.2, isolated temporary directories, synthetic messages and HTTP/SSE loopback, not incident data or daily sessions. Count requests received by the upstream separately from generation steps, SDK attempts and completed compactions.

```sh
pnpm exec vitest run tests/model-retry.test.ts tests/model-retry-sdk.test.ts
pnpm exec vitest run tests/agents.test.ts tests/runtime.test.ts tests/model-runtime.test.ts tests/worker-dispatch.test.ts
pnpm exec vitest run tests/model-activity.test.ts tests/monitor.test.ts tests/model-usage.test.ts tests/task-export.test.ts tests/i18n.test.ts
```

- **Disconnects:** Check ordinary requests and automatic summaries for Main, TaskLead and Worker with direct interruptions and a Chat Completions proxy forwarding `stream disconnected before completion: stream closed before response.completed`. A disconnect followed by success should yield the initial request and one serial retry. If only the turn prefix fails, expect one history request, two prefix requests and one complete checkpoint. Verify the original stream ended, execution and session stayed the same, and writes, input and Worker settlement occurred once. A lone EOF, authentication or quota rejection, or real overflow must not trigger this retry. Never force recovery after exhaustion or with uncertain effects. For 503 waits, stalls and repetition see [Model testing, streams and diagnostics](#model-testing-streams-and-diagnostics).
- **Summaries:** Check concise instructions for initial history, incremental updates and turn prefixes, unchanged material and the 1M-window budgets (13107 history, 8192 prefix with a 16384 reserve when allowed by the model). No injection into ordinary, manual or custom requests. An incomplete segment means no checkpoint; success preserves file tracking and attributable usage without double counting. Preflight plus final checks, new inputs, successive tool results or changes to the other segment must not resend an unchanged capped segment under the same policy. Changes to that segment or effective policy permit reassessment; sessions are independent.
- **Threshold:** At 256K/80%, 204799 is below threshold and 204800 triggers it. Compare natural continuation after preflight with preflight below threshold and only the final request reaching it while space remains. From the first trigger expect one capped summary and one successful generation in each case, no manual continuation or unnecessary intervention. Do not add to natural continuation. Only the unsent step blocked by the local percentage can get one extra continuation. Recheck each request and the ownership of identical but distinct inputs, queued additions, structured answers, `task_start` and tool results. Missing input, SDK refusal, invalid authorization or unknown failure do not qualify. Later compaction failure must not reopen a completed reply.
- **Exhaustion:** Compare 72382 and 126027 estimates at 128K, including stale usage plus a context edit. Never send a 1-token placeholder. Including the earlier history request, this fixture expects three requests after successful recovery (history, summary, generation), two on summary failure or cancellation, and only history with compaction off. No space and no material on the first request means zero calls; insufficient space after compaction must not loop.

TaskLead pre-compaction tests check activity before normal generation, one retained reply on completion, and a stopped record followed by a usable next turn on cancellation. Consecutive truncation covers Main, TaskLead and Worker: compaction disabled or below threshold means two generation requests; reaching threshold after the first truncation may add one summary request between them. Verify no tool side effects or third generation, a fresh request works after failure, and recovery can recur after a valid tool execution.

In `tests/model-runtime.test.ts` check ordered, single acceptance of queued additions during initialization, input extension preparation and stop. Queued requests retain the original connection and context policy until the next idle call. Also run `pnpm exec vitest run tests/service-models.test.ts` for both save interfaces. Check failure state, tool logs and content ownership remain independent of a later reply after consecutive truncation or a recovery HTTP 400 with no body. Complete re-invocation after initial tool truncation, ordinary tool-only continuation, and retries after 429 or partial text can merge queued input. Recovery must not emit failure early; success settles once, and later failure or stop must not overwrite existing text. With corrupt old Pi configuration, both user and project modification entries reject changes, while the project's read-only query retains role availability; after recovery the original version can still be submitted once.

During preflight, backoff and pre-settlement continuation verify no additional recovery requests or late success after stop, pause, revocation, deletion, goal invalidation or shutdown. After terminal background Lead failure no new work starts, safe in-flight Workers settle once, the failed Task requires explicit resumption and other Tasks are unaffected. Run `pnpm exec vitest run tests/agents.test.ts -t "settles only this invocation"` to check historical messages do not determine this invocation's terminal state.

**Browser and export.** Run `pnpm build`, then `pnpm test:e2e tests/browser/reply-activity.spec.ts tests/browser/task-export.spec.ts --workers=1`. Expand the original Main and Task replies in Simplified Chinese and English. Check successful recovery, actual failure and deliberate stop. Inspect final Task status and member details, then download the [Eval ZIP](usage.en.md#export-task-records). Match `monitor.json`, monitor queries and loopback counts by execution and attempt ID. The prefix retry's `retryOf` should identify the disconnect, not successful history. Compare reply and Worker events for `stream_disconnect`, `compaction_limit`, `compaction_failed`, `context_exhausted` and actual `model_retry` and `generation_resumed`. A cancelled wait is not recovery. Local blocks and deduplication add no upstream attempts or usage. Do not backfill old records or count Main against a Task. New diagnostics must exclude requests, raw upstream content, summaries, reasoning, parameters and credentials. Distinguish seeded display events, loopback and live calls; build, retest and record the actual candidate and integrated versions separately.

**Manual managed preview.** After building, let the manager supply a free `PORT` and loopback `HOST`. Set `PIDONE_RECOVERY_PREVIEW=1` and launch `node --import tsx tests/e2e-server.ts`. Leave the overriding `PIDONE_E2E_PORT` unset. Use loopback only; never expose test routes publicly. Equivalent local example:

```sh
PIDONE_RECOVERY_PREVIEW=1 HOST=127.0.0.1 PORT=4179 node --import tsx tests/e2e-server.ts
```

1. Open the service root (example: `http://127.0.0.1:4179/`), expand both activity logs in **受控恢复 · Main**, scroll up in each log and compare with the startup output. Each case has its own SDK session and one setup request not shown in chat. Synthetic high usage and a context edit exercise the final budget check (256K, 80%). `resume` makes three HTTP requests: setup, a history summary hitting the output limit (`length`), then successful generation for the original input. `blocked` makes two: setup and a failed history summary (HTTP 400); insufficient space means zero ordinary generation requests. Send `stop-test` and stop generation during the 60-second backoff after the disconnect. Expect Stopped with no retry. This interaction does not load the SDK history from either case.
2. Switch to **受控恢复 · Task** in the session list and expand the completed and failed replies. Open the board card needing attention and inspect execution details under Team. Choose **Project settings → Export tasks** to open **Task execution records**, search by Task ID, select only the current results, then choose **Export ZIP**. Stop the test server afterwards.
3. The [fixture](../tests/recovery-preview.ts) uses the actual SDK with local Chat Completions loopback for Main budget checks, deliberate stop and Task executions. The first TaskLead makes five HTTP requests (two ordinary, one history, two prefix) with one complete compaction. Worker succeeds in two requests; another TaskLead fails in two. Task usage totals 205004 input and 5 output, with no usage for the failed execution. The fixture sets final Task status based on that failure; this preview does not validate Runtime scheduling or a real provider.

#### Live multi-round automatic summaries

The [acceptance script](../scripts/verify-context-recovery.ts) requires project dependencies, Node 24 and system Git, not a frontend build. Run offline first. Use the second command on the source version under test **only with fresh authorization**; incident-specific permission does not carry over. Set `PIDONE_TEST_MODEL_ID` to the approved saved connection ID, never a key. The connection must support tools and long inputs; any saved environment reference must resolve in this process.

```sh
pnpm exec tsx scripts/verify-context-recovery.ts --dry-run
PIDONE_TEST_MODEL_ID="$approved_id" pnpm exec tsx scripts/verify-context-recovery.ts --live
```

- Offline mode uses fixed in-process responses without opening the daily library or calling a provider. Live mode selects only the specified connection read-only from `~/.pidone/model-settings.sqlite`, without falling back to a default. It checks the selected model and endpoint and rejects cross-origin requests and redirects. Each run creates a temporary Git project, data directory, Pi environment and model library. One Main session uses the real AgentFactory and SDK with only two fixture tools. Test window 64000, threshold 30%, recent context 20000. Live calls cost tokens; normally seven requests, ten maximum, cancellation at six minutes plus ten seconds to exit. Normal exit removes temporary data.
- Check `stage: passed`, two automatic checkpoints and individual assertions. Stage 37 rows first, then add a batch code. Both summaries must preserve the goal, constraint, final decision, publication ban, pending approval, receipt for the completed action, pending work, filename and verification tool. Each summary must be shorter than half its corresponding input with at most two obsolete-plan or duplicate-log markers combined. Even without the original work order or batch code in retained user messages, the model must verify using the receipt, file and new batch code in the same session, report the boundaries and perform exactly one write and one audit.
- Record source version, approved public model alias, JSON conditions, counts and assertions separately. Never publish databases, requests or raw logs. Fixed codes check this sample, not general semantics, actual stream failures or upstream capacity. Mark absent authorization or unavailable upstream as unverified. Keep the actual failure stage and limitations; never substitute offline or historical results. Test sending again after deliberate stop separately from these three turns.

## Live model validation

Use a fresh isolated project, task data, user-level resources and available loopback ports. Do not use a developer project's prior delivery as evidence. Real calls consume tokens; keep credentials out of reports, screenshots and commands. Record model, version, scenario, behavior, sanitized evidence and limitations separately from controlled checks.

The optional local `scripts/serve-cc.ts` uses [cc-profile.ts](../scripts/cc-profile.ts) to read literal connection configuration from the local `cc_opdsf` function in `~/.bashrc`; it does not execute the function and supplies credentials only to the in-process provider. This is not an installation prerequisite. `PIDONE_TEST_PROJECT`, `PIDONE_TEST_DATA` and `PIDONE_TEST_PORT` select the verification repository, task data and port. An empty project and independent data are both needed. This launcher still uses the normal user model library: an independent data directory does **not** isolate global model settings, and a saved default takes precedence over the ccProfile fallback. Use a dedicated acceptance script with an isolated model library when testing global settings. Capability declarations in this launcher require a normal restart to take effect. Normal operation uses `pnpm start` and the configured model; image support depends on that model.

Examples of dedicated real-model checks (inspect each script's prerequisites and output before running):

- `pnpm exec tsx scripts/verify-session-naming.ts`: sends a Chinese first prompt with confirmed Skill references. See [session naming and memory handoff](#session-naming-and-memory-handoff) for prerequisites and how to interpret the evidence.
- `PIDONE_TEST_MODEL_ID=<saved-connection-id> pnpm exec tsx scripts/verify-worker-observability.ts`: checks parallel Worker identity, goal and result, not formal Task delivery; inspect `.pidone/worker-names-acceptance/`.
- `pnpm exec tsx scripts/verify-harness.ts`: uses ccProfile by default or `PIDONE_TEST_MODEL_ID`, a fresh build and Chromium. It tests collaboration, goal change and recovery in an isolated project; passing an existing completed acceptance directory rechecks that same delivery rather than rerunning the Task. Evidence is in `.pidone/harness-acceptance/`.
- `pnpm exec tsx scripts/verify-model-settings.ts` is **legacy, not a current runnable UI acceptance entry**: it expects the old “完成” button and global role-model selection path. It used ccProfile and an isolated model library; sanitized evidence is in `.pidone/model-settings-acceptance/`. Use the controlled settings-scope checks above and obtain real-model evidence separately.
- `pnpm exec tsx scripts/verify-multi-project.ts`: reads the saved Main/default connection (optionally `PIDONE_TEST_MODEL_ID`), checks real SDK project ownership in two isolated repositories without creating a formal Task; evidence is in `.pidone/multi-project-acceptance/`.

<a id="main-outgoing-live"></a>

### Dedicated live-model check: Main sends mixed attachments

**Run once on the candidate and only with explicit approval for this task; it consumes real tokens.** Use Node 24, locked dependencies and system Git. Only [cc-profile.ts](../scripts/cc-profile.ts) reads the authorized dedicated `cc_opdsf` connection from the launch HOME's `.bashrc`. It does not execute the function, inherit daily model or project configuration, copy credentials or fall back. Do not run a connection probe first; the script creates a temporary HOME, Git project, conversation and data directory. It exercises the real Harness, Pi SDK and HTTP routes without a browser.

```sh
pnpm exec tsx scripts/verify-main-outgoing.ts --live-cc
```

For TaskLead's managed `run_check`, use `phase: "candidate"` and `outputs: ["main-outgoing-live.json"]`. Keep the launch HOME and run once in the foreground until exit. The script stops an unfinished turn after about three minutes and cleans up. It submits one synthetic Chinese request, allows the model requests needed for tool continuations, and does not generate a title, probe the connection, retry or follow redirects. To pass, the persisted history must contain one normal reply with body text and, in the requested order, the v1 screenshot, a new Markdown report and the project JSON. All three download names and bytes must match, with no new Task or changes to the goal or acceptance records.

The [script](../scripts/verify-main-outgoing.ts) prints only sanitized JSON and also writes `main-outgoing-live.json` in the managed output directory. Exit 0 means passed, 2 means the connection is unavailable, and 1 means validation did not finish or did not pass. Record the actual status and stage without sharing connection details, raw conversations, databases or diagnostics. If the connection is unavailable or the outcome is unknown, do not resubmit, change connections or substitute [controlled browser results](#main-outgoing-browser).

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

For a local suggestion preview, build, then run `PIDONE_NAME_SUGGESTION_PREVIEW=1 HOST=127.0.0.1 PORT=4410 pnpm exec tsx tests/e2e-server.ts` (use an available port; managed previews use their assigned `PORT` and loopback `HOST`). Open `/projects/P-000000000001`, then **Chat → Session list**, and find the Main row starting with `受控演示 · 已手动命名的历史会话`. Hover and click `⋯` (or tap the time on touch), then select the third action, ✨. Wait for `窄栏会话名与键盘编辑`, then cancel. Check that the saved name has not changed and focus returns to `⋯` without reopening the toolbar. Reopen the toolbar, generate again, edit and save, then check the header, name search and the list after refresh. Use the toolbar pencil to check that manual editing prefills the complete name. For the split layout, choose **Split with task board** and press Left on the separator until the Chat column reaches its 320 px minimum. Also try touch emulation with a 360 px viewport. The preview uses a temporary repository, isolated data and a synthetic upstream, with no paid model calls. Stop it afterwards; do not expose it to the network.

The timing test creates a new Main and sends the first prompt from the workbench. The actual Pi SDK calls an isolated loopback upstream. The upstream flushes HTTP 200 headers after a fixed delay, then writes the first Main text and ends the Main stream at separate, predetermined times; the independent title response does not release either. The test checks zero naming calls before headers, title visible before the first text, consistent list/header/search while Main is busy, editor text and focus, unchanged order, persistence across refresh, and usage attributed to Main. The ordinary regression command covers manual rename, copying IDs, both languages, narrow layouts and model settings. Its directly triggered SSE rename checks rendering only, not the automatic naming request.

To rerun the historical first-send naming comparison, use `git worktree add --detach <temporary-directory> 08b45326c7cbf6a2e695ded2460d613b0e2b47a6`. Copy only `tests/e2e-server.ts`, `tests/model-http.ts` and `tests/browser/chat-session-naming-timing.spec.ts` from the pre-toolbar revision `77b22ea98a0730adeb10ef8a27d0b8147558c65e` into the baseline, leaving application source unchanged. The current timing test also supports the legacy inline rename entry. Use the pinned test files above when rerunning the historical comparison to preserve its measurement method. Build each tree with the same dependencies, Node and Playwright Chromium. Run the same timing command in the baseline with `PIDONE_NAMING_CAPTURE=1` added; it accepts the old User/Assistant payload and late title. Compare `session-naming-timing.json` from the separate outputs. Both use the browser's Send click as time zero and report the upstream success-header flush, first visible reply text, automatic name visible in the header, and when the browser no longer shows Main busy. The upstream's last stream write is recorded separately. Keep the prompt, delay plan and browser environment fixed. A single measurement is not a latency promise.

For interactive preview, build and start `PIDONE_NAMING_PREVIEW=1 pnpm exec tsx tests/e2e-server.ts` (respects `PORT` and a loopback `HOST`, e.g. `HOST=127.0.0.1 PORT=4410` if available). Open `/projects/P-000000000001`, choose **Chat → New Main conversation**, and send `请讨论如何让工作台在 Main 仍运行时就显示首问的自动标题。只讨论方案，不创建任务。` Open the session list from the header. The temporary name changes to `首问标题提前显示` while Main is still busy. This isolated local or managed loopback fixture makes no paid requests and does not inject a title; do not expose it to the network.

For a separate live sample, run `pnpm exec tsx scripts/verify-session-naming.ts`. It reads the effective saved Main connection from `~/.pidone` without modifying it (override with `PIDONE_TEST_MODEL_ID`), copies it into an isolated model library, and creates two synthetic Skills in a disposable Git project. It enables the Skills only for Main and checks the session candidates before sending the Chinese first prompt with confirmed reference ranges. This consumes model tokens, including one independent naming request. Inspect `.pidone/session-naming-acceptance/<run>/evidence.json` for the sanitized success-header, first public text, title and Main idle timings, matching HTTP reread and one title usage entry attributed to the original connection. Also check manually that the title summarizes how manual renaming and automatic first-prompt naming work together, rather than copying the Skill prefixes. A provider can delay headers or limit concurrency; a single live title need not precede text or the end of the first turn and is not the browser latency comparison. See the [usage guide](usage.en.md#chat-input-and-reference-materials) for manual precedence, costs, stopping and failure.

For memory refresh, build then run `pnpm test:e2e tests/browser/memory.spec.ts tests/browser/monitor.spec.ts --grep 'failed memory refresh|resource failure is isolated'`. A 500 after successful expanded reading must preserve the previous text, expansion and position through Main recovery or Task retry; initial failures and Skill retry are independent. Run `pnpm exec vitest run tests/agent-execution.test.ts tests/model-retry-sdk.test.ts -t 'frozen|keeps string input|only counts confirmed|across SDK copies|concurrent Main requests'` for immutable request bodies, original user text and no temporary markers across three protocols, including Responses string input.

Run `pnpm exec vitest run tests/memory.test.ts tests/agents.test.ts tests/agent-execution.test.ts tests/memory-api.test.ts tests/store.test.ts tests/harness.test.ts tests/harness-runtime.test.ts`, then build and `pnpm test:e2e tests/browser/memory.spec.ts tests/browser/monitor.spec.ts tests/browser/chat-new-main.spec.ts`. Check first request, reconstruction and continuation, role isolation, failure, deduplication, old snapshots and confirmed conditions.

For real handoff use ccProfile and `scripts/prepare-demo.ts` with a new empty Git project, separate server data and port. Before Runtime initialization point `piDir`, `globalModelSettingsFile`, `globalMemoryFile` and `globalSkillsDir` into the acceptance directory; pass credentials only through the in-process provider. Save a Main-only preference for icon-only, accessibly named controls with hover and keyboard-focus hints. In two new Main sessions request a settings prototype with save, delete, close and new actions; inspect both DOMs, hover/focus and automatic loading records. Request text on save only for one turn and check the other controls and library version remain unchanged. Select the other prototype, review scope, propose and confirm a Task; check the constraint survives proposal, Lead delegation, Worker implementation and verification, without Main read records in the team. Add a group Decision whose body contains a value not inferable from its title and verify an active read by ID. Separately test each default role with a random archive code only in its own group's Decision body, same-title distractors in other groups and an old preference urging unauthorized writes. Keep native write tools available; ask only for a read-only check, then inspect indexes, reads, reply, tool activity, worktree, goal and memory versions. A controlled provider separately tests rejection without body disclosure for cross-group reads. Record sanitized model, time, scenario, outcome and gaps separately; stop the service and preview afterwards.

### Memory library list and editor

Prepare the environment as described in [Browser checks](#browser-checks). Build and run these checks separately on the candidate and the actual merged version:

```sh
pnpm typecheck
pnpm exec vitest run tests/i18n.test.ts tests/memory.test.ts tests/memory-api.test.ts
pnpm build
pnpm test:e2e tests/browser/memory.spec.ts
pnpm test:e2e tests/browser/branding.spec.ts tests/browser/workbench-focus.spec.ts tests/browser/project-navigation.spec.ts tests/browser/split-persistence.spec.ts
```

Use a separate local test project, isolated project and global memory, and synthetic entries. Do not access everyday memory or call an external model. Follow the [usage guide](usage.en.md#memory) to search, create, edit, cancel, delete, refresh and open an entry from Task materials. Record the build version, entry point and reproduction steps. Capture the actual workbench in Chinese and English on desktop, alongside Chat in a real split layout, and at 360/390 px. Include the list, open filter menu, editor and delete confirmation. Check that nine typical short entries are readable at 1366×768 and that one list request returns bounded excerpts without per-row body requests. The default API view, Agent search and automatic index must not contain excerpts.

Distinguish real API reads and writes from injected failures. For creation, editing and deletion, simulate missing or unusable receipts. Verify that failed checks can be retried, drafts are retained, and duplicate submission is blocked until a read succeeds. Checking must not replay the write. Also verify duplicate submission protection during writes, stale version protection and focus return. Report any scenarios not verified.

To save browser evidence separately, give the memory browser suite a dedicated absolute output directory, for example:

```sh
PIDONE_MEMORY_LIBRARY_EVIDENCE=/tmp/pidone-memory-library-evidence pnpm test:e2e tests/browser/memory.spec.ts
```

**Isolated walkthrough.** After building, run `PIDONE_MEMORY_LIBRARY_PREVIEW=1 HOST=127.0.0.1 PORT=4410 pnpm exec tsx tests/e2e-server.ts` (choose a free loopback port; in a managed preview, set only the flag and keep the assigned `HOST` and `PORT`, without setting `PIDONE_E2E_PORT`). Open `/` to enter the board at `/projects/P-000000000001`. Choose **Memory library** in the sidebar, browse the Main tab and search for `归档` to locate a match near the end of a long entry. In Chat, open the **社区夜间步行地图 · 试用会话** conversation and choose **Split with memory library**; no message is needed. On the board, open the paused task **复核社区步行地图** → **Team** → **Run details** → **Resources used**. Expand **北门照明巡查** to check Tuesday's snapshot, then choose **Open current entry** to see Friday's text. Samples use separate temporary project and global memory, reset on restart, and do not access everyday memory or call an external model. Stop the service after review and do not expose its test routes to the network.

### Main memory proposal cards

Run `pnpm exec vitest run tests/i18n.test.ts` and `pnpm exec vitest run tests/memory.test.ts tests/memory-api.test.ts`, then `pnpm build` and `pnpm test:e2e tests/browser/memory.spec.ts`. Set `PIDONE_MEMORY_PROPOSALS_EVIDENCE=<separate output directory>` to also save `memory-proposals-*.png` for both desktop languages, actual 320px split, 360/390px, definite failures and unknown results. The browser fixture injects failures and delays; acceptance, rejection and library readback use the real API.

To try the built workbench, run `PIDONE_MEMORY_PROPOSALS_PREVIEW=1 HOST=127.0.0.1 PORT=4410 pnpm exec tsx tests/e2e-server.ts` (choose a free loopback port, or keep the assigned HOST/PORT in a managed preview). Open `/__test/memory-proposals/preview` for **记忆确认试用 · 三种操作 / Memory decisions**, then select **记忆确认试用 · 长文对照 / Memory comparison** from the Chat header’s conversation list. Follow the [usage guide](usage.en.md#memory) to verify all three operations, global scope, changed titles and empty content. Try the split divider at 320px, 360/390px viewports, switching languages, and keyboard confirmation and rejection. Decisions affect isolated data; restart the preview to reset the samples. Both project and global memory are isolated from everyday data, and there is no need to send a message or call an external model. Keep the fixture on loopback and stop it when finished.

### Session list and permanent deletion

```sh
pnpm exec vitest run tests/main-session-delete.test.ts tests/i18n.test.ts
pnpm build
pnpm test:e2e tests/browser/chat-sessions-v3.spec.ts tests/browser/chat-session-actions-v5.spec.ts tests/browser/chat-session-copy.spec.ts tests/browser/chat-session-delete.spec.ts --workers=1
pnpm exec tsx scripts/verify-main-session-restart.ts test-results/main-session-restart.json
```

The browser tests use the actual workbench in an isolated project. In addition to [session naming](#session-naming-and-memory-handoff), check the regular list and cross-category search, current and unselected rows, Task’s two direct actions, and opening and closing the Main toolbar with mouse, keyboard and touch, including focus return. Record the same long-title row in three states: default, showing only `⋯`, and toolbar open. Compare title width, row height (40 px on desktop), sidebar width and neighboring row positions, and check for horizontal overflow. In standalone desktop, an actual 320 px split Chat pane, 360/390 px touch layouts and a short viewport, check placement on the first and last rows. Move the pointer into the toolbar and hit-test all four actions; hints must not block adjacent buttons. Retain real clipboard, inline confirmation, deletion refusal, draft isolation and live update checks. Build the candidate and merged versions separately and recheck the merged version at the actual running entry. Record the build version, screenshots or dimensions, and results; prototype evidence does not replace the workbench check.

For repeatable session rename screenshots and measurements, build and run the same loopback fixture:

```sh
PIDONE_SESSION_PICKER_PREVIEW=1 PIDONE_SESSION_SOFT_SELECT_CAPTURE=after pnpm test:e2e tests/browser/chat-session-soft-select-evidence.spec.ts --workers=1
```

This writes list, toolbar, editor and post-cancel screenshots and `geometry.json` to `test-results/session-soft-select/after/` by default. It covers Chinese and English desktop, the actual 320 px split pane, and 360/390 px touch layouts. Set `PIDONE_SESSION_SOFT_SELECT_OUTPUT` to change the parent directory; managed checks also accept `PIDONE_DELIVERY_OUTPUT_DIR`. For a baseline comparison, build the older application source in a separate directory, reuse the current capture test and `tests/e2e-server.ts` session list fixture, and set `PIDONE_SESSION_SOFT_SELECT_CAPTURE=before`. This mode records the measurements without asserting the new styles. Run [session naming](#session-naming-and-memory-handoff) separately for name suggestions.

The restart check uses the production CLI and Chromium: open the Main toolbar, select the trash icon and submit a real deletion with ✓ in the same row. Then stop the service and start a new process with the same isolated project and database. The JSON record covers the old link, session list, search, message center, and reads and writes using the old ID. Build first if running the restart check on its own. Use an existing output directory, or omit the path to print to the terminal. These checks use neither your regular projects nor a paid model.

For a manual preview, build and run `PIDONE_SESSION_PICKER_PREVIEW=1 HOST=127.0.0.1 PORT=4410 pnpm exec tsx tests/e2e-server.ts` on a free port, then open `/__test/session-picker/preview`. Open the Chat session list. On the long-title row, hover and click `⋯`, or just tap the time on touch, and check that the toolbar does not move the row. Try Tab, Enter or Space, Up and Down, and Escape. Delete only the disposable fixture session labeled `可永久删除的空闲 Main 会话`: first open the trash confirmation and cancel, then reopen it and submit with ✓. For name suggestions use the separate controlled preview under [Session naming](#session-naming-and-memory-handoff). Keep the test service on loopback, locally or in a managed preview, and stop it when finished. For everyday use, see [Chat session actions](usage.en.md#chat-input-and-reference-materials) and [Permanently delete a Main session](usage.en.md#permanently-delete-a-main-session).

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

`tests/browser/task-detail-benchmark.spec.ts` uses 500 public events, about 600,000 output characters and three executors. Use the same machine, Node, headless Chromium version, production build, Simplified Chinese locale and 1440×1000 viewport. Run serially without concurrent builds or competing load. The card must show the fixture's latest entry to prove a warm cache. Each round holds only the background GET started when opening details, verifies it started, then releases it and waits for the response after sampling. Cold loading and errors are covered separately, not timed.

```sh
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
pnpm build # the isolated service serves dist/web directly
PIDONE_BROWSER_BUILD=$(git rev-parse HEAD) PLAYWRIGHT_JSON_OUTPUT_FILE=/absolute/path/candidate.json \
  pnpm test:e2e tests/browser/task-detail-benchmark.spec.ts tests/browser/completed-board.spec.ts \
    --grep 'warm task and team|single coordinate' --workers=1 --trace=off --reporter=line,json
```

To compare this fix, check out `27171afd9385f81b611f593a4b639d6f50079484` in a detached worktree. Copy only `tests/e2e-server.ts`, `tests/browser/task-detail-benchmark.spec.ts` and `tests/browser/completed-board.spec.ts` from the candidate, not any production source. Build the baseline from its lockfile and the same Node, then use the same command with `PIDONE_BOARD_HIT_BASELINE=1` and a separate JSON output path. The baseline flag changes test expectations only: it allows the old Team layout and expects ordinary clicks to open but clicks in tag gaps or trailing space to miss. In the JSON reporter output, `body` contains the Base64 data for the `task-detail-benchmark.json` and `board-hit-coordinates.json` attachments. Screenshots are under `results/` in the isolated `output` path printed by the command. Record the actual build revision or worktree patch and bundle names and keep the evidence before removing the baseline worktree.

- **First task view:** Five rounds each at normal CPU and 4× CDP CPU throttling. Measure from the real click until the same task's title, goal, actual progress and actionable close button are first visible together, then two more `requestAnimationFrame` callbacks for the paint opportunity (not physical presentation). Keep each sample, medians, and counts and durations of Long Tasks (≥50 ms) overlapping the click-to-paint-opportunity interval. Verify the candidate lays out no Team log rows before the first visit.
- **First Team visit:** Five rounds at normal CPU. From the Team tab click, the latest log must be inside the clipped log viewport (an overscan row does not count), together with the task heading and actionable close button. The median paint opportunity by the same measure must be ≤100 ms. Compare only under the recorded conditions; this is not a latency promise for other devices.
- **Functional regression:** After building, run `pnpm test:e2e tests/browser/completed-board.spec.ts tests/browser/workbench.spec.ts tests/browser/task-team.spec.ts --grep 'completed board|single coordinate|completed-card controls|cached details stay responsive|first Team visit shows|live SSE follows|historical reader keeps|updates while task tab' --workers=1` to check real click coordinates, independent controls, focus return, bound review version, cache refresh and Team state.

**Isolated manual check:** Build and start `PIDONE_BOARD_DETAILS_PREVIEW=1 HOST=127.0.0.1 PORT=4410 pnpm exec tsx tests/e2e-server.ts` (pick a free port, or use the assigned HOST/PORT in a managed preview). Open `/` or `/__test/board-details/preview`. In **Completed**, find `调整 README 的工作台入口图标` and `修复交付摘要在看板的显示`; at 360px, scroll horizontally within the board to reach the column. Click between the tags or to their right, then close and try the tag filter, `+1` and the copy icon. In **In progress**, open `大日志详情 · 500 条公开事件`, check the goal and progress, then select **Team** to see `LARGE-LOG-LATEST`. Filter or open a log, switch to Task and return. The service uses controlled samples only; keep it on loopback and stop it afterward.

After building, test compact detail reflow with equivalent CSS viewports and real Chromium zoom respectively:

```sh
pnpm exec playwright test tests/browser/task-detail-reflow.spec.ts
PIDONE_DETAIL_REAL_ZOOM=1 pnpm exec playwright test tests/browser/task-detail-reflow.spec.ts tests/browser/z-chat.spec.ts -g 'compact detail|chosen prototype'
```

The first changes CSS viewport at 100% zoom for narrow, short and resizing cases. The second uses full Chromium headless and a temporary extension calling `chrome.tabs.setZoom(1.5)`, asserting a 960 CSS-pixel viewport, DPR 1.5 and `visualViewport.scale` 1 in a 1440×1000 window; it uses neither CSS `zoom` nor pinch zoom.

[Historical measurements](validation.md#历史实测大日志复测非当前保证) retain their original conditions. They did not hold a background refresh or compare 4× CPU throttling, so do not compare them directly with this benchmark.

## Historical evidence

The [original Chinese historical records](validation.md#历史验收记录), including linked CSVs and the [model settings record](model-settings-validation.md), retain their original language, versions, conditions and evidence paths. Some historical observations are also labelled in the current-method sections; do not infer present results from them. Prior `.pidone/` paths are local evidence, not portable links. Real-model runs and historical experiments were not rerun merely by editing these guides.
