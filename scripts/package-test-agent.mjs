import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { access, mkdtemp, readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

// Drive the installed CLI through its normal HTTP → model → Bash tool path.
// The loopback model captures the SDK tool result in its next request.
export async function assertPackagedAgent(url, api, sessionId, hostGit, openSpecVersion, openSpecShim, openSpecEntry) {
  let toolResult, missingOpenSpecResult, nextOpenSpecResult, restoredOpenSpecResult;
  let fixtureError, scopeId, draft;
  let phase = "git";
  let removedEntry;
  const gates = await mkdtemp(join(tmpdir(), "pidone-openspec-shell-"));
  const shellReady = join(gates, "shell-ready");
  const shellResume = join(gates, "shell-resume");
  const shellPath = path => "'" + (process.platform === "win32" ? path.replaceAll("\\", "/") : path)
    .replaceAll("'", "'\\''") + "'";
  const toolText = reply => typeof reply.content === "string"
    ? reply.content : reply.content.map(block => block.text).join("\n");
  const provider = createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const { messages } = JSON.parse(Buffer.concat(chunks).toString());
    const replies = messages.filter(message => message.role === "tool");
    let call;
    try {
      if (phase === "git") {
        phase = "gitResult";
        call = { name: "bash", args: {
          command: "command -v git && git --version && git --exec-path && git branch --show-current && openspec --version",
        } };
      } else if (phase === "gitResult") {
        toolResult = toolText(replies.at(-1));
        phase = "done";
      } else if (phase === "scope") {
        phase = "scopeResult";
        call = { name: "review_task_scope", args: { scope: "Update the fixture file in a new task." } };
      } else if (phase === "scopeResult") {
        scopeId = JSON.parse(toolText(replies.at(-1))).questionId;
        phase = "scopeDone";
      } else if (phase === "scopeDone") {
        phase = "draftResult";
        call = { name: "prepare_task_plan", args: { scopeId, actionSlug: "test-task" } };
      } else if (phase === "draftResult") {
        draft = JSON.parse(toolText(replies.at(-1)));
        phase = "done";
      } else if (phase === "waitForOpenSpec") {
        phase = "missingOpenSpecResult";
        call = { name: "bash", args: {
          command: `printf ready > ${shellPath(shellReady)}; while [ ! -f ${shellPath(shellResume)} ]; do sleep 0.05; done; openspec --version`,
          timeout: 45,
        } };
      } else if (phase === "missingOpenSpecResult") {
        missingOpenSpecResult = toolText(replies.at(-1));
        phase = "nextOpenSpecResult";
        call = { name: "bash", args: { command: "printf 'Ordinary shell still runs.\\n'; openspec --version" } };
      } else if (phase === "nextOpenSpecResult") {
        nextOpenSpecResult = toolText(replies.at(-1));
        phase = "done";
      } else if (phase === "restoredOpenSpec") {
        phase = "restoredOpenSpecResult";
        call = { name: "bash", args: { command: "openspec --version" } };
      } else if (phase === "restoredOpenSpecResult") {
        restoredOpenSpecResult = toolText(replies.at(-1));
        phase = "done";
      }
    } catch (error) {
      fixtureError = error;
      response.writeHead(500).end();
      return;
    }
    const delta = call ? {
      role: "assistant",
      tool_calls: [{ index: 0, id: "call_" + (replies.length + 1), type: "function", function: {
        name: call.name, arguments: JSON.stringify(call.args),
      } }],
    } : { role: "assistant", content: "Package check complete." };
    const frame = (part, finish_reason) => "data: " + JSON.stringify({
      id: "package-test", model: "fixture", object: "chat.completion.chunk",
      choices: [{ index: 0, delta: part, finish_reason }],
    }) + "\n\n";
    response.writeHead(200, { "content-type": "text/event-stream" });
    response.end(frame(delta, null) + frame({}, call ? "tool_calls" : "stop") + "data: [DONE]\n\n");
  });
  provider.listen(0, "127.0.0.1");
  await once(provider, "listening");
  const post = async (path, payload) => {
    const result = await fetch(url + path, {
      method: "POST", headers: { "content-type": "application/json", origin: url },
      body: JSON.stringify(payload),
    });
    assert(result.ok, `POST ${path} returned ${result.status}: ${await result.text()}`);
  };
  try {
    await post(api + "/models", {
      expectedRevision: 0, assignTo: "default", protocol: "openai", modelId: "fixture", apiKey: "local-test",
      baseUrl: `http://127.0.0.1:${provider.address().port}/v1`,
    });
    const messages = api + "/sessions/" + sessionId + "/messages";
    await post(messages, { content: "Run the packaged Git check." });
    const waitFor = async predicate => {
      const deadline = Date.now() + 30000;
      while (!(await predicate()) && !fixtureError && Date.now() < deadline) await delay(100);
      if (fixtureError) throw fixtureError;
    };
    await waitFor(() => toolResult !== undefined);
    assert(toolResult, "Packaged Agent did not return a tool result: " + await (await fetch(url + messages)).text());
    const lines = toolResult.trim().split(/\r?\n/);
    assert(lines.includes(hostGit.version), "Agent did not use system Git: " + toolResult);
    const helpers = lines.find(line => /git-core$/.test(line.trim()));
    assert(helpers, "Agent did not return its Git helper directory: " + toolResult);
    assert.equal(await realpath(resolve(helpers.trim())), await realpath(hostGit.execPath));
    assert(lines.includes("main"), "Agent did not read the project branch: " + toolResult);
    assert(lines.includes(openSpecVersion), "Agent did not run bundled OpenSpec: " + toolResult);
    phase = "scope";
    await post(messages, { content: "Prepare the scope for an OpenSpec draft check." });
    await waitFor(() => !!scopeId);
    assert(scopeId, "Packaged Agent did not return a scope card");
    await post(api + "/sessions/" + sessionId + "/answers", { questionId: scopeId, optionIds: ["propose"] });
    await waitFor(() => !!draft);
    assert(draft?.writeDirectory, "Packaged server did not prepare an OpenSpec draft");
    assert.match(await readFile(join(draft.writeDirectory, ".openspec.yaml"), "utf8"), /schema: spec-driven/);
    // Remove each entry only after the same SDK shell has started.
    for (const [entry, diagnostic] of [
      [openSpecShim, /PiDone 内置 OpenSpec CLI 命令入口不可用/],
      [openSpecEntry, /PiDone 内置 OpenSpec CLI 无法执行/],
    ]) {
      missingOpenSpecResult = nextOpenSpecResult = restoredOpenSpecResult = undefined;
      await rm(shellReady, { force: true });
      await rm(shellResume, { force: true });
      phase = "waitForOpenSpec";
      await post(messages, { content: "Check OpenSpec while the packaged launcher is removed." });
      await waitFor(() => access(shellReady).then(() => true, () => false));
      await access(shellReady);
      await rename(entry, entry + ".agent-test");
      removedEntry = entry;
      await writeFile(shellResume, "");
      await waitFor(() => nextOpenSpecResult !== undefined);
      for (const result of [missingOpenSpecResult, nextOpenSpecResult]) {
        assert.match(result ?? "", diagnostic);
        assert.match(result, /Command exited with code 127/);
      }
      assert.match(nextOpenSpecResult, /Ordinary shell still runs\./);
      await rename(entry + ".agent-test", entry);
      removedEntry = undefined;
      phase = "restoredOpenSpec";
      await post(messages, { content: "Check OpenSpec again after its packaged launcher is restored." });
      await waitFor(() => restoredOpenSpecResult !== undefined);
      assert.equal(restoredOpenSpecResult?.trim(), openSpecVersion);
    }
  } finally {
    provider.closeAllConnections();
    await new Promise(done => provider.close(done));
    if (removedEntry) await rename(removedEntry + ".agent-test", removedEntry);
    await rm(gates, { recursive: true, force: true });
  }
}
