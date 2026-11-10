import { readFileSync } from "node:fs";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export default function harness(pi: ExtensionAPI) {
  const instructions = readFileSync(new URL("./instructions.md", import.meta.url), "utf8").trim();
  if (!instructions) throw new Error("TaskLead Harness instructions are empty");
  pi.on("before_agent_start", (event) => {
    event.systemPromptOptions.sections.pidone_harness = instructions;
  });
}
