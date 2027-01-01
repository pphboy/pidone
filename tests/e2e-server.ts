import { dirname, join } from "node:path";
import { exec, tempDir, gitProject, taskFixture, writeFixturePlan, reviewedProposalFixture, previewTestTls, testConfig as serverConfig } from "./helpers.js";
import { appendFile, mkdir, readFile, writeFile, rm, rename } from "node:fs/promises";
import { createAgentSession, ModelRuntime, type AgentSessionEvent } from "@earendil-works/pi-coding-agent";
import { AgentFactory, type ActorInput } from "../src/server/agents.js";
import { controlledFactory, invoke } from "./fakes.js";
import { Store, newId, now } from "../src/server/store.js";
import { loadSettings, serviceConfig } from "../src/server/config.js";
import { prepareServiceRoot, ProjectRegistry } from "../src/server/project-registry.js";
import { ProjectRuntimeManager } from "../src/server/project-runtime.js";
import { Runtime } from "../src/server/runtime.js";
import { buildFixtureServer as buildServer } from "./project-server.js";
import { ServiceLogs } from "../src/server/logs.js";
import { attachFixtureRuntime as registerRuntimeRoutes } from "./project-server.js";
import type { Execution, MessageType, Proposal, Task, TaskEvent } from "../src/shared/contracts.js";
import { normalizeTagList, tagListSchema } from "../src/shared/contracts.js";
import { createServer } from "node:http";
import { createServer as createHttpsServer } from "node:https";
import { previewHttpsProxy } from "../scripts/https-preview-proxy.js";
import { once } from "node:events";
import { setTimeout as sleep } from "node:timers/promises";
import { workbenchBench, taskOutput, textPieces, type WorkbenchSeed } from "./browser/workbench-updates.fixture.js";
import { scopeSample, wideScopeMarkdown } from "./browser/scope-review.fixture.js";
import Database from "better-sqlite3";
import { anthropicInterruptedText, anthropicTextResponse, anthropicToolResponse, sessionNamingFixture, sessionSuggestionFixture } from "./model-http.js";
import { AppError } from "../src/server/store.js";
import { ModelSettingsStore } from "../src/server/model-settings.js";
import type { ModelSave } from "../src/shared/model-settings.js";
import { initializeAgentProcessEnvironment } from "../src/server/agent-environment.js";
import { recordModelUsage } from "../src/server/model-usage.js";
import { changeReaderLimits } from "../src/shared/change-reader.js";
import { proposalTaskId } from "../src/shared/task-identity.js";
import { FileMoves } from "../src/server/prototype-files.js";
import { DeliveryStore } from "../src/server/delivery-store.js";
import { recoveryFixture } from "./recovery-preview.js";
import { McpTestService } from "../src/server/mcp-test.js";

initializeAgentProcessEnvironment();
// PIDONE_E2E_PORT remains the Playwright override; PORT/HOST allow managed previews.
const port = Number(process.env.PIDONE_E2E_PORT ?? process.env.PORT ?? 4410);
if (process.env.PIDONE_MAIN_OUTGOING_PREVIEW === "1") {
  const { startMainOutgoingPreview } = await import("./browser/main-outgoing.fixture.js");
  await startMainOutgoingPreview(port, process.env.HOST ?? "127.0.0.1");
  await new Promise<never>(() => {});
}
if (process.env.PIDONE_MAIN_SKILL_ACTIONS_PREVIEW === "1") {
  const { startMainSkillActionsPreview } = await import("./main-skill-actions-preview.js");
  await startMainSkillActionsPreview(port, process.env.HOST ?? "127.0.0.1");
  // Do not initialize the other fixtures (or their unrelated data sources).
  await new Promise<never>(() => {});
}
const memoryProposalsPreview = process.env.PIDONE_MEMORY_PROPOSALS_PREVIEW === "1";
const memoryLibraryPreview = process.env.PIDONE_MEMORY_LIBRARY_PREVIEW === "1";
const root = await gitProject(), data = await tempDir(), serviceRoot = join(data, "service");
// An empty local MCP library lets the preview use the real Chat without an unrelated unavailable banner.
const memoryPreviewMcp = memoryProposalsPreview || memoryLibraryPreview ? new McpTestService(serviceRoot) : undefined;
const memoryPreviewLifetime = new AbortController();
const config = {
  ...serverConfig(root, data, port), appRoot: serviceRoot,
  globalModelSettingsFile: join(serviceRoot, "model-settings.sqlite"), globalSkillsDir: join(serviceRoot, "agent-resources"),
  ...(memoryPreviewMcp && { projectId: "P-000000000001", mcpTests: memoryPreviewMcp, mcpTestBinding: { cwd: root, signal: memoryPreviewLifetime.signal } }),
};
const store = new Store(join(data, "test.sqlite"));
await mkdir(serviceRoot, { recursive: true });
await loadSettings(config);
const workbenchPreview = process.env.PIDONE_WORKBENCH_PREVIEW === "1";
const chatScrollPreview = process.env.PIDONE_CHAT_SCROLL_PREVIEW === "1";
let runWorkbenchPreview: ((sessionId: string, signal: AbortSignal) => Promise<void>) | undefined;
// Real project files for on-demand browser preview tests, isolated in this fixture repository.
await mkdir(join(root, "ignored-fixture"));
await mkdir(join(root, "hidden-fixture"));
await writeFile(join(root, ".gitignore"), "ignored-fixture/\nhidden-fixture/\n");
await writeFile(join(root, "ignored-fixture", "tracked.txt"), "Tracked ignored fixture\n");
await writeFile(join(root, "ignored-fixture", "hidden.txt"), "hidden fixture\n");
await writeFile(join(root, "hidden-fixture", "secret.txt"), "hidden fixture\n");
await exec("git", ["add", ".gitignore"], { cwd: root });
await exec("git", ["add", "-f", "ignored-fixture/tracked.txt"], { cwd: root });
await exec("git", ["-c", "user.name=PiDone Fixture", "-c", "user.email=fixture@localhost", "-c", "commit.gpgsign=false", "commit", "-m", "Seed browser file fixtures"], { cwd: root });
await mkdir(join(root, "preview-dir"));
await writeFile(join(root, "preview-dir", "sample.html"), "<script>window.previewExecuted = true</script>\nPreview source\n");
await writeFile(join(root, "preview-dir", "long.txt"), Array.from({ length: 1500 }, (_, i) => `Reading line ${i + 1}`).join("\n"));
await writeFile(join(root, "preview-dir", "binary.bin"), Buffer.from([0, 255, 0]));
await writeFile(join(root, "preview-dir", "large.txt"), "x".repeat(1024 * 1024 + 1));
await Promise.all(Array.from({ length: 60 }, (_, i) => writeFile(join(root, "preview-dir", `scroll-${String(i).padStart(2, "0")}.txt`), "scroll fixture")));
// Explicit opt-in: isolated, synthetic records consumed through the production API.
if (process.env.PIDONE_USAGE_PREVIEW === "1") {
  const settings = new ModelSettingsStore(config.globalModelSettingsFile);
  const saved = settings.save({ expectedRevision: 0, protocol: "anthropic", modelId: "preview-sonnet", baseUrl: "https://preview.invalid", apiKey: "synthetic-preview-key" });
  settings.close();
  const current = { provider: `pidone-${saved.models[0]!.id}`, modelId: "preview-sonnet", api: "anthropic-messages", baseUrl: "https://preview.invalid" };
  const historical = { provider: "pidone-preview-retired", modelId: "preview-retired", api: "openai-completions", baseUrl: "https://retired.invalid" };
  for (let i = 0; i < 18; i++) {
    const task = store.insertTask(taskFixture(store, { title: `受控用量示例 Task ${String(i + 1).padStart(2, "0")}`, status: "completed" }));
    recordModelUsage(store, { ...current, sessionId: `preview-task-${i}`, entryId: "usage", executionId: `preview-execution-${i}`, taskId: task.id, input: 10000 - i * 300, output: 2000, cacheRead: 5000, cacheWrite: 1000 });
  }
  recordModelUsage(store, { ...current, sessionId: "preview-main", entryId: "usage", executionId: "preview-main", taskId: null, input: 5000, output: 1000, cacheRead: 2000, cacheWrite: 500 });
  recordModelUsage(store, { ...historical, sessionId: "preview-old", entryId: "usage", executionId: "preview-old", taskId: null, input: 4000, output: 1000, cacheRead: 0, cacheWrite: 0 });
}
const longScopeLandingSample = "为既有工作台审阅计划。\n\n入口与样式：保留聊天中的配置入口，项目顶栏继续提供设置，并让全局设置和项目设置各自保持清晰的归属。\n\n分类按数据归属拆分：全局设置包含模型库、默认模型、角色模型分配、通知和语言；项目设置包含模型用量、角色配置、回收站和任务执行记录。\n\n只做必要改动：复用现有页面与业务规则，保留当前项目草稿，不增加新的设置项。对话中的配置入口继续通往对应配置页。\n\n验收：从首页和两个项目检查配置边界；桌面与窄屏均能操作，模型库保存后从另一个入口重读一致，项目的设置互不影响。\n\n- 保留会话\n- 审阅真实工件";
let runtime: Runtime;
const fixture = controlledFactory(
  config,
  store,
  async (input, text, signal) => {
    if (chatScrollPreview && text === "fixture:chat-scroll:stream") {
      const lines = Array.from({ length: 75 }, (_, i) => `核对记录 ${i + 1} · Review the original conversation and keep the latest output in view.`);
      for (const line of lines) {
        await sleep(150, undefined, { signal });
        store.delta({ sessionId: input.sessionId, actorId: "M-fixture", text: `${line}\n\n` });
      }
      // The controlled actor persists the completed text through the regular path.
      return `${lines.join("\n\n")}\n\nSCROLL-STREAM-END`;
    }
    if (text.includes("fixture:conversation:slow")) {
      await runtime.runner.exec(input.taskId ?? "", input.cwd, process.execPath, [
        "-e", "setInterval(()=>{},50)",
      ], { signal });
      return "Stopped";
    }
    if (input.role === "main") {
      if (text === "fixture:workbench:stream" && runWorkbenchPreview) {
        await runWorkbenchPreview(input.sessionId, signal);
        return ""; // The preview script persists its own anchored reply.
      }
      if (text === "fixture:deliver") {
        // This legacy-notification scenario first creates a Task through the UI
        // to exercise command routing. Model a pre-policy row only for that
        // paused fixture, not a real delivery of the just-confirmed Task.
        const task = store.listTasks().find((item) => item.originMainSessionId === input.sessionId &&
          item.title === "工作台验收任务" && item.status === "paused" && item.baseSha);
        if (!task || task.deliveryPolicy?.approval !== "auto" || store.currentDelivery(task.id) || store.deliveryList(task.id).versions.length)
          throw new Error("Expected a paused workbench fixture with no delivery records");
        store.raw.prepare("UPDATE tasks SET deliveryPolicy = NULL WHERE id = ?").run(task.id);
        const sha = task.baseSha!;
        store.patchTask(task.id, { commitSha: sha, mergeSha: sha });
        store.completeTask(task.id, {
          summary: "Controlled legacy UI fixture, not real Agent delivery evidence.",
          url: `http://127.0.0.1:${port}/api/health`,
          commitSha: sha,
          mergeSha: sha,
          checks: [],
          deliveredAt: now(),
          previewStatus: "running",
        });
        return "Fixture delivery is visible only in the initiating conversation.";
      }
      if (text.includes("慢速回复") || text.includes("fixture:chat:slow")) {
        await new Promise<void>((_resolve, reject) =>
          signal.addEventListener(
            "abort",
            () => reject(new DOMException("Aborted", "AbortError")),
            { once: true },
          ),
        );
        return "";
      }
      if (text.includes("只讨论B")) return "这是 B 的独立讨论。";
      const inlineScope = /^fixture:scope-review:(zh|en):(long|short|legacy|wide)$/.exec(text);
      if (inlineScope) {
        const language = inlineScope[1] === "en" ? "en" : "zh";
        const variant = inlineScope[2];
        const scope = scopeSample(language, variant === "short" || variant === "legacy" ? variant : "long")
          + (variant === "wide" ? `\n\n${wideScopeMarkdown}` : "");
        await invoke(input, "review_task_scope", { scope }, signal);
        return "Controlled scope review / 受控范围评审。";
      }
      if (text.includes("fixture:scoped-proposal")) {
        const scope = text.includes("fixture:scoped-proposal:long")
          ? longScopeLandingSample
          : "为既有工作台审阅计划。\n\n- 保留会话\n- 审阅真实工件";
        await invoke(input, "review_task_scope", { scope }, signal);
        return "请先审阅范围。";
      }
      if (text.includes('"purpose":"task-scope"') && text.includes('"event":"question_answer"')) {
        const { question } = JSON.parse(text);
        const prepared = await invoke(input, "prepare_task_plan", { scopeId: question.id, actionSlug: "test-task" }, signal);
        const block = prepared.content[0];
        if (block?.type !== "text") throw new Error("Missing draft plan");
        const { changeName, writeDirectory } = JSON.parse(block.text);
        await writeFixturePlan(writeDirectory, "核对已审计划的真实清单");
        // Extra real files extend the published snapshot; the install list and
        // TODOs still come only from the reviewed plan artifacts.
        await writeProposalReaderExtras(writeDirectory);
        await writeFile(join(writeDirectory, "tasks.md"), `# Tasks\n\n## 阅读层次\n\n实际评审正文。\n\n- [ ] 核对已审计划的真实清单\n- [x] 已完成的准备\n\n| ${Array.from({ length: 16 }, (_, i) => `列${i + 1}`).join(" | ")} |\n| ${Array(16).fill("---").join(" | ")} |\n| ${Array(16).fill("内容").join(" | ")} |\n\n\`\`\`text\n${"wide-code-".repeat(60)}\n\`\`\`\n\n[参考链接](https://example.com/)\n`);
        await invoke(input, "propose_task", {
          scopeId: question.id, changeName, title: "已评审的计划", goal: "审阅工件", criteria: ["可核对 TODO"],
        }, signal);
        return "提案可审阅。";
      }
      if (text.includes('"event":"task_created"') || text.includes('"event":"proposal_rejected"'))
        return "已记录。";
      if (["确认", "确认目标并执行", "直接做吧"].includes(text))
        return "请在当前评审入口确认。";
      if (text === "暂不创建") {
        const pending = store.session(input.sessionId).pendingProposal;
        if (pending) await invoke(input, "dismiss_task_proposal", { proposalId: pending.id }, signal);
        return "已记录。";
      }
      if (
        text.includes('"event":"question_answer"') &&
        text.includes('"previewMessageId"')
      ) {
        const { question } = JSON.parse(text);
        const current = store.visualPreview(
          input.sessionId,
          question.previewMessageId,
        );
        await invoke(
          input,
          "publish_preview",
          {
            title: "已调整的详情",
            messageId: question.previewMessageId,
            defaultVariantId: "a",
            variants: current.variants,
          },
          signal,
        );
        return "已在原预览更新。";
      }
      if (text.includes("fixture:adopt-second")) {
        const ref = [
          ...store.prototypeSources(input.sessionId).refs.values(),
        ].find((p) => p.path.endsWith("/details-b-v1/"));
        if (!ref) throw new Error("Missing the second fixture prototype");
        await reviewedProposalFixture(runtime, input.sessionId, {
            title: "按第二版实施",
            goal: "打开第二版",
            criteria: ["可见日志"],
            prototypes: [ref],
        });
        return "请确认目标";
      }
      if (text.includes("fixture:visual-preview")) {
        if (text.includes(":with-history")) {
          // Persist the original single-file shape found in existing conversations.
          await store.publishPreview(input.sessionId, {
            title: "早期单文件原型",
            variants: [{id: "early", label: "早期预览", format: "html", content: "<p>早期方案正文</p>"}],
          });
        }
        const single = text.includes(":image");
        const scriptShell = text.includes(":script-shell");
        const markup = '<img alt="示例" src="assets/pixel.png"><button id="logs">查看日志</button><p id="view"></p><label>本地输入 <input id="reader-input"></label>';
        const bootstrap = scriptShell ? `document.querySelector("main").innerHTML = ${JSON.stringify(markup)};` : "";
        const script = bootstrap + `function show(tab) {document.getElementById("view").textContent=tab==="logs"?"测试已通过":"任务概览"}
          show(window.piPreview?.view?.tab);document.getElementById("logs").onclick=()=>{show("logs");window.piPreview?.setView({tab:"logs"})};`;
        const variants = single
          ? [
              {
                id: "flow",
                label: "流程图",
                format: "svg",
                content:
                  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 360 120"><text x="20" y="55">提交 → 审核 → 上线</text></svg>',
              },
            ]
          : await Promise.all(
              ["a", "b"].map(async (id, i) => {
                const label = i ? "独立页面" : "右侧抽屉";
                const prepared = await invoke(
                  input,
                  "prepare_prototype",
                  { slug: "details-" + id, title: label },
                  signal,
                );
                const { prototype, writeDirectory } = JSON.parse(
                  (prepared.content[0] as { text: string }).text,
                );
                await writeFile(
                  join(writeDirectory, "index.html"),
                  "<!-- Prototype: " +
                    id +
                    `-v1\nTask: 待关联\nChanges: 日志交互\nScope: 本地\n-->\n<!doctype html><meta charset=utf-8><link rel="stylesheet" href="style.css"><main>${scriptShell ? "" : markup}</main><script src="app.js"></script>`,
                );
                await writeFile(
                  join(writeDirectory, "style.css"),
                  "main { color: rgb(33, 44, 55) }",
                );
                await writeFile(join(writeDirectory, "app.js"), script);
                await mkdir(join(writeDirectory, "assets"), {
                  recursive: true,
                });
                await writeFile(
                  join(writeDirectory, "assets/pixel.png"),
                  Buffer.from(
                    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
                    "base64",
                  ),
                );
                return { id, label, format: "html", prototype };
              }),
            );
        const result = await invoke(
          input,
          "publish_preview",
          { title: single ? "流程图" : "任务详情原型", variants },
          signal,
        );
        const preview = JSON.parse(
          (result.content[0] as { text: string }).text,
        );
        if (!single)
          await invoke(
            input,
            "ask_user",
            {
              previewMessageId: preview.messageId,
              kind: "single",
              question: "采用哪种布局？",
              options: variants.map(({ id, label }) => ({ id, label })),
            },
            signal,
          );
        return "";
      }
      if (text.includes('"event":"question_answer"'))
        return "已收到回答，继续按最新事实推进。";
      if (text.includes('"event":"proposal_rejected"'))
        return "已记录暂不执行，我们继续讨论。";
      if (text.includes('"event":"task_paused"'))
        return "Task 已暂停，原因是用户请求。可以在 Main 中讨论下一步处理。";
      if (text.includes('"event":"task_created"')) return "Task 已在后台开始。";
      if (text.includes("fixture:question")) {
        const kind = text.includes(":confirm")
          ? "confirm"
          : text.includes(":text")
            ? "text"
            : text.includes(":action")
              ? "action"
              : text.includes(":multi")
                ? "multi"
                : "single";
        const question =
          kind === "text"
            ? {
                question: "你希望最终交付什么？",
                kind,
                description: "短句和多行描述使用同一个输入框。",
              }
            : kind === "confirm"
              ? {
                  question: "是否创建这个任务？",
                  kind,
                  description: "确认后进入既有创建流程；拒绝只继续讨论。",
                  options: [
                    { id: "yes", label: "确认并创建" },
                    { id: "no", label: "暂不创建" },
                  ],
                }
              : kind === "action"
                ? {
                    question: "这次预览要怎么继续？",
                    kind,
                    description: "操作按钮本身就是提交。",
                    options: [
                      { id: "retry", label: "重试预览" },
                      { id: "talk", label: "继续讨论" },
                      { id: "cancel", label: "取消本次预览" },
                    ],
                  }
                : {
                    question: "这轮先完善哪一块？",
                    kind,
                    description: "选择一项，确认后发送给 Main。",
                    options: [
                      { id: "focus", label: "先打通提问与回复", description: "保留当前会话里的草稿和上下文。", recommended: true },
                      { id: "style", label: "先统一任务确认样式", description: "检查标题、说明和选择控件是否处于同一个底面。" },
                    ],
                  };
        await invoke(input, "ask_user", question, signal);
        return "问题已发布，请回答。";
      }
      if (text.includes("fixture:chat"))
        return (
          "已收到。可以继续补充需求和参考材料。\n\n```ts\nconst reference = '" +
          "readable-code-".repeat(20) +
          "';\n```"
        );
      const materials = text.includes("用户提供的参考附件")
        ? (store
            .messages(input.sessionId)
            .findLast((message) => message.role === "user")?.attachments ?? [])
        : [];
      await reviewedProposalFixture(runtime, input.sessionId, {
          title: "工作台验收任务",
          goal: "Controlled workbench integration test",
          criteria: ["Show real task state"],
          ...(materials.length
            ? { attachmentIds: materials.map((file) => file.id) }
            : {}),
      });
      return "请确认目标。";
    }
    if (input.role === "taskLead") {
      if (text.includes('"event":"question_answer"'))
        return "TaskLead 已收到回答，继续当前目标。";
      if (text.includes("fixture:question")) {
        await invoke(
          input,
          "ask_user",
          {
            question: "当前 Task 要按哪个方向继续？",
            kind: text.includes(":multi") ? "multi" : "single",
            description: "回答后继续当前目标。",
            options: [
              { id: "continue", label: "继续当前实现", description: "沿用原有交互，并保留已经填写的答案。", recommended: true },
              { id: "review", label: "先补充验证", description: "同时检查桌面和窄屏上的选项、说明及焦点。" },
            ],
          },
          signal,
        );
        return "TaskLead 已发布问题。";
      }
      if (store.task(input.taskId!).status !== "running")
        return "This is the same task lead.";
      const { todos, changeRoot } = await runtime.view(input.taskId!);
      if (!todos.length) await writeFixturePlan(changeRoot!);
      await invoke(
        input,
        "report_progress",
        { summary: "Worker 正在进行受控集成验证" },
        signal,
      );
      await invoke(
        input,
        "delegate_worker",
        {
          name: "Fixture Coder",
          objective: "Verify that a running Worker can be cancelled.",
          assignment: "Run the controlled fixture process and wait for cancellation.",
          thinkingLevel: "medium",
        },
        signal,
      );
      return "";
    }
    const task = store.task(input.taskId!);
    await runtime.runner.exec(
      task.id,
      task.worktree!,
      process.execPath,
      [
        "-e",
        "setInterval(()=>require('node:fs').appendFileSync('heartbeat.tmp','x'),30)",
      ],
      { signal },
    );
    return "Command stopped";
  },
);
let modelUnconfigured = false;
let managedThinkingFixture = false;
const managedThinkingFactory = new AgentFactory(config, store);
function wireFixtureModels(factory: AgentFactory, actual: AgentFactory) {
  const resolveFixture = factory.resolveModel.bind(factory);
  factory.resolveModel = async (name, role, configuration, selected) => {
    if (factory === fixture.factory && modelUnconfigured && !factory.modelSettingsStore.read().defaultModelId)
      throw new AppError(400, "MODEL_CONFIGURATION_REQUIRED", "请先配置默认模型");
    if (selected?.source === "managed" || (!selected && (configuration ?? factory.modelSettingsStore.read()).defaultModelId) ||
        (factory === fixture.factory && managedThinkingFixture))
      return actual.resolveModel(name, role, configuration, selected);
    return resolveFixture(name, role, configuration, selected);
  };
}
wireFixtureModels(fixture.factory, managedThinkingFactory);
let modelMode: "success" | "auth" | "slow" = "success";
// Opt-in for browser timing and managed preview only. Regular tests keep their
// controlled actors. This upstream uses real HTTP and the normal SDK/Runtime.
const namingEnabled = process.env.PIDONE_NAMING_PREVIEW === "1";
const namingKey = "offline-naming-fixture-key";
const suggestionEnabled = process.env.PIDONE_NAME_SUGGESTION_PREVIEW === "1";
const suggestionStats: { matchedQuestion: boolean; authenticated: boolean; state: "waiting" | "completed" | "cancelled" }[] = [];
let nextSuggestion: "default" | "hold" | "fail" = "default";
let releaseSuggestion: (() => void) | undefined;
const namingStats = {
  main: [] as { received: number; successHeadersFlushed?: number; firstTextWritten?: number; streamEnded?: number; matchedPrompt: boolean }[],
  titles: [] as { received: number; streamEnded?: number; userOnly: boolean; legacyAssistant: boolean; toolsPresent: boolean; maxTokens: number }[],
};
const listKeys = { anthropic: "browser-list-anthropic-key", openai: "browser-list-openai-key" };
// Set only reserved fixture names; never read or expose the developer's environment.
process.env.PIDONE_E2E_MODEL_KEY_OPENAI = listKeys.openai;
process.env.PIDONE_E2E_MODEL_KEY_ANTHROPIC = listKeys.anthropic;
delete process.env.PIDONE_E2E_MODEL_KEY_MISSING;
const listModelIds = ["catalog/Primary", "catalog/Mini-42", ...Array.from({ length: 14 }, (_, index) => `catalog/model-${index + 1}`),
  "catalog/research-team/multi-lingual-reasoning-480b-a35b-instruct-2025-09-15-with-long-namespace-quantized-int8"];
const listPaths = new Set(["anthropic", "openai", "slow", "once", "empty", "unavailable", "network"].map(mode => `/model-list/${mode}/v1/models`));
const listFixtureStats = { calls: [] as { path: string; authenticated: boolean }[], cancelled: 0, tests: 0 };
const modelServer = createServer(async (request, reply) => {
  const path = request.url?.split("?", 1)[0] ?? "";
  if (request.method === "GET" && listPaths.has(path)) {
    const openai = path === "/model-list/openai/v1/models";
    const authenticated = openai
      ? request.headers.authorization === `Bearer ${listKeys.openai}` && !request.headers["x-api-key"]
      : request.headers["x-api-key"] === listKeys.anthropic && request.headers["anthropic-version"] === "2023-06-01" && !request.headers.authorization;
    const first = !listFixtureStats.calls.some(call => call.path === path);
    listFixtureStats.calls.push({ path, authenticated });
    const respond = () => {
      reply.writeHead(!authenticated || (first && path.includes("/once/")) ? 403 : path.includes("/unavailable/") ? 404 : 200, { "Content-Type": "application/json" });
      reply.end(JSON.stringify({ data: (path.includes("/empty/") ? [] : listModelIds).map(id => ({ id })) }));
    };
    if (path.includes("/network/")) reply.destroy();
    else if (path.includes("/slow/")) {
      const timer = setTimeout(respond, 3500);
      reply.once("close", () => { clearTimeout(timer); if (!reply.writableEnded) listFixtureStats.cancelled++; });
    } else respond();
    return;
  }
  if (request.method === "POST" && path.startsWith("/model-list/")) {
    listFixtureStats.tests++;
    const authenticated = path.startsWith("/model-list/openai/")
      ? request.headers.authorization === `Bearer ${listKeys.openai}` && !request.headers["x-api-key"]
      : request.headers["x-api-key"] === listKeys.anthropic && !request.headers.authorization;
    if (!authenticated) {
      request.resume();
      reply.writeHead(401, { "Content-Type": "application/json" });
      reply.end(JSON.stringify({ error: { type: "authentication_error", message: "Invalid fixture key" } }));
      return;
    }
  }
  const timingCall = namingEnabled && request.method === "POST" && path === "/session-naming/v1/messages";
  const suggestionCall = suggestionEnabled && request.method === "POST" && path === "/session-suggestion/v1/messages";
  let raw = "";
  for await (const chunk of request) { if (timingCall || suggestionCall) raw += chunk; }
  if (suggestionCall) {
    const c = sessionSuggestionFixture;
    const body = JSON.parse(raw) as { model: string; messages: { role: string; content: { type: string; text: string }[] }[]; tools?: unknown[] };
    const [message] = body.messages;
    const entry: typeof suggestionStats[number] = {
      matchedQuestion: !body.tools?.length && body.messages.length === 1 && message?.role === "user" &&
        message.content.length === 1 && message.content[0]?.type === "text" && message.content[0].text === `User:\n${c.prompt}`,
      authenticated: request.headers["x-api-key"] === namingKey && body.model === c.model,
      state: "waiting",
    };
    suggestionStats.push(entry);
    const mode = nextSuggestion;
    nextSuggestion = "default";
    const finish = () => {
      if (reply.destroyed || reply.writableEnded) return;
      entry.state = "completed";
      if (mode === "fail" || !entry.authenticated) {
        reply.writeHead(400, { "Content-Type": "application/json" });
        reply.end(JSON.stringify({ error: { type: "invalid_request_error", message: "PRIVATE_FIXTURE_DIAGNOSTIC" } }));
      } else {
        reply.writeHead(200, { "Content-Type": "text/event-stream" });
        reply.end(anthropicTextResponse(c.title, "end_turn", c.usage));
      }
    };
    const timer = mode === "hold" ? undefined : setTimeout(finish, 650);
    if (mode === "hold") releaseSuggestion = finish;
    reply.once("close", () => {
      clearTimeout(timer);
      if (releaseSuggestion === finish) releaseSuggestion = undefined;
      if (entry.state === "waiting") entry.state = "cancelled";
    });
    return;
  }
  if (timingCall) {
    const c = sessionNamingFixture;
    const body = JSON.parse(raw) as { model: string; system: { text: string }[]; messages: { role: string; content: { type: string; text: string }[] }[]; tools?: unknown[]; max_tokens: number };
    if (request.headers["x-api-key"] !== namingKey || body.model !== c.model) {
      reply.writeHead(401).end();
      return;
    }
    const title = body.system.some(part => part.text.startsWith("Name the conversation"));
    const user = body.messages.length === 1 && body.messages[0]?.role === "user" && body.messages[0].content.length === 1 && body.messages[0].content[0]?.type === "text"
      ? body.messages[0].content[0].text : undefined;
    const timers: NodeJS.Timeout[] = [];
    const later = (delay: number, action: () => void) => timers.push(setTimeout(() => { if (!reply.destroyed) action(); }, delay));
    reply.once("close", () => timers.forEach(clearTimeout));
    if (title) {
      const entry: typeof namingStats.titles[number] = { received: Date.now(), userOnly: user === `User:\n${c.prompt}`,
        legacyAssistant: user === `User:\n${c.prompt}\n\nAssistant:\n${c.firstText}${c.lastText}`,
        toolsPresent: !!body.tools?.length, maxTokens: body.max_tokens };
      namingStats.titles.push(entry);
      later(c.delays.title, () => {
        entry.streamEnded = Date.now();
        reply.writeHead(200, { "Content-Type": "text/event-stream" });
        reply.end(anthropicTextResponse(c.title, "end_turn", c.titleUsage));
      });
    } else {
      const entry: typeof namingStats.main[number] = { received: Date.now(), matchedPrompt: user === c.prompt };
      namingStats.main.push(entry);
      const stream = anthropicTextResponse([c.firstText, c.lastText], "end_turn", c.mainUsage);
      const split = stream.indexOf("event: content_block_delta", stream.indexOf("event: content_block_delta") + 1);
      later(c.delays.headers, () => {
        reply.writeHead(200, { "Content-Type": "text/event-stream" });
        reply.flushHeaders();
        entry.successHeadersFlushed = Date.now();
        later(c.delays.bodyAfterHeaders, () => {
          entry.firstTextWritten = Date.now();
          reply.write(stream.slice(0, split));
        });
        later(c.delays.endAfterHeaders, () => {
          entry.streamEnded = Date.now();
          reply.end(stream.slice(split));
        });
      });
    }
    return;
  }
  const mode = modelMode;
  const respond = () => {
    if (reply.destroyed) return;
    if (mode === "auth") { reply.writeHead(401, { "Content-Type": "application/json" }); reply.end(JSON.stringify({ error: { type: "authentication_error", message: "Invalid test key" } })); return; }
    reply.writeHead(200, { "Content-Type": "text/event-stream" });
    reply.end(request.url?.includes("chat/completions")
      ? `data: ${JSON.stringify({ id: "browser-test", object: "chat.completion.chunk", model: "fixture-model", choices: [{ index: 0, delta: { role: "assistant", content: "OK" }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`
      : anthropicTextResponse());
  };
  if (mode === "slow") { const timer = setTimeout(respond, 1500); reply.once("close", () => clearTimeout(timer)); }
  else respond();
});
modelServer.listen(0, "127.0.0.1"); await once(modelServer, "listening");
const modelAddress = modelServer.address();
if (!modelAddress || typeof modelAddress === "string") throw new Error("No model fixture address");
const handoffModelEndpoint = `http://127.0.0.1:${modelAddress.port}`;
// A real SDK session for the monitor evidence chain: the first model call
// reports usage and asks for a tool; the second reports more usage after a
// delay, so the open B view can observe the SSE-driven update.
const streamEvent = (name: string, data: unknown) =>
  `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`;
const monitorUsageResponse = (usage: Record<string, number>, tool: boolean) => [
  streamEvent("message_start", { type: "message_start", message: {
    id: `monitor-${Math.random()}`, type: "message", role: "assistant",
    model: "fixture", content: [], stop_reason: null, usage: { output_tokens: 0, ...usage },
  } }),
  streamEvent("content_block_start", { type: "content_block_start", index: 0,
    content_block: tool
      ? { type: "tool_use", id: "monitor-call", name: "bash", input: {} }
      : { type: "text", text: "" } }),
  streamEvent("content_block_delta", { type: "content_block_delta", index: 0,
    delta: tool
      ? { type: "input_json_delta", partial_json: JSON.stringify({ command: `node -e "console.log('monitor-tool-ok')"` }) }
      : { type: "text_delta", text: "Monitor evidence complete." } }),
  streamEvent("content_block_stop", { type: "content_block_stop", index: 0 }),
  streamEvent("message_delta", { type: "message_delta",
    delta: { stop_reason: tool ? "tool_use" : "end_turn", stop_sequence: null },
    usage: { output_tokens: tool ? 20 : 5 } }),
  streamEvent("message_stop", { type: "message_stop" }),
].join("");
const orderSessions = new Set<string>();
const finishChatText = new Map<string, () => void>();
const monitorProvider = createServer(async (request, reply) => {
  let body = "";
  for await (const chunk of request) body += chunk;
  const messages = (JSON.parse(body) as { messages: { content: unknown }[] }).messages;
  const inputText = JSON.stringify(messages);
  if (request.url?.startsWith("/recovery/")) return recovery.respond(inputText, reply);
  const orderSession = inputText.match(/order-case:(S-[a-f0-9]+)/)?.[1];
  if (orderSession && orderSessions.has(orderSession)) {
    const text = JSON.stringify(messages.at(-1)?.content);
    const answer = text.includes("change-C") ? "answer through C" : text.includes("change-B") ? "answer through B" : "answer A";
    if (text.includes("truncate-case")) {
      reply.writeHead(200, { "Content-Type": "text/event-stream" });
      reply.end(anthropicToolResponse("read", {}, "max_tokens"));
      return;
    }
    const truncated = inputText.includes("truncate-case") && answer === "answer A";
    const failedRecovery = truncated && inputText.includes("recovery-error");
    const stream = text.includes("partial-retry") ? anthropicInterruptedText(answer)
      : anthropicTextResponse(text.includes("split-case") ? ["Main / Ta", "sk / Chat"] : answer,
          truncated ? "max_tokens" : "end_turn");
    const stop = stream.indexOf("event: content_block_stop");
    if (!failedRecovery) {
      reply.writeHead(200, { "Content-Type": "text/event-stream" });
      reply.write(stream.slice(0, stop));
    }
    await new Promise<void>(resolve => {
      finishChatText.set(orderSession, resolve);
      reply.once("close", resolve);
    });
    finishChatText.delete(orderSession);
    if (failedRecovery) reply.writeHead(400).end("PRIVATE_RECOVERY_DIAGNOSTIC");
    else reply.end(stream.slice(stop));
    return;
  }
  const last = messages.at(-1)?.content;
  const toolResult = Array.isArray(last) &&
    last.some((part: { type?: string }) => part.type === "tool_result");
  if (toolResult) await new Promise((resolve) => setTimeout(resolve, 8_000));
  if (reply.destroyed) return;
  reply.writeHead(200, { "Content-Type": "text/event-stream" });
  reply.end(
    toolResult
      ? monitorUsageResponse({ input_tokens: 50, cache_read_input_tokens: 30 }, false)
      : monitorUsageResponse(
          {
            input_tokens: 100,
            cache_read_input_tokens: 200,
            cache_creation_input_tokens: 10,
          },
          true,
        ),
  );
});
monitorProvider.listen(0, "127.0.0.1");
await once(monitorProvider, "listening");
const monitorAddress = monitorProvider.address();
if (!monitorAddress || typeof monitorAddress === "string")
  throw new Error("No monitor provider address");
const monitorModels = await ModelRuntime.create({ refreshOnCreate: false });
monitorModels.registerProvider("e2e-monitor", {
  baseUrl: `http://127.0.0.1:${monitorAddress.port}`,
  apiKey: "offline",
  api: "anthropic-messages",
  models: [{
    id: "fixture", name: "Monitor fixture", reasoning: false, input: ["text"],
    contextWindow: 32000, maxTokens: 1000,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  }],
});
const monitorFactory = new AgentFactory(config, store, createAgentSession, {
  models: monitorModels,
  provider: "e2e-monitor",
  model: "fixture",
});
const recovery = recoveryFixture(monitorFactory, monitorModels, `http://127.0.0.1:${monitorAddress.port}`);
// Opt-in SDK event fixture: AgentFactory still owns event sanitization, persistence and SSE.
const activityFixtureSessions = new Set<string>();
const availabilityControls = new Map<string, (state: "waiting" | "recovered") => void>();
const activityControls = new Map<string, { emit: (event: AgentSessionEvent) => void; finish: (mode: string) => void }>();
const activityCreate: typeof createAgentSession = async (options) => {
  const result = await createAgentSession(options);
  let listener: ((event: AgentSessionEvent) => void) | undefined;
  let activeSessionId: string | undefined;
  // Simulate an SDK that adopts each requested level; this fixture tests UI history,
  // not model capability negotiation or real SDK transport.
  let adoptedLevel = result.session.thinkingLevel;
  Object.defineProperty(result.session, "thinkingLevel", { get: () => adoptedLevel });
  result.session.setThinkingLevel = (level) => { adoptedLevel = level; };
  result.session.subscribe = (fn) => { listener = fn; return () => { listener = undefined; }; };
  result.session.prompt = async (text, options) => {
    const sessionId = text.match(/fixture:activity:([\w-]+)/)?.[1];
    if (!sessionId) throw new Error("Expected fixture:activity:<sessionId>");
    options?.preflightResult?.("started");
    activeSessionId = sessionId;
    await new Promise<void>((resolve, reject) => {
      activityControls.set(sessionId, {
        emit: (event) => listener?.(event),
        finish: (mode) => { activityControls.delete(sessionId); if (mode === "failed") reject(new Error("fixture failure")); else if (mode === "paused") reject(new DOMException("Aborted", "AbortError")); else resolve(); },
      });
    });
  };
  result.session.abort = async () => { if (activeSessionId) activityControls.get(activeSessionId)?.finish("paused"); };
  return result;
};
const activityFactory = new AgentFactory(config, store, activityCreate, { models: monitorModels, provider: "e2e-monitor", model: "fixture" });
const originalCreateActor = fixture.factory.createActor.bind(fixture.factory);
fixture.factory.createActor = (input) => {
  if (namingEnabled && input.role === "main") return managedThinkingFactory.createActor(input);
  if (recovery.mains.has(input.sessionId)) return recovery.create(input, true);
  if (orderSessions.has(input.sessionId)) return monitorFactory.createActor({ ...input, preparedModel: undefined });
  if (activityFixtureSessions.has(input.sessionId) && input.role !== "worker") {
    if (input.onModelAvailability) availabilityControls.set(input.sessionId, input.onModelAvailability);
    return activityFactory.createActor(input);
  }
  return originalCreateActor(input);
};
runtime = new Runtime(config, store, fixture.factory);
// Real, isolated Change fixtures for the task and proposal readers (TODO 2.2 /
// 3.1 / 3.2 / 4.2). Each Task owns a temporary worktree with a registered
// Change; the production read-only routes resolve the source from the Task
// record only. Synthetic test data never reaches the production server.
type ChangeFixtureKind = "worktree" | "archive";
const changeFixtureTasks = new Set<string>();
const changeFixtureWorktrees = new Set<string>();
const changeFixtureProjectDirs = new Set<string>();
const changeFixtureFiles = new Map<string, Map<string, Buffer>>();
const changeFixtureTitles: Record<ChangeFixtureKind, string> = {
  worktree: "受控 Change · 工作区",
  archive: "受控 Change · 交付归档",
};
const changeFixturePixel = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);
const changeFixtureMarkers = {
  worktree: {
    proposal: "WORKTREE-PROPOSAL-BODY",
    nested: "WORKTREE-NESTED-METADATA",
    long: "WORKTREE-LONG-MARKDOWN",
    source: "WORKTREE-SOURCE-CODE",
    removable: "WORKTREE-REMOVABLE-FILE",
    todos: [
      "WORKTREE-TODO-ONE",
      "WORKTREE-TODO-TWO",
      "WORKTREE-TODO-THREE",
      "WORKTREE-TODO-FOUR",
      "WORKTREE-TODO-FIVE",
    ],
    projectSameName: "PROJECT-SAME-NAME-WORKTREE-DO-NOT-READ",
  },
  archive: {
    proposal: "ARCHIVE-PROPOSAL-BODY",
    nested: "ARCHIVE-NESTED-METADATA",
    long: "ARCHIVE-LONG-MARKDOWN",
    source: "ARCHIVE-SOURCE-CODE",
    removable: "ARCHIVE-REMOVABLE-FILE",
    todos: ["ARCHIVE-TODO-ONE", "ARCHIVE-TODO-TWO", "ARCHIVE-TODO-THREE"],
    projectSameName: "PROJECT-SAME-NAME-ARCHIVE-DO-NOT-READ",
  },
  prototype: {
    title: "任务资料原型",
    pathSuffix: "task-reader-v1",
    interaction: "切换视图",
    details: "详细信息",
  },
} as const;
const changeRemovablePath = "notes/removable.md";

function changeFixtureContent(kind: ChangeFixtureKind) {
  const upper = kind === "worktree" ? "WORKTREE" : "ARCHIVE";
  const files = new Map<string, Buffer>();
  const worktree = kind === "worktree";
  files.set(
    ".openspec.yaml",
    Buffer.from(`schema: spec-driven\nskip_specs: true\n# ${upper} METADATA\n`),
  );
  files.set("proposal.md", Buffer.from(`# Proposal\n\n${upper}-PROPOSAL-BODY\n`));
  files.set("design.md", Buffer.from(`# Design\n\n${upper}-DESIGN-BODY\n`));
  files.set(
    "tasks.md",
    Buffer.from(
      `# Tasks\n\n## 阅读\n\n${
        worktree
          ? [
              "- [ ] WORKTREE-TODO-ONE",
              "- [x] WORKTREE-TODO-TWO",
              "- [ ] WORKTREE-TODO-THREE",
              "- [x] WORKTREE-TODO-FOUR",
              "- [ ] WORKTREE-TODO-FIVE",
            ].join("\n")
          : [
              "- [x] ARCHIVE-TODO-ONE",
              "- [x] ARCHIVE-TODO-TWO",
              "- [x] ARCHIVE-TODO-THREE",
            ].join("\n")
      }\n`,
    ),
  );
  files.set(
    "notes/nested/context.md",
    Buffer.from(`# Nested\n\n${upper}-NESTED-METADATA\n`),
  );
  files.set(
    "notes/long-body.md",
    Buffer.from(
      `# 长正文\n\n${upper}-LONG-MARKDOWN\n\n## 重名章节\n\n第一处章节。\n\n## 重名章节\n\n第二处章节。\n\n${Array.from(
        { length: 240 },
        (_, index) => `- 阅读段落 ${index + 1}：这是一份真实目录中的长 Markdown 正文。`,
      ).join("\n")}\n`,
    ),
  );
  files.set("notes/no-heading.md", Buffer.from(`${upper}-NO-HEADING\n`));
  files.set(
    changeRemovablePath,
    Buffer.from(`${upper}-REMOVABLE-FILE\n`),
  );
  files.set(
    "src/reader-notes.ts",
    Buffer.from(`export const ${kind}Fixture = "${upper}-SOURCE-CODE";\n`),
  );
  files.set("assets/pixel.png", changeFixturePixel);
  files.set(
    "assets/binary.dat",
    Buffer.from([...Buffer.from(`${upper}-BINARY`), 0, 0xff, 1]),
  );
  // Larger than the reader's text budget so the unavailable reason is the real
  // size check, not a hand-written response.
  if (worktree)
    files.set(
      "assets/oversized.md",
      Buffer.concat([
        Buffer.from("WORKTREE-OVERSIZED-FILE\n"),
        Buffer.alloc(changeReaderLimits.maxTextBytes),
      ]),
    );
  return files;
}

async function writeChangeFixtureFiles(root: string, files: Map<string, Buffer>) {
  for (const [path, bytes] of files) {
    const target = join(root, ...path.split("/"));
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, bytes);
  }
}

async function createTaskChangeFixture(
  kind: ChangeFixtureKind,
  changeName: string,
  archiveName?: string,
) {
  const workspace = await tempDir();
  changeFixtureWorktrees.add(workspace);
  const changes = join(workspace, "openspec", "changes");
  const changeRoot =
    kind === "worktree"
      ? join(changes, changeName)
      : join(changes, "archive", archiveName!);
  const files = changeFixtureContent(kind);
  await writeChangeFixtureFiles(changeRoot, files);
  const task = store.insertTask(
    taskFixture(store, {
      title: changeFixtureTitles[kind],
      status: kind === "archive" ? "completed" : "running",
      phase: kind === "archive" ? "已验证并交付" : "正在核对 Change 阅读",
      implementationStarted: true,
      worktree: workspace,
      changeName,
      changeRoot,
      artifacts: { tasks: [join(changeRoot, "tasks.md")] },
      ...(kind === "archive"
        ? {
            commitSha: "a".repeat(40),
            mergeSha: "a".repeat(40),
            result: {
              summary: "受控归档交付夹具，不是真实 Agent 交付证据。",
              url: `http://127.0.0.1:${port}/api/health`,
              commitSha: "a".repeat(40),
              mergeSha: "a".repeat(40),
              checks: [],
              deliveredAt: now(),
              previewStatus: "running" as const,
            },
          }
        : {}),
    }),
  );
  changeFixtureTasks.add(task.id);
  changeFixtureFiles.set(task.id, files);
  const session = store.createSession(task.title, task.id);

  // The project keeps an unrelated same-name Change. Readers must stay on the
  // Task's registered worktree or archive and never fall back to this copy.
  const projectDir =
    kind === "worktree"
      ? join(root, "openspec", "changes", changeName)
      : join(root, "openspec", "changes", "archive", archiveName!);
  const marker = changeFixtureMarkers[kind].projectSameName;
  await mkdir(projectDir, { recursive: true });
  await writeFile(join(projectDir, "proposal.md"), `# Proposal\n\n${marker}\n`);
  await writeFile(join(projectDir, "tasks.md"), `# Tasks\n\n- [ ] ${marker}-TODO\n`);
  changeFixtureProjectDirs.add(projectDir);

  let prototype:
    | { title: string; path: string; files: string[] }
    | undefined;
  if (kind === "worktree") {
    const ref = {
      type: "prototype" as const,
      title: changeFixtureMarkers.prototype.title,
      path: `tasks/${task.id}/attachments/${changeFixtureMarkers.prototype.pathSuffix}/`,
    };
    const directory = runtime.prototypeFiles.absolute(ref);
    await mkdir(directory, { recursive: true });
    await writeFile(
      join(directory, "index.html"),
      `<!-- Prototype: ${changeFixtureMarkers.prototype.pathSuffix}
Task: ${task.id}
Changes: 任务详情阅读
Scope: 受控浏览器夹具
-->
<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>${changeFixtureMarkers.prototype.title}</title>
<link rel="stylesheet" href="style.css">
</head>
<body data-fixture="task-reader-prototype">
<main>
<h1>${changeFixtureMarkers.prototype.title}</h1>
<p id="reader-view" data-view="overview">概览</p>
<label>本地输入 <input id="reader-input"></label>
<button id="reader-toggle" type="button">${changeFixtureMarkers.prototype.interaction}</button>
</main>
<script src="app.js"></script>
</body>
</html>`,
    );
    await writeFile(
      join(directory, "style.css"),
      "body { margin: 0; font-family: sans-serif }\nmain { padding: 16px; color: rgb(33, 44, 55) }\nbutton { padding: 6px 12px }\n" +
        Array.from({ length: 240 }, (_, index) => `.reader-section-${index + 1} { margin-block: 12px; color: rgb(33, 44, 55); }`).join("\n") + "\n",
    );
    await writeFile(
      join(directory, "app.js"),
      `const view = document.getElementById("reader-view");
const button = document.getElementById("reader-toggle");
function show(next) {
  view.dataset.view = next;
  view.textContent = next === "details" ? "${changeFixtureMarkers.prototype.details}" : "概览";
}
show(window.piPreview?.view?.page === "details" ? "details" : "overview");
button.addEventListener("click", () => {
  const next = view.dataset.view === "overview" ? "details" : "overview";
  show(next);
  window.piPreview?.setView({ page: next });
});
`,
    );
    store.patchTask(task.id, { prototypes: [ref] });
    prototype = { title: ref.title, path: ref.path, files: ["index.html", "style.css", "app.js"] };
  }

  return {
    task: store.task(task.id),
    session,
    changeName,
    changeRoot,
    version:
      kind === "worktree" ? `worktree:${changeName}` : `archive:${archiveName!}`,
    files: [...files.keys()].sort(),
    ...(prototype ? { prototype } : {}),
  };
}

const prototypeReaderSessionIds = new Set<string>();
const prototypeReaderMarkers = {
  pending: {
    title: "原型阅读 · 待确认提案",
    goal: "核对待确认提案中的原型阅读区",
    prototypeTitle: "待确认阅读原型",
    slug: "prototype-reader-pending",
  },
  history: {
    title: "原型阅读 · 历史提案",
    goal: "核对历史提案中的原型阅读区",
    prototypeTitle: "历史阅读原型",
    slug: "prototype-reader-history",
  },
} as const;

// Extra references and long content are opt-in. The default fixture for
// the nine layout cases stays unchanged.
const prototypeReaderExtraMarkers = {
  zh: {
    title:
      "多版本阅读中的超长中文原型标题：核对窄屏工具栏、完整路径和版本切换",
    slug: "prototype-reader-extra-zh-long-title-and-full-path",
    rows: 48,
    assets: 14,
    longSource: true,
  },
  en: {
    title:
      "An intentionally long English prototype title for narrow reader toolbars and full paths",
    slug: "prototype-reader-extra-en-long-title-and-full-path",
    rows: 36,
    assets: 6,
    lang: "en",
  },
  task: {
    title: "Task 详情的超长原型标题：用于核对并排阅读区、路径与版本切换",
    slug: "task-reader-extra-long-title-and-full-path",
    rows: 64,
    assets: 10,
  },
} as const;

type PrototypeReaderDefinition = {
  title: string;
  slug: string;
  rows?: number;
  assets?: number;
  lang?: string;
  longSource?: boolean;
  viewBridge?: boolean;
};

async function writePrototypeReaderFiles(
  writeDirectory: string,
  definition: PrototypeReaderDefinition,
  owner: string,
) {
  const rows = definition.rows ?? 28;
  await writeFile(
    join(writeDirectory, "index.html"),
    `<!-- Prototype: ${definition.slug}-v1
Task: ${owner}
Changes: 原型阅读基线
Scope: 受控浏览器夹具
-->
<!doctype html>
<html lang="${definition.lang ?? "zh-CN"}">
<head>
<meta charset="utf-8">
<title>${definition.title}</title>
<link rel="stylesheet" href="style.css">
</head>
<body data-fixture="prototype-reader">
<main>
<h1>${definition.title}</h1>
<p>真实目录原型 · 受控阅读基线</p>
<button id="reader-toggle" type="button">切换阅读状态</button>
<p id="reader-view" data-view="overview">概览</p>
<label>本地输入 <input id="reader-input"></label>
${definition.viewBridge ? '<button id="reader-invalid-view" type="button">声明无效视图</button>' : ""}${Array.from({ length: rows }, (_, index) => `<div class="row">阅读行 ${index + 1}</div>`).join("\n")}
</main>
<script src="app.js"></script>
</body>
</html>\n`,
  );
  await writeFile(
    join(writeDirectory, "style.css"),
    "body { margin: 0; font-family: sans-serif } main { padding: 20px; color: rgb(33, 44, 55) } button { padding: 6px 12px } .row { padding: 4px 0; border-bottom: 1px solid #e4e8eb }\n",
  );
  const toggleScript = `const view = document.getElementById("reader-view");
const button = document.getElementById("reader-toggle");
function show(next) {
  view.dataset.view = next;
  view.textContent = next === "details" ? "详细阅读状态" : "概览";
}
${definition.viewBridge ? 'show(window.piPreview?.view?.page === "details" ? "details" : "overview");' : ""}
button.addEventListener("click", () => {
  const next = view.dataset.view === "overview" ? "details" : "overview";
  show(next);
  ${definition.viewBridge ? 'window.piPreview?.setView({ page: next });' : ""}
});${definition.viewBridge ? '\ndocument.getElementById("reader-invalid-view").onclick = () => window.piPreview?.setView({ page: "not a short id" });' : ""}`;
  await writeFile(
    join(writeDirectory, "app.js"),
    definition.longSource
      ? `${toggleScript}\n// ${"LONG-READER-SOURCE-".repeat(240)}\n${Array.from(
          { length: 220 },
          (_, index) => `// reader source line ${index + 1}`,
        ).join("\n")}\n`
      : `${toggleScript}\n`,
  );
  if (definition.assets) {
    const assets = join(writeDirectory, "assets");
    await mkdir(assets, { recursive: true });
    for (let index = 1; index <= definition.assets; index++) {
      const name = `source-${String(index).padStart(2, "0")}.svg`;
      await writeFile(
        join(assets, name),
        `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><rect width="8" height="8" fill="#eef3f6"/><text x="1" y="6" font-size="4">${index}</text></svg>\n`,
      );
    }
  }
}

// A real session directory prototype, moved through the production preparation
// and publication helpers. The fixture never writes a production API response.
async function createPrototypeReaderAttachment(
  sessionId: string,
  definition: PrototypeReaderDefinition,
) {
  const sources = store.prototypeSources(sessionId);
  const { prototype, writeDirectory } = runtime.prototypeFiles.prepare(
    sessionId,
    definition.slug,
    definition.title,
    [...sources.refs.values()],
    sources.frozen,
    false,
  );
  await writePrototypeReaderFiles(writeDirectory, definition, "待关联");
  const moves = new FileMoves();
  runtime.prototypeFiles.publish(prototype, sessionId, sources.frozen, moves);
  moves.finish();
  return prototype;
}

async function createTaskPrototypeReaderAttachment(
  taskId: string,
  definition: PrototypeReaderDefinition,
  version = 1,
) {
  const ref = {
    type: "prototype" as const,
    title: definition.title,
    path: `tasks/${taskId}/attachments/${definition.slug}-v${version}/`,
  };
  const directory = runtime.prototypeFiles.absolute(ref);
  await mkdir(directory, { recursive: true });
  await writePrototypeReaderFiles(directory, definition, taskId);
  return ref;
}

async function reviewedPrototypeReaderProposal(
  sessionId: string,
  marker: (typeof prototypeReaderMarkers)[keyof typeof prototypeReaderMarkers],
  extras: readonly PrototypeReaderDefinition[] = [],
  { longFiles = extras.length > 0, verification = "web" }: {
    longFiles?: boolean; verification?: Proposal["verification"];
  } = {},
) {
  const definitions: PrototypeReaderDefinition[] = [
    { title: marker.prototypeTitle, slug: marker.slug },
    ...extras,
  ];
  const prototypes = [];
  for (const definition of definitions)
    prototypes.push(
      await createPrototypeReaderAttachment(sessionId, definition),
    );
  const goal = {
    title: marker.title,
    goal: marker.goal,
    criteria: ["原型阅读区可核对"],
    prototypes,
    verification,
  };
  // The extended proposal also owns a long file so scroll restoration across
  // the inline prototype can be measured on real production rendering.
  const result = !longFiles
    ? await reviewedProposalFixture(runtime, sessionId, goal)
    : await (async () => {
        const { questionId } = runtime.reviewTaskScope(sessionId, marker.goal);
        runtime.store.answerQuestion(sessionId, questionId, "按此范围拟提案");
        const { changeName, writeDirectory } = await runtime.prepareTaskPlan(
          sessionId,
          questionId,
          "test-task",
        );
        await writeFixturePlan(writeDirectory);
        await writeFile(
          join(writeDirectory, "long-notes.md"),
          `# Long notes\n\n## Repeated section\n\nFirst section.\n\n## Repeated section\n\nSecond section.\n\n${Array.from(
            { length: 120 },
            (_, index) => `LONG-NOTES-READER-SCROLL ${index + 1}\n\n阅读区滚动位置在原型返回后需要恢复。`,
          ).join("\n\n")}\n`,
        );
        await writeFile(join(writeDirectory, "no-heading.md"), "NO-HEADING-READER\n");
        return runtime.publishTaskProposal(
          sessionId,
          goal,
          questionId,
          changeName,
        );
      })();
  const proposal = store.reviewProposal(sessionId, result.proposalId);
  if (!proposal) throw new Error("Missing prototype reader proposal");
  return { proposal, prototypes, prototype: prototypes[0] };
}


async function cleanupPrototypeReaderFixtures() {
  store.raw.transaction(() => {
    for (const id of prototypeReaderSessionIds) {
      const run = (sql: string, ...args: string[]) =>
        store.raw.prepare(sql).run(...args);
      run(
        "DELETE FROM attachments WHERE messageId IN (SELECT id FROM messages WHERE sessionId = ?)",
        id,
      );
      run(
        "DELETE FROM visual_previews WHERE messageId IN (SELECT id FROM messages WHERE sessionId = ?)",
        id,
      );
      run("DELETE FROM execution_monitor_snapshots WHERE sessionId = ?", id);
      run("DELETE FROM messages WHERE sessionId = ?", id);
      run("DELETE FROM events WHERE sessionId = ?", id);
      run("DELETE FROM sessions WHERE id = ?", id);
    }
  })();
  for (const id of prototypeReaderSessionIds)
    await rm(join(config.dataDir, "sessions", id), {
      recursive: true,
      force: true,
    });
  prototypeReaderSessionIds.clear();
  await cleanupChangeFixtures();
}

// One isolated fixture serves both proposal hosts and the Task material host.
// It is exposed through a test-only route and only seeded at startup on opt-in.
async function setupPrototypeReaderFixture(extended = false, windowVersions = false, reviewWindows = false) {
  await cleanupPrototypeReaderFixtures();
  const stamp = Date.now().toString(16);
  const taskFixture = await createTaskChangeFixture(
    "worktree",
    `task-${stamp}reader`,
  );
  const session = store.createSession(`原型阅读基线 ${stamp}`);
  prototypeReaderSessionIds.add(session.id);
  const bridgePrototype = { ...prototypeReaderExtraMarkers.zh, viewBridge: true };
  const history = await reviewedPrototypeReaderProposal(
    session.id,
    prototypeReaderMarkers.history,
    reviewWindows ? [bridgePrototype] : [],
    { longFiles: false },
  );
  // Keeping the first card but clearing the pending pointer produces the same
  // historical proposal shape as a dismissed goal card, without a Task.
  store.patchSession(session.id, { pendingProposal: null });
  const pending = await reviewedPrototypeReaderProposal(
    session.id,
    prototypeReaderMarkers.pending,
    extended
      ? [reviewWindows ? bridgePrototype : prototypeReaderExtraMarkers.zh, prototypeReaderExtraMarkers.en]
      : [],
  );
  let rejected;
  if (reviewWindows) {
    // Different session and separate disposable refs; leave the two visual
    // baselines intact. Mutate approved fixture files before serving requests.
    const rejectionSession = store.createSession("隔离评审失配走查");
    prototypeReaderSessionIds.add(rejectionSession.id);
    const { proposal, prototypes: [changed, moved] } = await reviewedPrototypeReaderProposal(
      rejectionSession.id, prototypeReaderMarkers.pending, [prototypeReaderExtraMarkers.en],
      { longFiles: false, verification: "non_application" },
    );
    await appendFile(join(runtime.prototypeFiles.absolute(changed!), "style.css"), "\n/* Bytes changed after review. */\n");
    const entry = join(runtime.prototypeFiles.absolute(moved!), "index.html");
    await rename(entry, join(config.dataDir, "sessions", rejectionSession.id, "moved-index.html"));
    rejected = { sessionId: rejectionSession.id, title: proposal.title, proposalId: proposal.id };
  }
  let task = store.task(taskFixture.task.id);
  if (windowVersions) {
    // Real, same-name second version with no view bridge, a missing registered
    // directory, and a real but unregistered directory under the same task.
    const versionTwo = await createTaskPrototypeReaderAttachment(task.id, {
      title: changeFixtureMarkers.prototype.title,
      slug: "task-reader",
      rows: 12,
    }, 2);
    const missing = { ...versionTwo, path: versionTwo.path.replace(/-v2\/$/, "-v3/") };
    await createTaskPrototypeReaderAttachment(task.id, { title: missing.title, slug: "task-reader" }, 4);
    store.patchTask(task.id, { prototypes: [...(task.prototypes ?? []), versionTwo, missing] });
    task = store.task(task.id);
  }
  if (extended) {
    const extra = await createTaskPrototypeReaderAttachment(
      task.id,
      prototypeReaderExtraMarkers.task,
    );
    const extraEnglish = windowVersions ? await createTaskPrototypeReaderAttachment(task.id, prototypeReaderExtraMarkers.en) : null;
    store.patchTask(task.id, {
      prototypes: [...(task.prototypes ?? []), extra, ...(extraEnglish ? [extraEnglish] : [])],
    });
    task = store.task(task.id);
  }
  return {
    session: store.session(session.id),
    task,
    pending: {
      proposalId: pending.proposal.id,
      title: pending.proposal.title,
      prototype: pending.prototype,
      prototypes: pending.prototypes,
    },
    history: {
      proposalId: history.proposal.id,
      title: history.proposal.title,
      prototype: history.prototype,
      prototypes: history.prototypes,
    },
    ...(rejected && { rejected }),
    markers: {
      ...prototypeReaderMarkers,
      task: changeFixtureMarkers.prototype,
      ...(extended ? { extras: prototypeReaderExtraMarkers } : {}),
    },
  };
}

async function cleanupChangeFixtures() {
  const sessionScope = "SELECT id FROM sessions WHERE taskId = ?";
  const messageScope = `SELECT id FROM messages WHERE taskId = ? OR sessionId IN (${sessionScope})`;
  store.raw.transaction(() => {
    for (const id of changeFixtureTasks) {
      const run = (sql: string, ...args: string[]) =>
        store.raw.prepare(sql).run(...args);
      // Remove every row owned by the fixture Task or its Task session before
      // the parent rows, including session-only events and skill usage.
      run(`DELETE FROM attachments WHERE messageId IN (${messageScope})`, id, id);
      run(`DELETE FROM visual_previews WHERE messageId IN (${messageScope})`, id, id);
      run(
        `DELETE FROM execution_monitor_snapshots WHERE taskId = ? OR sessionId IN (${sessionScope})`,
        id,
        id,
      );
      run("DELETE FROM checks WHERE taskId = ?", id);
      run(
        `DELETE FROM executions WHERE taskId = ? OR sessionId IN (${sessionScope})`,
        id,
        id,
      );
      run(
        `DELETE FROM messages WHERE taskId = ? OR sessionId IN (${sessionScope})`,
        id,
        id,
      );
      run(
        `DELETE FROM events WHERE taskId = ? OR sessionId IN (${sessionScope})`,
        id,
        id,
      );
      run("DELETE FROM sessions WHERE taskId = ?", id);
      run(
        `DELETE FROM project_model_usage WHERE taskId = ? OR sessionId IN (${sessionScope})`,
        id,
        id,
      );
      run("DELETE FROM skill_usage WHERE taskId = ?", id);
      run("DELETE FROM skill_usage_collection WHERE taskId = ?", id);
      run("DELETE FROM tasks WHERE id = ?", id);
    }
  })();
  for (const id of changeFixtureTasks)
    await rm(join(config.dataDir, "tasks", id), { recursive: true, force: true });
  changeFixtureTasks.clear();
  changeFixtureFiles.clear();
  for (const directory of changeFixtureWorktrees)
    await rm(directory, { recursive: true, force: true });
  changeFixtureWorktrees.clear();
  for (const directory of changeFixtureProjectDirs)
    await rm(directory, { recursive: true, force: true });
  changeFixtureProjectDirs.clear();
}

// Existing legacy empty-plan fixture, reused by the Change setup for the empty
// TODO state. The file does not exist until a later stage writes it.
async function planFixture(title = "Test task") {
  const workspace = await tempDir();
  return store.insertTask(
    taskFixture(store, {
      title,
      status: "running",
      phase: "制定计划中",
      worktree: workspace,
      deliveryPolicy: undefined,
      artifacts: { tasks: [join(workspace, "tasks.md")] },
    }),
  );
}

// Additional real files for the reviewed proposal fixture. They are published
// into the immutable proposal snapshot but stay out of the install list/TODOs.
async function writeProposalReaderExtras(directory: string) {
  await mkdir(join(directory, "notes", "nested"), { recursive: true });
  await mkdir(join(directory, "samples"), { recursive: true });
  await mkdir(join(directory, "assets"), { recursive: true });
  await writeFile(
    join(directory, "notes", "long-body.md"),
    `# 长文阅读\n\nSCOPED-LONG-MARKDOWN\n\n${Array.from(
      { length: 220 },
      (_, index) => `- 已审范围的阅读段落 ${index + 1}。`,
    ).join("\n")}\n`,
  );
  await writeFile(
    join(directory, "notes", "nested", "context.md"),
    "# Nested metadata\n\nSCOPED-NESTED-METADATA\n",
  );
  await writeFile(
    join(directory, "samples", "reader.ts"),
    'export const scopedFixture = "SCOPED-SOURCE-CODE";\n',
  );
  await writeFile(join(directory, "assets", "pixel.png"), changeFixturePixel);
  await writeFile(
    join(directory, "assets", "unavailable.dat"),
    Buffer.from([...Buffer.from("SCOPED-BINARY"), 0, 0xff, 1]),
  );
}

const logs = new ServiceLogs(data);
await logs.init();
logs.append(Buffer.from("browser fixture old output\n"));
// Actual independent registered projects use the production lifecycle manager
// inside the same test HTTP server. The established seeded fixture stays intact.
const multiConfig = prepareServiceRoot(serviceConfig(port, serviceRoot, config.piDir));
const multiRegistry = new ProjectRegistry(multiConfig);
const handoffFixtures = new Map<string, { calls: { taskId: string | null; role: ActorInput["role"]; modelId: string | undefined; connectionId: string | undefined; skillIds: string[] | undefined }[] }>();
const multiProjects = new ProjectRuntimeManager(multiConfig, multiRegistry, (cfg, projectStore) => {
  const handoff = cfg.projectId && handoffFixtures.get(cfg.projectId);
  const controlled = controlledFactory(cfg, projectStore, async (input, text, signal) => {
    if (handoff && input.role !== "main") {
      handoff.calls.push({ taskId: input.taskId, role: input.role, modelId: input.preparedModel?.model.id,
        connectionId: input.preparedModel?.connection?.id, skillIds: input.resources?.skillIds });
      return "Controlled handoff call recorded.";
    }
    if (input.role === "main") return cfg.project;
    if (input.role === "taskLead") {
      await writeFixturePlan(projectStore.task(input.taskId!).changeRoot!);
      await invoke(input, "delegate_worker", { name: "Coder", objective: "Verify cancellation of the preview Worker.", assignment: "Run the controlled fixture process and wait for cancellation.", thinkingLevel: "low" }, signal);
      return "stopped";
    }
    await new Promise<void>(resolve => signal.addEventListener("abort", () => resolve(), { once: true }));
    return "stopped";
  });
  if (handoff) wireFixtureModels(controlled.factory, new AgentFactory(cfg, projectStore));
  return new Runtime(cfg, projectStore, controlled.factory);
});
const app = await buildServer(config, store, {
  logger: false,
  logs,
  additionalProjects: multiProjects,
  snapshot: () => runtime.snapshot(),
  onClose: async () => {
    modelServer.closeAllConnections();
    await new Promise<void>((resolve) => modelServer.close(() => resolve()));
    monitorProvider.closeAllConnections();
    await new Promise<void>((resolve) => monitorProvider.close(() => resolve()));
    memoryPreviewLifetime.abort();
    await runtime.close();
    await memoryPreviewMcp?.stop();
    managedThinkingFactory.modelSettingsStore.close();
    store.close();
    multiRegistry.close();
  },
});
registerRuntimeRoutes(app, runtime);
if (namingEnabled) {
  const models = fixture.factory.modelSettingsStore;
  models.save({ expectedRevision: models.read().revision, protocol: "anthropic", modelId: sessionNamingFixture.model,
    baseUrl: `${handoffModelEndpoint}/session-naming`, apiKey: namingKey });
  app.get("/__test/session-naming/stats", async () => namingStats);
}
if (suggestionEnabled) {
  if (namingEnabled) throw new Error("Run name suggestion and first-send timing fixtures separately");
  const c = sessionSuggestionFixture;
  const models = fixture.factory.modelSettingsStore;
  models.save({ expectedRevision: models.read().revision, protocol: "anthropic", modelId: c.model,
    baseUrl: `${handoffModelEndpoint}/session-suggestion`, apiKey: namingKey });
  const seed = () => {
    const historical = store.createSession("历史会话原名");
    store.message(historical.id, "user", c.prompt);
    store.message(historical.id, "assistant", "已讨论窄栏布局与键盘入口。");
    const main = store.renameSession(historical.id, c.name);
    const other = store.createSession("受控演示 · 另一条 Main（无首问）");
    const task = store.insertTask(taskFixture(store, { title: "受控演示 · Task 只手动改名", status: "paused" }));
    return { main, other, task: store.createSession(task.title, task.id) };
  };
  const seeded = seed();
  app.get("/__test/session-suggestion/preview", () => seeded);
  app.post("/__test/session-suggestion/setup", () => seed());
  app.get("/__test/session-suggestion/stats", () => suggestionStats);
  app.post<{ Body: { mode: "hold" | "fail" | "release" } }>("/__test/session-suggestion/control", request => {
    const { mode } = request.body;
    if (mode === "release") releaseSuggestion?.();
    else nextSuggestion = mode;
    return { mode };
  });
  console.log("Name suggestion fixture: /projects/P-000000000001 → Chat → 会话列表 → 受控演示 · 已手动命名的历史会话");
}
// Seed two isolated registered projects for the real proposal and preset routes.
// Proposal confirmation uses the Runtime; the opt-in task fixture adds historical rows separately.
async function seedExecutionHandoff() {
  const models = fixture.factory.modelSettingsStore;
  const label = `handoff-${newId("case").slice(5)}-${"long-model-name-".repeat(4).slice(0, -1)}`;
  const connection = { protocol: "anthropic" as const, modelId: label, apiKey: "browser-handoff-fixture-key" };
  const first = models.save({ ...connection, baseUrl: `${handoffModelEndpoint}/one`, expectedRevision: models.read().revision });
  const second = models.save({ ...connection, baseUrl: `${handoffModelEndpoint}/two`, expectedRevision: first.revision });
  const leadModel = first.models.find(item => item.modelId === label)!;
  const workerModel = second.models.find(item => item.modelId === label && item.id !== leadModel.id)!;
  models.assign({ expectedRevision: second.revision, roles: { main: leadModel.id, taskLead: leadModel.id, worker: workerModel.id } });
  const shared = await fixture.factory.resources.createSkill({ name: `shared-${newId("case").slice(5)}`, description: "Shared test fixture Skill" });
  const projects = await Promise.all(["a", "b"].map(async name => {
    const repo = await gitProject();
    const local = `project-${name}-${newId("case").slice(5)}-${"long-skill-".repeat(3).slice(0, -1)}`;
    const skillDir = join(repo, ".agents", "skills", local);
    await mkdir(skillDir, { recursive: true });
    await writeFile(join(skillDir, "SKILL.md"), `---\nname: ${local}\ndescription: Project ${name.toUpperCase()} test fixture Skill\n---\n\nProject-only fixture.\n`);
    const project = await multiProjects.add(repo);
    handoffFixtures.set(project.id, { calls: [] });
    const current = await multiProjects.start(project.id);
    const localId = (await current.factory.resources.list()).skills.find(item => item.name === local)!.id;
    await current.factory.resources.setRoleSkill("worker", localId, true, 0);
    await current.factory.resources.setRoleSkill("taskLead", shared.id, true, 0);
    const session = current.store.sessions().find(item => item.target === "main")!;
    const title = `Execution Handoff ${name.toUpperCase()}`;
    const goal = { title, goal: "Read the proposal before handing off this task.", criteria: ["Verify the implementation"] };
    const { questionId } = current.reviewTaskScope(session.id, goal.goal);
    current.store.answerQuestion(session.id, questionId, "按此范围拟提案");
    const { changeName, writeDirectory } = await current.prepareTaskPlan(session.id, questionId, "test-task");
    await writeFixturePlan(writeDirectory);
    await writeFile(join(writeDirectory, "design.md"), ["# Design", ...Array.from({ length: 32 }, (_, index) =>
      `## Review detail ${index + 1}\n\nThis paragraph keeps the design long enough to verify the reader’s scroll anchor.`)].join("\n\n"));
    const pending = await current.publishTaskProposal(session.id, goal, questionId, changeName);
    return { id: project.id, sessionId: session.id, proposalId: pending.proposalId, title, local, localId, repo };
  }));
  return { projects, shared: { id: shared.id, name: shared.name }, label, leadModelId: leadModel.id, workerModelId: workerModel.id };
}
const taskExecutionTeamPreview = process.env.PIDONE_TASK_EXECUTION_TEAM_PREVIEW === "1";
async function seedTaskExecutionTeam() {
  const seed = await seedExecutionHandoff();
  const projects = await Promise.all(seed.projects.map(async project => {
    const current = await multiProjects.start(project.id);
    const task = current.store.insertTask(taskFixture(current.store, {
      title: "执行方案试用 · Task execution presets", status: "paused", implementationStarted: true,
      phase: "已暂停", confirmedGoal: "核对后续执行配置 / Review the configuration for future work.",
    }));
    const empty = current.store.insertTask(taskFixture(current.store, { title: "尚无成员 · No members yet", status: "paused" }));
    const session = current.store.createSession(task.title, task.id);
    const stamp = now();
    const members = Array.from({ length: 10 }, (_, index): Execution => ({
      id: `${task.id}-member-${index}`, taskId: task.id, sessionId: session.id,
      role: index ? "worker" : "taskLead", name: index ? `Worker ${index}` : "TaskLead", model: "historical/model",
      status: "completed", thinkingLevel: "medium", assignment: "Controlled historical execution fixture", result: null,
      createdAt: stamp, updatedAt: stamp,
    }));
    for (const member of members) current.store.putExecution(member, true);
    for (let i = 0; i < 36; i++) {
      const member = members[i % 2]!;
      current.store.event({ taskId: task.id, actorId: member.id, sessionId: session.id, role: member.role, model: member.model,
        kind: "message", summary: `历史执行记录 / Historical execution ${i + 1}`, data: { output: `Recorded with the previous model.\n${"Reading position for the task log.\n".repeat(40)}` } });
    }
    return { ...project, taskId: task.id, taskTitle: task.title, emptyId: empty.id };
  }));
  return { ...seed, projects };
}
app.post<{ Body?: { taskTeam?: boolean } }>("/__test/execution-handoff", async request => request.body?.taskTeam ? seedTaskExecutionTeam() : seedExecutionHandoff());
app.post<{ Body: { projectId: string; title: string } }>("/__test/execution-handoff/proposal", async ({ body }) => {
  if (!handoffFixtures.has(body.projectId)) throw new Error("Not a handoff fixture project");
  const current = await multiProjects.start(body.projectId);
  const session = current.store.sessions().find(item => item.target === "main")!;
  return reviewedProposalFixture(current, session.id, { title: body.title, goal: "Review another handoff.", criteria: ["Verify the implementation"] });
});
app.get<{ Params: { projectId: string; taskId: string } }>("/__test/execution-handoff/:projectId/:taskId", async ({ params }) => {
  const evidence = handoffFixtures.get(params.projectId);
  if (!evidence) throw new Error("Not a handoff fixture project");
  const current = await multiProjects.start(params.projectId);
  return { team: current.store.taskExecutionTeam(params.taskId), calls: evidence.calls.filter(call => call.taskId === params.taskId) };
});
// Simulate an existing unowned checkout; production workspace ownership validation rejects it.
app.post<{ Body: { proposalId: string; blocked: boolean } }>("/__test/proposal/workspace-conflict", async ({ body }) => {
  if (!/^P-[a-zA-Z0-9]+$/.test(body.proposalId)) throw new Error("Invalid proposal id");
  const proposal = store.sessions().map(session => store.reviewProposal(session.id, body.proposalId)).find(Boolean);
  if (!proposal) throw new Error("Missing reviewed proposal");
  const path = join(root, ".pidone", "worktrees", proposalTaskId(proposal));
  if (body.blocked) await mkdir(path, { recursive: true });
  else await rm(path, { recursive: true, force: true });
  return { ok: true };
});
app.post("/__test/multi-project/repositories", async () => {
  const root = await tempDir();
  const paths = [join(root,"first","same"),join(root,"second","same")];
  for (const path of paths) {
    await mkdir(join(path,".."), {recursive:true});
    await rename(await gitProject(), path);
  }
  const unprepared = join(root,"unprepared"); await mkdir(unprepared);
  await exec("git", ["init","--initial-branch=main"], {cwd:unprepared});
  return { paths, unprepared, invalid:root };
});
app.post<{Body:{projectId:string;title:string}}>("/__test/multi-project/task", async ({body})=>{
  const runtime = await multiProjects.start(body.projectId);
  const session = runtime.store.sessions().find(s=>s.target==="main")!;
  await reviewedProposalFixture(runtime, session.id,{title:body.title,goal:"Fixture task",criteria:["Fixture"]});
  await runtime.confirm(session.id,runtime.store.session(session.id).pendingProposal!.id);
  const task = runtime.store.listTasks().at(-1)!;
  return {task,session};
});
app.post<{Body:{projectId:string;sessionId:string;content:string}}>("/__test/multi-project/notify", async ({body})=>{
  const runtime=await multiProjects.start(body.projectId);
  const message=runtime.store.message(body.sessionId,"assistant",body.content,{type:"attention"},{role:"main"});
  return message;
});
app.post<{Body:{projectId:string;sessionId:string}}>("/__test/multi-project/session", async ({body})=>{
  const runtime=await multiProjects.start(body.projectId);
  const existing=runtime.store.sessions().find(s=>s.target==="main")!;
  runtime.store.raw.prepare("UPDATE sessions SET id=? WHERE id=?").run(body.sessionId,existing.id);
  return runtime.store.session(body.sessionId);
});

// Seed durable memory facts through the same service used by production routes.
app.post<{ Body: { sessionId: string } }>("/__test/memory/setup", async ({ body }) => {
  const session = store.session(body.sessionId);
  if (session.target !== "main") throw new Error("Expected Main session");
  const entry = runtime.memory.create({ role: "worker", scope: "project", type: "fact", title: `记忆验证 ${Date.now()}`, content: "读取时的历史正文" });
  const task = store.insertTask(taskFixture(store, { title: `记忆快照任务 ${Date.now()}`, status: "paused" }));
  const taskSession = store.createSession(task.title, task.id);
  runtime.memory.recordRead(task.id, taskSession.id, "fixture-read", entry);
  const pref = { ...entry, id:entry.id + "-pref", title:"已加载偏好", type:"preference" as const, content:"偏好历史正文" };
  const index = { id:entry.id+"-index", role:entry.role, title:"仅标题", version:1, type:entry.type, scope:entry.scope,
    createdAt:entry.createdAt, updatedAt:entry.updatedAt };
  const worker = { id:"W-"+task.id, name:"Fixture worker", role:"worker", sessionId:taskSession.id, taskId:task.id } as const;
  store.memoryHistory.record(worker, { status:"failed" });
  store.memoryHistory.record(worker, { status:"loaded", selection:{ preferences:[pref], index:[index], omitted:true } });
  const main = { id:"M-"+session.id, name:"Main", role:"main", sessionId:session.id, taskId:null } as const;
  store.memoryHistory.record(main, { status:"loaded", selection:{
    preferences:[{ ...pref,role:"main",title:session.name }], index:[{ ...index,role:"main" }], omitted:false,
  } });
  store.memoryHistory.record(main, { status:"read", sdkEntryId:"fixture-maintenance", callId:"maintain", entry });
  const after = { role: entry.role, scope: entry.scope, type: entry.type, title: entry.title, content: "提案修改后的正文" };
  const proposal = runtime.memory.propose(session.id, "update", entry, after, new Date(Date.now() + 60000).toISOString());
  return { entry, task, proposal };
});
app.post<{ Body: { sessionId: string; id: string } }>("/__test/memory/propose", async ({ body }) => {
  const entry = runtime.memory.get(body.id);
  return runtime.memory.propose(body.sessionId, "update", entry, { role: entry.role, scope: entry.scope, type: entry.type, title: entry.title, content: "确认后的当前正文" }, new Date(Date.now() + 60000).toISOString());
});
function seedMemoryProposals(sessionId: string, sample: "decisions" | "comparison", ttl: number) {
  const expires = new Date(Date.now() + ttl).toISOString();
  if (sample === "decisions") {
    const create = runtime.memory.propose(sessionId, "create", null, {
      role: "main", scope: "project", type: "preference", title: "示例项目命名",
      content: "演示新功能时，虚构项目名优先使用「月球咖啡馆」。",
    }, expires);
    const fields = { role: "worker", scope: "project", type: "fact", title: "演示素材目录", content: "旧版素材放在 docs/demo/。" } as const;
    const original = runtime.memory.create(fields);
    const update = runtime.memory.propose(sessionId, "update", original, { ...fields, content: "新版素材放在 docs/demo/moon-cafe/。" }, expires);
    const target = runtime.memory.create({
      role: "main", scope: "global", type: "decision", title: "退役的旧演示模板", content: "旧演示统一使用备用命名模板。",
    });
    const remove = runtime.memory.propose(sessionId, "delete", target, null, expires);
    return { create, update, remove };
  }
  const rules = { role: "taskLead", scope: "project", type: "preference", title: "演示命名规则", content: "中文和英文示例使用同一名称。" } as const;
  const typeOnly = runtime.memory.propose(sessionId, "update", runtime.memory.create(rules), { ...rules, type: "decision" }, expires);
  const template = { role: "taskLead", scope: "global", type: "procedure", title: "旧版预览说明", content: "沿用上一轮演示的预览链接。" } as const;
  const titleOnly = runtime.memory.propose(sessionId, "update", runtime.memory.create(template), { ...template, title: "英文预览说明", content: "" }, expires);
  const long = runtime.memory.propose(sessionId, "update", runtime.memory.create({ ...template, scope: "project" }), {
    ...template, scope: "project", type: "decision", title: "内部演示环境的项目与预览链接命名规范（适用于中英文产品走查） MoonCafeRepositoryNamingConventionForInternationalWalkthroughs",
    content: "中文示例优先使用「月球咖啡馆」，英文示例优先使用 Moon Café。\n\n仓库名沿用 moon-cafe，不使用真实客户名称。\n素材目录：docs/demo/2026-december/moon-cafe/preview/archive/moon_cafe_feature_walkthrough_internationalization_review_final_2026_12_31/\n\n末行：发布前核对全部截图。",
  }, expires);
  return { typeOnly, titleOnly, long };
}
app.post<{ Body: { sessionId: string; sample: "decisions" | "comparison" } }>("/__test/memory/proposal-cards", async ({ body }) => {
  const session = store.session(body.sessionId);
  if (session.target !== "main") throw new Error("Expected Main session");
  return seedMemoryProposals(session.id, body.sample, 10 * 60 * 1000);
});
app.post<{ Body: { enabled: boolean } }>("/__test/models/managed-thinking", async (request) => {
  managedThinkingFixture = request.body.enabled;
  return { enabled: managedThinkingFixture };
});
app.post<{ Params: { session: string } }>(
  "/__test/prototype-style/:session",
  async (req) => {
    const ref = [
      ...store.prototypeSources(req.params.session).refs.values(),
    ].find((v) => v.path.endsWith("/details-b-v1/"));
    if (!ref || !ref.path.startsWith("sessions/"))
      throw new Error("Missing draft");
    const { writeDirectory } = runtime.prototypeFiles.prepare(
      req.params.session,
      "details-b",
      ref.title,
      [ref],
      new Set(),
      false,
    );
    await writeFile(
      join(writeDirectory, "style.css"),
      "main { color: rgb(45, 67, 89) }",
    );
    const card = store.messages(req.params.session).find((m) => m.preview)!;
    const current = store.visualPreview(req.params.session, card.id);
    await store.publishPreview(
      req.params.session,
      { ...current, messageId: card.id },
      undefined,
      runtime.prototypeFiles,
    );
    return { ok: true };
  },
);
app.post<{ Params: { session: string } }>(
  "/__test/prototype-missing/:session",
  async (req) => {
    const task = store
      .listTasks()
      .find((t) => t.originMainSessionId === req.params.session);
    const ref = task?.prototypes?.find((r) =>
      r.path.endsWith("/details-b-v1/"),
    );
    if (!ref) throw new Error("Missing fixture prototype");
    await rm(join(runtime.prototypeFiles.absolute(ref), "index.html"));
    return { ok: true };
  },
);
app.get("/__test/models/fixture", () => ({ protocol: "anthropic", baseUrl: `http://127.0.0.1:${modelAddress.port}`, modelId: "fixture-model", apiKey: "browser-test-model-key" }));
app.get("/__test/models/list-fixture", () => ({
  project: "/projects/P-000000000001", modelIds: listModelIds,
  openai: { protocol: "openai", baseUrl: handoffModelEndpoint + "/model-list/openai/v1/", apiKey: listKeys.openai },
  anthropic: { protocol: "anthropic", baseUrl: handoffModelEndpoint + "/model-list/anthropic", apiKey: listKeys.anthropic },
  slow: handoffModelEndpoint + "/model-list/slow", once: handoffModelEndpoint + "/model-list/once",
  empty: handoffModelEndpoint + "/model-list/empty", unavailable: handoffModelEndpoint + "/model-list/unavailable",
  network: handoffModelEndpoint + "/model-list/network",
  references: {
    openai: "${PIDONE_E2E_MODEL_KEY_OPENAI}", anthropic: "${PIDONE_E2E_MODEL_KEY_ANTHROPIC}",
    missing: "${PIDONE_E2E_MODEL_KEY_MISSING}",
  },
}));
app.get("/__test/models/list-stats", () => listFixtureStats);
app.post("/__test/models/list-stats/reset", () => {
  listFixtureStats.calls.length = 0;
  listFixtureStats.cancelled = listFixtureStats.tests = 0;
  return { ok: true };
});
app.post<{ Body: { unconfigured?: boolean; mode?: "success" | "auth" | "slow" } }>("/__test/models/reset", async (request) => {
  fixture.factory.modelSettingsStore.public();
  const db = new Database(config.globalModelSettingsFile);
  try { db.prepare("UPDATE settings SET revision = revision + 1, value = ? WHERE id = 1")
    .run(JSON.stringify({ models: [], defaultModelId: null, roles: { main: null, taskLead: null, worker: null } })); }
  finally { db.close(); }
  modelUnconfigured = request.body.unconfigured ?? false; modelMode = request.body.mode ?? "success";
  return { ok: true };
});
app.post("/__test/agent-resources/reset", async () => {
  await rm(join(config.dataDir, "agent-resources"), { recursive: true, force: true });
  await Promise.all(["skills", ".staging", ".removed"].map((name) =>
    rm(join(config.globalSkillsDir!, name), { recursive: true, force: true })));
  return { ok: true };
});
// Seed an actual legacy/global conflict; the production migration generates the warning.
app.post("/__test/agent-resources/migration-conflict", async () => {
  const id = `S-${"longpath".repeat(20)}`;
  const legacy = join(config.dataDir, "agent-resources", "skills", id);
  await mkdir(join(legacy, "content", "conflict-kit"), { recursive: true });
  await writeFile(join(legacy, "resource.json"), JSON.stringify({
    id, name: "conflict-kit", sourceDirectory: "conflict-kit", version: 1,
    roles: { main: true, taskLead: false, worker: false },
  }));
  await writeFile(join(legacy, "content", "conflict-kit", "SKILL.md"),
    "---\nname: conflict-kit\ndescription: Legacy conflict.\n---\n\nLegacy content.\n");
  await rm(join(config.dataDir, "agent-resources", "skill-selections.json"), { force: true });
  return { legacy };
});
app.post<{ Body: { mode: "success" | "auth" | "slow" } }>("/__test/models/mode", async (request) => { modelMode = request.body.mode; return { ok: true }; });
app.post<{ Body: ModelSave }>("/__test/models/external", async (request) => {
  const external = new ModelSettingsStore(config.globalModelSettingsFile);
  try { return external.save(request.body); } finally { external.close(); }
});
// Force actual transport failures (not a terminal HTTP error), so native
// EventSource can keep retrying until the test restores the connection.
let projectEventsBlocked = false;
const projectEventSockets = new Set<import("node:net").Socket>();
app.addHook("onRequest", (request, _reply, done) => {
  if (request.url.split("?", 1)[0] === "/api/projects/P-000000000001/events") {
    const socket = request.raw.socket;
    if (projectEventsBlocked) { socket.destroy(); return; }
    projectEventSockets.add(socket);
    socket.once("close", () => projectEventSockets.delete(socket));
  }
  done();
});
app.post<{ Body: { blocked: boolean } }>("/__test/events/connection", request => {
  projectEventsBlocked = request.body.blocked;
  if (projectEventsBlocked) for (const socket of projectEventSockets) socket.destroy();
  return { ok: true };
});

// Synthetic executions, real Store publications and scoped project APIs. The
// same two tasks are used by the browser test and the opt-in local preview.
const parallelWorkers = new Map<string, Execution>();
function parallelOutput(worker: Execution, text: string) {
  return store.event({ taskId: worker.taskId, sessionId: worker.sessionId, actorId: worker.id,
    role: worker.role, kind: "message", model: worker.model, summary: "受控公开进展",
    data: { phase: "update", logOnly: true, output: text } });
}
function seedParallelWork() {
  return [
    { title: "看板并行样例 · 键盘入口", name: "入口核对", target: "keyboard-entry.ts", text: "入口样例：已记录键盘路径" },
    { title: "看板并行样例 · 团队日志", name: "日志核对", target: "team-log.ts", text: "日志样例：已区分团队记录" },
  ].map(({ title, name, target, text }) => {
    const task = store.insertTask(taskFixture(store, { title }));
    store.patchTask(task.id, { status: "running", phase: "受控并行检查" });
    const session = store.createSession(task.title, task.id);
    const stamp = now();
    const worker: Execution = { id: newId("W"), taskId: task.id, sessionId: session.id, role: "worker", name,
      model: "fixture/model", thinkingLevel: "high", status: "running", assignment: `核对 ${target}`,
      result: null, createdAt: stamp, updatedAt: stamp };
    parallelWorkers.set(task.id, worker);
    store.putExecution(worker, true);
    store.saveWorkerActivity(task.id, worker.id, { current: { kind: "read", target, startedAt: stamp }, lastActivityAt: stamp });
    parallelOutput(worker, text);
    return { taskId: task.id, title, workerId: worker.id, name, target, text };
  });
}
app.post("/__test/parallel/setup", seedParallelWork);
app.post<{ Params: { id: string }; Body: { text: string } }>("/__test/parallel/:id/output", request => {
  const worker = parallelWorkers.get(request.params.id);
  if (!worker || worker.status !== "running") throw new Error("No running Worker for this fixture");
  return { seq: parallelOutput(worker, request.body.text).seq };
});
function stopParallelWorker(worker: Execution) {
  if (worker.status !== "running") return;
  worker.status = "completed";
  worker.updatedAt = now();
  store.putExecution(worker);
  store.patchTask(worker.taskId!, { status: "paused", phase: "已保留受控记录" });
}
app.post<{ Params: { id: string } }>("/__test/parallel/:id/stop", request => {
  const worker = parallelWorkers.get(request.params.id);
  if (!worker) throw new Error("Unknown parallel fixture");
  stopParallelWorker(worker);
  return { ok: true };
});
app.post("/__test/parallel/cleanup", () => {
  for (const [id, worker] of parallelWorkers) {
    stopParallelWorker(worker);
    store.purgeTaskRecords(id);
    // Only the synthetic fixture session is removed, never the Main chat.
    store.raw.prepare("DELETE FROM sessions WHERE id = ?").run(worker.sessionId);
  }
  parallelWorkers.clear();
  return { ok: true };
});
// Test-only elapsed lifecycle fixture. It creates real worktrees and changes
// status through the same Store methods as Runtime; elapsed values themselves
// are never written by these routes.
const elapsedTasks = new Set<string>();
const elapsedWorktrees = new Map<string, { path: string; branch: string }>();
async function setupElapsed() {
  const base = (await exec("git", ["rev-parse", "HEAD"], { cwd: root })).stdout.trim();
  const directory = await tempDir();
  const addTask = (title: string, patch: Parameters<typeof taskFixture>[1] = {}) => {
    const task = store.insertTask(taskFixture(store, { title, ...patch }));
    elapsedTasks.add(task.id);
    return task;
  };
  const attachWorktree = async (task: ReturnType<typeof taskFixture>) => {
    const path = join(directory, task.id);
    const branch = `test/elapsed-${task.id}`;
    await exec("git", ["worktree", "add", "-b", branch, path, base], { cwd: root });
    elapsedWorktrees.set(task.id, { path, branch });
    return store.patchTask(task.id, { worktree: path });
  };

  // Preparation starts timing before any Worker execution exists.
  const timed = await addTask("准备期计时任务", {
    status: "queued", phase: "等待执行", baseSha: base, baseBranch: "main",
  });
  await attachWorktree(timed);
  store.patchTask(timed.id, {
    status: "running", implementationStarted: false, phase: "后台准备中",
  });
  store.event({
    taskId: timed.id, actorId: `${timed.id}-worker`, role: "worker", kind: "message",
    summary: "fixture output",
    data: { phase: "update", output: "准备阶段日志" },
  });
  // A Task Chat session keeps the normal workbench mounted without the Main
  // chat's existing two-second memory-proposal poll during request assertions.
  const session = store.createSession(timed.title, timed.id);

  // An existing task created before timing records existed.
  const legacy = await addTask("历史无计时任务", {
    status: "failed", phase: "需处理", implementationStarted: true,
    baseSha: base, baseBranch: "main",
  });
  await attachWorktree(legacy);
  store.event({
    taskId: legacy.id, actorId: `${legacy.id}-worker`, role: "worker", kind: "message",
    summary: "fixture output",
    data: { phase: "update", output: "历史任务执行日志" },
  });

  const fresh = await addTask("尚未开始的计时任务", {
    status: "queued", phase: "等待执行",
    elapsed: { state: "not-started", revision: 0 },
  });
  const failed = await addTask("失败后冻结计时任务", { status: "queued", phase: "等待执行" });
  store.patchTask(failed.id, { status: "running", implementationStarted: false, phase: "后台准备中" });
  // The old completion notification is enough to verify that its timer freezes.
  const done = await addTask("完成后冻结计时任务", { status: "queued", phase: "等待执行", deliveryPolicy: undefined });
  store.patchTask(done.id, { status: "running", implementationStarted: false, phase: "后台准备中" });

  return {
    base, session: session.id, timed: timed.id, legacy: legacy.id, fresh: fresh.id,
    failed: failed.id, done: done.id,
  };
}
app.post("/__test/elapsed/setup", setupElapsed);
function elapsedFixtureTask(id: string) {
  if (!elapsedTasks.has(id)) throw new Error("Unknown elapsed fixture");
  return store.task(id);
}
app.post<{ Params: { id: string } }>("/__test/elapsed/:id/pausing", (request) => {
  elapsedFixtureTask(request.params.id);
  store.patchTask(request.params.id, { status: "pausing", phase: "正在暂停" });
  return { ok: true };
});
app.post<{ Params: { id: string } }>("/__test/elapsed/:id/paused", (request) => {
  elapsedFixtureTask(request.params.id);
  store.patchTask(request.params.id, { status: "paused", phase: "已暂停" });
  return { ok: true };
});
app.post<{ Params: { id: string } }>("/__test/elapsed/:id/queue", (request) => {
  elapsedFixtureTask(request.params.id);
  store.patchTask(request.params.id, { status: "queued", phase: "等待执行" });
  return { ok: true };
});
app.post<{ Params: { id: string } }>("/__test/elapsed/:id/resume", (request) => {
  elapsedFixtureTask(request.params.id);
  store.patchTask(request.params.id, {
    status: "running", implementationStarted: false, phase: "后台准备中",
  });
  return { ok: true };
});
app.post<{ Params: { id: string } }>("/__test/elapsed/:id/fail", (request) => {
  elapsedFixtureTask(request.params.id);
  store.patchTask(request.params.id, { status: "failed", phase: "执行失败，需处理" });
  return { ok: true };
});
app.post<{ Params: { id: string } }>("/__test/elapsed/:id/complete", (request) => {
  const task = elapsedFixtureTask(request.params.id);
  store.completeTask(task.id, {
    summary: "Controlled elapsed fixture; not real Agent delivery evidence.",
    url: `http://127.0.0.1:${port}/api/health`,
    commitSha: task.baseSha ?? "",
    mergeSha: task.baseSha ?? "",
    checks: [],
    deliveredAt: now(),
    previewStatus: "stopped",
  });
  return { ok: true };
});
app.post("/__test/elapsed/cleanup", async () => {
  for (const { path } of elapsedWorktrees.values()) {
    try {
      await exec("git", ["worktree", "remove", "--force", path], { cwd: root });
    } catch {
      await rm(path, { recursive: true, force: true });
    }
    await rm(path, { recursive: true, force: true });
  }
  try {
    await exec("git", ["worktree", "prune"], { cwd: root });
  } catch {
    // Best effort: cleanup of the temporary fixture must not fail the test.
  }
  for (const { branch } of elapsedWorktrees.values()) {
    try {
      await exec("git", ["branch", "-D", branch], { cwd: root });
    } catch {
      // The branch may already be gone after a failed worktree creation.
    }
  }
  elapsedWorktrees.clear();
  for (const id of elapsedTasks) {
    const sessionScope = "SELECT id FROM sessions WHERE taskId = ?";
    store.raw.prepare(`DELETE FROM messages WHERE taskId = ? OR sessionId IN (${sessionScope})`).run(id, id);
    store.raw.prepare(`DELETE FROM events WHERE taskId = ? OR sessionId IN (${sessionScope})`).run(id, id);
    store.raw.prepare("DELETE FROM sessions WHERE taskId = ?").run(id);
    store.raw.prepare("DELETE FROM skill_usage_collection WHERE taskId = ?").run(id);
    store.raw.prepare("DELETE FROM tasks WHERE id = ?").run(id);
  }
  elapsedTasks.clear();
  return { removed: true };
});
// Test-only monitor fixtures. Usage values are seeded facts, never model calls.
const monitorTasks = new Set<string>();
async function monitorWorkspace() {
  const workspace = await tempDir();
  await exec("git", ["init", "--initial-branch=main", workspace]);
  await writeFile(join(workspace, "README.md"), "# monitor base\n");
  await exec("git", ["add", "."], { cwd: workspace });
  await exec(
    "git",
    [
      "-c",
      "user.name=PiDone Test",
      "-c",
      "user.email=test@localhost",
      "-c",
      "commit.gpgsign=false",
      "commit",
      "-m",
      "monitor base",
    ],
    { cwd: workspace },
  );
  const base = (await exec("git", ["rev-parse", "HEAD"], { cwd: workspace })).stdout.trim();
  await writeFile(join(workspace, "src file.ts"), "export const value = 1;\n");
  await writeFile(join(workspace, "untracked file.ts"), "export const next = 2;\n");
  return { workspace, base };
}
const cleanupMonitor = () => {
  for (const id of monitorTasks) {
    store.raw.prepare("DELETE FROM execution_monitor_snapshots WHERE taskId = ?").run(id);
    store.raw.prepare("DELETE FROM checks WHERE taskId = ?").run(id);
    store.raw.prepare("DELETE FROM executions WHERE taskId = ?").run(id);
    store.raw.prepare("DELETE FROM messages WHERE taskId = ?").run(id);
    store.raw.prepare("DELETE FROM sessions WHERE taskId = ?").run(id);
    store.raw.prepare("DELETE FROM events WHERE taskId = ?").run(id);
    store.raw.prepare("DELETE FROM tasks WHERE id = ?").run(id);
  }
  monitorTasks.clear();
};
app.post<{ Params: { id: string }; Body: { mode: "single" | "multi"; start?: boolean } }>(
  "/__test/monitor/:id/strategy", async ({ params, body }) => {
    if (!monitorTasks.has(params.id)) throw new Error("Unknown monitor task");
    const task = store.task(params.id);
    const lead = store.executions(params.id).find(row => row.role === "taskLead")!;
    const decision = { executionStrategy: body.mode, goalRevision: task.goalRevision,
      strategyReason: "Keep the current investigation " + "shared-context-".repeat(12) };
    store.recordStrategy(task.id, lead, decision);
    if (body.start) {
      store.beginStrategyAction(task.id, lead, decision, body.mode === "single" ? "edit" : "delegate_worker", true);
      if (body.mode === "multi") store.putExecution({ ...lead, id: newId("W"), role: "worker", name: "Editor" }, true);
    }
    return store.task(task.id);
  });
app.post("/__test/monitor/cleanup", async () => {
  cleanupMonitor();
  return { removed: true };
});
app.post<{ Body: { state?: "full" | "zero" | "partial" | "incomplete" | "empty" | "waiting" | "not_started" } }>(
  "/__test/monitor/setup",
  async (request) => {
    cleanupMonitor();
    const state = request.body.state ?? "full";
    const workspace = await monitorWorkspace();
    const task = store.insertTask(
      taskFixture(store, {
        title: `运行监视 ${state} ${Date.now()}`,
        status:
          state === "not_started"
            ? "queued"
            : state === "empty"
              ? "completed"
              : "running",
        worktree: workspace.workspace,
        baseSha: workspace.base,
        commitSha: workspace.base,
        result:
          state === "empty"
            ? {
                summary: "受控历史交付",
                url: `http://127.0.0.1:${port}/api/health`,
                commitSha: workspace.base,
                mergeSha: workspace.base,
                checks: [],
                deliveredAt: now(),
                previewStatus: "running",
              }
            : null,
      }),
    );
    monitorTasks.add(task.id);
    const session = store.createSession(task.title, task.id);
    const addExecution = (
      name: string,
      role: Execution["role"],
      status: Execution["status"],
      patch: Partial<Execution> = {},
    ) => {
      const execution: Execution = {
        id: `${task.id}-${role}-${monitorTasks.size}-${Math.random().toString(16).slice(2, 8)}`,
        taskId: task.id,
        sessionId: session.id,
        role,
        name,
        model: patch.model ?? "fixture/monitor",
        thinkingLevel: patch.thinkingLevel ?? "high",
        status,
        assignment: patch.assignment ?? "Controlled monitor fixture",
        result: patch.result ?? null,
        createdAt: patch.createdAt ?? new Date(Date.now() - 600_000).toISOString(),
        updatedAt: patch.updatedAt ?? now(),
        ...patch,
      } as Execution;
      store.putExecution(execution);
      return execution;
    };
    const snapshot = (
      execution: Execution,
      values: {
        input: number;
        output: number;
        cacheRead: number;
        cacheWrite?: number;
        cacheHitRate?: number;
        reasoning?: number | null;
        contextTokens?: number | null;
        compactions?: number;
        incomplete?: boolean;
      },
    ) =>
      store.saveMonitorSnapshot({
        executionId: execution.id,
        taskId: task.id,
        sessionId: "S-monitor-sdk",
        baselineEntryId: null,
        latestEntryId: "entry-monitor",
        startedAt: execution.createdAt,
        sampledAt: now(),
        finishedAt: execution.updatedAt,
        input: values.input,
        output: values.output,
        cacheRead: values.cacheRead,
        cacheWrite: values.cacheWrite ?? 0,
        cacheHitRate: values.cacheHitRate ?? null,
        reasoning:
          values.reasoning === undefined ? 0 : values.reasoning,
        sources: 1,
        compactions: values.compactions ?? 0,
        contextTokens:
          values.contextTokens === undefined ? 12000 : values.contextTokens,
        contextWindow: 32000,
        contextSampledAt: now(),
        incomplete: values.incomplete ?? false,
      });
    let lead: Execution | undefined;
    let worker: Execution | undefined;
    if (state !== "not_started") {
      lead = addExecution("TaskLead", "taskLead", state === "waiting" ? "running" : "completed");
      store.event({
        taskId: task.id,
        actorId: lead.id,
        role: "taskLead",
        model: lead.model,
        kind: "tool",
        summary: "正在核对缓存与上下文",
        data: { phase: "end", output: "run_check 完成" },
      });
      if (state === "incomplete")
        snapshot(lead, {
          input: 100,
          output: 50,
          cacheRead: 0,
          incomplete: true,
        });
      else if (state === "zero")
        snapshot(lead, {
          input: 100,
          output: 50,
          cacheRead: 0,
          cacheHitRate: 0,
          reasoning: 0,
        });
      else if (state !== "waiting" && state !== "empty")
        snapshot(lead, {
          input: 100_000,
          output: 50_000,
          cacheRead: 300_000,
          cacheWrite: 10_000,
          cacheHitRate: 300_000 / 410_000 * 100,
          reasoning: 5_000,
          compactions: 1,
        });
      if (state === "full" || state === "partial" || state === "empty") {
        worker = addExecution(
          "Fixture Coder",
          "worker",
          state === "partial" ? "running" : "completed",
          { model: "fixture/coder" },
        );
        if (state === "full")
          snapshot(worker, {
            input: 50_000,
            output: 30_000,
            cacheRead: 200_000,
            cacheHitRate: 80,
            contextTokens: 8000,
          });
      }
    }
    if (state === "full") {
      store.check({
        id: `${task.id}-check-current`,
        taskId: task.id,
        name: "typecheck",
        kind: "test",
        command: "pnpm typecheck",
        codeSha: workspace.base,
        goalRevision: 1,
        exitCode: 0,
        output: "passed",
        createdAt: now(),
      });
      store.check({
        id: `${task.id}-check-old`,
        taskId: task.id,
        name: "旧测试",
        kind: "test",
        command: "pnpm test",
        codeSha: "f".repeat(40),
        goalRevision: 1,
        exitCode: 0,
        output: "passed",
        createdAt: now(),
      });
    }
    return { task, session, workspace: workspace.workspace, lead, worker };
  },
);
app.post<{
  Params: { id: string };
  Body: {
    executionId: string;
    input: number;
    output: number;
    cacheRead: number;
    cacheWrite?: number;
  };
}>("/__test/monitor/:id/usage", async (request) => {
  const task = store.task(request.params.id);
  const previous = store.monitorSnapshot(request.body.executionId);
  if (!previous || previous.taskId !== task.id)
    throw new Error("Monitor snapshot is missing");
  store.saveMonitorSnapshot({
    ...previous,
    sampledAt: now(),
    input: request.body.input,
    output: request.body.output,
    cacheRead: request.body.cacheRead,
    cacheWrite: request.body.cacheWrite ?? 0,
  });
  return { accepted: true };
});
app.post("/__test/monitor/execute", async () => {
  cleanupMonitor();
  const task = store.insertTask(
    taskFixture(store, {
      title: `实时采集 ${Date.now()}`,
      status: "running",
      phase: "真实 SDK 采集",
    }),
  );
  monitorTasks.add(task.id);
  const session = store.createSession(task.title, task.id);
  const actor = await monitorFactory.createActor({
    role: "taskLead",
    taskId: task.id,
    sessionId: session.id,
    name: "TaskLead",
    cwd: config.project,
    tools: [],
    persistConversation: true,
  });
  void actor
    .run("monitor evidence chain")
    .catch(() => {})
    .finally(() => actor.dispose());
  return { task, executionId: actor.record.id };
});
// Recycle-bin fixtures. The hold lets the browser observe pending deletion
// feedback and confirm the card stays until the server reports success.
let trashHold: { taskId: string; release: () => void } | null = null;
const deleteTaskWithoutHold = runtime.deleteTask.bind(runtime);
runtime.deleteTask = async (taskId: string) => {
  const hold = trashHold?.taskId === taskId ? trashHold : null;
  if (hold) await new Promise<void>((resolve) => { hold.release = resolve; });
  return deleteTaskWithoutHold(taskId);
};
app.post<{ Body: { taskId: string } }>("/__test/trash/hold", async (request) => {
  trashHold = { taskId: request.body.taskId, release: () => {} };
  return { held: true };
});
app.post("/__test/trash/release", async () => {
  trashHold?.release();
  trashHold = null;
  return { released: true };
});
const trashTaskIds = new Set<string>();
app.post("/__test/trash/setup", async () => {
  const stamp = Date.now();
  const make = (title: string) => {
    const task = store.insertTask(taskFixture(store, { title, status: "paused", worktree: root }));
    trashTaskIds.add(task.id);
    return task;
  };
  const first = make(`回收站目标 ${stamp}`),
    other = make(`保留任务 ${stamp}`),
    session = store.createSession(first.title, first.id);
  store.message(session.id, "user", "这条历史对话应保留");
  return { first, other, session };
});
app.post("/__test/trash/cleanup", async () => {
  for (const id of trashTaskIds) {
    try {
      store.purgeTaskRecords(id);
    } catch {
      /* Already permanently removed by the test. */
    }
  }
  trashTaskIds.clear();
  return { removed: true };
});
// Controlled SDK events enter the production AgentFactory subscription; records
// are persisted by production code, not seeded as UI response fixtures.
app.post("/__test/monitor/skill-evidence", async () => {
  let listener: ((event: AgentSessionEvent) => void) | undefined;
  const create: typeof createAgentSession = async options => {
    const result = await createAgentSession(options);
    result.session.subscribe = fn => { listener = fn; return () => { listener = undefined; }; };
    return result;
  };
  const factory = new AgentFactory(config, store, create, { models: monitorModels, provider: "e2e-monitor", model: "fixture" });
  const skill = await factory.resources.createSkill({ name: `browser-evidence-${Date.now()}`, description: "Browser evidence fixture" });
  await factory.resources.setRoleSkill("worker", skill.id, true, skill.selectionVersion);
  const task = store.insertTask(taskFixture(store, { title: `Skill evidence ${Date.now()}`, status: "paused" }));
  monitorTasks.add(task.id);
  const other = store.insertTask(taskFixture(store, { title: `Other evidence ${Date.now()}`, status: "paused" }));
  monitorTasks.add(other.id);
  const session = store.createSession(task.title, task.id);
  const actor = await factory.createActor({ role: "worker", taskId: task.id, sessionId: session.id, name: "Evidence Worker", cwd: root, tools: [] });
  const emit = (event: unknown) => listener?.(event as AgentSessionEvent);
  const read = (id: string, path: string, isError: boolean) => {
    emit({ type: "tool_execution_start", toolName: "read", toolCallId: id, args: { path } });
    const message = { role: "toolResult" as const, toolName: "read", toolCallId: id, content: [{ type: "text" as const, text: "fixture" }], isError, timestamp: Date.now() };
    emit({ type: "message_end", message });
    actor.sdk.sessionManager.appendMessage(message);
  };
  const main = join(actor.resources!.skillDirs[0]!, "SKILL.md");
  read("failed", main, true);
  read("unrelated", join(root, "other.md"), false);
  read("success", main, false);
  for (const source of ["prompt", "delegation"] as const) {
    const content = `accepted ${source} fixture`;
    actor.trackSkillPrompt(content, [{ id: skill.id, name: skill.name }], source);
    const message = { role: "user" as const, content, timestamp: Date.now() };
    emit({ type: "message_end", message });
    actor.sdk.sessionManager.appendMessage(message);
  }
  for (let i = 0; i < 100 && store.skillUsage(task.id).records.length < 3; i++) await new Promise(resolve => setTimeout(resolve, 10));
  actor.dispose();
  return { task, other, skill };
});
// Test-only controls for the real AgentFactory SDK subscription path.
app.post("/__test/chat/order", () => {
  const session = store.createSession("连续补充");
  orderSessions.add(session.id);
  return session;
});
app.post<{ Params: { id: string } }>("/__test/chat/order/:id/finish", request => {
  const finish = finishChatText.get(request.params.id);
  finish?.();
  return { finished: !!finish };
});
app.post("/__test/recovery/setup", () => recovery.seed());
app.post<{ Body: { sessionId: string } }>("/__test/activity/enable", async (request) => { activityFixtureSessions.add(request.body.sessionId); return { enabled: true }; });
app.post<{ Body: { sessionId: string } }>("/__test/activity/disable", async (request) => { activityFixtureSessions.delete(request.body.sessionId); return { enabled: false }; });
app.get<{ Params: { id: string } }>("/__test/activity/:id", (request) => ({ ready: activityControls.has(request.params.id) }));
app.post<{ Params: { id: string }; Body: { kind: string; tool?: string; text?: string } }>("/__test/activity/:id", async (request) => {
  const control = activityControls.get(request.params.id);
  const { kind, tool = "bash", text = "受控流式正文" } = request.body;
  if (kind === "waiting" || kind === "recovered") {
    availabilityControls.get(request.params.id)?.(kind);
    return { accepted: true };
  }
  if (!control) throw new Error("Activity fixture not running");
  if (["completed", "failed", "paused"].includes(kind)) control.finish(kind);
  else if (kind === "compact") control.emit({ type: "compaction_start", reason: "threshold" });
  else if (kind === "compacted" || kind === "compressionFailed") {
    control.emit({ type: "compaction_end", reason: "threshold", aborted: false, willRetry: false,
      result: kind === "compacted" ? { summary: "SECRET_SUMMARY" } : undefined, errorMessage: "SECRET_SUMMARY" } as AgentSessionEvent);
  } else if (kind === "truncated") {
    control.emit({ type: "message_end", message: { role: "assistant", stopReason: "length",
      content: [{ type: "text", text: "受控截断正文" }] } } as AgentSessionEvent);
  }
  else if (kind === "unrelated") store.message(request.params.id, "assistant", "独立消息");
  else if (kind === "text" || kind === "delta" || kind === "message_end") {
    const message = { role: "assistant", content: [{ type: "text", text }] };
    if (kind !== "message_end") control.emit({ type: "message_update", message, assistantMessageEvent: { type: "text_delta", delta: text } } as AgentSessionEvent);
    if (kind !== "delta") control.emit({ type: "message_end", message } as AgentSessionEvent);
  } else control.emit({ type: kind === "start" ? "tool_execution_start" : "tool_execution_end", toolName: tool, toolCallId: "fixture-call", args: { command: "SECRET_ARGUMENT" }, result: { content: [{ type: "text", text: "SECRET_OUTPUT" }] }, isError: false } as AgentSessionEvent);
  return { accepted: true };
});
// Test-only event controls. Never registered by the application server.
app.get<{ Params: { id: string } }>("/__test/chat/:id/inputs", (request) =>
  fixture.runs.filter((run) => run.input.sessionId === request.params.id).map((run) => ({
    sessionId: run.input.sessionId, taskId: run.input.taskId, role: run.input.role, cwd: run.input.cwd, text: run.text,
  })),
);
app.post<{ Params: { id: string } }>("/__test/chat/:id/completion", request => {
  return store.message(request.params.id, "assistant", "Session deletion fixture — previous completion", { type: "completion" });
});
app.post<{ Body: { status: "paused" | "completed" } }>("/__test/chat/task", async (request) => {
  const task = store.insertTask(taskFixture(store, {
    // A task worktree must not be the project root: project-file access protects all task worktrees.
    title: `后续对话 ${request.body.status}`, status: request.body.status, worktree: await gitProject(),
  }));
  return { task, session: store.createSession(task.title, task.id) };
});
app.post<{
  Params: { id: string };
  Body: { id: string; name: string; role: Execution["role"]; status: Execution["status"]; createdAt: string; sessionId?: string; thinkingLevel?: Execution["thinkingLevel"] };
}>("/__test/live/:id/identity", async (request) => {
  const task = store.task(request.params.id);
  const execution: Execution = {
    ...request.body,
    taskId: task.id,
    sessionId: request.body.sessionId ?? store.createSession(task.title, task.id).id,
    model: "fixture/identity", thinkingLevel: request.body.thinkingLevel ?? null, assignment: "Chat identity verification",
    result: null, updatedAt: now(),
  };
  store.putExecution(execution);
  return execution;
});
// Deterministic legacy board history, with update order deliberately opposite to delivery order.
const completedBoardIds = new Set<string>();
const boardHitWorktrees = new Set<string>();
app.post("/__test/completed-board/cleanup", async () => {
  for (const id of completedBoardIds) {
    store.raw.prepare("DELETE FROM checks WHERE taskId = ?").run(id);
    store.raw.prepare("DELETE FROM executions WHERE taskId = ?").run(id);
    store.raw.prepare("DELETE FROM events WHERE taskId = ?").run(id);
    store.raw.prepare("DELETE FROM messages WHERE taskId = ?").run(id);
    store.raw.prepare("DELETE FROM sessions WHERE taskId = ?").run(id);
    store.raw.prepare("DELETE FROM tasks WHERE id = ?").run(id);
  }
  completedBoardIds.clear();
  for (const path of boardHitWorktrees) await rm(path, { recursive: true, force: true });
  boardHitWorktrees.clear();
  return { removed: true };
});
async function setupBoardHitSamples() {
  const entries = [
    { title: "修复交付摘要在看板的显示", confirmedGoal: "让已完成卡保留真实交付摘要，供看板回看。", tags: ["修复", "看板"] },
    { title: "调整 README 的工作台入口图标", confirmedGoal: "让 README 的工作台入口图标与文档一致。", tags: ["修复", "文档", "界面"] },
  ];
  const tasks = await Promise.all(entries.map(async (entry, index) => {
    const worktree = await tempDir();
    boardHitWorktrees.add(worktree);
    const todos = join(worktree, "tasks.md");
    await writeFile(todos, `# Tasks\n\n- [x] ${entry.confirmedGoal}\n`);
    const task = store.insertTask(taskFixture(store, {
      ...entry, status: "completed", implementationStarted: true, phase: "受控看板样本",
      worktree, artifacts: { tasks: [todos] },
      result: { kind: "materials", deliveryRevision: 1, summary: entry.confirmedGoal,
        commitSha: "fixture", mergeSha: "fixture", checks: [], deliveredAt: `2026-12-01T12:0${index}:00Z` },
    }));
    completedBoardIds.add(task.id);
    return task;
  }));
  return { tasks };
}
app.post("/__test/completed-board/hit-samples", setupBoardHitSamples);
async function setupBoardInlineFill() {
  const main = store.sessions().find(row => row.target === "main") ?? store.createSession("Board inline fill · Main");
  store.renameSession(main.id, "Board inline fill · Main");
  const worktree = await tempDir();
  boardHitWorktrees.add(worktree);
  const recent = [
    "核对看板回切后保留的筛选、展开状态与阅读位置，并确认工作台在窄屏下仍能通过原有键盘入口打开对应任务详情",
    "修复交付摘要",
    "Verify the completed card stays in place while its latest public log and checklist become available",
    "核对文档入口",
    "Board inline fill · empty sample",
  ];
  const checklists = await Promise.all(recent.slice(0, 4).map(async (_title, index) => {
    const path = join(worktree, `tasks-${index}.md`);
    await writeFile(path, "# Tasks\n\n- [x] Verify the synthetic delivery\n");
    return path;
  }));
  const tasks = Array.from({ length: 134 }, (_, index) => {
    const time = new Date(Date.UTC(2026, 0, 1) - index * 60_000).toISOString();
    const task = store.insertTask(taskFixture(store, {
      title: recent[index] ?? `Board history ${index + 1}`, status: "completed", implementationStarted: true,
        phase: "Board fixture phase", tags: index < recent.length ? ["board-sample", "verification"] : ["board-history"],
      elapsed: { state: "recorded", revision: 1, accumulatedMs: 12_000, runningSince: null },
      result: { kind: "materials", deliveryRevision: 1, summary: "Synthetic completed delivery", checks: [], deliveredAt: time,
        commitSha: "fixture", mergeSha: "fixture" },
      ...(checklists[index] ? { worktree, artifacts: { tasks: [checklists[index]] } } : {}),
    }));
    completedBoardIds.add(task.id);
    if (index < 4) {
      const session = store.createSession(task.title, task.id);
      for (let member = 0; member <= index; member++) {
        const actorId = `${task.id}-worker-${member}`;
        store.putExecution({ id: actorId, name: `Board worker ${member + 1}`, taskId: task.id, sessionId: session.id, role: "worker",
          status: "completed", model: "fixture/board", thinkingLevel: null, assignment: "Verify the board readout", result: null,
          createdAt: time, updatedAt: time });
        if (member === index) store.event({ taskId: task.id, actorId, role: "worker", kind: "message", summary: `BOARD-OUTPUT-${index + 1}`,
          data: { logOnly: true, output: `BOARD-OUTPUT-${index + 1}` } });
      }
    }
    return task;
  });
  return { main: main.id, tasks };
}
app.post("/__test/completed-board/inline-fill", setupBoardInlineFill);
app.post<{ Params: { id: string } }>("/__test/completed-board/inline-fill/:id/checklist", async ({ params }) => {
  const task = store.task(params.id);
  const checklist = task.artifacts.tasks?.[0];
  if (!completedBoardIds.has(task.id) || !checklist) throw new AppError(404, "FIXTURE_NOT_SEEDED", "Expected a board checklist fixture");
  await writeFile(checklist, "# Tasks\n\n- [x] Verify the synthetic delivery\n- [ ] Verify updates while reading\n");
  store.check({ id: newId("C"), taskId: task.id, kind: "test", name: "Board checklist changed", command: "synthetic check",
    codeSha: "fixture", exitCode: 0, output: "Synthetic checklist update", createdAt: now(), goalRevision: task.goalRevision });
  return { accepted: true };
});
if (process.env.PIDONE_BOARD_INLINE_FILL_PREVIEW === "1") {
  const { main, tasks } = await setupBoardInlineFill();
  const entry = `/projects/P-000000000001?chat=${main}`;
  if (!app.hasRoute({ method: "GET", url: "/" })) app.get("/", (_request, reply) => reply.redirect(entry));
  app.get("/__test/completed-board/preview", (_request, reply) => reply.redirect(entry));
  // Delay only the five seeded detail reads in the manual preview. Automated
  // tests hold and release real responses through Playwright instead.
  const delays = new Map(tasks.slice(0, 5).map((task, index) => [task.id, [0, 600, 2000, 900, 1300][index]!]));
  app.addHook("preHandler", async request => {
    if (request.method !== "GET") return;
    const id = new URL(request.url, "http://localhost").pathname.match(/^\/api\/projects\/P-000000000001\/tasks\/([^/]+)$/)?.[1];
    const delay = id && delays.get(id);
    if (delay) await sleep(delay);
  });
  console.log(`Board inline-fill preview: /__test/completed-board/preview → ${entry}`);
}
app.post("/__test/completed-board/setup", async () => {
  const tasks = Array.from({ length: 6 }, (_, i) => store.insertTask(taskFixture(store, {
    title: `历史交付 ${i + 1}`,
    deliveryPolicy: undefined,
    tags: i === 0 || i === 5 ? ["历史标签"] : [],
    status: i < 5 ? "completed" : "running",
    implementationStarted: true,
    updatedAt: `2026-01-${String(20 - i).padStart(2, "0")}T00:00:00Z`,
    result: i < 5 ? {
      summary: "受控交付", url: `http://127.0.0.1:${port}/api/health`,
      commitSha: "fixture", mergeSha: "fixture", checks: [],
      deliveredAt: `2026-01-${String(i + 1).padStart(2, "0")}T00:00:00Z`, previewStatus: "running",
    } : null,
    mergeSha: "fixture",
  })));
  tasks.forEach(task => completedBoardIds.add(task.id));
  return { tasks };
});
app.post<{ Params: { id: string } }>("/__test/completed-board/:id/deliver", async ({ params }) =>
  store.completeTask(params.id, {
    summary: "受控交付", url: `http://127.0.0.1:${port}/api/health`,
    commitSha: "fixture", mergeSha: "fixture", checks: [], deliveredAt: now(), previewStatus: "running",
  }),
);
app.post("/__test/plan", async () => planFixture());

// Synthetic board records only. Review navigation uses the real read routes,
// but the fixture has no verified candidate, checks or reviewable Git changes.
async function setupTaskIdentifiersFixture() {
  const semanticName = "restore-project-sidebar-state-after-quick-switch-1234abcd";
  const entries = [
    { id: `T-${semanticName}`, changeName: semanticName, title: "恢复项目侧栏状态，支持快速切换后继续查看完整工作内容并保留所有阅读上下文和当前项目中的任务进度", status: "queued" },
    { id: "T-b0590b18eeed", changeName: "task-15a54db68325", title: "历史任务：核对独立标识", status: "queued" },
    { id: "T-retain-running-checklist-f239178a", changeName: "retain-running-checklist-f239178a", title: "保留执行日志和检查项进度", status: "paused" },
    { id: "T-25db622cd319", changeName: "task-922fb7bdfd72", title: "历史任务：查看执行进度", status: "paused" },
    { id: "T-review-exported-rows-f239178b", changeName: "review-exported-rows-f239178b", title: "核对导出的行与送审摘要", status: "pending_review" },
    { id: "T-5f93e00d72b1", changeName: "task-922fb7bdfd73", title: "历史任务：核对送审摘要", status: "pending_review" },
    { id: "T-confirm-delivered-result-f239178c", changeName: "confirm-delivered-result-f239178c", title: "确认交付结果", status: "completed" },
    { id: "T-4fd62b1ec770", changeName: "task-922fb7bdfd74", title: "历史任务：查看已完成结果", status: "completed" },
    { id: "T-hide-change-name-align-icons-398e9a", changeName: "hide-change-name-align-icons-398e9a", title: "隐藏变更名并对齐图标", status: "queued" },
  ] as const;
  const tasks: Task[] = [];
  const existingTasks = new Map(store.listTasks().map(task => [task.id, task]));
  const deliveries = new DeliveryStore(store.raw);
  for (const entry of entries) {
    const existing = existingTasks.get(entry.id);
    if (existing) { tasks.push(existing); continue; }
    const worktree = await tempDir();
    const changeRoot = join(worktree, "openspec", "changes", entry.changeName);
    const inReview = entry.status === "pending_review";
    const submittedAt = "2026-01-01T12:15:00.000Z";
    await writeFixturePlan(changeRoot, "核对任务标识与 Change 材料");
    const task = store.insertTask(taskFixture(store, {
      ...entry, worktree, changeRoot, status: inReview ? "paused" : entry.status, phase: "受控标识夹具",
      implementationStarted: entry.status !== "queued",
      tags: entry.id === `T-${entry.changeName}` ? ["界面", "验收"] : [],
      elapsed: { state: "recorded", revision: 1, accumulatedMs: 12_000, runningSince: null },
      artifacts: { tasks: [join(changeRoot, "tasks.md")] },
    }));
    if (inReview) {
      const sha = "1".repeat(40);
      const candidate = deliveries.insert({
        taskId: task.id, baseBranch: "main", sourceWorktree: worktree, sourceFingerprint: "fixture",
        repository: { root, gitDir: join(root, ".git"), commonDir: join(root, ".git"), fingerprint: "fixture" },
        integration: { goalRevision: task.goalRevision, verifiedSha: sha, sourceSha: sha, candidate: { targetSha: sha, mergeSha: sha } },
        locator: "fixture",
      }, `candidate-${task.id}`);
      deliveries.update(candidate, {
        taskId: task.id, revision: candidate.revision, goalRevision: task.goalRevision, candidateSha: sha,
        phase: "pending_review", summary: "已核对导出的记录顺序和全文。", evidenceCount: 0, submittedAt,
        verification: "non_application", usage: "仅用于核对看板与验收入口。", limitations: [], unverified: [], evidence: [],
        decision: null, invalidation: null, application: null, synchronization: null, blockedReason: null, attentionMessageId: null, completedAt: null,
      });
      store.raw.prepare("UPDATE tasks SET status = 'pending_review' WHERE id = ?").run(task.id);
    } else {
      const session = store.createSession(task.title, task.id);
      const actorId = `${task.id}-worker`;
      store.putExecution({ id: actorId, taskId: task.id, sessionId: session.id, role: "worker", name: "看板核对", model: "fixture/model", thinkingLevel: "high", status: "completed", assignment: "核对卡片数据", result: null, createdAt: now(), updatedAt: now() });
      store.event({ taskId: task.id, actorId, role: "worker", kind: "message", summary: "fixture output", data: { phase: "update", output: `保留原始日志：已核对完整标题、标签和执行记录${entry.status === "paused" ? `（引用 ${task.id}）` : "。"}` } });
    }
    tasks.push(store.task(task.id));
  }
  return { semantic: tasks[0]!, legacy: tasks[1]!, compact: tasks[8]!, tasks };
}
app.post("/__test/task-identifiers/setup", async () => setupTaskIdentifiersFixture());
// Creates two isolated Task sources plus the existing empty-plan fixture. The
// production read-only routes decide worktree vs archive from each Task record.
app.post("/__test/change/setup", async () => {
  await cleanupChangeFixtures();
  // One timestamp keeps the worktree, archive and archive date suffix aligned.
  const stamp = Date.now().toString(16);
  const archiveName = `task-${stamp}a`;
  const worktree = await createTaskChangeFixture("worktree", `task-${stamp}w`);
  const archive = await createTaskChangeFixture(
    "archive",
    archiveName,
    `2026-01-15-${archiveName}`,
  );
  const empty = await planFixture("受控 Change · 空待办");
  changeFixtureTasks.add(empty.id);
  if (empty.worktree) changeFixtureWorktrees.add(empty.worktree);
  return {
    worktree,
    archive,
    empty: { task: empty },
    markers: changeFixtureMarkers,
    removablePath: changeRemovablePath,
  };
});
app.post("/__test/change/cleanup", async () => {
  await cleanupChangeFixtures();
  return { removed: true };
});
app.post<{ Body?: { extended?: boolean; windowVersions?: boolean } }>(
  "/__test/prototype-reader/setup",
  async (request) => setupPrototypeReaderFixture(request.body?.extended === true, request.body?.windowVersions === true),
);
app.post("/__test/prototype-reader/cleanup", async () => {
  await cleanupPrototypeReaderFixtures();
  return { removed: true };
});
// Removes or restores one known fixture file so browser tests can observe a
// live directory change and same-name isolation between the two Task sources.
app.post<{
  Body: { taskId: string; path: string; action: "remove" | "restore" };
}>("/__test/change/file", async (request) => {
  const { taskId, path, action } = request.body;
  if (!changeFixtureTasks.has(taskId))
    throw new Error("Unknown Change fixture task");
  const original = changeFixtureFiles.get(taskId)?.get(path);
  if (!original) throw new Error("Unknown Change fixture file");
  if (path.split("/").some((segment) => !segment || segment === ".." || segment === "."))
    throw new Error("Invalid Change fixture path");
  const task = store.task(taskId);
  if (!task.changeRoot) throw new Error("Change fixture root is missing");
  const target = join(task.changeRoot, ...path.split("/"));
  if (action === "remove") await rm(target, { force: true });
  else {
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, original);
  }
  const directory = await runtime.changeDirectory(taskId);
  return {
    taskId,
    path,
    action,
    removed: !directory.files.some((file) => file.path === path),
    files: directory.files.map((file) => file.path),
  };
});
app.post<{Params: {id: string}; Body: {stage: "plan" | "verified" | "update" | "failed" | "deliver"}}>(
  "/__test/plan/:id/stage", async ({params, body}) => {
    const task = store.task(params.id);
    switch (body.stage) {
      case "plan":
      case "verified": {
        const checked = body.stage === "verified";
        await writeFile(task.artifacts.tasks![0]!, `- [${checked ? "x" : " "}] 验证组内新增\n`);
        return store.patchTask(task.id, {status: "running", pauseReason: null, phase: checked ? "正在验证交付" : "计划就绪，等待实施"});
      }
      case "update": return store.patchTask(task.id, {status: "paused", phase: "正在更新计划"});
      case "failed": return store.patchTask(task.id, {status: "failed", phase: "初始化或执行失败"});
      case "deliver": return store.completeTask(task.id, {
        summary: "受控交付", url: `http://127.0.0.1:${port}/api/health`,
        commitSha: "fixture", mergeSha: "fixture", checks: [], deliveredAt: now(), previewStatus: "running",
      });
    }
  },
);
app.post<{ Params: { id: string }; Body: { name: string } }>("/__test/session/:id/automatic-name", async (request) => ({
  updated: store.setAutomaticSessionName(request.params.id, request.body.name),
}));
app.post("/__test/live/setup", async () => {
  const workspace = await tempDir();
  const tasks = join(workspace, "tasks.md");
  await writeFile(
    tasks,
    Array.from(
      { length: 60 },
      (_, i) => `- [ ] Todo ${i + 1} for log visibility`,
    ).join("\n"),
  );
  const task = store.insertTask(
    taskFixture(store, {
      title: `实时日志 ${Date.now()}`,
      implementationStarted: true,
      status: "running",
      worktree: workspace,
      artifacts: { tasks: [tasks] },
      phase: "受控实时日志验证",
    }),
  );
  const other = store.insertTask(
    taskFixture(store, { title: `隔离日志 ${Date.now()}`, status: "paused" }),
  );
  // Keep one delivered task with a genuinely empty public log so the empty
  // state is exercised without inventing UI-only rows.
  store.raw.prepare("DELETE FROM events WHERE taskId = ?").run(other.id);
  store.message(
    store.createSession(task.title, task.id).id,
    "assistant",
    "旧执行记录，没有执行者信息",
    { taskId: task.id },
  );
  return { task, other };
});
// Shared synthetic records for run-details tests and the opt-in preview.
function seedRunDetails() {
  const task = store.insertTask(taskFixture(store, { title: "运行详情受控样例 / Run details fixture", status: "running" }));
  const session = store.createSession(task.title, task.id);
  const ids = [newId("W"), newId("W")];
  const startedAt = new Date(Date.now() - 2672000).toISOString();
  const sampledAt = now();
  for (const [index, id] of ids.entries()) {
    const workItemId = `run-details-${index}`;
    const name = index === 0 ? "任务资料与布局" : "运行中布局检查";
    const objective = "保留当前方案、文件与阅读位置。";
    const assignment = `统一预览与只读源码的操作位置。${index ? "检查长文本在窄屏下的可读性。".repeat(30) : ""}`;
    store.saveWorkerAssignments([{ taskId: task.id, goalRevision: task.goalRevision, workItemId, name, objective, assignment,
      ownedPaths: ["src/example.ts"], dependencies: [], acceptanceCriteria: ["核对布局"], expectedArtifacts: ["截图"] }]);
    store.putExecution({ id, taskId: task.id, sessionId: session.id, role: "worker", name,
      model: index ? `fixture/${"long-model-".repeat(12)}` : "pidone-MC-e692ff29e4f2/gpt-6.2-sol",
      status: index ? "running" : "completed", thinkingLevel: "high", assignment: objective,
      result: index ? null : "已完成受控样例", createdAt: startedAt, updatedAt: sampledAt });
    store.bindWorkerAssignment(task.id, task.goalRevision, workItemId, id);
    if (index) store.saveWorkerActivity(task.id, id, { current: { kind: "read", target: `src/${"long-activity-path/".repeat(8)}ACTIVITY-END.ts`, startedAt: sampledAt }, lastActivityAt: sampledAt });
    store.saveMonitorSnapshot({ executionId: id, taskId: task.id, sessionId: session.id, baselineEntryId: null, latestEntryId: id,
      startedAt, sampledAt, finishedAt: index ? null : sampledAt, input: 337460, output: 50990, cacheRead: 19020000,
      cacheWrite: 0, reasoning: 11600, sources: 1, compactions: 1, contextTokens: 50348, contextWindow: 256000,
      contextSampledAt: sampledAt, cacheHitRate: 98.3, incomplete: false });
    store.event({ taskId: task.id, actorId: id, sessionId: session.id, role: "worker", kind: "message",
      summary: index ? "正在检查窄屏布局与长文本活动" : "完成受控检查", data: { logOnly: true, output: "受控公开记录" } });
  }
  return { taskId: task.id, completedId: ids[0], runningId: ids[1] };
}
app.post("/__test/run-details/setup", async () => seedRunDetails());
if (process.env.PIDONE_RUN_DETAILS_PREVIEW === "1") {
  const seeded = seedRunDetails();
  console.log(`Run details preview: /projects/P-000000000001, task ${seeded.taskId}; members ${seeded.completedId}, ${seeded.runningId}`);
}

// Seed only persisted public facts: tests still read production scoped HTTP
// endpoints and drive the existing Team and Run Details UI, without a model.
app.post("/__test/live/team-observability", async () => {
  const task = store.insertTask(taskFixture(store, { title: "团队观测端到端", status: "running" }));
  const session = store.createSession(task.title, task.id);
  const assignment = `${"从公开记录核对分工、约束与执行结果。\n".repeat(280)}完整分工的末行`;
  const ids = [newId("W"), newId("W")];
  const startedAt = new Date(Date.now() - 1500).toISOString();
  const finishedAt = now();
  for (const [index, id] of ids.entries()) {
    const workItemId = `verify-${index}`;
    const name = "日志校验";
    const objective = index === 0 ? "验证旧执行的结果。" : "核对新执行的独立日志。";
    const result = index === 0 ? "旧执行的真实公开结果" : null;
    store.saveWorkerAssignments([{ taskId: task.id, goalRevision: task.goalRevision, workItemId, name, objective, assignment,
      ownedPaths: ["README.md"], dependencies: [], acceptanceCriteria: ["按执行 ID 核对"], expectedArtifacts: ["浏览器验收记录"] }]);
    store.putExecution({ id, taskId: task.id, sessionId: session.id, role: "worker", name, model: "fixture/observability",
      status: index === 0 ? "completed" : "running", thinkingLevel: "medium", assignment: objective,
      result, createdAt: startedAt, updatedAt: finishedAt });
    store.bindWorkerAssignment(task.id, task.goalRevision, workItemId, id);
    store.saveMonitorSnapshot({ executionId: id, taskId: task.id, sessionId: session.id, baselineEntryId: null, latestEntryId: id,
      startedAt, sampledAt: finishedAt, finishedAt: index === 0 ? finishedAt : null, input: 3000, output: 250,
      cacheRead: index === 0 ? 0 : 1000, cacheWrite: 0, reasoning: null, sources: 1, compactions: 0, contextTokens: index === 0 ? 6000 : 8500,
      contextWindow: 10000, contextSampledAt: finishedAt, cacheHitRate: index === 0 ? 0 : 25, incomplete: false });
    store.event({ taskId: task.id, actorId: id, sessionId: session.id, role: "worker", kind: "message",
      summary: "执行者公开日志", data: { logOnly: true, output: index === 0 ? "历史执行公开内容" : "活跃执行公开内容" } });
    if (result) store.event({ taskId: task.id, actorId: id, sessionId: session.id, role: "worker", kind: "task", summary: "分工已结算",
      data: { workItemId, workItemName: name, workItemStatus: "completed", goalRevision: task.goalRevision, result } });
  }
  return { taskId: task.id, historyId: ids[0], activeId: ids[1] };
});
// Keep synthetic workbench records out of the shared fixture unless requested.
if (process.env.PIDONE_WORKBENCH_BENCH === "1" || process.env.PIDONE_WORKBENCH_REGRESSION === "1" || workbenchPreview) {
  const benchPath = "/__test/workbench-updates";
  let seeded: Promise<WorkbenchSeed> | undefined;
  const seed = async (): Promise<WorkbenchSeed> => {
    const b = workbenchBench;
    const old = store.sessions();
    if (old.length !== 1 || old[0]!.target !== "main" || store.listTasks().length)
      throw new Error("Workbench benchmark requires an otherwise empty isolated fixture");
    const current = store.renameSession(old[0]!.id, `${b.search} Main`);
    const alternate = store.createSession("Bench alternate Main");
    const background = store.createSession("Bench background Main");
    const mainCount = process.env.PIDONE_REOPEN_SHORT === "1" ? 10 : b.mainCount;
    for (let i = 3; i < mainCount; i++) store.createSession(`Bench Main ${String(i).padStart(3, "0")}`);
    for (let i = 0; i < b.messageCount; i++) {
      const content = `Bench history message ${String(i).padStart(2, "0")}\n\n` +
        "Synthetic notes with **emphasis**, `inline code`, and a [reference](https://example.invalid).\n\n- Verify the first fixture item.\n- Verify the second fixture item.\n\n".repeat(4) +
        "```text\ncase: workbench-updates\nexpected: ordered transcript\n```";
      store.message(current.id, i % 2 ? "assistant" : "user", content);
    }
    store.message(alternate.id, "user", b.switchMessage);
    const anchor = store.message(background.id, "user", b.backgroundMessage);
    const leadName = "Bench task lead";
    const workspace = join(data, "workbench-benchmark");
    const checklist = join(workspace, "tasks.md");
    await mkdir(workspace, { recursive: true });
    await writeFile(checklist, "# Tasks\n\n- [ ] Bench final checklist marker\n");
    const large = store.insertTask(taskFixture(store, {
      title: `${b.search} Task`, status: "running", implementationStarted: true,
      phase: "Controlled benchmark", tags: ["bench-large"], worktree: workspace, artifacts: { tasks: [checklist] },
    }));
    const paired = store.createSession(large.title, large.id);
    store.message(paired.id, "user", "Bench task history marker");
    const leadId = `${large.id}-L`;
    const putActor = (id: string, name: string, role: "taskLead" | "worker", status: Execution["status"], starts = false) =>
      store.putExecution({ id, name, role, status, taskId: large.id, sessionId: paired.id,
        model: "fixture/workbench", thinkingLevel: null, assignment: "Controlled benchmark", result: null,
        createdAt: now(), updatedAt: now() }, starts);
    putActor(leadId, leadName, "taskLead", "running");
    putActor(`${leadId}-history`, "Bench historical lead", "taskLead", "completed");
    const actor = { id: `${large.id}-W`, name: "Bench worker" };
    putActor(actor.id, actor.name, "worker", "running", true);
    let avatarOnlyTask = "";
    for (let i = 1; i < b.taskCount; i++) {
      // Real distinct delivery times make the five visible completed cards
      // stable; older sessions exercise reads triggered only for avatars.
      const index = i === 1 ? 0 : i;
      const time = new Date(Date.UTC(2024, 0, 1) + index * 60_000).toISOString();
      const finished = store.insertTask(taskFixture(store, {
        title: `Bench Task ${String(i).padStart(3, "0")}`, status: "completed", phase: "Controlled benchmark",
        createdAt: time, updatedAt: time,
        result: { kind: "materials", deliveryRevision: 1, summary: "Synthetic completed card", checks: [], deliveredAt: time,
          commitSha: "0".repeat(40), mergeSha: "0".repeat(40) },
      }));
      store.createSession(finished.title, finished.id);
      if (i === 1) avatarOnlyTask = finished.id;
    }
    // Insert the 500 public output records after seeding the members so the
    // latest 500-event task window contains only public synthetic log data.
    const filler = "受控日志".repeat(300);
    let initialLogSeq = 0;
    for (let i = 0; i < b.logCount; i++) {
      const marker = i === b.logCount - 1 ? b.initialLogMarker : `BENCH-LARGE-${i}`;
      initialLogSeq = store.event({ taskId: large.id, actorId: actor.id, role: "worker", kind: "message",
        summary: marker, data: { phase: "update", output: `${filler}\n${marker}` } }).seq;
    }
    return { current: current.id, alternate: alternate.id, background: background.id,
      largeTask: large.id, pairedTaskSession: paired.id, avatarOnlyTask, leadId, leadName, actor, initialLogSeq,
      activity: { id: `${background.id}-reply`, sessionId: background.id, status: "running", thinkingLevel: null,
        events: [{ kind: "started" }], segment: { id: `${background.id}-segment`, anchorUserMessageId: anchor.id, createdAt: anchor.createdAt } } };
  };
  if (workbenchPreview) {
    const demo = await (seeded ??= seed());
    const entry = `/projects/${workbenchBench.projectId}?chat=${demo.current}`;
    // The static wildcard yields to this exact route. Without a build, keep the app's 503 at `/`.
    if (!app.hasRoute({ method: "GET", url: "/" })) {
      app.get("/", (_request, reply) => reply.redirect(entry));
    }
    app.get(benchPath + "/preview", (_request, reply) => reply.redirect(entry));
    console.log(`Workbench preview: / or ${benchPath}/preview; send fixture:workbench:stream from Bench background Main`);
    runWorkbenchPreview = async (sessionId, signal) => {
      const anchor = store.messages(sessionId).findLast(message => message.role === "user");
      if (!anchor) throw new Error("Workbench preview requires a user message");
      const segment = { id: newId("preview-segment"), anchorUserMessageId: anchor.id, createdAt: anchor.createdAt };
      const activity = { ...demo.activity, id: segment.id, sessionId, segment };
      store.replyActivity(activity);
      const tool = (index: number) => {
        const event = taskOutput(demo, index, "BENCH-DEMO-TOOL");
        store.event({ ...event, data: { ...event.data, activityId: segment.id } });
      };
      let content = "";
      try {
        for (const [index, text] of textPieces(90).entries()) {
          // A longer human interaction window, not a comparison sample.
          if (index) await sleep(150, undefined, { signal });
          const chunk = index === 0 ? `BENCH-DEMO-LIVE ${text}` : text;
          content += chunk;
          store.delta({ sessionId, actorId: "M-bench", segment, text: chunk });
          if (index === 35) { tool(0); tool(1); }
          if (index === 89) {
            await writeFile(store.task(demo.largeTask).artifacts.tasks![0]!, "# Tasks\n\n- [x] Bench final checklist marker\n");
            tool(4);
          }
        }
        const message = store.message(sessionId, "assistant", content, { anchorUserMessageId: anchor.id }, { role: "main", actorId: "M-bench" });
        store.replyActivity({ ...activity, status: "completed", message });
      } catch (error) {
        store.replyActivity({ ...activity, status: signal.aborted ? "paused" : "failed" });
        throw error;
      }
    };
  }
  app.post(benchPath + "/seed", () => seeded ??= seed());
  app.post<{ Body: { step: string } }>(benchPath + "/sse", async ({ body }) => {
    if (!seeded) throw new AppError(409, "FIXTURE_NOT_SEEDED", "Workbench benchmark is not seeded");
    const fixture = await seeded;
    const send = (text: string) => store.delta({ sessionId: fixture.background, actorId: "M-bench", segment: fixture.activity.segment, text });
    if (body.step === "start") {
      store.replyActivity(fixture.activity);
      send("BENCH-LIVE-MID ");
    } else if (body.step === "thread") {
      for (const [index, text] of textPieces(90).entries()) {
        if (index) await sleep(1000 / 30);
        send(text);
      }
    } else if (body.step === "finish") {
      const message = store.message(fixture.background, "assistant", `BENCH-LIVE-MID ${workbenchBench.text}`,
        { anchorUserMessageId: fixture.activity.segment.anchorUserMessageId }, { role: "main", actorId: "M-bench" });
      store.replyActivity({ ...fixture.activity, status: "completed", message });
    } else if (body.step === "tools") {
      const task = store.task(fixture.largeTask);
      for (let i = 0; i < workbenchBench.taskOutputCount; i++) {
        if (i) await sleep(workbenchBench.taskOutputPaceMs / (workbenchBench.taskOutputCount - 1));
        if (i === 34) await writeFile(task.artifacts.tasks![0]!, "# Tasks\n\n- [x] Bench final checklist marker\n");
        store.event(taskOutput(fixture, i, "BENCH-SSE-TOOL"));
      }
    } else if (body.step === "overlap-start") {
      store.event(taskOutput(fixture, 0, "BENCH-OVERLAP"));
      store.event(taskOutput(fixture, 1, "BENCH-OVERLAP"));
    } else if (body.step === "overlap-first-end") {
      store.event(taskOutput(fixture, 4, "BENCH-OVERLAP"));
    } else if (body.step === "overlap-rest") {
      const task = store.task(fixture.largeTask);
      await writeFile(task.artifacts.tasks![0]!, "# Tasks\n\n- [x] Bench final checklist marker\n");
      for (let i = 5; i < 35; i++) store.event(taskOutput(fixture, i, "BENCH-OVERLAP"));
      store.check({ id: newId("C"), taskId: task.id, kind: "test", name: "Bench overlap check", command: "synthetic check",
        codeSha: "fixture", exitCode: 0, output: "Bench overlap check passed", createdAt: now(), goalRevision: task.goalRevision });
      const worker = store.executions(task.id).find(row => row.id === fixture.actor.id)!;
      store.putExecution({ ...worker, name: "Bench settled worker", status: "completed", updatedAt: now() });
    } else if (body.step === "overlap-offline") {
      store.patchTask(fixture.largeTask, { phase: "Bench phase from reconnect" });
    } else if (body.step === "hidden-update") {
      store.event(taskOutput(fixture, 0, "BENCH-HIDDEN"));
      store.event(taskOutput(fixture, 4, "BENCH-HIDDEN"));
    } else throw new AppError(400, "INVALID_FIXTURE_STEP", "Unknown workbench benchmark event sequence");
    return { accepted: true };
  });
}

// A bounded live window whose public events are dominated by one large task.
// The window keeps the newest 500 events, so the 500 log events inserted after
// membership setup are exactly what the task query returns. Collapsed details
// still carry the full public output, the same shape as a real long task.
const largeLogTasks = new Set<string>();
const LARGE_LOG_COUNT = 500;
async function setupLargeLogTask(presentation?: Pick<Task, "title" | "implementationStarted">) {
  const workspace = await tempDir(),
    task = store.insertTask(
      taskFixture(store, {
        title: `大日志详情 ${Date.now()}`,
        status: "running",
        worktree: workspace,
        phase: "受控大日志验证",
        ...presentation,
      }),
    );
  largeLogTasks.add(task.id);
  const session = store.createSession(task.title, task.id);
  const workers = ["Large Coder One", "Large Coder Two", "Large Coder Three"].map(
    (name, index) => {
      const execution: Execution = {
        id: `${task.id}-W-${index}`,
        taskId: task.id,
        sessionId: session.id,
        role: "worker",
        name,
        model: "fixture/large",
        thinkingLevel: "medium",
        status: "running",
        assignment: "Controlled large log fixture",
        result: null,
        createdAt: new Date(Date.now() - 60_000 + index * 1000).toISOString(),
        updatedAt: now(),
      };
      store.putExecution(execution);
      return execution;
    },
  );
  // 1,200 visible characters per record keeps the window near 600,000
  // characters while each record still resolves to a real worker.
  const filler = "大日志输出".repeat(240);
  const markers: Record<number, string> = {
    0: "LARGE-LOG-EARLY",
    250: "LARGE-LOG-MIDDLE",
    499: "LARGE-LOG-LATEST",
  };
  let totalOutputChars = 0;
  const seqs: number[] = [];
  for (let index = 0; index < LARGE_LOG_COUNT; index++) {
    const worker = workers[index % workers.length]!;
    const marker = markers[index];
    const output = `${filler}\n${marker ? `${marker} 记录` : `tail-${index}`}`;
    totalOutputChars += output.length;
    const event = store.event({
      taskId: task.id,
      actorId: worker.id,
      role: worker.role,
      model: worker.model,
      kind: index % 2 ? "message" : "tool",
      summary: `${marker ?? `large-log-${index}`} · 公开输出`,
      data: { phase: "update", logOnly: true, output },
    });
    seqs.push(event.seq);
  }
  return {
    task,
    workers,
    expected: {
      logCount: LARGE_LOG_COUNT,
      totalOutputChars,
      earliestSeq: seqs[0],
      middleSeq: seqs[250],
      latestSeq: seqs.at(-1),
      markers: {
        earliest: "LARGE-LOG-EARLY",
        middle: "LARGE-LOG-MIDDLE",
        latest: "LARGE-LOG-LATEST",
      },
    },
  };
}
app.post("/__test/live/large", () => setupLargeLogTask());
app.post("/__test/live/large/cleanup", async () => {
  for (const id of largeLogTasks) {
    store.raw.prepare("DELETE FROM events WHERE taskId = ?").run(id);
    store.raw.prepare("DELETE FROM executions WHERE taskId = ?").run(id);
    store.raw.prepare("DELETE FROM messages WHERE taskId = ?").run(id);
    store.raw.prepare("DELETE FROM sessions WHERE taskId = ?").run(id);
    store.raw.prepare("DELETE FROM tasks WHERE id = ?").run(id);
  }
  largeLogTasks.clear();
  return { removed: true };
});

// Isolated delivery records use the same Store events and SSE as the workbench.
const legacyDeliveryFixtures = new Set<string>();
const forwardedDeliveryFixtures = new Set<string>();
function atDeliveryFixtureTime<T>(iso: string, write: () => T): T {
  const RealDate = globalThis.Date;
  globalThis.Date = new Proxy(RealDate, { construct(target, args, newTarget) { return Reflect.construct(target, args.length ? args : [iso], newTarget); } });
  try { return write(); } finally { globalThis.Date = RealDate; }
}
async function deliveryBoardFixture(legacy = false) {
  const deliveredAt = "2026-11-10T21:54:59.000Z";
  const origin = store.createSession("交付摘要验证原会话");
  const changeRoot = join(root, "delivery-board", newId("fixture"));
  await mkdir(changeRoot, { recursive: true });
  const todoPath = join(changeRoot, "tasks.md");
  await writeFile(todoPath, "# Tasks\n\n- [x] README fixture\n");
  const task = store.insertTask(taskFixture(store, { title: legacy ? "交付摘要验证 README · 历史" : "交付摘要验证 README", status: legacy ? "running" : "completed", originMainSessionId: origin.id, changeRoot, worktree: root, artifacts: { tasks: [todoPath] } }));
  if (legacy) legacyDeliveryFixtures.add(task.id);
  const session = store.createSession(task.title, task.id);
  const lead: Execution = { id: `${task.id}-lead`, taskId: task.id, sessionId: session.id, role: "taskLead", name: "TaskLead", model: "fixture", thinkingLevel: "high", status: "completed", assignment: "Delivery", result: null, createdAt: deliveredAt, updatedAt: deliveredAt };
  store.putExecution(lead);
  store.putExecution({ ...lead, id: `${task.id}-other1` });
  store.putExecution({ ...lead, id: `${task.id}-worker`, role: "worker", name: "README Worker" });
  return { ...task, leadId: lead.id, otherLeadId: `${task.id}-other1`, workerName: "README Worker" };
}
function submitDelivery(task: Task) {
  const common = { summary: "已合并并同步到 main（a419f642） · 验证通过", commitSha: "a419f642", mergeSha: "a419f642", checks: [], deliveredAt: "2026-11-10T21:54:59.000Z" };
  const result = legacyDeliveryFixtures.has(task.id)
    ? { ...common, url: `http://127.0.0.1:${port}/api/health`, previewStatus: "running" as const }
    : { ...common, kind: "materials" as const, deliveryRevision: 1 };
  const lead = store.executions(task.id).find((execution) => execution.id === `${task.id}-lead`)!;
  atDeliveryFixtureTime(result.deliveredAt, () => {
    store.patchTask(task.id, { status: "completed", result });
    store.event({ taskId: task.id, sessionId: lead.sessionId, actorId: lead.id, role: "taskLead", kind: "tool", summary: "finish_task · 完成", data: { activityId: `${task.id}-finish`, toolName: "finish_task", phase: "end", output: JSON.stringify(result) } });
  });
  return store.task(task.id);
}
function emptyDelivery(task: Task) {
  const lead = store.executions(task.id).find((execution) => execution.id === `${task.id}-lead`)!;
  atDeliveryFixtureTime("2026-11-10T21:55:00.000Z", () => store.event({ taskId: task.id, sessionId: lead.sessionId, actorId: lead.id, role: "taskLead", kind: "message", summary: "", data: { activityId: `${task.id}-empty`, logOnly: true, output: "" } }));
}
function forwardDelivery(task: Task) {
  forwardedDeliveryFixtures.add(task.id);
  return atDeliveryFixtureTime("2026-11-10T21:55:10.000Z", () => store.message(task.originMainSessionId, "assistant", `**${task.title}** 已完成。\n\n${task.result!.summary}`, { taskId: task.id, type: "completion", delivery: task.result }, { role: "main" }));
}
if (process.env.PIDONE_DELIVERY_BOARD_PREVIEW === "1") {
  const task = submitDelivery(await deliveryBoardFixture());
  emptyDelivery(task);
  forwardDelivery(task);
}
app.post<{ Body: { legacy?: boolean } | undefined }>("/__test/live/delivery-board", async (request) => deliveryBoardFixture(request.body?.legacy === true));
app.post<{ Params: { id: string }; Body: { action: "submit" | "empty" | "forward" | "stop" } }>("/__test/live/delivery-board/:id", async (request) => {
  const task = store.task(request.params.id);
  if (request.body.action === "submit") submitDelivery(task);
  else if (request.body.action === "empty") emptyDelivery(task);
  else if (request.body.action === "forward") return forwardDelivery(task);
  else atDeliveryFixtureTime(forwardedDeliveryFixtures.has(task.id) ? "2026-11-10T21:56:00.000Z" : "2026-11-10T21:55:05.000Z", () => store.event({ taskId: task.id, kind: "system", summary: "成果应用进程已停止", data: { preview: { deliveryRevision: 1 }, output: "Fixture preview stopped" } }));
  return { ok: true };
});

// A merged-log fixture shaped like T-76f556893e08: 198 body fragments across
// nine narrated tool steps, one oversized public body, a narration-only card,
// a legacy body without a settlement fact, and a writable live task. Events go
// through the same Store/SSE path as production, so the browser reads real
// merged records rather than UI-only rows.
const mergedLogTasks = new Set<string>();
app.post("/__test/live/merged", async () => {
  const workspace = await tempDir();
  const create = (
    title: string,
    status: "running" | "completed",
  ) => {
    const task = store.insertTask(
      taskFixture(store, {
        title,
        status,
        worktree: workspace,
        phase: "受控合并日志验证",
      }),
    );
    mergedLogTasks.add(task.id);
    const session = store.createSession(task.title, task.id);
    const lead: Execution = {
      id: `${task.id}-L-0`,
      taskId: task.id,
      sessionId: session.id,
      role: "taskLead",
      name: "Merged Lead",
      model: "fixture/merged",
      thinkingLevel: "high",
      status: "running",
      assignment: "Controlled merged log",
      result: null,
      createdAt: now(),
      updatedAt: now(),
    };
    store.putExecution(lead);
    // Keep the merged-log fixture to the log events this endpoint writes; task
    // and membership setup would otherwise add extra detail-log records.
    store.raw.prepare("DELETE FROM events WHERE taskId = ?").run(task.id);
    return { task, lead };
  };
  const emit = (
    task: { id: string },
    lead: Execution,
    kind: TaskEvent["kind"],
    summary: string,
    data: TaskEvent["data"],
  ) =>
    store.event({
      taskId: task.id,
      actorId: lead.id,
      role: lead.role,
      model: lead.model,
      kind,
      summary,
      data,
    });

  const merged = create(`合并日志 ${Date.now()}`, "running");
  const messageKeys: string[] = [];
  let fragments = 0;
  for (let step = 0; step < 9; step++) {
    const messageId = `${merged.task.id}-msg-${step}`;
    messageKeys.push(messageId);
    let textLength = 0;
    for (let index = 0; index < 22; index++) {
      const chunk = `${step}:${index} `;
      textLength += chunk.length;
      fragments++;
      emit(merged.task, merged.lead, "message", "公开消息", {
        activityId: messageId,
        phase: "update",
        logOnly: true,
        output: chunk,
        messageStreaming: true,
      });
    }
    emit(merged.task, merged.lead, "message", "消息落定", {
      activityId: messageId,
      phase: "settled",
      messageSettled: "narration",
      textLength,
      oversized: false,
      hideFromLog: true,
      logOnly: true,
    });
    const toolId = `${merged.task.id}-tool-${step}`;
    emit(merged.task, merged.lead, "tool", `执行 npm test -- step-${step}`, {
      activityId: toolId,
      toolName: "bash",
      phase: "start",
    });
    emit(merged.task, merged.lead, "tool", "bash · 输出", {
      activityId: toolId,
      toolName: "bash",
      phase: "update",
      output: `step-${step} 的输出\n`,
    });
    emit(
      merged.task,
      merged.lead,
      step === 4 ? "error" : "tool",
      `bash · ${step === 4 ? "失败" : "完成"}`,
      {
        activityId: toolId,
        toolName: "bash",
        phase: "end",
        streamed: true,
        output: `step-${step} 的输出\n`,
      },
    );
  }
  const finalKey = `${merged.task.id}-msg-final`;
  const oversizedText = `异常长正文开始\n${"x".repeat(19_990)}\nOVERSIZED-END`;
  const cut = 16_000;
  for (const output of [oversizedText.slice(0, cut), oversizedText.slice(cut)]) {
    emit(merged.task, merged.lead, "message", "公开消息", {
      activityId: finalKey,
      phase: "update",
      logOnly: true,
      output,
      messageStreaming: true,
    });
  }
  emit(merged.task, merged.lead, "message", "消息落定", {
    activityId: finalKey,
    phase: "settled",
    messageSettled: "public",
    textLength: oversizedText.length,
    oversized: true,
    hideFromLog: true,
    logOnly: true,
  });

  const card = create(`卡片说明 ${Date.now()}`, "running");
  const cardKey = `${card.task.id}-card-note`;
  const cardText = "先核对现状，再决定下一步。";
  emit(card.task, card.lead, "message", "公开消息", {
    activityId: cardKey,
    phase: "update",
    logOnly: true,
    output: cardText,
    messageStreaming: true,
  });
  emit(card.task, card.lead, "message", "消息落定", {
    activityId: cardKey,
    phase: "settled",
    messageSettled: "narration",
    textLength: cardText.length,
    oversized: false,
    hideFromLog: true,
    logOnly: true,
  });

  const legacy = create(`历史正文 ${Date.now()}`, "completed");
  const legacyKey = `${legacy.task.id}-legacy`;
  emit(legacy.task, legacy.lead, "message", "旧记录", {
    activityId: legacyKey,
    phase: "update",
    logOnly: true,
    output: "更新前已有的正文记录",
  });

  const live = create(`实时落定 ${Date.now()}`, "running");

  return {
    task: merged.task,
    lead: merged.lead,
    cardTask: card.task,
    cardKey,
    cardText,
    legacyTask: legacy.task,
    legacyKey,
    liveTask: live.task,
    expected: {
      fragments,
      records: 10,
      steps: 9,
      messageKeys,
      firstStepKey: `${merged.task.id}-tool-0`,
      errorStepKey: `${merged.task.id}-tool-4`,
      lastStepKey: `${merged.task.id}-tool-8`,
      finalKey,
      finalLength: oversizedText.length,
    },
  };
});
app.post<{ Params: { id: string }; Body: { kind?: TaskEvent["kind"]; summary: string; data: TaskEvent["data"] } }>("/__test/live/merged/:id/event", async (request) => {
  if (!mergedLogTasks.has(request.params.id))
    throw new Error("Merged fixture task is missing");
  const lead = store
    .executions(request.params.id)
    .find((row) => row.role === "taskLead");
  if (!lead) throw new Error("Merged fixture lead is missing");
  return store.event({
    taskId: request.params.id,
    actorId: lead.id,
    role: lead.role,
    model: lead.model,
    kind: request.body.kind ?? "message",
    summary: request.body.summary,
    data: request.body.data,
  });
});
app.post("/__test/live/merged/cleanup", async () => {
  for (const id of mergedLogTasks) {
    store.raw.prepare("DELETE FROM events WHERE taskId = ?").run(id);
    store.raw.prepare("DELETE FROM executions WHERE taskId = ?").run(id);
    store.raw.prepare("DELETE FROM messages WHERE taskId = ?").run(id);
    store.raw.prepare("DELETE FROM sessions WHERE taskId = ?").run(id);
    store.raw.prepare("DELETE FROM tasks WHERE id = ?").run(id);
  }
  mergedLogTasks.clear();
  return { removed: true };
});
app.post<{ Body: { suffix?: string } }>("/__test/tags/setup", async (request) => {
  const stamp = Date.now(),
    suffix = request.body.suffix ?? String(stamp);
  const make = (title: string, tags: string[]) =>
    store.insertTask(taskFixture(store, { title, tags, status: "paused" }));
  const five = make(`五个标签 ${stamp}`, [
      `UX${suffix}`,
      `聊天${suffix}`,
      `回归验证${suffix}`,
      `修复计划${suffix}`,
      `文档${suffix}`,
    ]),
    repair = make(`修复精确筛选 ${stamp}`, [`修复${suffix}`]),
    plan = make(`修复计划长名称 ${stamp}`, [`修复计划${suffix}`]),
    upper = make(`大写标签 ${stamp}`, [`UX${suffix}`]),
    lower = make(`小写标签 ${stamp}`, [`ux${suffix}`]),
    long = make(`长名称标签 ${stamp}`, [
      `这是一个非常长的标签名称用于验证卡片在窄屏下的截断和完整提示可读性${suffix}`,
    ]),
    none = make(`无标签任务 ${stamp}`, []);
  return { five, repair, plan, upper, lower, long, none, suffix, total: store.listTasks().length };
});
// Isolate tests that assert the project-wide pending indicator from earlier fixtures.
app.post("/__test/clear-main-actions", async () => {
  for (const session of store.sessions().filter(row => row.target === "main")) {
    store.patchSession(session.id, { pendingProposal: null, pendingQuestionId: null });
  }
  return { ok: true };
});
app.post<{ Body: { tags?: string[] } }>("/__test/proposal", async (request) => {
  const session = store.sessions().find((row) => row.target === "main")!,
    id = `P-${Date.now()}`,
    proposal: Proposal = {
      id,
      title: `标签提案 ${id}`,
      goal: "核对候选目标中的标签展示",
      criteria: ["标签可见"],
      ...(request.body.tags
        ? {
            tags: normalizeTagList(
              tagListSchema.parse(request.body.tags),
            ),
          }
        : {}),
    };
  store.patchSession(session.id, { pendingProposal: proposal });
  store.message(
    session.id,
    "assistant",
    "请确认这个交付目标。",
    { proposal, type: "attention" },
    { role: "main" },
  );
  return proposal;
});
// Downgrade a just-published proposal to the older saved-file shape. The
// reader must show only its recorded files and never rescan live drafts.
app.post<{ Body: { sessionId: string; proposalId: string; emptyFiles?: boolean } }>(
  "/__test/proposal/legacy",
  async (request) => {
    const session = store.session(request.body.sessionId);
    if (session.target !== "main") throw new Error("Expected Main session");
    const proposal = store.reviewProposal(
      session.id,
      request.body.proposalId,
    );
    if (!proposal?.review) throw new Error("Missing reviewed proposal");
    const legacy = JSON.parse(JSON.stringify(proposal)) as Proposal & {
      review: NonNullable<Proposal["review"]> & { preview?: unknown };
    };
    delete legacy.review.preview;
    if (request.body.emptyFiles) legacy.review.files = [];
    const row = store.raw
      .prepare(
        `SELECT id FROM messages WHERE sessionId = ? AND role = 'assistant'
         AND json_extract(proposal, '$.id') = ? ORDER BY rowid DESC LIMIT 1`,
      )
      .get(session.id, proposal.id) as { id: string } | undefined;
    if (!row) throw new Error("Missing proposal message");
    store.raw
      .prepare("UPDATE messages SET proposal = ? WHERE id = ?")
      .run(JSON.stringify(legacy), row.id);
    // Keep the current pending card consistent if this proposal is still open.
    if (session.pendingProposal?.id === proposal.id)
      store.patchSession(session.id, { pendingProposal: legacy });
    return {
      proposal: legacy,
      change: await runtime.readProposalChange(session.id, proposal.id),
    };
  },
);
app.post<{ Params: { id: string }; Body: { tags: string[] } }>(
  "/__test/live/:id/tags",
  async (request) =>
    store.setTaskTags(
      request.params.id,
      normalizeTagList(tagListSchema.parse(request.body.tags)),
    ),
);
app.post<{ Params: { id: string }; Body: { count: number; update?: boolean } }>(
  "/__test/live/:id/members",
  async (request) => {
    const task = store.task(request.params.id);
    for (let i = 0; i < request.body.count; i++) {
      const id = `${task.id}-W-${i}`,
        previous = store.executions(task.id).find((row) => row.id === id);
      store.putExecution({
        id,
        taskId: task.id,
        sessionId: store.createSession(task.title, task.id).id,
        role: "worker",
        name:
          request.body.update && i === 0
            ? "Updated Developer"
            : `Developer ${i + 1}`,
        model:
          request.body.update && i === 0
            ? "fixture/updated"
            : i === 4
              ? "fixture/a-long-model-name-that-wraps-without-hiding-thinking"
              : "fixture/model",
        thinkingLevel: (["high", "off", null, "low", "medium"] as const)[i] ?? null,
        status: request.body.update
          ? i === 0
            ? "completed"
            : "paused"
          : "running",
        assignment: "Controlled UI events",
        result: null,
        createdAt: previous?.createdAt ?? now(),
        updatedAt: now(),
      }, !request.body.update);
    }
    return { accepted: true };
  },
);
app.post<{ Params: { id: string }; Body: { actorId?: string; role?: Execution["role"]; label: string; hidden?: boolean } }>("/__test/live/:id/event", async ({ params, body }) => {
  const event = store.event({ taskId: params.id, actorId: body.actorId, role: body.role, kind: "message", summary: body.label, data: { logOnly: true, hideFromLog: body.hidden ?? false, output: body.label } });
  return event;
});
app.post<{
  Params: { id: string };
  Body: { count: number; label: string; actorIndex?: number };
}>("/__test/live/:id/logs", async (request) => {
  const task = store.task(request.params.id),
    workers = store.executions(task.id).filter((row) => row.role === "worker"),
    worker = workers[request.body.actorIndex ?? 0]!;
  for (let i = 0; i < request.body.count; i++)
    store.event({
      taskId: task.id,
      actorId: worker.id,
      role: worker.role,
      model: worker.model,
      kind: i % 2 ? "message" : "tool",
      summary: `${request.body.label}-${i}`,
      data: {
        phase: "update",
        logOnly: true,
        output: i % 2 ? "公开进展" : "实际输出示例\n".repeat(20),
      },
    });
  return { accepted: true };
});
app.post<{
  Params: { id: string };
  Body: { role: "taskLead" | "worker"; actorIndex?: number; label: string };
}>("/__test/live/:id/action", async (request) => {
  const task = store.task(request.params.id);
  let actor: Execution | undefined;
  if (request.body.role === "taskLead") {
    actor = store
      .executions(task.id)
      .find((row) => row.role === "taskLead");
    if (!actor) {
      const lead: Execution = {
        id: `${task.id}-L-0`,
        taskId: task.id,
        sessionId: store.createSession(task.title, task.id).id,
        role: "taskLead",
        name: "Fixture Lead",
        model: "fixture/lead",
        thinkingLevel: "high",
        status: "running",
        assignment: "Controlled TaskLead action",
        result: null,
        createdAt: now(),
        updatedAt: now(),
      };
      actor = lead;
      store.putExecution(lead);
    }
  } else
    actor = store
      .executions(task.id)
      .filter((row) => row.role === "worker")
      [request.body.actorIndex ?? 0];
  if (!actor) throw new Error("Controlled actor is missing");
  store.event({
    taskId: task.id,
    actorId: actor.id,
    role: actor.role,
    model: actor.model,
    kind: "tool",
    summary: `${request.body.label} · 动作`,
    data: {
      activityId: `${request.body.label}-${Date.now()}`,
      phase: "start",
    },
  });
  return { actorId: actor.id, name: actor.name };
});
app.post<{ Params: { id: string } }>(
  "/__test/live/:id/command",
  async (request) => {
    const task = store.task(request.params.id),
      actor = store.executions(task.id).find((row) => row.role === "worker")!;
    void runtime.runner.exec(
      task.id,
      task.worktree!,
      process.execPath,
      [
        "--no-warnings", "-e",
        "const fs=require('node:fs');console.log('live-first');let emitted=false;let t=setInterval(()=>{if(!emitted&&fs.existsSync('second-command')){emitted=true;console.log('live-second')}if(fs.existsSync('finish-command'))clearInterval(t)},30)",
      ],
      { actor },
    );
    return { accepted: true };
  },
);
app.post<{ Params: { id: string } }>("/__test/live/:id/second",async request=>{
  const task=store.task(request.params.id);
  await writeFile(join(task.worktree!,"second-command"),"");
  return {accepted:true};
});
app.post<{ Params: { id: string } }>(
  "/__test/live/:id/release",
  async (request) => {
    await writeFile(
      join(store.task(request.params.id).worktree!, "finish-command"),
      "",
    );
    return { accepted: true };
  },
);
app.post<{ Params: { id: string }; Body: { text: string } }>(
  "/__test/messages/:id/delta",
  (request) => {
    store.delta({ sessionId: request.params.id, actorId: "M-fixture", text: request.body.text });
    return { accepted: true };
  },
);
app.post<{ Params: { id: string }; Body: { type: MessageType; content: string; finishStream?: boolean } }>(
  "/__test/messages/:id",
  async (request) => {
    const message = store.message(
      request.params.id,
      "assistant",
      request.body.content,
      { type: request.body.type },
      { role: "main" },
    );
    if (request.body.finishStream) {
      store.replyActivity({ id: `fixture-${message.id}`, sessionId: request.params.id, status: "completed", thinkingLevel: null, events: [], message });
    }
    return message;
  },
);
app.post<{ Body: { messageId: string } }>(
  "/__test/messages/replay",
  async (request) => {
    const message = store
      .sessions()
      .flatMap((session) => store.messages(session.id))
      .find((row) => row.id === request.body.messageId);
    if (!message) throw new Error("Missing fixture message");
    store.event({
      sessionId: message.sessionId,
      actorId: "M-fixture",
      role: "main",
      model: "fixture/model",
      kind: "message",
      summary: message.content.slice(0, 180),
      data: { message },
    });
    return { accepted: true };
  },
);
app.post<{ Body: { sessionId: string } }>(
  "/__test/events/delivery",
  async (request) => {
    store.event({
      sessionId: request.body.sessionId,
      kind: "delivery",
      summary: "受控交付事件",
      data: { result: { summary: "fixture" } },
    });
    return { accepted: true };
  },
);
async function seedChatScroll() {
  const main = store.createSession("滚动验收 A · Main");
  const other = store.createSession("滚动验收 B · Main");
  const task = store.insertTask(taskFixture(store, { title: "滚动验收 C · Task", status: "paused", worktree: await gitProject() }));
  const taskSession = store.createSession(task.title, task.id);
  let sourceId = "";
  for (const [label, session] of [["A", main], ["B", other], ["C", taskSession]] as const) {
    for (let i = 0; i < 45; i++) {
      const target = label === "A" && i === 12;
      const row = store.message(session.id, i % 2 && !target ? "user" : "assistant",
        `Scroll ${label} ${String(i).padStart(2, "0")} · ${target ? `原消息定位 ${main.id} · ` : ""}${"在工作台查看会话记录和后续进展。".repeat(5)}`,
        target ? { type: "attention" } : {}, target ? { role: "main" } : {});
      if (target) sourceId = row.id;
    }
  }
  return { main: main.id, other: other.id, task: taskSession.id, taskId: task.id, sourceId };
}
app.post("/__test/chat-scroll/seed", seedChatScroll);
if (chatScrollPreview) {
  const seed = await seedChatScroll();
  const entry = `/projects/P-000000000001?chat=${seed.main}`;
  app.get("/__test/chat-scroll/preview", (_request, reply) => reply.redirect(entry));
  if (!app.hasRoute({ method: "GET", url: "/" })) app.get("/", (_request, reply) => reply.redirect(entry));
  console.log(`Chat scroll preview: /__test/chat-scroll/preview → ${entry}`);
}
// This server exposes powerful test controls; never bind it to a network interface.
function seedSoftRowSelection() {
  const task = store.insertTask(taskFixture(store, { title: "整行选中 · 受控样例", status: "running" }));
  const taskChat = store.createSession(task.title, task.id);
  const main = store.renameSession(store.createSession("整行选中 · Main").id, "整行选中 · Main");
  const lead = `${task.id}-L-0`;
  store.putExecution({ id: lead, taskId: task.id, sessionId: taskChat.id, role: "taskLead", name: "TaskLead", model: "fixture/selection", thinkingLevel: null, status: "running", assignment: "Controlled row selection", result: null, createdAt: now(), updatedAt: now() });
  const emit = (kind: TaskEvent["kind"], summary: string, data: TaskEvent["data"]) =>
    store.event({ taskId: task.id, actorId: lead, role: "taskLead", kind, summary, data });
  const command = "$ pnpm exec vitest run tests/i18n.test.ts --reporter=verbose && pnpm exec playwright test tests/browser/task-team.spec.ts tests/browser/z-chat.spec.ts";
  emit("tool", command, { activityId: "sample-long", toolName: "bash", phase: "start" });
  emit("tool", "bash · 完成", { activityId: "sample-long", toolName: "bash", phase: "end", output: "PASS 主题与控件名称一致\nPASS 键盘焦点回到原入口" });
  emit("message", "公开消息", { activityId: "sample-short", phase: "update", logOnly: true, output: "已核对当前记录。" });
  emit("tool", "执行 pnpm typecheck", { activityId: "sample-error", toolName: "bash", phase: "start" });
  emit("error", "bash · 失败", { activityId: "sample-error", toolName: "bash", phase: "end", output: "受控错误：缺少示例类型声明。" });
  return { taskId: task.id, main: main.id, taskChat: taskChat.id, lead };
}
app.post("/__test/soft-row-selection/setup", seedSoftRowSelection);
if (process.env.PIDONE_SOFT_ROW_SELECTION_PREVIEW === "1") {
  const sample = seedSoftRowSelection();
  const entry = "/projects/P-000000000001";
  if (!app.hasRoute({ method: "GET", url: "/" })) app.get("/", (_request, reply) => reply.redirect(entry));
  console.log("Soft row selection fixture:", sample);
}
const host = process.env.HOST ?? "127.0.0.1";
if (host !== "127.0.0.1" && host !== "localhost") throw new Error("E2E server requires loopback HOST");
if (process.env.PIDONE_RECOVERY_PREVIEW === "1") {
  const seeded = await recovery.seed();
  const entry = `/projects/P-000000000001?chat=${seeded.main}`;
  if (!app.hasRoute({ method: "GET", url: "/" })) app.get("/", (_request, reply) => reply.redirect(entry));
  console.log("Controlled recovery fixture: open / and send stop-test, then Stop generation", seeded);
}
if (process.env.PIDONE_MESSAGE_LANDING_PREVIEW === "1") {
  const session = store.createSession("消息定位 · 受控样例");
  runtime.reviewTaskScope(session.id, longScopeLandingSample);
  store.message(session.id, "assistant", "受控文字提醒：任务仍保持暂停，已保存的改动与验收记录都还在。", { type: "attention" }, { role: "main" });
  const entry = `/projects/P-000000000001?chat=${session.id}`;
  app.get("/__test/message-landing/preview", (_request, reply) => reply.redirect(entry));
  if (!app.hasRoute({ method: "GET", url: "/" })) app.get("/", (_request, reply) => reply.redirect(entry));
  console.log(`Message landing fixture: / or /__test/message-landing/preview → ${entry}`);
}
if (process.env.PIDONE_SCOPE_REVIEW_PREVIEW === "1") {
  const title = "受控范围评审 / Controlled scope review";
  const session = store.createSession(title);
  store.renameSession(session.id, title);
  runtime.reviewTaskScope(session.id, scopeSample("zh", "legacy"));
  runtime.reviewTaskScope(session.id, scopeSample("zh", "long"));
  const entry = `/projects/P-000000000001?chat=${session.id}`;
  app.get("/__test/scope-review/preview", (_request, reply) => reply.redirect(entry));
  console.log(`Controlled scope review fixture: /__test/scope-review/preview → ${entry}`);
}
if (memoryLibraryPreview) {
  const title = "社区夜间步行地图 · 试用会话";
  const initialMain = store.sessions().find(row => row.target === "main") ?? store.createSession(title);
  const main = store.renameSession(initialMain.id, title);
  store.message(main.id, "user", "步行地图已经试走一轮，下一步核对哪些内容？");
  store.message(main.id, "assistant", "先核对公交末班时间和入口照明，再请志愿者按建议路线从头走一遍。", undefined, { role: "main" });

  runtime.memory.create({
    role: "main", scope: "project", type: "procedure", title: "夜间步行地图交接清单",
    content: [
      "交接前先核对路线图上的道路名称与现场标牌。路口如果只有一侧有过街设施，要在图上标清通行方向，不要仅靠颜色区分。",
      "检查站点标注时，同时核对站名、行驶方向和步行入口。贴近商铺的候车点容易被临时摊位挡住，必要时补一张入口近照。",
      "试走请从站点出口开始，按发布稿上的顺序记录经过的每处转弯。对背靠河道的支路，顺手核对夜间照明是否覆盖台阶。",
      "拍摄定位照片时避开路人和车辆号牌。照片用地点名称命名；同一地点的几张照片按拍摄顺序编号。",
      "联系维护方核对仍有疑问的出入口。确认前保留原路线，不要把候选绕行路径标成已经可走的主线。",
      "用手机离线打开导出的地图，从图例走读到末页，确认缩放后仍能看清入口名称与必要的通行提示。",
      "把纸质版留给值班同事试读，请对方复述起点和终点。若复述顺序和图中箭头不同，先修箭头再发下一版。",
      "同步对照上一版的勘误清单，逐条标记已处理或待现场确认。未解决的问题和联系人要一起写入交接记录。",
      "发布后，将路线图、已复核的照片和勘误记录一并归档，保存在当月巡查目录。",
    ].join("\n\n"),
  });
  for (const [type, scope, title, content] of [
    ["fact", "project", "河边入口开放时间", "北侧步道入口到晚上九点开放，东侧入口不受影响。"],
    ["preference", "global", "地点说明先写地标", "写步行提示时先给可见地标，再补街道名称。"],
    ["decision", "project", "夜间路线避开台阶", "正式推荐路线绕开堤岸台阶，从缓坡进入公园。"],
    ["procedure", "global", "现场照片的命名方式", "用地点和拍摄方向命名，不写志愿者姓名。"],
    ["fact", "project", "北门临时照明", "北门转角有一盏临时灯，雨天仍需再核对地面反光。"],
    ["preference", "project", "地图图例优先用短词", "图例用「缓坡」「台阶」等短词，补充说明放在页末。"],
    ["decision", "global", "公开地图不标私人入口", "仅收录公开可通行的入口，将私用车道排除在路线外。"],
    ["procedure", "project", "复走前核对公交时刻", "出发前核对末班车，记下方向与站牌编号。"],
    ["fact", "global", "纸张尺寸与打印比例", "A4 样张以实际大小打印，便于直接对照图上的比例尺。"],
    ["preference", "project", "路口提示不单靠颜色", "颜色之外保留方向箭头，黑白打印也能看懂。"],
    ["decision", "project", "周末安排一次雨后复走", "由两位志愿者从车站到公园复走，优先检查积水。"],
    ["procedure", "global", "收集路线勘误", "记录地点、日期和现象，下次走访时逐项核实。"],
  ] as const) runtime.memory.create({ role: "main", type, scope, title, content });

  const task = store.insertTask(taskFixture(store, {
    title: "复核社区步行地图", confirmedGoal: "核对夜间路线的入口和照明，并记录需复走的路段。",
    criteria: ["标明现场核对结果和待复核路段"], status: "paused", phase: "已暂停", originMainSessionId: main.id,
  }));
  const session = store.createSession(task.title, task.id);
  const entry = runtime.memory.create({ role: "worker", scope: "project", type: "fact", title: "北门照明巡查", content: "周二试走时，北门转角的灯尚未接通。" });
  store.memoryHistory.record({ id: `W-${task.id}`, role: "worker", name: "路线复核", sessionId: session.id, taskId: task.id }, {
    status: "read", sdkEntryId: "fixture-library-read", callId: "fixture-library-read", entry,
  });
  runtime.memory.update(entry.id, { title: entry.title, type: entry.type, content: "周五复核时，北门转角的灯已接通。", expectedVersion: entry.version });

  const page = "/projects/P-000000000001";
  if (!app.hasRoute({ method: "GET", url: "/" })) app.get("/", (_request, reply) => reply.redirect(page));
  console.log(`Controlled memory library fixture: / → ${page}; task: ${task.title}; Chat: ${title}`);
}
if (memoryProposalsPreview) {
  const decisions = "记忆确认试用 · 三种操作 / Memory decisions";
  const comparison = "记忆确认试用 · 长文对照 / Memory comparison";
  const createSample = (title: string, sample: "decisions" | "comparison", prompt: string, reply: string) => {
    const session = store.createSession(title);
    store.renameSession(session.id, title);
    store.message(session.id, "user", prompt);
    store.message(session.id, "assistant", reply, undefined, { role: "main" });
    seedMemoryProposals(session.id, sample, 24 * 60 * 60 * 1000);
    return session.id;
  };
  const main = createSample(decisions, "decisions", "帮我整理演示用的命名、素材和旧模板。", "这三条记忆可分别确认或拒绝。先核对各自会影响的角色和范围。");
  createSample(comparison, "comparison", "核对演示命名规则和预览说明的变更。", "下面列出了修改前后的内容，请分别核对标题、类型和正文。");
  const entry = `/projects/P-000000000001?chat=${main}`;
  app.get("/__test/memory-proposals/preview", (_request, reply) => reply.redirect(entry));
  if (!app.hasRoute({ method: "GET", url: "/" })) app.get("/", (_request, reply) => reply.redirect(entry));
  console.log(`Controlled memory proposal fixtures: /__test/memory-proposals/preview → ${entry}; switch Chat sessions between ${decisions} and ${comparison}`);
}
if (process.env.PIDONE_SESSION_PICKER_PREVIEW === "1") {
  const previewRows = [
    "会话列表：桌面、键盘和触屏操作的验收记录", "会话列表：可永久删除的空闲 Main 会话", "会话列表：同一项目内保留独立草稿",
    "会话列表：核对超长标题在 320px 并排栏中单行显示且仍可读取名称和完整时间", "会话列表：保留项目的任务交付与共享文件",
  ];
  // Fix order, displayed times and ID-based avatar colors across screenshots.
  const fixRow = store.raw.prepare("UPDATE sessions SET id = ?, createdAt = ?, updatedAt = ? WHERE id = ?");
  const [selectedId, deletableId] = previewRows.map((name, index) => {
    const session = store.createSession(name);
    const id = `S-0000face000${index}`;
    const date = `2026-01-15T12:0${index}:00.000Z`;
    fixRow.run(id, date, date, session.id);
    return id;
  });
  const entry = `/projects/P-000000000001?chat=${selectedId}`;
  app.get("/__test/session-picker/preview", (_request, reply) => reply.redirect(entry));
  console.log(`Session picker fixture: /__test/session-picker/preview → ${entry}; deletion target ${deletableId}`);
}
if (process.env.PIDONE_BOARD_DETAILS_PREVIEW === "1") {
  await setupBoardHitSamples();
  await setupLargeLogTask({ title: "大日志详情 · 500 条公开事件", implementationStarted: true });
  const entry = "/projects/P-000000000001";
  if (!app.hasRoute({ method: "GET", url: "/" })) app.get("/", (_request, reply) => reply.redirect(entry));
  app.get("/__test/board-details/preview", (_request, reply) => reply.redirect(entry));
  console.log(`Board details preview: / or /__test/board-details/preview → ${entry}`);
}
if (process.env.PIDONE_TASK_IDENTIFIERS_PREVIEW === "1") {
  const seeded = await setupTaskIdentifiersFixture();
  console.log(`Task identifiers fixture: /projects/P-000000000001 ${seeded.semantic.id} ${seeded.legacy.id} ${seeded.compact.id}`);
}
if (process.env.PIDONE_PARALLEL_PREVIEW === "1") {
  const seeded = seedParallelWork();
  const entry = "/projects/P-000000000001";
  if (!app.hasRoute({ method: "GET", url: "/" })) app.get("/", (_request, reply) => reply.redirect(entry));
  console.log(`Controlled parallel work preview: ${entry} → ${seeded.map(task => task.title).join(" / ")} → 团队 (Team)`);
}
if (process.env.PIDONE_PROTOTYPE_READER_PREVIEW === "1") {
  if (host !== "127.0.0.1") throw new Error("Prototype reader preview requires HOST=127.0.0.1");
  const seeded = await setupPrototypeReaderFixture(true, true, true);
  // Use the same real Task and files for the before/after layout comparison.
  // Stress only the opt-in walkthrough, not the shared Change fixtures.
  const task = seeded.task;
  const tags = ["资料阅读", "移动端", "键盘操作", "Accessibility", "Layout comparison"];
  const goal = [
    "在任务资料中核对原型和 OpenSpec Change。宽屏可以一边看目标与待办，一边阅读资料。",
    "在窄屏上从阅读区逐层返回，保持文件选择、阅读位置与未提交的输入。",
    "Switch between the rendered prototype and its read-only source, then return to the selected file without resetting the reading position.",
  ].join("\n\n");
  const longTodo = "Check long task titles, keyboard focus, and independent scroll positions after opening the prototype and switching to another task detail tab. 返回资料后核对原来的文件、比例和位置。";
  const tasksPath = join(task.changeRoot!, "tasks.md");
  const plan = await readFile(tasksPath, "utf8");
  await writeFile(tasksPath, plan.replace("WORKTREE-TODO-THREE", `WORKTREE-TODO-THREE ${longTodo}`) +
    "- [ ] Verify the visible return path on touch screens.\n- [x] Confirm the read-only plan uses the actual completion marks.\n- [ ] Recheck the selected material after restoring the reader.\n");
  const previewTask = store.patchTask(task.id, {
    title: "核对切换任务页签与返回资料后保留选择、比例及阅读位置 · Keep the selected file and reading position across task tabs",
    tags, confirmedGoal: goal, status: "paused", phase: "正在核对 Change 阅读",
    pauseReason: "等待核对窄屏阅读 · Narrow-screen layout check pending",
  });
  const entry = `/projects/P-000000000001?chat=${seeded.session.id}`;
  if (!app.hasRoute({ method: "GET", url: "/" })) app.get("/", (_request, reply) => reply.redirect(entry));
  const taskEntry = `/projects/P-000000000001?task=${previewTask.id}`;
  app.get("/__test/prototype-reader/preview", () => ({ ...seeded, task: previewTask }));
  app.get("/__test/prototype-reader/task", (_request, reply) => reply.redirect(taskEntry));
  console.log(`Prototype reader preview: / → ${entry}; /__test/prototype-reader/task → ${taskEntry}`);
}
if (taskExecutionTeamPreview) {
  const { projects } = await seedTaskExecutionTeam();
  const [project, second] = projects;
  if (!project || !second) throw new Error("Task execution team fixture requires two projects");
  const board = `/projects/${project.id}`;
  const entry = `${board}?task=${project.taskId}`;
  if (!app.hasRoute({ method: "GET", url: "/" })) app.get("/", (_request, reply) => reply.redirect(entry));
  app.get("/__test/task-execution-team/preview", (_request, reply) => reply.redirect(entry));
  console.log(`Task execution team preview: / or /__test/task-execution-team/preview → ${entry} → Team → sliders`);
  console.log(`Board ${board}: ${project.taskTitle} (${project.taskId}); no members ${project.emptyId}; second project /projects/${second.id}`);
}
if (process.env.PIDONE_EXECUTION_HANDOFF_PREVIEW === "1") {
  const seeded = await seedExecutionHandoff();
  console.log(`Execution handoff test projects: ${seeded.projects.map(project => `/projects/${project.id}`).join(" ")}`);
}
if (namingEnabled) console.log(`Naming fixture: open /projects/P-000000000001 → Chat → New Main, then send: ${sessionNamingFixture.prompt}`);
if (process.env.PIDONE_MODEL_LIST_PREVIEW === "1") {
  modelUnconfigured = true;
  console.log("Model list browser fixture: /__test/models/list-fixture; open / for first-run setup.");
}
const ownership = process.env.PIDONE_E2E_RUN;
if (ownership) app.get("/__test/ready/" + ownership, async () => ({ port, ownership }));
async function bind(selected: number, listen: () => Promise<unknown>) {
  try { await listen(); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EADDRINUSE" && process.env.PIDONE_E2E_OUTPUT)
      await writeFile(join(process.env.PIDONE_E2E_OUTPUT, "conflict"), String(selected));
    throw error;
  }
}
await bind(port, () => app.listen({ host, port }));
const httpsPort = Number(process.env.PIDONE_E2E_HTTPS_PORT ?? 0);
const httpsProxy = httpsPort
  ? createHttpsServer(await previewTestTls(data), previewHttpsProxy(`127.0.0.1:${httpsPort}`, port))
  : undefined;
if (httpsProxy) await bind(httpsPort, async () => {
  httpsProxy.listen(httpsPort, "127.0.0.1");
  await once(httpsProxy, "listening");
});
if (ownership) console.log("PiDone E2E server ready");
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.once(signal, () => {
    httpsProxy?.close();
    httpsProxy?.closeAllConnections();
    void app.close().then(() => process.exit(0));
  });
