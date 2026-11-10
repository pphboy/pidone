# 历史设计演进与最终有效决策

## 2026-10-27 · 原始初始化版

原始 `pi-agent-team-init.zip` 包含 `docs/architecture.md`、`decisions.md`、`tech-stack.md`、`acceptance.md`、OpenSpec 变更与两个 Agent Skills。其决定是：

- DSH 为 Agent 执行底座，TaskRuntime 保存 Task，TaskLead 用 DeliverySkill 推进 Propose/Apply/Verify/Update/Finalize。
- 角色为 MainAgent / TaskLeadAgent / TaskWorkerAgent；不是三种 Agent 基类。
- 必须 Explore 完毕才能创建 Task；TUI 单体，退出结束执行，不做 WebUI/看板。
- 每 Task Git Worktree + OpenSpec，完成依赖 sync/archive/commit/merge。
- 优先自举 pi-agent-team，后续 PiNest，暂不接管 Piwork。

这些文件是**历史归档**，并不是当前的全部产品约束。

## 2026-10-28—10-29 · 方法与架构迭代

- 引入 **Evidence-First + Prototype-First**：遇到可复现问题先保留证据；重大 UI 改造优先用可点击原型明确预期。
- 用 **Pi SDK** 替换 DSH 默认底座；自研 **CoreFlow** 负责 Task 状态/证据/恢复，Pi SDK 负责 Agent/Model/Tools/Session。
- Task-first 与极简体验优先；Agent/Worker/OpenSpec/Git 路径隐藏在用户界面背后。

## 2026-11-01 · 产品体验与协议定稿（迭代 v1—v31）

- 从单 TUI 入口演进为 **一个 Chat + 三列 Task 看板 + 可选独立任务演进树**。
- 只服务于**当前一个项目**，不做 Project 切换。
- Explore **可选**：能直接理解就给行动摘要，复杂需求先聊清楚；执行确认通过 Chat 消息完成。
- User → Leader → Task Agent → 动态 Worker Team；用户可以直达 Task Session；Worker 不固定数量。
- 自动测试、修复、更新、整合；Done 需要真实完成及合并后验证证据。
- **无 `Needs Decision` 产品状态**。可预先澄清的风险要由 Leader 在执行前处理；真正不可预见且超授权的关键取舍通过 Leader **纯文本消息**向用户征询，回复后自动继续。
- 保留 Session、附件、Markdown、Slash Commands；Chat 悬浮、可自由移动、调整高度；所有操作按钮纯图标。
- 卡片轻量、最多 3 个像素 Worker 头像及 `+N`；主看板单行纵向日志；树上分支卡片有小像素头像。
- Tree 单独存在，不再在 Task Details 里；Tree 不暴露 Branch/Worktree 术语，无 Line 模式；可左右拖动。
- Task Details 仅标题/ID/状态、**默认展开的进度 Todos**、**默认折叠的 Worker Team**、**默认展开的 Worker 日志**；无其他重复说明或指挥按钮。

## 2026-11-09 · Task/Scope、Server 与角色 Harness（本轮已确认）

- **Task 是一等公民，Task 与 Scope 一一对应**；同一 Task 的 TaskLead 和 Workers 共用 Scope。角色、模型、Session 和执行上下文变化不改变 Task 身份。
- Layer 从设计开始就确定，运行期不新增 Layer。共享黑板是性质类比，不另外建立黑板系统。
- Main 使用全局 Layer，不绑定 Task Scope；可以同时运行多路独立讨论，各有自己的上下文，共享全局已确认的任务与目标信息。
- Main 先进行需求、文档和原型讨论，确认交付目标后才创建 Task。Main 默认接收 TaskLead 的进展和结果摘要，需要时再读取日志与证据。
- Main 明确提交目标变更。允许多路讨论并行提交，但提交时核对最新目标；兼容变更合并，实质冲突由 Main 向用户确认。
- 正在执行的 Task 变更目标时，先暂停该 Task 的实际执行及 Workers，确认旧执行不再写入，再更新 Spec 和任务计划；TaskLead 重读并重新分工，恢复同一 Task。
- **CoreFlow 不再作为独立组件，统一收敛为 PiDone Runtime**。TaskLead 决定具体步骤与分工；Runtime 负责持久状态、验收门槛、消息路由、工具和调度执行。Worker Orchestrator 不另外作工作决策。
- **产品形态为 Server + Web UI**。Runtime 在 Server 上持续运行，关闭 Web UI 不停止任务，重新打开后接回原任务。
- **首版在用户的开发电脑上运行 Server，通过本机浏览器访问**；项目、数据库和执行工具保留在该电脑上，不以远程部署作为首版要求。
- Runtime 强制执行约定的预算或执行上限；达到上限暂停并保留进度，由 Main 汇报，再决定是否追加投入。
- Runtime 中断后，重新启动时核对文件、执行记录与剩余预算，自动续跑原先运行中的 Task，避免重复已完成操作。主动暂停或预算耗尽不因重启而自动解除。
- **所有角色共用 Pi SDK 执行底座**，按角色独立选择模型并装载 skills、prompts、tools/extensions 等 Pi packages；不引入多套 Harness 引擎适配。
- **首版只装载用户选择并信任的 packages**，不承诺不可信代码沙箱。角色资源装载区分与操作系统权限隔离是不同边界，取消与清理能力仍需验证。
- **角色配置直接覆盖，优先简单**。每个角色仅保留当前模型/package 配置，已有 Task 后续执行和重启恢复也使用最新配置；不建立每 Task 的独立 package 安装、配置快照或版本隔离。当前调用结束或中止后，由 Runtime 重新装载配置。
- **一个 Task 对应一个 OpenSpec change**，其中 `tasks.md` 的检查项作为该 Task 的 Todos。OpenSpec 承载需求、设计与实现计划；PiDone Runtime 承载执行状态与证据，Todo 视图不另建一份独立的权威清单。
- **当前原型验收聚焦一条真实自动交付链路**：用独立待办 Web 应用的新增、完成、删除作为验收需求。通过以 `Pi-Agent-Team-Task-Details-v31.html` 为 UI 参考开发的正式 Web UI 操作本地 Server，查看真实 Task、Todos、Worker 和日志，并取得实际可运行成果及验证证据。
- **现有 HTML 是视觉和交互参考，不是必须直接修改并接 API 的正式前端代码**。前端按技术栈组件化实现，并与 Layer/Scope/Task/Runtime 的职责逐项对应；待办应用是 PiDone 自动交付的验收样例。
- **技术方向统一为 Node.js 生态**。先完成架构与原型的对应 Review，再确定具体前后端框架，随后进入实现。
- 多 Task 并发、完整中断恢复和配置热更新保留为后续目标，不作为当前单 Task 自动交付原型成立的前提。

这是已确认决策的记录，不表示 Server、恢复或 package 装载已经实现。现有原型、归档和历史图片中的旧命名按日期区分，不作为新的实现依据。

## 重要的“旧决定 → 新决定”对照

| 维度 | 原始初始化版 | 当前最终口径 |
|---|---|---|
| 执行底座与运行支撑 | DSH / DSH Agent Teams；后曾使用 CoreFlow 命名 | **Pi SDK + PiDone Runtime**，角色分别装载 packages |
| 产品宿主 | 仅 TUI，后出现 Web/桌面原型 | **Server + Web UI**，关闭界面后 Server 继续执行 |
| Task / Scope / change | 任务范围与执行身份混用 | **一个 Task 一个 Scope 一个 OpenSpec change**；Lead 与 Workers 共用 Scope，Main 位于全局 Layer |
| Main 讨论 | 主要单一入口对话 | 多路独立上下文并发讨论，共享已确认的全局事实 |
| Explore | Task 前必须完成 | **可选**；执行前由 Leader 核对必要决策 |
| Task / Session | 基本仅 MainAgent 对话 | 多 Session；用户可直接指挥 Task Agent |
| Worker | 动态，但依赖 DSH AgentManager | Task Agent 通过 Pi SDK 自主管理动态 Worker Team |
| 异常决策 | blocked/failed 的早期思路 | **没有 Needs Decision UI**；罕见授权边界 Leader 纯文本问用户 |
| 版本展示 | 内部 Git Worktree | 用户只见**任务演进 Tree**，技术信息隐藏 |
| Done | Sync/Archive/Commit/Merge | 再加**合并后验证**与真实交付证据 |
| Task 详情 | 可包含各阶段/证据 | **只看状态、Todos、Worker Team、日志** |

## 目前仍待真实工程确认的设计选择

- 首版本地 Server、package 信任边界及角色配置直接覆盖已确定；会话重新装载和工具取消行为需实际验证。OpenSpec 与数据库的事实归属已经确定，跨文件与数据库的中断恢复仍需真实验证。
- 跨 Task 依赖与 Merge 队列如何实现持久化、去重与资源节流。
- Pi SDK 的具体函数签名/版本与多 Agent 并发边界，必须按所采用版本的真实 SDK 验证，不能把旧 DSH API 当成 Pi SDK 的 API。

## 明确不做

- 需要用户手动管理 Worker 人数、模型调度、Worktree、OpenSpec、Merge、自动测试的 UI。
- 过度引入 Git 术语、重复流程页和状态 Tab。
- 把 HTML 原型的虚构日志、模型“思考”摘要、Merge 标志当成可信执行证据。
- 在技术失败时反复打断用户索取操作；普通失败由 Task Agent 修复。
