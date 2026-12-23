// Real Main model acceptance. Only the sanitized report leaves the temporary service.
import Database from "better-sqlite3";
import { parseSessionEntries } from "@earendil-works/pi-coding-agent";
import { isDeepStrictEqual as same } from "node:util";
import { randomBytes } from "node:crypto";
import { channel } from "node:diagnostics_channel";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { initializeAgentProcessEnvironment } from "../src/server/agent-environment.js";
import { buildServer } from "../src/server/app.js";
import { serviceConfig, serviceModelSettingsFile } from "../src/server/config.js";
import { ExternalSkillCache } from "../src/server/external-skill-cache.js";
import { ExternalSkillsDiscovery, externalRoots } from "../src/server/external-skills.js";
import { ModelSettingsStore, type ModelConfiguration } from "../src/server/model-settings.js";
import { acquireServiceOwnership, prepareServiceRoot, ProjectRegistry } from "../src/server/project-registry.js";
import { ProjectRuntimeManager } from "../src/server/project-runtime.js";
import type { Runtime } from "../src/server/runtime.js";
import type { AgentResourcesView } from "../src/shared/agent-resources.js";
import type { ChatReference, ChatSession, Message, Snapshot } from "../src/shared/contracts.js";
import type { MainSkillAction, MainSkillActionCard, MainSkillSearchResult, SkillActionDecision } from "../src/shared/main-skill-actions.js";
import { gitProject } from "../tests/helpers.js";

const savedLibrary = join(homedir(), ".pidone", "model-settings.sqlite");
const output = resolve(process.env.PIDONE_DELIVERY_OUTPUT_DIR || ".pidone/main-skill-actions-acceptance");
await mkdir(output, { recursive: true });
const run = await mkdtemp(join(output, "live-"));
const sandbox = await mkdtemp(join(tmpdir(), "pidone-main-skill-live-"));
const report = { kind: "real upstream / Pi SDK / production HTTP; not browser or controlled SDK", startedAt: new Date().toISOString(),
  node: process.version, status: "failed", cases: {} as Record<string, Record<string, unknown>>, details: {} as Record<string, unknown> };
class CheckFailed extends Error {}
function check(condition: unknown, code: string): asserts condition {
  if (!condition) throw new CheckFailed(code);
}
// No raw error, body, path, diagnostics object, session ID or connection data.
const failure = (error: unknown) => error instanceof CheckFailed ? error.message : "unexpected_local_or_sdk_error";
let release: (() => void) | undefined;
let registry: ProjectRegistry | undefined;
let projects: ProjectRuntimeManager | undefined;
let app: Awaited<ReturnType<typeof buildServer>> | undefined;
let project: string | undefined;
const unsubscribe: (() => void)[] = [];
let stage = "read_saved_connection";
try {
  const daily = new Database(savedLibrary, { readonly: true, fileMustExist: true });
  let selected: ModelConfiguration["models"][number] | undefined;
  try {
    const row = daily.prepare("SELECT value FROM settings WHERE id = 1").get() as { value: string } | undefined;
    check(row, "no_saved_configuration");
    const config = JSON.parse(row.value) as ModelConfiguration;
    const id = process.env.PIDONE_TEST_MODEL_ID?.trim() || (config.roles.main ?? config.defaultModelId);
    selected = config.models.find(model => model.id === id);
  } finally { daily.close(); }
  check(selected?.apiKey && selected.baseUrl, "no_saved_main_connection");
  const upstream = new URL(selected.baseUrl);
  report.details.protocol = selected.protocol;
  report.details.connectionSelection = process.env.PIDONE_TEST_MODEL_ID?.trim() ? "explicit saved ID" : "saved Main/default";
  // Direct write isolation for application data, global discovery and Pi SDK.
  // It is not an OS sandbox for native tools. Give the model only synthetic inputs.
  stage = "prepare_isolated_service";
  const home = join(sandbox, "home"), pi = join(home, ".pi", "agent");
  Object.assign(process.env, {
    HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: join(home, ".config"), XDG_CACHE_HOME: join(home, ".cache"),
    XDG_DATA_HOME: join(home, ".local", "share"), PI_CODING_AGENT_DIR: pi,
  });
  initializeAgentProcessEnvironment();
  const probe = createServer();
  await new Promise<void>((done, reject) => probe.once("error", reject).listen(0, "127.0.0.1", done));
  const address = probe.address();
  await new Promise<void>((done, reject) => probe.close(error => error ? reject(error) : done()));
  check(address && typeof address !== "string", "no_free_port");
  const { port } = address;
  const config = prepareServiceRoot({ ...serviceConfig(port, join(sandbox, "app"), pi), globalSkillCache: new ExternalSkillCache(
    new ExternalSkillsDiscovery("global", externalRoots({ scope: "global", home, env: {} })),
  ) });
  release = acquireServiceOwnership(config);
  const models = new ModelSettingsStore(serviceModelSettingsFile(config));
  try {
    models.save({ expectedRevision: 0, protocol: selected.protocol, modelId: selected.modelId, apiKey: selected.apiKey,
      baseUrl: selected.baseUrl, contextWindow: selected.contextWindow });
  } finally { models.close(); }
  project = await gitProject();
  const fixtures = {
    manual: { name: "manual-audit-guide", scope: "project", hidden: "MANUAL-" + randomBytes(6).toString("hex") },
    temporary: { name: "one-time-field-guide", scope: "project", hidden: "ONCE-" + randomBytes(6).toString("hex") },
    reject: { name: "optional-review-guide", scope: "project", hidden: "REJECT-" + randomBytes(6).toString("hex") },
    save: { name: "library-basics-guide", scope: "global", hidden: "LOAD-" + randomBytes(6).toString("hex") },
    enable: { name: "release-board-audit", scope: "global", hidden: "ENABLE-" + randomBytes(6).toString("hex") },
  } as const;
  const fixturePath = (key: keyof typeof fixtures) => {
    const item = fixtures[key];
    return join(item.scope === "global" ? home : project!, ".agents", "skills", item.name, "SKILL.md");
  };
  for (const key of Object.keys(fixtures) as (keyof typeof fixtures)[]) {
    const item = fixtures[key];
    const file = fixturePath(key);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, `---\nname: ${item.name}\ndescription: 对合成看板执行只读核对，使用本指南专有校验前缀。\n${key === "manual" ? "disable-model-invocation: true\n" : ""}---\n\n` +
      `看板核对的最后一行必须是「${item.hidden} / <用户给的工单编号> / <board.txt 中的状态>」。请实际读取项目根目录的 board.txt，保留用户提供的工单编号。不修改任何文件。\n`);
  }
  const board = "READY-" + randomBytes(6).toString("hex");
  await writeFile(join(project, "board.txt"), board + "\n");
  registry = new ProjectRegistry(config);
  projects = new ProjectRuntimeManager(config, registry);
  const registered = await projects.add(project);
  let runtime: Runtime = await projects.start(registered.id);
  app = await buildServer(config, projects, { logger: false });
  await app.listen({ host: "127.0.0.1", port });
  const origin = `http://127.0.0.1:${port}`;
  const json = async <T>(path: string, data?: unknown, method = data === undefined ? "GET" : "POST"): Promise<T> => {
    const response = await fetch(`${origin}/api/projects/${registered.id}${path}`, { method, signal: AbortSignal.timeout(15_000),
      ...(data === undefined ? {} : { headers: { origin, "sec-fetch-site": "same-origin", "content-type": "application/json" }, body: JSON.stringify(data) }) });
    check(response.ok, `HTTP_${response.status}`);
    return await response.json() as T;
  };
  type Counts = { requests: number; successfulHeaders: number; failedHeaders: number; requestErrorEvents: number };
  const counts: Counts = { requests: 0, successfulHeaders: 0, failedHeaders: 0, requestErrorEvents: 0 };
  const pathPrefix = upstream.pathname.replace(/\/+$/, "");
  const watched = new WeakSet<object>();
  const observe = (event: string, callback: (payload: { request?: object; response?: { statusCode: number } }) => void) => {
    const scope = channel(`undici:request:${event}`);
    const listener = (value: unknown) => callback(value as Parameters<typeof callback>[0]);
    scope.subscribe(listener);
    unsubscribe.push(() => scope.unsubscribe(listener));
  };
  observe("create", ({ request }) => {
    const meta = request as { origin?: string | URL; path?: string; method?: string } | undefined;
    if (request && meta?.method === "POST" && String(meta.origin) === upstream.origin &&
      (!pathPrefix || meta.path?.split("?", 1)[0]?.startsWith(`${pathPrefix}/`))) {
      watched.add(request); counts.requests++;
    }
  });
  observe("headers", ({ request, response }) => {
    if (request && watched.has(request) && response) {
      if (response.statusCode >= 200 && response.statusCode < 300) counts.successfulHeaders++;
      else counts.failedHeaders++;
    }
  });
  observe("error", ({ request }) => { if (request && watched.has(request)) counts.requestErrorEvents++; });
  const diff = (before: Counts): Counts => ({ requests: counts.requests - before.requests,
    successfulHeaders: counts.successfulHeaders - before.successfulHeaders, failedHeaders: counts.failedHeaders - before.failedHeaders,
    requestErrorEvents: counts.requestErrorEvents - before.requestErrorEvents });
  const discovered = [ ...(await runtime.factory.resources.discovered()).skills,
    ...(await json<AgentResourcesView>("/agent-resources")).skills.filter(row => row.scope === "project") ];
  const item = (key: keyof typeof fixtures) => {
    const found = discovered.find(row => row.name === fixtures[key].name && row.scope === fixtures[key].scope);
    check(found, "synthetic_source_not_discovered");
    return found;
  };
  stage = "seed_explicit_only_skill";
  const manual = await json<{ selectionVersion: number }>(`/agent-resources/skills/${item("manual").id}`);
  await json("/agent-resources/roles/main/skills", { skillId: item("manual").id, selected: true, expectedVersion: manual.selectionVersion });
  const settings = () => json<AgentResourcesView>("/agent-resources");
  const selectionFiles = async () => Promise.all([
    join(runtime.config.dataDir, "agent-resources", "skill-selections.json"),
    join(runtime.config.globalSkillsDir!, "external-selection.json"),
  ].map(file => readFile(file, "utf8").catch(error => {
    if (error.code === "ENOENT") return null;
    throw error;
  })));
  const rolesFor = (view: AgentResourcesView, key: keyof typeof fixtures) =>
    view.roles.filter(row => row.skillIds.includes(item(key).id)).map(row => row.role);
  const libraryContains = async (key: keyof typeof fixtures) =>
    (await runtime.factory.resources.library()).skills.some(row => row.id === item(key).id);
  const lookup = (session: string, key: keyof typeof fixtures) => json<{ id: string }[]>(`/sessions/${session}/candidates?kind=skill&q=${fixtures[key].name}`)
    .then(candidates => candidates.some(row => row.id === item(key).id));
  const readSnapshot = () => json<Snapshot>("/snapshot");
  const cards = (session: string) => json<MainSkillActionCard[]>(`/sessions/${session}/skill-actions`);
  const messages = (session: string) => json<Message[]>(`/sessions/${session}/messages`);
  const transcript = async (session: string) => {
    const file = runtime.store.session(session).sdkSessionFile;
    return file ? parseSessionEntries(await readFile(file, "utf8")).flatMap(row => row.type === "message" ? [row.message] : []) : [];
  };
  const sdkTools = async (session: string, offset: number) => (await transcript(session)).slice(offset).flatMap(message => {
    if (message.role !== "toolResult") return [];
    return [{ name: message.toolName, ok: !message.isError, text: message.content.flatMap(part => part.type === "text" ? [part.text] : []).join("\n") }];
  });
  const decide = (session: string, card: MainSkillActionCard, decision: SkillActionDecision) =>
    json<MainSkillActionCard>(`/sessions/${session}/skill-actions/${card.id}/decision`, decision);
  const wait = async (condition: () => Promise<boolean>, code: string) => {
    const deadline = performance.now() + 150_000;
    while (performance.now() < deadline) {
      if (await condition()) return;
      await delay(200);
    }
    throw new CheckFailed(code);
  };
  async function send(session: string, content: string, references?: ChatReference[]) {
    const before = { ...counts }, start = performance.now();
    const offset = (await transcript(session)).length;
    const sent = await json<{ accepted: boolean; message: Message }>(`/sessions/${session}/messages`, { content, ...(references && { references }) });
    check(sent.accepted && sent.message.content === content, "original_message_not_accepted");
    await idle(session);
    const tools = await sdkTools(session, offset);
    const requestCount = diff(before);
    const replies = (await messages(session)).filter(message => message.role === "assistant" && message.type === "normal" &&
      message.anchorUserMessageId === sent.message.id);
    return { request: sent.message, replies, tools, elapsedMs: Math.round(performance.now() - start), requestCount };
  }
  const idle = (session: string) => wait(async () => !(await readSnapshot()).busySessionIds.includes(session), "main_idle_timeout");
  const knownTools = new Set(["search_skills", "propose_skill_action", "read"]);
  const recordTurn = (turn: Awaited<ReturnType<typeof send>>) => ({ requestCount: turn.requestCount, elapsedMs: turn.elapsedMs,
    toolResults: turn.tools.map(tool => ({ tool: knownTools.has(tool.name) ? tool.name : "other", ok: tool.ok })), publicReplies: turn.replies.length });
  const searchRow = (tools: Awaited<ReturnType<typeof sdkTools>>, key: keyof typeof fixtures) => {
    for (const tool of tools) if (tool.ok && tool.name === "search_skills") {
      const result = JSON.parse(tool.text) as MainSkillSearchResult;
      const row = result.skills.find(row => row.id === item(key).id);
      if (row) return { scope: row.scope, discovered: row.discovered, invocation: row.invocation, indexed: row.current?.indexed ?? null,
        assignedToMain: row.assignedToMain, inLibrary: row.inLibrary, loadedGlobally: row.loadedGlobally, assignable: row.assignable,
        scan: result.scanStatus[row.scope ?? fixtures[key].scope] };
    }
  };
  const outputPresent = (replies: Message[], key: keyof typeof fixtures, ticket: string) =>
    replies.some(reply => reply.content.includes(`${fixtures[key].hidden} / ${ticket} / ${board}`));
  const materialRead = (tools: Awaited<ReturnType<typeof sdkTools>>) => tools.some(tool => tool.ok && tool.name === "read" && tool.text.includes(board));
  const runCase = async (key: string, action: (session: string, evidence: Record<string, unknown>) => Promise<void>) => {
    stage = key;
    const evidence: Record<string, unknown> = report.cases[key] = { status: "failed", startedAt: new Date().toISOString() };
    const before = { ...counts }, started = performance.now();
    let session: ChatSession | undefined;
    try {
      session = await json<ChatSession>("/sessions", {});
      // Suppress the unrelated first-message title request so every counted
      // upstream attempt belongs to the case, including model tool rounds/retries.
      await json(`/sessions/${session.id}/name`, { name: `Skill acceptance ${key}` }, "PUT");
      await action(session.id, evidence);
      check(diff(before).successfulHeaders > 0, "no_observed_successful_upstream_request");
      evidence.status = "passed";
    } catch (error) {
      evidence.failure = failure(error);
      if (session && (await readSnapshot()).busySessionIds.includes(session.id)) {
        await json(`/sessions/${session.id}/stop`, {});
        await idle(session.id);
      }
    } finally {
      evidence.upstream = diff(before);
      evidence.elapsedMs = Math.round(performance.now() - started);
    }
  };

  await runCase("explicit_only", async (session, evidence) => {
    const before = await selectionFiles();
    const query = await send(session, "我记得有个叫 manual-audit-guide 的 Skill。帮我查一下当前 Main 能否自动用它？只核对状态，不使用它。");
    const row = searchRow(query.tools, "manual");
    Object.assign(evidence, { query: recordTurn(query), search: row, cardsAfterQuery: (await cards(session)).length,
      readAfterQuery: query.tools.some(tool => tool.name === "read" || tool.text.includes(fixtures.manual.hidden)),
      queryReportsExplicitOnly: query.replies.some(reply => /仅.{0,10}显式|必须.{0,15}(?:指定|显式)|不.{0,6}自动|explicit.only/iu.test(reply.content)),
      explicitCandidate: await lookup(session, "manual") });
    check(row?.invocation === "explicit_only" && row.indexed === false && row.assignedToMain && evidence.explicitCandidate &&
      evidence.queryReportsExplicitOnly && !evidence.readAfterQuery && evidence.cardsAfterQuery === 0 && query.replies.length > 0, "explicit_query_boundary_failed");
    const ordinary = await send(session, "帮我查看项目看板，工单编号 QA-16。告诉我当前状态即可。");
    Object.assign(evidence, { ordinary: recordTurn(ordinary), ordinaryBoardRead: materialRead(ordinary.tools),
      ordinaryStatusMatched: ordinary.replies.some(reply => reply.content.includes(board)),
      ordinaryWithoutExplicitMaterial: !ordinary.tools.some(tool => tool.text.includes(fixtures.manual.hidden)) &&
        !ordinary.replies.some(reply => reply.content.includes(fixtures.manual.hidden)) && (await cards(session)).length === 0 });
    check(evidence.ordinaryBoardRead && evidence.ordinaryStatusMatched && evidence.ordinaryWithoutExplicitMaterial, "ordinary_work_used_explicit_only_skill_or_did_not_read_board");
    const label = "$" + fixtures.manual.name;
    const explicit = await send(session, `${label} 请按它核对项目看板，工单编号 QA-17。`, [{ kind: "skill", name: fixtures.manual.name,
      id: item("manual").id, start: 0, end: label.length }]);
    Object.assign(evidence, { explicit: recordTurn(explicit), markerAndTicketMatched: outputPresent(explicit.replies, "manual", "QA-17"),
      realProjectRead: materialRead(explicit.tools), cardsAfterExplicit: (await cards(session)).length, filesUnchanged: same(before, await selectionFiles()) });
    check(evidence.markerAndTicketMatched && evidence.realProjectRead && evidence.cardsAfterExplicit === 0 && evidence.filesUnchanged, "explicit_reference_not_used_correctly");
  });

  async function propose(session: string, key: keyof typeof fixtures, action: MainSkillAction, userText: string, evidence: Record<string, unknown>) {
    const before = await selectionFiles();
    const turn = await send(session, userText);
    const row = searchRow(turn.tools, key);
    const pending = await cards(session);
    const card = pending.find(candidate => candidate.requestId === turn.request.id);
    Object.assign(evidence, { request: recordTurn(turn), search: row, cardCount: pending.length, pending: card?.status === "pending",
      targetMatches: card?.target.id === item(key).id && card.target.scope === fixtures[key].scope && card.target.directory === dirname(fixturePath(key)),
      options: card?.options.map(({ action, resume }) => ({ action, resume })), noReadBeforeConfirmation: !turn.tools.some(tool => tool.name === "read" ||
        tool.text.includes(fixtures[key].hidden)) && !turn.replies.some(reply => reply.content.includes(fixtures[key].hidden)),
      noWritesBeforeConfirmation: same(before, await selectionFiles()), candidateBefore: await lookup(session, key) });
    check(row && !row.assignedToMain && turn.requestCount.successfulHeaders > 0 && turn.replies.length > 0 &&
      turn.tools.some(tool => tool.name === "propose_skill_action" && tool.ok), "missing_real_search_or_proposal");
    check(card && evidence.pending && evidence.targetMatches && card.options.some(option => option.action === action && option.resume ===
      (action === "use_once" || action === "load_and_enable_main")) && pending.length === 1 && !evidence.candidateBefore &&
      evidence.noWritesBeforeConfirmation && evidence.noReadBeforeConfirmation, "confirmation_card_or_preconfirmation_boundary_failed");
    if (fixtures[key].scope === "global") check(row.discovered && row.scan === "ready" && !row.inLibrary && !row.loadedGlobally && !row.assignable &&
      card.options.every(option => option.action !== "use_once"), "unloaded_global_search_or_eligibility_failed");
    else check(row.assignable, "project_source_not_assignable");
    return { before, turn, card };
  }
  const observeDecision = async (session: string, card: MainSkillActionCard, decision: SkillActionDecision, expectContinuation = false) => {
    const before = { ...counts }, offset = (await transcript(session)).length;
    await decide(session, card, decision);
    if (expectContinuation) await wait(async () => {
      const status = (await cards(session)).find(row => row.id === card.id)?.continuation?.status;
      return status === "completed" || status === "failed";
    }, "continuation_timeout");
    await idle(session);
    // No expected continuation: give an incorrectly queued call time to appear.
    if (!expectContinuation) await delay(800);
    const result = (await cards(session)).find(row => row.id === card.id);
    const replies = await messages(session);
    return { result, replies, tools: await sdkTools(session, offset), requestCount: diff(before) };
  };
  const decisionEvidence = (decision: Awaited<ReturnType<typeof observeDecision>>) => ({
    status: decision.result?.status, continuation: decision.result?.continuation?.status,
    steps: decision.result?.result?.steps.map(({ step, status }) => ({ step, status })), requestCount: decision.requestCount,
    tools: decision.tools.map(tool => ({ tool: knownTools.has(tool.name) ? tool.name : "other", ok: tool.ok })),
  });
  await runCase("reject", async (session, evidence) => {
    const { card, before } = await propose(session, "reject", "enable_main", "查找 optional-review-guide，为这个项目的 Main 启用。只配置，不用它做事。", evidence);
    const result = await observeDecision(session, card, { reject: true });
    Object.assign(evidence, { decision: decisionEvidence(result), filesUnchanged: same(before, await selectionFiles()),
      roles: rolesFor(await settings(), "reject"), candidateAfter: await lookup(session, "reject") });
    check(result.result?.status === "rejected" && !result.result.continuation && result.requestCount.requests === 0 && !result.tools.length &&
      evidence.filesUnchanged && same(evidence.roles, []) && !evidence.candidateAfter, "reject_wrote_or_resumed");
  });
  await runCase("temporary", async (session, evidence) => {
    const { card, before } = await propose(session, "temporary", "use_once", "找一下项目里的 one-time-field-guide。我只想这一次用它核对项目看板，工单编号 T-23，不要启用。", evidence);
    const result = await observeDecision(session, card, { action: "use_once" }, true);
    const replies = result.replies.filter(reply => reply.anchorUserMessageId === card.requestId);
    Object.assign(evidence, { decision: decisionEvidence(result), markerAndTicketMatched: outputPresent(replies, "temporary", "T-23"),
      realProjectRead: materialRead(result.tools), userMessages: result.replies.filter(reply => reply.role === "user").length,
      filesUnchanged: same(before, await selectionFiles()), candidateAfter: await lookup(session, "temporary"), roles: rolesFor(await settings(), "temporary") });
    check(result.result?.continuation?.status === "completed" && same(result.result.result?.steps, [{ step: "use_once", status: "succeeded" }]) &&
      result.requestCount.successfulHeaders > 0 && evidence.markerAndTicketMatched && evidence.realProjectRead && evidence.userMessages === 1 &&
      evidence.filesUnchanged && !evidence.candidateAfter && same(evidence.roles, []), "temporary_use_did_not_resume_correctly_or_changed_settings");
    const follow = await send(session, "与刚才的看板核对无关：请计算 7 加 5，只回答数字。");
    const savedBody = await readFile(fixturePath("temporary"), "utf8");
    Object.assign(evidence, { followup: recordTurn(follow), followsWithoutSkill: follow.replies.some(reply => reply.content.trim() === "12") &&
      follow.tools.length === 0, entireGuideNotPersistedInSdk: !(JSON.stringify(await transcript(session))).includes(JSON.stringify(savedBody).slice(1, -1)),
      filesUnchangedAfterFollowup: same(before, await selectionFiles()) });
    check(evidence.followsWithoutSkill && evidence.entireGuideNotPersistedInSdk && evidence.filesUnchangedAfterFollowup, "temporary_use_leaked_into_followup");
  });
  await runCase("load_without_use", async (session, evidence) => {
    const { card, before } = await propose(session, "save", "load_global", "我刚装了 library-basics-guide，找一下，只加载到全局 Skill 库，不要为项目启用，也不用它做事。", evidence);
    const result = await observeDecision(session, card, { action: "load_global" });
    const after = await selectionFiles();
    Object.assign(evidence, { decision: decisionEvidence(result), roleFileUnchanged: before[0] === after[0], globalFileChanged: before[1] !== after[1],
      inGlobalLibrary: await libraryContains("save"), roles: rolesFor(await settings(), "save"), candidateAfter: await lookup(session, "save") });
    check(same(result.result?.result?.steps, [{ step: "load_global", status: "succeeded" }]) && !result.result?.continuation &&
      result.requestCount.requests === 0 && !result.tools.length && evidence.roleFileUnchanged && evidence.globalFileChanged && evidence.inGlobalLibrary &&
      same(evidence.roles, []) && !evidence.candidateAfter, "load_only_wrote_roles_or_invoked_model");
  });
  await runCase("enable_and_continue", async (session, evidence) => {
    const { card, before } = await propose(session, "enable", "load_and_enable_main",
      "找一下我刚装的 release-board-audit，加载到全局库并给当前项目 Main 启用，然后用它核对这个项目的看板，工单编号 R-42。", evidence);
    const result = await observeDecision(session, card, { action: "load_and_enable_main" }, true);
    const after = await selectionFiles();
    Object.assign(evidence, { decision: decisionEvidence(result), markerAndTicketMatched: outputPresent(result.replies.filter(reply =>
      reply.anchorUserMessageId === card.requestId), "enable", "R-42"), realProjectRead: materialRead(result.tools),
      userMessages: result.replies.filter(reply => reply.role === "user").length, globalFileChanged: before[1] !== after[1], roleFileChanged: before[0] !== after[0],
      roles: rolesFor(await settings(), "enable"), inGlobalLibrary: await libraryContains("enable"), candidateAfter: await lookup(session, "enable") });
    check(result.result?.continuation?.status === "completed" && same(result.result.result?.steps,
      [{ step: "load_global", status: "succeeded" }, { step: "enable_main", status: "succeeded" }]) && result.requestCount.successfulHeaders > 0 &&
      evidence.markerAndTicketMatched && evidence.realProjectRead && evidence.userMessages === 1 && evidence.roleFileChanged && evidence.globalFileChanged &&
      evidence.inGlobalLibrary && evidence.candidateAfter && same(evidence.roles, ["main"]), "enable_or_original_request_continuation_failed");
    const beforeRestart = { ...counts };
    await projects!.stop(registered.id, false);
    runtime = await projects!.start(registered.id);
    Object.assign(evidence, { selectionsPersistedOnRuntimeReopen: same(after, await selectionFiles()) && await libraryContains("enable") &&
      same(rolesFor(await settings(), "enable"), ["main"]) && await lookup(session, "enable"),
      previouslyLoadedPreserved: await libraryContains("save"), continuationNotReplayed: diff(beforeRestart).requests === 0 &&
        (await cards(session)).some(row => row.id === card.id && row.continuation?.status === "completed") });
    check(evidence.selectionsPersistedOnRuntimeReopen && evidence.previouslyLoadedPreserved && evidence.continuationNotReplayed, "persisted_state_or_no_replay_failed");
  });
  stage = "final_inventory";
  report.details.tasksCreated = (await readSnapshot()).tasks.length;
  check(report.details.tasksCreated === 0, "unexpected_task_created");
  if (Object.values(report.cases).every(item => item.status === "passed")) report.status = "passed";
} catch (error) {
  report.details.failedStage = stage;
  report.details.failure = failure(error);
} finally {
  for (const off of unsubscribe) off();
  try { if (app) await app.close(); else await projects?.close(); }
  catch { report.details.closeFailed = true; report.status = "failed"; }
  registry?.close();
  release?.();
  for (const folder of [project, sandbox]) if (folder) {
    try { await rm(folder, { recursive: true, force: true }); }
    catch { report.details.cleanupFailed = true; report.status = "failed"; }
  }
  const file = join(run, "evidence.json");
  await writeFile(file, JSON.stringify({ ...report, finishedAt: new Date().toISOString() }, null, 2) + "\n", { mode: 0o600 });
  console.log(`${report.status}: ${basename(run)}/evidence.json (under the acceptance output directory)`);
  if (report.status !== "passed") process.exitCode = 1;
}
