import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { homedir } from "node:os";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { registerSecret } from "../src/server/store.js";

// Reads literal assignments only. The shell function is never sourced/executed,
// and its credentials are passed only to the in-memory SDK provider.
export async function ccProfile(path = join(homedir(), ".bashrc")) {
  const lines = (await readFile(path, "utf8")).split("\n");
  const start = lines.findIndex((line) =>
    /^\s*(?:function\s+)?cc_opdsf\s*(?:\(\))?\s*\{/.test(line),
  );
  if (start < 0) throw new Error("未找到 cc_opdsf 函数");
  let end = start + 1;
  while (end < lines.length && !/^\s*}\s*$/.test(lines[end]!)) end++;
  const body = lines.slice(start, end + 1).join("\n");
  const get = (name: string) => {
    const match = body.match(
      new RegExp(
        "\\b" + name + "\\s*=\\s*(?:'([^']*)'|\"([^\"\\n]*)\"|([^\\s;\\\\]+))",
      ),
    );
    const value = match?.[1] ?? match?.[2] ?? match?.[3];
    if (!value || value.includes("$"))
      throw new Error(`cc_opdsf 的 ${name} 需要可读取的字面量配置`);
    return value;
  };
  const baseUrl = get("ANTHROPIC_BASE_URL"),
    key = get("ANTHROPIC_AUTH_TOKEN");
  registerSecret(key);
  const configuredModel = get("ANTHROPIC_MODEL");
  const model = configuredModel.replace(/\[1m\]$/i, "");
  const models = await ModelRuntime.create({ refreshOnCreate: false });
  const endpoint = new URL(baseUrl);
  const provider =
    endpoint.hostname === "opencode.ai"
      ? /(?:^|\/)go(?:\/|$)/.test(endpoint.pathname)
        ? "opencode-go"
        : "opencode"
      : "pidone-cc-test";
  models.registerProvider(provider, {
    name: "User supplied test interface",
    baseUrl,
    apiKey: key,
    api: "anthropic-messages",
    authHeader: true,
    models: [
      {
        id: model,
        name: model,
        api: "anthropic-messages",
        reasoning: true,
        input: ["text", "image"],
        contextWindow: configuredModel.endsWith("[1m]") ? 1_000_000 : 200_000,
        maxTokens: 16_384,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      },
    ],
  });
  return {
    models,
    provider,
    model,
    redact: (text: string) => text.replaceAll(key, "[REDACTED]"),
  };
}
