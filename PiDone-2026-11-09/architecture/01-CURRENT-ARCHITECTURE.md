# PiDone 当前技术架构（2026-11-09）

> 本轮按已确认讨论更新。本地 Server + Web UI、Task/Scope/change 对应关系、角色 package 及配置直接覆盖方式已确认；标为“实现建议”的内容尚待实现验证。当前仓库仍以文档和 HTML 原型为主。

## 1. 产品与任务边界

PiDone 是单项目、Chat-first、Task-centric 的自主软件开发系统。**Task 是一等公民**：交付目标、工作区、运行状态、执行记录和验收证据都归属 Task，更换模型或重建 Session 不改变 Task 身份。

用户主要与 Main 反复进行需求、文档和原型讨论，如 grill-with-docs、grill-with-prototype；确认交付目标后才创建 Task，再由 TaskLead 动态组织 Workers 推进交付。用户也可通过 Task Session 干预已有 Task，改变交付目标仍由 Main 明确处理。

**产品形态为本地 Server + Web UI**。首版 Server 运行在用户的开发电脑上，通过本机浏览器访问；项目文件、数据库、模型凭据和执行工具都在开发电脑上。Server 上的 PiDone Runtime 持续执行任务；关闭浏览器或断开连接不会结束 Task，重新打开 Web UI 后读取真实状态并继续交互。

## 2. 架构总览

```mermaid
flowchart TB
  UI["Web UI<br/>并行讨论 · Task 看板 · 结果与日志"]
  subgraph Server["PiDone Server"]
    Runtime["PiDone Runtime<br/>TaskStore · Session 路由 · 调度与工具执行"]
    Main["Main 全局角色<br/>多路独立上下文 · 确认目标 · 协调 Task"]
    subgraph TaskDomain["一个 Task = 一个 Scope = 一个 OpenSpec change"]
      Lead["TaskLead<br/>判断步骤 · 组织 Workers · 负责交付"]
      Workers["Worker A · Worker B · Worker N"]
      Lead --> Workers
    end
    Profiles["角色 Harness 配置<br/>模型 · prompts · skills · tools/extensions packages"]
    SDK["共用 Pi SDK 执行底座"]
    Runtime <--> Main
    Runtime <--> Lead
    Runtime <--> Workers
    Main --> SDK
    Lead --> SDK
    Workers --> SDK
    Profiles --> SDK
  end
  UI <-->|"命令 / 查询 / 事件"| Runtime
  Runtime --> DB["SQLite<br/>Task 状态 · 执行事件 · 证据引用"]
  Runtime --> Workspace["Git Worktree + OpenSpec<br/>需求 · 设计 · tasks.md · 代码与报告"]
```

图中的角色表示职责与配置，不要求建立独立 Agent 服务。CoreFlow 不再是另一个架构组件；原有必要能力归入 PiDone Runtime。

## 3. Layer、Scope、角色与上下文

- **Layer** 从设计开始确定，运行期间不新增 Layer；共享黑板是性质类比，不另建黑板系统。
- **Main** 使用全局 Layer，不绑定具体 Task Scope。多路 Main 讨论可以并发，各自保留独立上下文，共享全局已确认的任务与目标信息。
- **Scope** 与 Task 一一对应；同一 Task 的 TaskLead 和所有 Workers 共用 Scope。Scope 划定归属和协作域，不另存一份任务状态，也不等于操作系统级沙箱。
- **角色 Harness** 是模型、提示词、skills 和工具/扩展 package 的配置。业务层不另建 Agent 实体体系，实际调用仍使用 Pi SDK 的会话与执行能力。
- 共享 Scope 不要求共享同一段模型对话。Runtime 保留会话和执行标识，用于并发运行、定向命令、预算归属与日志定位；这些标识不成为新的任务身份。

| 角色 | 工作决策 | 模型与资源 | 汇报与交互 |
|---|---|---|---|
| Main / Leader | 澄清需求；确认目标；创建、变更和协调 Task | 独立模型与角色 packages，可选择更强模型 | 与用户沟通；默认读取 TaskLead 摘要，需要时查询日志和证据 |
| TaskLead / Task Agent | 一个 Task 的步骤、分工、修复方法及交付判断 | 独立模型与交付 packages | 向 Main 汇报进展、问题、结果；统一协调 Workers |
| Worker | 按委派实现、测试、Review 或调用工具 | 按职责装载模型和 packages，可优先选择低成本模型 | 将结果与证据提交给所属 Task；不决定 Task 全局完成状态 |

Worker 数量由 TaskLead 按需要决定，Runtime 落实资源和预算上限，UI 不写死固定团队人数。Main 与 TaskLead 不要求共用模型配置。

## 4. Server 与 Runtime 的最小职责

**已确认技术方向：全部采用 Node.js 技术生态**，从一个 Server 应用和一个 Web UI 开始。Server 运行在 Node.js 上，前端使用 Node 工具链构建浏览器应用。前后端 TypeScript、Fastify、React + Vite 以及 HTTP 命令/查询与 SSE 事件流是当前建议，框架选择仍在确认；Pi SDK 与 OpenSpec 复用已有能力。

首版的连接边界是本机访问：建议 Server 默认仅监听 loopback，Web UI 与 API 同源，写操作校验请求来源；不因使用 HTTP 就默认开放到局域网或公网。项目访问和模型凭据留在 Server，不交给浏览器直接执行。

Runtime 内只保留必要职责，不把每一项再拆成服务或通用引擎：

| 内部职责 | 负责的事实与动作 |
|---|---|
| TaskStore 与生命周期 | Task/Scope/change 关联、目标版本、状态、暂停原因、预算、执行事件与证据引用；统一验证并持久化状态变化 |
| Session 与消息路由 | Main 的多路讨论、Task Session、Worker 执行上下文；关联 Pi SDK Session；定向派发命令并回传摘要与结果 |
| 调度与工具执行 | 执行 TaskLead 已作出的分工；创建/回收执行上下文；约束并发、写入和预算；跟踪可取消的工具操作 |
| 工作区、OpenSpec 与交付 | 管理每 Task 的 Worktree 和 change；调用 OpenSpec；运行验证；核对真实 Git 状态、整合与交付证据 |

TaskLead 决定“下一步做什么”，Runtime 保证“这个动作属于哪个 Task、是否可执行、结果如何记录”。原 Worker Orchestrator 收敛为调度执行逻辑，不保留第二套工作策略。

Web 请求提交工作后即可返回，不等待整个模型执行结束。Task 的存活不依赖浏览器连接；Web UI 重连时读取状态快照及后续事件，不自行推算或制造进度。模型 Key、项目工具和持久化留在 Server。

普通修复由 TaskLead 自主推进；确需用户决定的事项由 Main 通过 Chat 提出。保留现有 Chat、三列看板和任务演进树的交互方向，不增加流程审批面板。

### 首条自动交付原型的界面与架构对应

已确认 [v31 HTML 原型](../prototypes/Pi-Agent-Team-Task-Details-v31.html) 是 PiDone 的视觉与交互参考，正式 Web UI 按选定技术栈实现组件并对接架构，不以给原 HTML 的模拟脚本直接补接口作为实现要求。首条验证链路通过正式界面提交需求，由真实 Server、Main、TaskLead 和 Worker 自动交付一个支持新增、完成、删除的独立待办 Web 应用。

| 原型界面 | 正式实现对应的对象与行为 |
|---|---|
| 悬浮 Chat 与 Session 列表 | Main 在全局 Layer 中的独立讨论会话；切换界面不终止后台讨论 |
| 三列 Task 看板 | Runtime 的 Task 状态；Main 确认目标后才出现正式 Task |
| Task 详情中的 Todos | 对应 OpenSpec change 的实现检查项，以及当前执行分工 |
| Worker Team 与执行日志 | 同一 Task Scope 下的实际执行记录和事件 |
| 独立任务演进树 | Task 关系及真实整合记录，不从模拟日志制造版本关系 |
| Main 的交付回复 | 成果入口、运行方式、代码变更与验证证据 |

Layer、Scope 是内部结构，不为它们增加管理页面。Task 与已发送会话记录由 Server 提供；浏览器可保存窗口位置、展开状态和未发送草稿。参考原型中的演示任务、模拟回复、自动增长的进度和假日志不进入正式运行数据。

本轮先验证一个 Task 的真实端到端交付。多 Task 并发、完整中断恢复和配置热更新的长期要求保留，暂不作为这次原型验收的前置条件。上述是界面与架构的设计对应关系，正式前后端尚未实施。

## 5. OpenSpec 是任务交付依据

已确认：**一个 PiDone Task 对应一个 OpenSpec change，change 内的实现检查项是这个 Task 的 Todos**，不再把每个检查项创建成独立 Task/Scope。

当前项目使用 `spec-driven` schema。本机 OpenSpec 1.13.2 的默认工件为 proposal、specs、design、tasks，apply 追踪 `tasks.md`；design 有适用条件，不改变行为的 change 可以显式跳过 specs。Runtime 应读取实际 schema、状态和工件路径，不要求每项任务生成所有文档。

| 内容 | 权威来源 | Runtime / UI 如何使用 |
|---|---|---|
| 需求、验收场景、设计与实现计划 | 该 change 的 OpenSpec 工件 | 保存引用和已确认目标版本；据此执行、校验和更新 |
| Todos 完成/未完成 | OpenSpec 实际追踪的检查项；当前为 `tasks.md` | 读取并展示；“进行中”由当前执行分工补充，不另维护一份可独立勾选的任务清单 |
| Task 运行状态、暂停原因、预算与执行归属 | Server 的 TaskStore | 决定能否启动、暂停、恢复或提交完成 |
| 模型对话上下文 | Pi SDK Session / SessionManager | Runtime 保存关联，独立恢复或重建会话 |
| 代码、测试报告、Git/OpenSpec 操作结果 | Worktree、工具结果和交付产物 | 保存证据引用；不能用模型自述或 UI 标志替代真实结果 |

Main 确认交付目标后创建 Task/Scope 和工作区关联，TaskLead 根据项目实际 OpenSpec 工作流整理、应用和校验 change。原型和讨论材料可以作为输入，不要求在目标未确认时先创建正式 Task。

OpenSpec 的工件依赖和 apply 条件仍需遵守；Runtime 不另外硬编码一套 Propose → Apply → Verify → Update → Finalize 状态机。交付方法由 TaskLead 使用的 skills/packages 指导，Runtime 强制保留完成证据、权限及工程一致性约束。

OpenSpec 验证报告、检查项全部勾选、Pi SDK 一轮结束，都不能单独代表软件已交付。Task 完成仍需满足验收目标，并具有必要的测试、Spec 同步/归档、整合及合并后验证证据。调用 CLI 与调用执行 verify/sync 等方法的 skill 必须按实际能力区分，不能假设每个 skill 名称都有同名 CLI 命令。

## 6. 按角色装载 Harness packages

已确认采用同一个 Pi SDK；角色定制通过模型配置与 Pi packages 完成，不增加不同执行引擎的兼容层。

**已确认：** Server 为每个角色只维护一份当前配置，包含模型、package 来源、资源选择和工具集合。配置修改直接覆盖，已有 Task 后续执行及中断恢复都使用最新配置。package 安装在 Server 侧共享管理，角色按当前配置选择要装载的资源，不建立每个 Task 的独立安装副本或配置版本隔离。

Pi 的 package 已能分发 extensions、skills、prompt templates 和 themes，支持 npm、Git 与本地路径。SDK 提供 `settingsManager`、`resourceLoader`、`tools/customTools` 等装载入口；优先使用这些机制，不再开发 package 管理器。

配置保存即成为后续执行的依据；Runtime 在当前调用结束或中止后重新装载相关会话配置，再继续原 Task。配置和 Task/Spec 的目标变更分开处理，更新模型或 package 不重建 Task。实现需核验 SDK 的重新装载行为，不能把修改磁盘配置误报为正在运行的会话已立即生效。

不保存每个 Task 的 Harness 配置快照，不设置旧版本恢复或配置迁移流程。执行记录仍标明实际调用的角色与模型，便于解释结果和核算预算，但不依赖这些记录恢复旧 Harness。

**已确认的信任边界：** 首版只装载用户选择并信任的 packages，不承诺隔离不可信扩展。extensions 是可执行代码，使用 Server 进程所在用户的权限；不同角色装载不同资源只保证配置区分，不构成宿主文件和凭据的安全沙箱。

可信 package 仍需验证 Server 兼容性和取消行为。自定义工具需要正确响应中止并清理其启动的工具进程；Runtime 只有确认旧执行不再写入后才能报告暂停成功。首版不为了角色或 package 隔离增加容器、独立 Worker 服务或独立执行进程；不承诺强制中止任意不遵守取消协议的扩展代码。

Web UI 的交互由 PiDone 提供。SDK 会话不自动包含 CLI 的全部扩展；依赖 TUI 的扩展也不能直接假定适用于 Server。需要的扩展必须按实际接口接入，并验证其无终端执行和取消行为。

## 7. 目标变更、暂停与并发提交

已确认的流程：**Main 明确变更 → 暂停 Task 实际执行 → 更新 Spec 与任务计划 → TaskLead 重读并调整分工 → 恢复同一 Task**。

1. Main 基于最新目标提交变更。多路讨论可并行，语义兼容性由 Main 判断；有实质冲突时向用户确认。
2. Runtime 串行处理同一 Task 的生效动作并核对目标版本，避免旧上下文覆盖已确认变更。
3. 暂停覆盖 Task 下的工作执行与 Workers。发出中止请求不等于已暂停，确认旧执行不再写入后才能更新工件。
4. 在暂停状态更新同一 change 中受影响的 proposal/specs/design/tasks，保持工件一致。此时允许已授权的变更整理，仍停止旧目标下的工作调度。
5. TaskLead 按新工件重新判断分工和可复用成果，再恢复原 Task、Scope 和 Worktree。未完成更新或状态不明时保持暂停，不拿半更新的要求继续工作。

暂停与模型提示的 `steer` 不等价；目标变更必须经过暂停生效与重新读取工件的边界。

## 8. 后台运行、预算与恢复

- **界面关闭**：Server 继续工作，状态和结果写入 TaskStore；Web UI 重开后读取原 Task。
- **达到约定上限**：Runtime 停止继续调度并暂停 Task，保留已有成果，由 Main 汇报；追加预算或调整边界后再继续。
- **Server 中断后重启**：先核对当前文件、Git/OpenSpec 真实状态、操作回执与剩余预算，再自动续跑原先运行中的 Task。主动暂停和预算耗尽不因重启而自动解除。
- **不确定副作用**：请求超时或中断不证明操作没有发生；先核对实际结果，不能盲目重放 archive、commit、merge 等操作。
- **会话恢复**：能恢复原 Pi Session 就复用；否则根据 Task、OpenSpec、工作区和可信证据重建上下文，保持 Task 身份。

预算计量、并发调用预算预留、取消延迟与外部计费边界需要在实现中核验；不能仅凭 `abort()` 名称宣称任意扩展或外部进程已经停止。

## 9. 工程与状态正确性

1. 一个 Task 的工作决策由一个 TaskLead 统一负责；Task 状态由 Runtime 验证并写入 TaskStore。共享 Scope 不等于所有执行者都能任意改 Task 状态。
2. 每个 Task 绑定独立 Worktree；同一 Task 的 Workers 共享工作区，写入必须协调。跨 Task 整合受控串行，合并前核验最新基线，合并后执行必要验证。
3. Task 命令、状态变化和工程副作用记录来源、所属 Task、会话/执行标识、事件次序及证据。`@T-xxx` 定向 Task；`@W-xxx` 仍由 TaskLead 协调，Worker 回收后保留历史记录。
4. 模型对话结束、OpenSpec 文件格式校验通过和任务完成是不同事件；没有对应代码版本及目标版本的验收证据，不能标记 Done。
5. 目标更新与文件写入不冒充一个跨 SQLite/Git 的原子事务。恢复时核对实际完成的步骤，状态不明时先保留现场。
6. 项目访问、工具权限、凭据保护、受保护分支及外部发布遵守已有授权边界；Scope 标签与 prompt 不替代实际执行约束。

## 10. 数据关系（概念设计）

- **Task**：稳定 ID、唯一 Scope、OpenSpec change/工件引用、Worktree、已确认目标版本、运行状态、暂停原因、预算、结果/证据引用。
- **TaskEvent / 执行记录**：Task、来源会话、角色、实际模型、执行/工具标识、动作与结果、次序、时间和副作用回执；不保存用于回退的角色配置快照。
- **Session**：独立讨论上下文及其目标（全局 Main 或 Task）；关联 Pi SDK 的会话持久化。
- **角色配置**：模型、提示词/skills、允许工具和 package 来源；每个角色只有一份当前配置，直接覆盖并供多次执行复用，不作为 Task 身份。
- **Todo 视图**：OpenSpec 检查项与当前执行分工的投影，不能与 `tasks.md` 各自成为可独立修改的权威清单。

字段与接口尚未实施；不把历史建议的 `task_agent_id` 当成 Task 的事实来源或生命期所有者。

## 11. 已检查的基础能力与待验证边界

2026-11-09 在本机检查：

- Pi SDK：`@earendil-works/pi-coding-agent` 1.0.2，附带 `docs/sdk.md`、`docs/packages.md`、`docs/cli-integration.md` 与 SDK examples。SDK 支持会话创建、资源装载、事件订阅、`abort()` 和 `dispose()`；本轮只核对文档及示例，未调用模型运行。
- Pi SDK 的 `agent_end` 后可能仍有自动恢复或排队工作；`agent_settled` 表示本轮自动工作结束，仍不等于 PiDone Task 已完成。
- OpenSpec：1.13.2，项目配置 `schema: spec-driven`，本地 root 已初始化；当前没有 change 或正式 spec。已读取实际 schema 和工作流 skills，未创建新的 change。

仍待实现验证：SDK 会话重新装载最新角色配置；SDK/自定义工具的暂停及工具进程清理；中断后跨文件、数据库和 Git 的恢复；验收证据与目标/代码版本的对应关系。首版本地 Server、本机浏览器访问、只装载用户选择并信任的 packages、角色配置直接覆盖均已确定。

当前已明确用户讨论、目标变更、预算暂停与自动续跑的行为。Server、Web UI、真实 Pi 调用、工作区执行及恢复仍未实现，不能保证未验证的所有情况均能正常处理。
