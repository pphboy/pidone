# Design

## Context

动机见 [proposal.md](proposal.md)。当前仓库没有应用源码、package.json 或已有数据库，只有 OpenSpec 配置、架构文档与 HTML 原型。正式前端以 [v31 HTML](../../../PiDone-2026-11-09/prototypes/Pi-Agent-Team-Task-Details-v31.html) 为视觉/交互参考，组件结构重新实现，不沿用其中的演示任务、定时推进和模拟回复。

本设计以本轮确认的产品规则为准：Main/Task 两个固定 Layer、统一 Pi SDK Agent 运行单位、一个 Task 对应一个 Scope/change/Worktree、汇报回到发起会话、Task 会话可暂停整个任务，以及运行成果验证后自动完成。早期文档中的框架“待确认”、CoreFlow 独立层和人工确认完成等口径不作为实现依据。

本机已检查 Pi SDK `@earendil-works/pi-coding-agent` 1.0.2 的 SDK/package 文档及类型定义；其 SDK 可嵌入 Node，通过 `createAgentSession` 配置模型、资源、工具、会话和事件。当前 OpenSpec 为 1.13.2，项目使用本地 `spec-driven` schema，尚无正式 capability spec。上述是接口调查结果，不是运行成功证据。

## Goals / Non-Goals

**Goals:**

- 在一个本地 Server 中实现 Task 主体、两个 Layer、角色会话、工程工具和真实事件；Web UI 展示并操作这些对象。
- 跑通确认目标、Agent 协作、OpenSpec 计划、代码与测试、整合、启动成果、浏览器验收、自动完成及 Main 汇报。
- 提供本链路需要的暂停、明确目标变更、继续、关联后续任务和必要的历史记录。
- 将运行事实、工程工件、模型上下文和 UI 临时状态的归属分开，避免重复权威数据。

**Non-Goals:**

- 本次不实现多 Task 并发交付、完整崩溃自动续跑、运行中 package 热替换和不可信扩展沙箱；不撤销这些长期目标。
- 不增加 CoreFlow 流程引擎、独立 Worker 服务、通用事件总线、package 管理器或每 Task 配置版本隔离。
- 不完整复刻原型中的所有附件格式、Slash 命令和管理功能；首版接通 specs 列出的核心交互，未接入动作不伪装成功。

## Decisions

### 1. 一个 Node 应用承载 Server 和 Web UI

采用 Node.js LTS、strict TypeScript 与 pnpm。先保持一个应用仓库，按 `src/server`、`src/web`、`src/shared` 组织源码，避免为每个 Layer 或角色创建独立发布包。

| 用途 | 技术与边界 |
|---|---|
| 本地服务 | Fastify；HTTP 承载命令/查询，SSE 推送实际事件，构建后的 Web UI 由同一服务提供 |
| 边界协议 | Zod 验证 API 和结构化应用数据；SDK 工具使用其支持的 schema 入口，适配参数时复用应用校验 |
| 数据 | SQLite + Drizzle；采用兼容目标 Node LTS 的 SQLite 驱动，优先 better-sqlite3 |
| 前端 | React + Vite、Tailwind CSS + shadcn/ui；保留参考稿的布局、色彩、像素头像和交互层级 |
| 状态 | TanStack Query 管理服务端数据视图；Zustand 管理选中会话、窗口位置、展开状态和草稿 |
| 诊断 | Pino 记录服务诊断，按 Task/执行 ID 关联并脱敏；用户执行事件另由 TaskStore 提供 |
| 测试 | Vitest 验证状态、路由和工程边界；Playwright 验证工作台及实际交付应用 |
| 启动/构建 | Commander 先提供本地服务启动；Vite 构建前端，服务端按需要采用一个构建工具，如 tsup |

Server 默认只监听 loopback。开发时 Vite 可代理 API，正常启动时 Web UI 与 API 同源；写请求检查来源和目标项目。模型凭据沿用 Server 端 Pi 配置，不进入浏览器或源码。

### 2. Runtime 持有两个固定 Layer

```text
Web UI
  --> Fastify commands / queries
        --> PiDone Runtime
              +-- Main Layer
              |     +-- Main AgentSession A
              |     +-- Main AgentSession B
              +-- Task Layer
              |     +-- Scope = Task ID
              |           +-- one TaskLead AgentSession
              |           +-- Worker AgentSessions
              +-- TaskStore / OpenSpec / Git / child_process
        <-- public events through SSE
```

Main Layer 管理多路独立讨论并读取全局已确认事实。Task Layer 按 Task ID 划定 Scope，组织负责人、Workers、共享结果和任务上下文。新增 Task 仅新增 Scope。Layer 是运行组织及访问边界，不再拥有独立的状态数据库。

Main、TaskLead、Worker 都通过同一个会话创建入口使用 Pi SDK；角色配置决定模型、方法和工具集合。Workers 是 TaskLead 委派的 Subagent，同在 Server 进程内，保留独立上下文。`child_process` 仅执行 Git、OpenSpec、测试、构建和成果程序。

Main UI 会话关联自己的 SDK 会话。Task UI 入口按 Task ID 投递给同一个 TaskLead，不按打开窗口或入口数创建新的交付负责人。活跃会话的新输入复用 SDK 的排队/steering 能力，并保留请求来源；Task 暂停另走 Scope 控制，不能以 steering 代替。

### 3. 数据只有明确的权威来源

| 数据 | 权威来源及必要关联 |
|---|---|
| Task | SQLite；稳定 ID、发起 Main 会话、关联前 Task、目标版本、状态/原因、执行上限、工作区/change 引用、交付结果 |
| 可见对话与执行事件 | SQLite；会话、Task、执行者、角色、实际模型、事件次序及结果引用 |
| 模型上下文 | Pi SDK SessionManager；数据库保存关联，前端消息投影不冒充完整模型历史 |
| 需求/计划/Todos | OpenSpec 实际工件；记录当前及归档引用，不建立第二套可独立修改的 Todo 状态 |
| 共享结果 | Task 的执行事件和产物引用；提供按 Scope 查询的视图，无需新增黑板存储 |
| 当前角色配置 | Server 配置文件及 Pi package 资源；每角色只保留当前值，不保存用于恢复旧 Harness 的 Task 快照 |
| 工程及运行证据 | 工作区、实际命令结果、提交版本、测试/浏览器报告、启动的成果进程 |

用户确认文本作为授权记录保留；当前需求和计划以相应 OpenSpec 工件为准。目标版本用于提交并发校验及证据归属，不扩成通用版本管理系统。

在一个 Task 内，Workers 可按需查询彼此的结果摘要与产物引用，不自动拼接全部模型对话。执行上下文绑定身份和 Scope，工具请求不能仅凭模型传入的 ID 冒充其他 Task 或负责人。Scope 不提供 OS 沙箱；只装载用户信任的 packages。

### 4. 角色工具落实已确认的指挥关系

Main 提供确认目标、创建 Task、查询摘要、明确目标变更和处理暂停的入口；TaskLead 提供组织 Workers、读取共享结果、维护计划、运行检查及提交交付的入口；Worker 提交执行结果，不直接改 Task 全局完成状态。实现使用薄的 SDK 会话/工具适配，不再设计 Agent 基类或多 Harness 引擎接口。

Main 的确认记录授权当前范围内的实现、验证、必要 Spec 同步/归档及本地整合。交付 package 复用 OpenSpec 方法和真实工件依赖；方法中的规划与实施边界仍保持清楚，但不把当前已获授权的任务变成每阶段都要用户重新点确认的流程。目标或授权范围外的决定交回 Main。

角色配置更新直接覆盖。新建执行和暂停后重建/重新装载会话读取最新配置；当前生成或工具调用先结束/中止，再进行重新装载。本次不实现自动向所有运行会话热替换 package。初始角色可复用已有可用模型，模型配置彼此独立，不要求提供三套不同凭据才能验证首条链路。

### 5. 状态、暂停与目标变更由 Runtime 校验

Task 保存执行状态，而交付方法的当前工作说明只是公开进度。Runtime 不编码另一套 Propose/Apply/Verify/Update/Finalize 阶段机。首版允许一次交付一个 Task；Main 多会话和 Scope 内 Agent 的异步运行不因此合并上下文。

UI 请求提交后返回，执行继续由 Server 持有。SSE 事件带持久化次序，重连后先查询实际状态，再接收后续事件；不建设消息中间件或全量命令重放机制。

暂停时禁止新增工作，对该 Scope 的 TaskLead、Workers、工具传播取消，等待实际空闲/停止后写入“已暂停”。等待期间显示暂停处理中；不能确认停止时如实反馈。执行上限先采用可配置的时间/轮数等可计量限制，达到后走相同暂停路径，不宣称外部服务可以即时停止计费。

目标变更在同一 Task 内串行生效：Main 提交候选目标及所基于的目标版本；Runtime 核对版本并暂停 Scope；在停止后执行已授权的 OpenSpec 工件整理；成功后推进目标版本，TaskLead 重读并继续。工件整理是暂停状态下的授权控制操作，旧目标工作与 Worker 调度仍停止。旧版本提交返回当前事实供 Main 合并，Runtime 不判断自然语言语义。工件部分更新失败时保持暂停，不引入自动回滚或跨 Git/文件/SQLite 的事务框架。

正常暂停后的继续保持原 Task、Scope、Worktree 和 change。已完成 Task 不重开；反馈创建带 `relatedTaskId` 的新 Task，新的发起会话成为它的汇报目的地。

### 6. OpenSpec 和工程执行采用实际接口

本仓库的 `build-task-delivery-mvp` 是构建 PiDone 的开发 change；运行时待办应用在独立验证仓库中，拥有另外的 Task/change，二者不混用。

工程命令的工作目录固定到对应 Task 的 Worktree；读取 OpenSpec context/status/instructions 返回的规划位置、schema 和工件路径。首版验证使用项目本地 OpenSpec root；超出工作区的规划位置不默默写入。新 change 使用真实 CLI scaffold，不手工制造元数据。

当前 schema 追踪 tasks.md，Todos 查询读取真实检查项，“进行中”由当前委派补充。没有可靠总量时显示实际动作或完成数，不生成百分比。归档后保存解析出的实际归档引用，继续读取原工件。

验证、更新和同步根据已安装的 CLI/skill 能力执行；不能把每个 skill 名称当作同名 CLI。实际 archive 会更新 main specs，应核对真实结果，避免重复同步或盲目重发归档。

同一 Scope 的写代码工作由 TaskLead 协调，首版将写代码委派串行化，读取和 Review 可按需并发，优先复用 SDK 文件写入协调能力。工程工具记录实际命令、退出结果、目标版本和代码版本；证据与当前目标或代码版本不符时，不能用于完成门槛。

本地整合检查目标仓库状态并受控执行，保留实际提交和整合引用。若存在用户未处理修改、冲突或验证失败，保持未完成并修复或向 Main 汇报，不覆盖用户工作。整合后将 Task 工作区核对到实际交付版本，再运行必要检查。

### 7. 完成门槛包括运行与行为检查

TaskLead 决定如何修复和何时请求交付，Runtime 根据已记录事实检查完成条件：适用工件就绪、当前版本验证通过、Spec 操作及整合结果明确、合并后检查通过、成果已启动且已确认目标行为成立。

Runtime 通过受管理的 Node 工具进程启动成果，保存本机运行 URL 和工作目录；启动未就绪、进程退出或行为检查失败时不标完成。首个验收用 Playwright 实际新增一项待办、标为完成、再删除，不能只检查页面 200 或模型文字。

交付 Worktree 保留为成果运行目录，核对其代码对应整合后的版本，避免立即清理后运行入口失效。服务关闭时清理受管理的成果进程；若进程提前退出，如实更新入口状态，不把保留历史记录解释为永久托管历史应用版本。

条件满足后自动记录完成和结构化结果，将简报投递至 `originMainSessionId` 对应的 Main 会话；该会话忙时复用跟进队列。消息中的链接和证据从实际 Task 结果读取，其他 Main 会话只在查询时获取。无需增加人工验收状态或审批页面。

### 8. UI 组件映射和状态归属

| 组件/入口 | 后台对象和动作 |
|---|---|
| FloatingChat / SessionList | Main 会话或 Task 目标；Main 各自独立，Task 入口统一指向原 TaskLead |
| Goal confirmation | Main 中的目标摘要及明确确认，不单独增加建 Task 页面 |
| TaskBoard / TaskCard | Task 查询视图；保留三列，卡片显示真实运行、暂停或需处理状态 |
| TaskDetails / TodoList | 任务头、真实 OpenSpec 检查项；默认展开 |
| WorkerTeam / WorkerLog | Scope 下实际执行实例、角色、模型及公开事件；Team 默认折叠，日志展开 |
| TaskEvolution | Task 基线/整合版本与关联后续 Task；独立入口，可进入详情 |
| Delivery message | 发起 Main 会话中的实际成果链接和验证结果 |

参考稿的三列布局与交互层级保留。中间列按“进行中”的交付进度口径承载已开始但尚未交付的 Task；暂停卡片明确显示“已暂停”，Main 承接原因讨论。此处是文案/分组的实现默认，不增加第四列或 Needs Decision 页面。

Main 的停止控件只停止该回复；Task 会话使用“暂停任务”的提示及可访问名称。图标按钮保留标签和键盘访问，悬浮窗口的移动、伸缩、折叠、Markdown 和会话切换按参考稿实现。没有明确支持的入口不展示模拟成功。

TanStack Query 保存服务端视图，SSE 更新或失效相应查询；Zustand 只保存 UI 临时状态，不复制一套可独立推进的 Task/Todo 数据。前端不直接调用模型、写 OpenSpec 或执行工具。公开事件过滤私有推理和凭据，Pino 服务日志不直接充当 Worker 日志流。

### 9. 验证方式与实现范围

Vitest 覆盖会话/Scope 归属、确认前不执行、暂停确认、执行上限、目标版本冲突、工件更新失败保持暂停、验收门槛及关联新 Task。测试替身只在测试中替换 SDK 边界，不引入生产环境的第二套 Harness。

Playwright 检查原型到正式组件的交互映射、真实事件驱动、Task 暂停、来源会话汇报和完成消息；另执行一次真实 Pi SDK + 工程工具的独立待办交付，并对实际应用点击验收。模拟/受控执行的浏览器测试结果不能当作真实自动交付证据。

首版保留会话和 Task 历史；Server 中断后先如实显示中断，完整自动续跑另外实施。角色配置全局覆盖、当前模型/package 变更不建版本系统，运行中热替换另外实施。本次只建立完成上述目标所需的接口、状态和检查。

## Risks / Trade-offs

- **SDK/扩展在无终端场景中的行为存在差异**：以已检查的 SDK 接口为基线验证会话、取消和资源装载；只接入可信且符合取消要求的扩展，暂停未确认时不虚报成功。
- **文件、数据库与 Git 不能作为一个原子事务提交**：记录实际操作结果和工件引用，变更未完成保持暂停，整合不明确不完成，不引入通用回滚/恢复框架。
- **测试通过可能遗漏需求**：TaskLead 按已确认场景复核；本次以实际待办应用的三项交互验证，保留可检查证据，不据此宣称所有软件需求都已验证。
- **预览需要真实进程和目录**：Runtime 管理进程及入口状态，并保留对应工作区；首次仅验证本地运行交付，不建设托管平台。
- **模型调用和自定义工具存在取消与计费延迟**：执行上限限制继续调度并触发实际取消；不把角色资源选择或 Scope 标签当作安全沙箱。

## Migration Plan

这是从文档仓库新增应用，不迁移现有用户数据库，也不改写参考 HTML。实现时提供本地安装/启动说明、Server 角色配置示例及独立验证仓库的准备步骤；验证仓库只有初始工程环境，待办功能必须由真实任务产出。

服务启动前检查 Node、Git、OpenSpec 和可用 Pi 模型配置。测试与验收使用独立临时/验证仓库，不对本仓库未提交资料进行自动提交或整合。新增数据库采用正常 schema 初始化/迁移；失败保留现场并提供真实诊断，不自动重置用户项目。
