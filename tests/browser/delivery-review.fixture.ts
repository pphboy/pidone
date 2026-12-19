import { strict as assert } from "node:assert";
import { rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as dwell } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import type { Browser } from "playwright";
import type { DeliveryEvidenceInput } from "../../src/shared/delivery.js";
import { loadSettings } from "../../src/server/config.js";
import { Runtime } from "../../src/server/runtime.js";
import { Store } from "../../src/server/store.js";
import { freePort } from "../../src/server/preview.js";
import { controlledFactory, invoke, toolData } from "../fakes.js";
import { exec, gitProject, integrationInput, reviewedProposalFixture, tempDir, testConfig } from "../helpers.js";
import { attachFixtureRuntime, buildFixtureServer, fixtureApi, fixturePage } from "../project-server.js";

export const reviewTitle = "Browser delivery counter";
export const reviewQuestion = "Does this version reset when reloaded?";
export const reviewAnswer = "Reloading this candidate resets the counter. This answer is not an approval.";
export const reviewFeedback = "Use Clicks instead of Count, without changing the button or behavior.";
export const summary = (revision: number) => `Counter verified on candidate ${revision}.`;

const counterLabel = (revision: number) => revision === 1 ? "Count" : "Clicks";
const report = (revision: number) => `# Counter operation v${revision}\n\nClick **Increase** once to increment the counter.\n\nThe counter shows ${counterLabel(revision)}: 1.\n`;
export const sample = (revision: number) => `revision,counter\n${revision},0\n${revision},1\n`;
const testScript = `const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {label} = require('./site.cjs');
const page = readFileSync('counter.html', 'utf8');
assert.match(label, /^(Count|Clicks)$/);
if (process.argv[2]) assert.equal(label, process.argv[2], 'Official counter label did not match the expected value');
assert.ok(page.includes(label + ': 0'));
assert.ok(page.includes('++count'));
const report = readFileSync('counter.md', 'utf8');
assert.match(report, /Click \\*\\*Increase\\*\\* once/);
assert.equal(readFileSync('sample.csv', 'utf8'), 'revision,counter\\n' + (label === 'Count' ? '1,0\\n1,1\\n' : '2,0\\n2,1\\n'));
console.log('Counter files and initial value verified');
`;
const counterHtml = (label: string) => `<!doctype html><meta charset="utf-8"><title>Delivery Review Counter</title><h1>Delivery Review Counter</h1><button>Increase</button><p id="count">${label}: 0</p><script>let count=0; document.querySelector("button").onclick=()=>document.querySelector("#count").textContent="${label}: "+(++count);</script>`;
const site = (label: string) => `exports.label = ${JSON.stringify(label)};
if (require.main === module) {
  const page = require('node:fs').readFileSync(require('node:path').join(__dirname, 'counter.html'));
  require('node:http').createServer((_, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(page);
  }).listen(Number(process.env.PORT), process.env.HOST);
}
`;

async function recordCounter(browser: Browser, cwd: string, data: string) {
  const size = { width: 400, height: 220 };
  const context = await browser.newContext({ viewport: size, recordVideo: { dir: data, size } });
  const page = await context.newPage();
  const recording = page.video()!;
  try {
    // Record the same file the candidate serves. Save it before the source
    // checkpoint so the registration tool can read the pinned Git blob.
    await page.goto(pathToFileURL(join(cwd, "counter.html")).href);
    assert.equal(await page.locator("#count").textContent(), "Count: 0");
    await dwell(400); // Hold both visible states long enough to read in the clip.
    await page.getByRole("button", { name: "Increase" }).click();
    assert.equal(await page.locator("#count").textContent(), "Count: 1");
    await dwell(700);
  } finally { await context.close(); }
  await recording.saveAs(join(cwd, "counter.webm"));
  await recording.delete();
}

function gate() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
}

/** Real scoped HTTP/SSE, SQLite, Git, Preview and browser verification. Only
 * agent behavior is controlled. No delivery records or decisions are seeded. */
export async function openDeliveryFixture(browser: Browser | undefined, { failMergedCheck = false, listen, interactive = false, reviewEntry }: {
  failMergedCheck?: boolean;
  listen?: { port: number; host: string };
  interactive?: boolean;
  reviewEntry?: () => string | undefined;
} = {}) {
  const data = await tempDir();
  let project: string | undefined;
  let store: Store | undefined;
  let runtime: Runtime | undefined;
  let app: Awaited<ReturnType<typeof buildFixtureServer>> | undefined;
  const videoBrowser = failMergedCheck ? undefined : browser;
  const start = gate();
  const revise = gate();
  const verifyMerged = gate();
  const diagnostics: string[] = [];
  let shutdown: Promise<void> | undefined;
  const close = () => shutdown ??= (async () => {
    // Release controlled turns even on assertion failure before stopping children.
    start.resolve(); revise.resolve(); verifyMerged.resolve();
    try {
      if (app) await app.close();
      else await runtime?.close();
    } finally {
      try { store?.close(); }
      finally {
        await Promise.all([data, project].filter((path): path is string => !!path)
          .map(path => rm(path, { recursive: true, force: true })));
      }
    }
  })();
  try {
    const root = project = await gitProject();
    const head = async () => (await exec("git", ["rev-parse", "HEAD"], { cwd: root })).stdout.trim();
    const base = await head();
    const port = listen?.port ?? await freePort();
    const host = listen?.host ?? "127.0.0.1";
    const config = testConfig(root, data, port);
    const db = store = new Store(join(data, "workbench.sqlite"));
    const writeCounter = async (taskId: string, revision: number) => {
      const task = db.task(taskId);
      const label = counterLabel(revision);
      const cwd = task.worktree!;
      await Promise.all([
        writeFile(join(cwd, "site.cjs"), site(label)), writeFile(join(cwd, "check.cjs"), testScript),
        writeFile(join(cwd, "counter.html"), counterHtml(label)),
        writeFile(join(cwd, "counter.md"), report(revision)), writeFile(join(cwd, "sample.csv"), sample(revision)),
        writeFile(join(task.changeRoot!, "tasks.md"), "# Tasks\n\n- [x] Verify the actual counter\n"),
      ]);
      if (videoBrowser) {
        if (revision === 1) await recordCounter(videoBrowser, cwd, data);
        else await rm(join(cwd, "counter.webm"));
      }
    };
    const factory = controlledFactory(config, db, async (input, text, signal) => {
      if (input.role === "main") return "Recorded the reviewed implementation scope.";
      try {
        const event = JSON.parse(text);
        const task = db.task(input.taskId!);
        if (input.role === "worker") {
          assert.equal(event.event, "worker_assignment");
          await writeCounter(task.id, 1);
          return "Implemented the Web counter and sample files.";
        }
        const record = db.currentDelivery(task.id)?.version;
        const call = async <T>(name: string, args: unknown) => toolData<T>(await invoke(input, name, args, signal));
        const check = async (phase: string, command = "node check.cjs") => {
          const result = await call<{ id: string; exitCode: number; phase: string }>("run_check", { name: "Counter checks", command, phase });
          assert.equal(result.phase, phase);
          return result;
        };
        const passingCheck = async (phase: string) => {
          const result = await check(phase);
          assert.equal(result.exitCode, 0);
          return result.id;
        };
        const captureRun = async (revision: number, phase: "candidate" | "integrated") => {
          const { instanceId } = await call<{ instanceId: string }>("start_preview", { command: "node site.cjs" });
          const label = counterLabel(revision);
          const result = await call<{ id: string; instanceId: string; phase: string; exitCode: number }>("browser_check", {
            name: "Increase counter in the browser", steps: [
              { action: "text", selector: "#count", value: `${label}: 0` },
              { action: "click", selector: "button" },
              { action: "text", selector: "#count", value: `${label}: 1` },
            ],
          });
          assert.equal(result.phase, phase);
          assert.equal(result.instanceId, instanceId);
          assert.equal(result.exitCode, 0);
          return [
            { kind: "screenshot", checkRef: result.id, title: `Counter screenshot v${revision}`, description: "Captured after clicking Increase in a real browser." },
            { kind: "run", checkRef: result.id, instanceId, title: phase === "candidate" ? "Candidate browser run" : "Official browser run", description: "Checked initial value and a real click." },
          ];
        };
        if (event.event === "delivery_review_request") {
          assert.ok(record);
          assert.equal(event.version?.revision, record.revision);
          if (event.kind === "run") {
            await call("submit_delivery", { evidence: await captureRun(record.revision, "candidate") });
            return "Restarted and verified this candidate.";
          }
          if (!interactive) assert.equal(event.userRequest, reviewQuestion);
          return reviewAnswer;
        }
        if (record?.synchronization) {
          await verifyMerged.promise;
          signal.throwIfAborted();
          if (failMergedCheck) {
            // The unmodified v1 candidate uses Count; the independent formal check expects Clicks.
            const result = await check("integrated", "node check.cjs Clicks");
            assert.equal(result.exitCode, 1);
            return "The formal counter check failed after merge.";
          }
          const checkRef = await passingCheck("integrated");
          await call("submit_delivery", { evidence: [
            { kind: "test", checkRef, title: "Official counter checks", description: "Run independently after the merge and sync." },
            ...await captureRun(record.revision, "integrated"),
          ] });
          await call("finish_task", { summary: "Delivered the tested Web counter." });
          return "The merged app passed its independent verification.";
        }
        assert.equal(event.event, "task_start");
        const revision = event.delivery?.event === "delivery_changes_requested" ? 2 : 1;
        await (revision === 1 ? start.promise : revise.promise);
        signal.throwIfAborted();
        if (revision === 1) {
          await call("delegate_worker", { name: "Counter implementer", objective: "Implement the counter and its artifacts.",
            assignment: "Write the counter, guide, CSV sample and smoke test in the task worktree.", thinkingLevel: "low" });
          await runtime!.scope(task.id).workerJobs.drain();
          assert.equal(db.task(task.id).implementationStarted, true);
        } else await writeCounter(task.id, revision);
        await passingCheck("source");
        await call("prepare_delivery", integrationInput);
        const checkRef = await passingCheck("candidate");
        const guide = await call<{ materialId: string }>("register_delivery_material", { path: "counter.md" });
        const csv = await call<{ materialId: string }>("register_delivery_material", { path: "sample.csv" });
        let extra: DeliveryEvidenceInput | undefined;
        if (revision === 1 && videoBrowser) {
          const video = await call<{ materialId: string }>("register_delivery_material", { path: "counter.webm" });
          extra = { kind: "video", title: "Counter recording v1", description: "The browser recording shows Increase changing Count from 0 to 1.", materialRef: video.materialId };
        } else if (revision > 1) {
          const priorGuide = db.deliveryVersion(task.id, 1).evidence.find(item => item.kind === "document");
          assert.ok(priorGuide);
          extra = { kind: "comparison", title: "Counter guide comparison", description: "Read the original and revised counter instructions.",
            before: { kind: "document", title: "Original counter guide", materialRef: priorGuide.id },
            after: { kind: "document", title: "Revised counter guide", materialRef: guide.materialId } };
        }
        await call("submit_delivery", {
          summary: summary(revision), usage: "Open the preview and click Increase.",
          limitations: ["The count resets on reload."], unverified: ["Other browsers were not checked by TaskLead."],
          evidence: [
            ...await captureRun(revision, "candidate"),
            { kind: "document", title: `Counter guide v${revision}`, description: "Read the candidate’s instructions.", materialRef: guide.materialId },
            { kind: "file", title: `Counter sample v${revision}`, description: "Download the candidate’s sample values.", materialRef: csv.materialId },
            { kind: "test", title: "Candidate counter checks", description: "Executed in the candidate worktree.", checkRef },
            { kind: "command", title: "Candidate command transcript", description: "Output from the same real check.", checkRef },
            ...(extra ? [extra] : []),
          ],
        });
        return `I verified candidate ${revision} and submitted it for review.`;
      } catch (error) {
        if (!signal.aborted) diagnostics.push(error instanceof Error ? error.stack ?? error.message : String(error));
        throw error;
      }
    });
    // Use an isolated model identity for configuration and confirmation, not
    // the developer's Pi model catalog. Actual turns still use the fixture.
    // Initialize the role file before concurrent default selection.
    await loadSettings(config);
    const settings = factory.factory.modelSettingsStore;
    settings.save({ expectedRevision: settings.read().revision, protocol: "anthropic", modelId: "counter-fixture",
      baseUrl: "http://127.0.0.1:9", apiKey: "offline-fixture" });
    const connection = settings.read().models[0]!;
    const resolveFixtureModel = factory.factory.resolveModel;
    factory.factory.resolveModel = async (profile) => ({ ...await resolveFixtureModel(profile), connection });
    const active = runtime = new Runtime(config, db, factory.factory);
    app = await buildFixtureServer(config, db, { logger: false, closeRemainingConnections: true });
    attachFixtureRuntime(app, active, { closeWithServer: true });
    if (reviewEntry) app.addHook("onRequest", async (request, reply) => {
      if ((request.method !== "GET" && request.method !== "HEAD") || request.url !== "/") return;
      reply.header("Cache-Control", "no-store");
      const taskId = reviewEntry();
      if (!taskId) return reply.code(503).type("text/plain").send("Preparing the review fixture.");
      return reply.redirect(`${fixturePage}?${new URLSearchParams({ task: taskId, delivery: "1" })}`, 302);
    });
    await app.listen({ port, host });
    const origin = `http://127.0.0.1:${port}`;
    const session = db.createSession("Counter Main");
    const { proposalId } = await reviewedProposalFixture(active, session.id, {
      title: reviewTitle, goal: "Build a Web counter with a downloadable sample and a Markdown guide.",
      criteria: ["Increase changes the counter from 0 to 1", "Reviewers can read the guide and download the sample"],
      verification: "web",
    });
    // The shared reviewed-plan helper generates a valid reviewed OpenSpec plan.
    // Runtime installs it in the task worktree during the real confirm route.
    return {
      origin, api: origin + fixtureApi, page: origin + fixturePage, session, proposalId,
      start, revise, verifyMerged, close, base, head, diagnostics,
      stopCandidate: (taskId: string) => active.previews.stop(taskId),
    };
  } catch (error) {
    await close();
    throw error;
  }
}
