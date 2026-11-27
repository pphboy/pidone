import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { realpath, rename } from "node:fs/promises";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

// Drive the installed CLI through its normal HTTP → model → Bash tool path.
// The loopback model captures the SDK tool result in its next request.
export async function assertPackagedAgent(url, sessionId, runtime) {
  let toolResult, missingResult, fixtureError;
  let removed = false;
  const backup = runtime.executable + ".agent-test";
  const provider = createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const { messages } = JSON.parse(Buffer.concat(chunks).toString());
    const replies = messages.filter(message => message.role === "tool");
    if (replies.length === 1 && !removed) {
      toolResult = replies[0].content;
      try {
        await rename(runtime.executable, backup);
        removed = true;
      } catch (error) {
        fixtureError = error;
        response.writeHead(500).end();
        return;
      }
    }
    if (replies.length >= 2) missingResult = replies[1].content;
    const delta = missingResult ? { role: "assistant", content: "Verified Git." } : {
      role: "assistant",
      tool_calls: [{ index: 0, id: "call_" + (replies.length + 1), type: "function", function: {
        name: "bash", arguments: JSON.stringify({ command: "command -v git && git --exec-path && git branch --show-current" }),
      } }],
    };
    const frame = (part, finish_reason) => "data: " + JSON.stringify({
      id: "package-test", model: "fixture", object: "chat.completion.chunk",
      choices: [{ index: 0, delta: part, finish_reason }],
    }) + "\n\n";
    response.writeHead(200, { "content-type": "text/event-stream" });
    response.end(frame(delta, null) + frame({}, missingResult ? "stop" : "tool_calls") + "data: [DONE]\n\n");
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
    await post("/api/models", {
      expectedRevision: 0, assignTo: "default", protocol: "openai", modelId: "fixture", apiKey: "local-test",
      baseUrl: `http://127.0.0.1:${provider.address().port}/v1`,
    });
    const messages = "/api/sessions/" + sessionId + "/messages";
    await post(messages, { content: "Run the packaged Git check." });
    const deadline = Date.now() + 30000;
    while (missingResult === undefined && !fixtureError && Date.now() < deadline) await delay(100);
    if (fixtureError) throw fixtureError;
    assert(toolResult, "Packaged Agent did not return a tool result: " + await (await fetch(url + messages)).text());
    const output = typeof toolResult === "string" ? toolResult : toolResult.map(block => block.text).join("\n");
    const lines = output.trim().split(/\r?\n/);
    // MSYS can shorten paths inside its installation to /cmd or /ucrt64.
    const program = lines[0].replaceAll("\\", "/").toLowerCase();
    const mounted = runtime.target === "win32-x64" && /^\/(?:cmd|ucrt64\/bin)\/git(?:\.exe)?$/.test(program);
    const located = runtime.target === "win32-x64"
      ? /\/runtime\/git\/win32-x64\/(?:cmd|ucrt64\/bin)\/git(?:\.exe)?$/.test(program)
      : program.endsWith("/runtime/git/linux-x64/bin/git");
    assert(mounted || located, "Agent invoked " + program);
    const helpers = lines.find(line => /git-core$/.test(line.trim()));
    assert(helpers, "Agent did not return its Git helper directory: " + output);
    assert.equal(await realpath(resolve(helpers.trim())), await realpath(runtime.execPath));
    assert(lines.includes("main"), "Agent did not read the project branch: " + output);
    assert.match(JSON.stringify(missingResult) ?? "", /PiDone 内置 Git 无法执行/);
  } finally {
    provider.closeAllConnections();
    await new Promise(done => provider.close(done));
    if (removed) await rename(backup, runtime.executable);
  }
}
