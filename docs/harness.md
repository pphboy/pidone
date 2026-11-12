# Harness packages

Agent 的默认认知和工作方法在 Pi package 内维护。Main 直接完成用户明确要求的现有项目运行操作，并对需要实施和交付的项目变更理解、确认需求和创建 Task；TaskLead 组织 AgentTeam、委派和复核；Workers 完成具体实现、工件编写、测试和修复。所有角色保留完整工具能力，职责约定不会注册工具拦截或切换只读模式。

## Main 的运行与实施边界

启动、停止、重启指定项目服务，以及查询端口、日志和入口，都沿用当前 Main 对话直接执行；明确运行指令已经授权该次操作，无需再确认目标或创建 Task。Main 可按已有脚本、依赖声明和锁文件完成必要安装或构建，保持源码、依赖声明、锁文件、项目配置与规格工件不变。普通启动可以复用有效服务，明确重启则必须执行并核对重启结果，停止前确认目标进程的项目归属。

运行失败如实反馈；若需要修改项目，另行明确修复目标并等待 Task 执行确认。临时运行不恢复旧 Task、不改写旧交付版本或验收依据，不调用正式交付发布；正式 Task 的启动、整合和行为验收仍由团队完成。这些方法只在 Main Harness 维护，不在 Runtime 添加另一套关键词分流或权限判断，也不增加运行模式开关。

## 默认包和配置

三个默认包分别位于 `src/harness/main/`、`src/harness/task-lead/`、`src/harness/worker/`。每个包包含独立 `package.json`、extension `index.ts` 和认知正文 `instructions.md`。维护角色行为时修改包内正文；工作方法需要独立复用时可以加入原生 package skills。

`roles.<profile>.harness` 选择该角色的主包，支持 Pi 已有的本地路径、npm 和 Git 来源。未配置时采用对应默认包，自定义 Worker profile 未指定时采用默认 Worker 包。`packages` 仍是补充资源，Thinking 和 `skillPaths` 保持原有作用。模型采用用户级默认和 Main/TaskLead/Worker 覆盖；启用全局配置后，自定义 Worker profile 只选择方法与资源，模型统一使用 Worker 角色设置。尚未启用全局模型配置时，受支持的旧模型配置继续有效，原文件不自动改写。

任务标签的自动分类方法属于所选 Main Harness，应用只提供标签数据、`set_task_tags` 工具和校验。默认 Main 包会查询已有名称并优先复用，通常为新目标给出 2–3 个简短标签；自定义 Main 包可以替换分类习惯，不会被追加默认分类。用户可以在 Main 对话中直接要求增删标签，Main 通过 `set_task_tags` 提交完整列表并保存，不需要创建工程 Task。

例如，在数据目录的 `config.json` 中指定：

```json
{
  "roles": {
    "main": { "harness": "./harnesses/main", "packages": [], "thinkingLevel": "low" },
    "taskLead": { "packages": [] },
    "worker": { "packages": [] },
    "reviewer": { "harness": "npm:@example/review-harness@1.0.0", "packages": [] }
  }
}
```

`./harnesses/main` 相对于该配置文件所在目录解析，不是目标项目目录。TaskLead 可以在委派时选择 `reviewer` profile。显式选择主包会替换默认主包；正常用户及项目配置发现的资源继续加载。

## 编写一个主 Harness

主包必须声明至少一个启用的 extension，让默认认知自动进入模型上下文。最小目录：

```text
my-harness/
  package.json
  index.ts
  instructions.md
```

`package.json`：

```json
{
  "name": "my-harness",
  "type": "module",
  "pi": { "extensions": ["./index.ts"] },
  "peerDependencies": { "@earendil-works/pi-coding-agent": "*" }
}
```

`index.ts` 可以沿用默认包的加载方式：

```ts
import { readFileSync } from "node:fs";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export default function (pi: ExtensionAPI) {
  const text = readFileSync(new URL("./instructions.md", import.meta.url), "utf8").trim();
  if (!text) throw new Error("Harness instructions are empty");
  pi.on("before_agent_start", (event) => {
    event.systemPromptOptions.sections.pidone_harness = text;
  });
}
```

正文在扩展初始化时读取，缺失或空正文直接报告加载错误。固定 section 保留基础系统指令和其他资源，也避免每轮重复追加角色正文。不要仅把默认认知放进 `pi.prompts`：它是按需调用的命令模板，默认不会自动应用。按需 skills、prompts 及其他资源仍可以通过原生 `pi` 清单提供。

## 修改、生效和恢复

修改本地包正文后，重新创建或加载 Agent 才使用新内容；正在执行的调用和工厂缓存的 Actor 不热切换。重启工作台会重建后续会话 Actor，原会话记录仍保留；Task 的中断状态按现有机制如实记录，不声称自动续跑。

维护默认包后运行 `pnpm build`，构建会将完整包资源复制到 `dist/harness/`；开发启动直接读取 `src/harness/`。默认来源相对于应用模块定位，因此打开 TODO 等其他项目时不需要把包复制到目标项目。构建产物部署时一并携带 `dist/harness/`。外部 npm/Git 包使用 Pi 原有安装与来源机制。

可运行 `pnpm exec vitest run tests/harness.test.ts tests/agents.test.ts` 验证加载、请求中的实际指令、包替换/恢复和完整工具。修改包方法后的业务行为还应使用真实模型验证；受控模型只证明接线及生命周期。

构建后可运行 `PIDONE_TEST_HARNESS_ROOT="$PWD/dist/harness" pnpm exec vitest run tests/harness.test.ts` 验证三个构建包的真实 SDK 加载。`pnpm exec tsx scripts/verify-harness.ts` 使用现有 ccProfile 接口在独立临时项目执行真实模型协作、目标变更和恢复验收，证据保存在 `.pidone/harness-acceptance/`，结束后关闭该次验收的服务与预览。

`pnpm exec tsx scripts/verify-main-runtime.ts` 聚焦默认 Main 的运行边界：真实模型接收自然的启动、重启、停止指令，自主选择工具，在隔离既有应用上执行并检查 HTTP/PID，不通过强制工具调用冒充行为验证。它同时检查无额外 Task/目标确认/worktree、正常回复后服务仍运行、旧 Task 与源码不变、重建 Main 后规则仍有效，以及新的代码变更仍等待确认。报告在 `.pidone/main-runtime-acceptance/<本次目录>/evidence.json`，只记录公开且脱敏的信息，验收结束清理该目录所属夹具进程；日常项目和用户级模型库不参与写入。夹具应用和历史任务由验收预先准备，不作为 Agent 自动交付的证据。

## Runtime 输入事实

应用不维护另一份角色 Prompt，内部 JSON 输入提供事实：

| event | 含义 |
| --- | --- |
| `task_created` | 已确认目标创建了 Task，含当前 scope |
| `task_start` / `task_continue` | 当前后台任务及真实目标、工件、结果和检查记录 |
| `worker_assignment` | TaskLead 给出的 assignment 与所属 scope |
| `task_paused` / `task_failed` | 实际状态及 reason / error |
| `task_delivered` | 已验证成果及 result |
| `lead_request` | TaskLead 提交的 message，供 Main 对齐 |
| `goal_update` | 已确认的新 goal、oldScope 和材料引用 |
| `goal_update_failed` | 未生效的 proposal、当前 scope 和 error |

scope 含 task、attachments、results、checks；目标更新时还含 `control: { kind: "goal_update", goal, attachments }`。该控制工作使用同一个 Task 的工作区和停止信号，由 TaskLead 委派 Worker 整理工件，复核后提交 `complete_plan_update`。旧后台执行保持停止，校验与实际工件变化都成立后才更新版本和恢复。停止或失败不留下继续写入的控制 Workers。

目标更新从准备到收尾完成期间，外部“继续执行”请求返回 `GOAL_UPDATE_IN_PROGRESS`，不会打断更新 Worker。成功后按新目标自动排队；操作失败或旧版本请求被拒绝后会释放该保护，未完成工件仍按现有规则保持暂停。多个目标变更排队时，前一个完成不会提前解除后一个的保护。

Harness 根据这些事实选择沟通、委派和交付方法；工具参数、返回值、状态前提以及真正的目标版本、停止和证据校验仍由代码保证。

## 旧内联 prompt 迁移

旧配置缺少 `harness` 时继续采用默认包；空 `roles.<profile>.prompt` 可读取为无内容。非空旧字段会阻止对应角色调用，并指出配置位置，原文件不会被重写。将原内容迁入自己包的认知正文或补充 package extension，配置主包来源，再清空旧字段；其他角色设置无需删除。验证加载成功后再清理自己的配置备份。
