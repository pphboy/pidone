import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as pollDelay } from "node:timers/promises";
import type { DeliveryDetail } from "../src/shared/delivery.js";
import type { ExecutionTeam } from "../src/shared/execution-presets.js";
import type { TaskView } from "../src/shared/contracts.js";
import { initializeAgentProcessEnvironment } from "../src/server/agent-environment.js";
import { openDeliveryFixture, reviewQuestion } from "./browser/delivery-review.fixture.js";

// Managed preview is deliberately a test entry, not an application mode or route.
const port = Number(process.env.PORT ?? 4410);
const host = process.env.HOST ?? "127.0.0.1";
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Provide a valid PORT");
if (host !== "127.0.0.1") throw new Error("HOST must be 127.0.0.1 for the isolated review fixture");
const agentDir = await mkdtemp(join(tmpdir(), "pidone-review-agent-"));
process.env.PI_CODING_AGENT_DIR = agentDir;
// Keep real OpenSpec validation local, as in the Vitest and delivery fixtures.
process.env.OPENSPEC_TELEMETRY = "0";
initializeAgentProcessEnvironment();

const stop = new AbortController();
const halt = () => stop.abort();
process.on("SIGINT", halt);
process.on("SIGTERM", halt);
let readyTask: string | undefined;
let fixture: Awaited<ReturnType<typeof openDeliveryFixture>> | undefined;
try {
  // Interactive preview retains real browser checks and screenshots; only the
  // separate recorded clip (and its extra Chromium launch) is unnecessary here.
  fixture = await openDeliveryFixture(undefined, { listen: { port, host }, interactive: true, reviewEntry: () => readyTask });
  const { api, session, proposalId } = fixture;
  const choices = await fetch(`${api}/execution-team-candidates`, { signal: stop.signal });
  if (!choices.ok) throw new Error(await choices.text());
  const { defaults: { taskLead, worker }, issues } = await choices.json() as { defaults: ExecutionTeam; issues: unknown[] };
  if (!taskLead.model || !worker.model) throw new Error(JSON.stringify(issues));
  const team = { taskLead: { model: taskLead.model, skillIds: taskLead.skillIds }, worker: { model: worker.model, skillIds: worker.skillIds } };
  const response = await fetch(`${api}/sessions/${session.id}/confirm`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ proposalId, action: "confirm", approval: "human", team }),
    signal: stop.signal,
  });
  if (!response.ok) throw new Error(await response.text());
  const { id } = await response.json() as TaskView;
  fixture.start.resolve();
  fixture.revise.resolve();
  fixture.verifyMerged.resolve();

  const wait = AbortSignal.any([stop.signal, AbortSignal.timeout(40_000)]);
  while (true) {
    if (fixture.diagnostics.length) throw new Error(fixture.diagnostics.join("\n"));
    const task = await fetch(`${api}/tasks/${id}`, { signal: wait });
    if (!task.ok) throw new Error(await task.text());
    const { status, pauseReason } = await task.json() as TaskView;
    if (status === "pending_review") break;
    if (status === "failed" || status === "paused") throw new Error(pauseReason ?? status);
    await pollDelay(100, undefined, { signal: wait });
  }
  const delivery = await fetch(`${api}/tasks/${id}/deliveries/1`, { signal: wait });
  if (!delivery.ok) throw new Error(await delivery.text());
  const { version, current, review } = await delivery.json() as DeliveryDetail;
  if (!current || version.phase !== "pending_review" || !review?.canApprove || !review.canRequestChanges)
    throw new Error("Fixture v1 is not ready for human review");
  const workbench = await fetch(fixture.page, { signal: wait });
  if (!workbench.ok) throw new Error("Workbench assets are missing; run pnpm build before starting the preview");
  await workbench.body?.cancel();
  readyTask = id;
  console.log(`Isolated workbench: ${fixture.origin}/\nReady for review: ${fixture.page}?task=${id}&delivery=1\nSample question: ${reviewQuestion}`);
  if (!stop.signal.aborted) await new Promise<void>(resolve => stop.signal.addEventListener("abort", () => resolve(), { once: true }));
} catch (error) {
  if (!stop.signal.aborted) throw error;
} finally {
  try { await fixture?.close(); }
  finally { await rm(agentDir, { recursive: true, force: true }); }
}
