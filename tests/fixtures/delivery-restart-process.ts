import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { buildServer } from "../../src/server/app.js";
import { serviceConfig } from "../../src/server/config.js";
import { acquireServiceOwnership, prepareServiceRoot, ProjectRegistry } from "../../src/server/project-registry.js";
import { ProjectRuntimeManager } from "../../src/server/project-runtime.js";
import { Runtime } from "../../src/server/runtime.js";
import type { Role } from "../../src/shared/contracts.js";
import { controlledFactory, invoke, toolData } from "../fakes.js";
import { writeFixturePlan } from "../helpers.js";

export type ProcessObservation =
  | { kind: "ready" }
  | { kind: "call"; role: Role; event: string; taskId: string | null; sessionId: string }
  | { kind: "error"; message: string };

const [data, port] = process.argv.slice(2) as [string, string];
const config = prepareServiceRoot(serviceConfig(Number(port), data, join(data, "pi")));
const release = acquireServiceOwnership(config);
const registry = new ProjectRegistry(config);
const observe = (message: ProcessObservation) => process.send?.(message);

// Only the model's behavior is controlled. The project manager opens/closes the
// real disk Store, and all authority comes from the ordinary Workbench routes.
const projects = new ProjectRuntimeManager(config, registry, (project, store) => {
  const { factory } = controlledFactory(project, store, async (input, text, signal) => {
    const start = /^Review inventory (alpha|bravo|charlie)$/.exec(text);
    const event = start ? { event: "inventory_scope" } : JSON.parse(text);
    observe({ kind: "call", role: input.role, event: event.event, taskId: input.taskId, sessionId: input.sessionId });
    const call = async <T>(name: string, args: unknown) => toolData<T>(await invoke(input, name, args, signal));
    try {
      if (input.role === "main") {
        if (start) {
          await call("review_task_scope", { scope: text });
        } else if (event.event === "question_answer" && event.question.purpose === "task-scope") {
          const scope = /^Review inventory (alpha|bravo|charlie)$/.exec(event.question.content);
          assert.ok(scope);
          const slug = scope[1]!;
          const { changeName, writeDirectory } = await call<{ changeName: string; writeDirectory: string }>("prepare_task_plan", { scopeId: event.question.id, actionSlug: "test-task" });
          await writeFixturePlan(writeDirectory, `Execute the ${slug} inventory CLI and verify its report`);
          await writeFile(join(writeDirectory, ".openspec.yaml"), "schema: spec-driven\n");
          const capability = join(writeDirectory, "specs", `inventory-${slug}`);
          await mkdir(capability, { recursive: true });
          await writeFile(join(capability, "spec.md"), `## ADDED Requirements\n\n### Requirement: Report ${slug} inventory\nThe inventory CLI SHALL output the verified inventory.\n\n#### Scenario: Read the inventory\n- **WHEN** the user runs the inventory CLI\n- **THEN** the verified inventory is printed\n`);
          await call("propose_task", { scopeId: event.question.id, changeName, title: `Inventory ${slug}`,
            goal: `Provide a local ${slug} inventory report and CLI, not a running application.`,
            verification: "non_application", criteria: [`Open the ${slug} report and check the output of its CLI.`] });
        }
        return "";
      }

      const task = store.task(input.taskId!);
      const slug = task.title.split(" ")[1]!;
      assert.match(slug, /^(alpha|bravo|charlie)$/);
      const report = `inventory-${slug}.md`;
      const script = `check-${slug}.cjs`;
      const command = `node ${script}`;
      const writeReport = (count: number) => writeFile(join(task.worktree!, report), `# ${slug} inventory\n\nItems: ${count}\n`);
      if (input.role === "worker") {
        if (event.event === "delivery_review_worker") {
          assert.equal(input.implementationWorker, undefined);
          assert.notEqual(input.cwd, task.worktree);
          assert.equal(await readFile(join(input.cwd, report), "utf8"), `# ${slug} inventory\n\nItems: 1\n`);
          return "Opened the real candidate inventory without editing it.";
        }
        assert.equal(event.event, "worker_assignment");
        await writeReport(1);
        await writeFile(join(task.worktree!, script), [
          'const assert = require("node:assert/strict");',
          'const { execFileSync } = require("node:child_process");',
          `const text = require("node:fs").readFileSync(${JSON.stringify(report)}, "utf8");`,
          `assert.match(text, /^# ${slug} inventory\\n\\nItems: [123]\\n$/);`,
          'process.stdout.write(text);',
          // Observe the checkout from inside the real verification command, not from its phase label.
          'const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();',
          'console.log(`Checkout: ${git("rev-parse", "HEAD")} ${git("rev-parse", "--symbolic-full-name", "HEAD")}`);',
          '',
        ].join("\n"));
        await writeFile(join(task.changeRoot!, "tasks.md"), `# Tasks\n\n- [x] Produce and verify the ${slug} inventory\n`);
        return "Wrote the reviewed inventory report and executable CLI.";
      }

      assert.ok(!input.tools.some(tool => tool.name === "integrate"));
      const check = async (phase: "source" | "candidate" | "integrated") => {
        const result = await call<{ id: string; phase: string; exitCode: number; output: string }>("run_check", {
          name: `${slug} inventory CLI`, command, phase,
        });
        assert.equal(result.phase, phase);
        assert.equal(result.exitCode, 0, result.output);
        return result.id;
      };
      const document = async (description: string) => {
        const { materialId } = await call<{ materialId: string }>("register_delivery_material", { path: report });
        return { kind: "document", materialRef: materialId, title: `${slug} inventory report`, description };
      };
      if (event.event === "delivery_review_request") {
        assert.equal(event.kind, "run");
        const delegated = await call<{ accepted: boolean }>("delegate_worker", { name: "Inventory reader", objective: "Read the actual report",
          assignment: "Open the candidate report without writing", thinkingLevel: "low" });
        assert.equal(delegated.accepted, true);
        await call("submit_delivery", { evidence: [{ kind: "command", checkRef: await check("candidate"),
          title: "Requested CLI rerun", description: "Executed against the frozen candidate after restart." }] });
        return `The actual CLI reprinted the ${slug} inventory. No files were changed.`;
      }
      const record = store.currentDelivery(task.id)?.version;
      if (record?.synchronization) {
        const checkRef = await check("integrated");
        await call("submit_delivery", { evidence: [await document("Read the synchronized report after application."),
          { kind: "test", checkRef, title: "Independent CLI verification", description: "Executed after target application and task synchronization." }] });
        return "The synchronized inventory passed its independent CLI check.";
      }
      if (!task.implementationStarted) {
        assert.equal(event.event, "task_start");
        const delegated = await call<{ accepted: boolean }>("delegate_worker", { name: "Inventory author", objective: "Implement the reviewed inventory",
          assignment: "Write the report and CLI then complete the real OpenSpec TODO", thinkingLevel: "low" });
        assert.equal(delegated.accepted, true);
        return "";
      }
      assert.ok(["task_start", "task_continue"].includes(event.event), `Unexpected continuation ${event.event}`);
      if (event.delivery?.event === "delivery_changes_requested") {
        const feedback = event.delivery.feedback;
        assert.ok(feedback === "Verify and report 2 inventory items." || feedback === "Verify and report 3 inventory items.");
        await writeReport(feedback.includes("3") ? 3 : 2);
      }
      await check("source");
      await call("prepare_delivery", { message: `feat(delivery): deliver ${slug} inventory` });
      const checkRef = await check("candidate");
      await call("submit_delivery", { summary: `Read the verified ${slug} inventory.`, usage: `Open ${report} or execute ${command}.`,
        limitations: ["This is a local report, not a Web application."], unverified: [],
        evidence: [await document("Frozen directly from the candidate."),
          { kind: "test", checkRef, title: "Candidate CLI result", description: "Executed successfully on the prepared candidate." }] });
      return `Submitted the actual ${slug} inventory and candidate CLI results.`;
    } catch (error) {
      if (!signal.aborted) observe({ kind: "error", message: `${input.role} ${event.event}: ${error instanceof Error ? error.stack : String(error)}` });
      throw error;
    }
  });
  return new Runtime(project, store, factory);
});

const app = await buildServer(config, projects, { logger: false, onClose: async () => { registry.close(); release(); } });
let closing: Promise<void> | undefined;
const stop = () => {
  closing ??= app.close().then(() => process.disconnect?.()).catch(error => {
    console.error(error);
    process.exitCode = 1;
    process.disconnect?.();
  });
};
process.on("message", message => { if (message === "stop") stop(); });
process.once("disconnect", stop);
await app.listen({ host: config.host, port: config.port });
observe({ kind: "ready" });
