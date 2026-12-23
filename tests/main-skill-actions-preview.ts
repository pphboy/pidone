import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createServer } from "node:http";
import { once } from "node:events";
import { buildServer } from "../src/server/app.js";
import { serviceConfig, serviceModelSettingsFile } from "../src/server/config.js";
import { ExternalSkillCache } from "../src/server/external-skill-cache.js";
import { ExternalSkillsDiscovery, externalRoots } from "../src/server/external-skills.js";
import { prepareServiceRoot, ProjectRegistry } from "../src/server/project-registry.js";
import { ProjectRuntimeManager } from "../src/server/project-runtime.js";
import { ModelSettingsStore } from "../src/server/model-settings.js";
import type { MainSkillSearchResult, ProposeSkillActionInput } from "../src/shared/main-skill-actions.js";
import { anthropicTextResponse, anthropicToolResponse } from "./model-http.js";
import { gitProject, tempDir } from "./helpers.js";

const prefix = "fixture:skill:";
const requests: Record<string, { query: string; scope: "project" | "global"; action?: ProposeSkillActionInput["action"]; resume?: boolean }> = {
  choose: { query: "preview-project-guide", scope: "project" },
  reject: { query: "preview-reject-guide", scope: "project", action: "enable_main" },
  replace: { query: "preview-same-guide", scope: "project", action: "enable_main" },
  global: { query: "preview-global-guide", scope: "global" },
  partial: { query: "preview-partial-guide", scope: "global", action: "load_and_enable_main", resume: true },
  resume: { query: "preview-resume-guide", scope: "project", action: "use_once" },
  "resume-without-key": { query: "preview-resume-key-guide", scope: "project", action: "enable_main", resume: true },
  conflict: { query: "preview-conflict-guide", scope: "project", action: "enable_main" },
  disconnect: { query: "preview-disconnect-guide", scope: "project", action: "enable_main" },
};

export async function startMainSkillActionsPreview(port: number, host: string) {
  if (host !== "localhost" && host !== "127.0.0.1") throw new Error("Skill action preview requires loopback HOST");
  const project = await gitProject();
  const dir = await tempDir();
  const home = join(dir, "external-home");
  const service = prepareServiceRoot({ ...serviceConfig(port, join(dir, "service"), join(dir, "pi")),
    globalSkillCache: new ExternalSkillCache(new ExternalSkillsDiscovery("global", externalRoots({ scope: "global", home, env: {} }))),
  });
  const paths = new Map<string, string>();
  for (const [key, item] of Object.entries(requests)) {
    const folder = join(item.scope === "global" ? join(home, ".claude", "skills") : join(project, ".agents", "skills"),
      `${item.query}-${"long-source-segment-".repeat(8)}directory`);
    await mkdir(folder, { recursive: true });
    paths.set(key, join(folder, "SKILL.md"));
    await writeFile(paths.get(key)!, `---\nname: ${item.query}\ndescription: Isolated preview Skill.\n---\n\nPreview material: ${key}\n`);
  }
  const retained = join(home, ".claude", "skills", "preview-retained-guide");
  await mkdir(retained, { recursive: true });
  await writeFile(join(retained, "SKILL.md"), "---\nname: preview-retained-guide\ndescription: Existing global selection retained by preview loading.\n---\n");
  const counts = { proposalCalls: 0, continuationCalls: 0, mainRequests: 0 };
  let upstreamRequests = 0;
  const model = createServer(async (request, response) => {
    upstreamRequests += 1;
    if (request.method !== "POST" || !request.url?.startsWith("/v1/messages")) { response.writeHead(404).end(); return; }
    try {
      const buffers: Buffer[] = [];
      for await (const part of request) buffers.push(part);
      type Block = { type: string; text?: string; tool_use_id?: string; content?: Block[] | string };
      const body = JSON.parse(Buffer.concat(buffers).toString()) as { messages: { role: string; content: string | Block[] }[]; tools?: { name: string }[] };
      const blocks = (content: Block[] | string | undefined) => Array.isArray(content) ? content : [{ type: "text", text: content }];
      const text = (content: Block[] | string | undefined) => blocks(content).map(block => block.text ?? "").join("\n");
      const last = body.messages.at(-1)?.content;
      const input = text(last);
      const key = body.messages.slice().reverse().map(message => text(message.content)).find(value => value.trim().startsWith(prefix))?.trim().slice(prefix.length);
      const item = key && requests[key];
      let stream: string;
      const toolResult = blocks(last).find(block => block.type === "tool_result");
      const main = body.tools?.some(tool => tool.name === "search_skills");
      if (main) counts.mainRequests += 1;
      if (!main) stream = anthropicTextResponse("Controlled Skill action preview");
      else if (input.includes("Preview material: resume")) {
        counts.continuationCalls += 1;
        stream = anthropicTextResponse("Fixture resumed with the selected Skill material.");
      } else if (item && toolResult?.tool_use_id?.startsWith("toolu_search_")) {
        const { skills } = JSON.parse(text(toolResult.content)) as MainSkillSearchResult;
        const target = skills.find(skill => skill.name === item.query && skill.scope === item.scope && skill.ownership === "external");
        if (!target) throw new Error("Missing isolated Skill fixture");
        stream = anthropicToolResponse("propose_skill_action", { skillId: target.id, action: item.action, resume: item.resume }, "tool_use", `toolu_propose_${counts.proposalCalls}`);
      } else if (item && input.trim() === prefix + key) {
        counts.proposalCalls += 1;
        stream = anthropicToolResponse("search_skills", { scope: "all", query: item.query, refresh: true }, "tool_use", `toolu_search_${counts.proposalCalls}`);
      } else stream = anthropicTextResponse("Review the source and decide in the Skill card.");
      response.writeHead(200, { "Content-Type": "text/event-stream" }).end(stream);
    } catch (error) {
      console.error("Controlled Skill model fixture:", error);
      response.writeHead(500).end();
    }
  });
  model.listen(0, "127.0.0.1");
  await once(model, "listening");
  const address = model.address();
  if (!address || typeof address === "string") throw new Error("Skill fixture model address unavailable");
  const models = new ModelSettingsStore(serviceModelSettingsFile(service));
  models.save({ expectedRevision: 0, protocol: "anthropic", modelId: "controlled-skill-model", baseUrl: `http://127.0.0.1:${address.port}`, apiKey: "synthetic-offline-key" });
  models.close();
  const registry = new ProjectRegistry(service);
  const manager = new ProjectRuntimeManager(service, registry);
  const projectRecord = await manager.add(project);
  const runtime = await manager.start(projectRecord.id);
  const resources = runtime.factory.resources;
  const discovery = await resources.discovered();
  const retainedId = discovery.skills.find(skill => skill.name === "preview-retained-guide")!.id;
  await resources.loadGlobal([retainedId], discovery.revision);
  const managed = await resources.createSkill({ name: requests.replace!.query, description: "Original, managed source." });
  await resources.setRoleSkill("main", managed.id, true, managed.selectionVersion);
  const partialId = discovery.skills.find(skill => skill.name === requests.partial!.query)!.id;
  // Fail only the fixture's project save, after the production global commit.
  // No production hooks or response stubs: the real API resolves both steps.
  const projectSave = resources as unknown as { saveSelections(selections?: Record<string, { roles: { main: boolean } }>): Promise<void> };
  const saveSelections = projectSave.saveSelections.bind(resources);
  projectSave.saveSelections = async selections => {
    if (selections?.[partialId]?.roles.main) throw new Error("Fixture project write failed before commit");
    await saveSelections(selections);
  };
  const session = runtime.store.sessions()[0] ?? runtime.store.createSession("Main");
  const entry = `/projects/${projectRecord.id}?chat=${session.id}`;
  const app = await buildServer(service, manager, { logger: false, onClose: async () => {
    registry.close();
    model.closeAllConnections();
    await new Promise<void>(resolve => model.close(() => resolve()));
    await Promise.all([project, dir].map(path => rm(path, { recursive: true, force: true })));
  } });
  app.get("/__test/main-skill-actions/preview", (_request, reply) => reply.redirect(entry));
  app.get("/__test/main-skill-actions/info", () => ({ projectId: projectRecord.id, entry, prompts: Object.keys(requests).map(key => prefix + key), counts, upstreamRequests }));
  // Deliberately change the actual source *after* proposal; conflict/read-back
  // are still handled by the production decision route with real resource state.
  app.post("/__test/main-skill-actions/change-source", async () => {
    await writeFile(paths.get("conflict")!, `---\nname: ${requests.conflict!.query}\ndescription: Fixture changed after proposal.\n---\n\nNew body.\n`);
    return { changed: true };
  });
  const ownership = process.env.PIDONE_E2E_RUN;
  if (ownership) app.get("/__test/ready/" + ownership, () => ({ port, ownership }));
  try { await app.listen({ host, port }); }
  catch (error) {
    await app.close();
    if ((error as NodeJS.ErrnoException).code === "EADDRINUSE" && process.env.PIDONE_E2E_OUTPUT)
      await writeFile(join(process.env.PIDONE_E2E_OUTPUT, "conflict"), String(port));
    throw error;
  }
  console.log(`Controlled Skill action fixture: /__test/main-skill-actions/preview → ${entry}`);
  console.log("PiDone E2E server ready");
  for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => void app.close().then(() => process.exit(0)));
}
