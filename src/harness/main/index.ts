import { accessSync, constants, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export default function harness(pi: ExtensionAPI) {
  const instructions = readFileSync(new URL("./instructions.md", import.meta.url), "utf8").trim();
  if (!instructions) throw new Error("Main Harness instructions are empty");
  const skillPaths = ["openspec-explore", "openspec-propose"].map((name) => {
    const path = fileURLToPath(new URL(`./skills/${name}/SKILL.md`, import.meta.url));
    accessSync(path, constants.R_OK);
    return `- ${name}: ${path}`;
  });
  const workflowResources = ["## Main 的 OpenSpec 阶段资源", ...skillPaths].join("\n");
  pi.on("before_agent_start", (event) => {
    event.systemPromptOptions.sections.pidone_harness = `${instructions}\n\n${workflowResources}`;
  });
}
