# Proposal

## Why

PiDone 当前只有架构材料和模拟 HTML，尚未验证从需求确认到可运行软件的自动交付。需要将已讨论的 Main/Task Layer、统一 Agent 运行单位和原型交互落成一个本地可运行 MVP，以真实待办应用交付检验这条路径。

## What Changes

- 建立本地 Node.js Server 和 React Web UI，以 v31 HTML 为视觉与交互参考实现组件，展示真实执行数据。
- 固定 Main、Task 两个 Layer；Main 支持多路独立讨论，Task 与 Scope、OpenSpec change、Worktree 一一对应。
- Main、TaskLead、Worker 使用同一种 Pi SDK Agent 运行单位及独立 AgentSession。Workers 在 Server 内运行，共享所属 Scope 的结果，TaskLead 统一分工和验收。
- PiDone Runtime 管理任务事实、会话路由、调度、工具执行和证据；CoreFlow 独立层已经移除，具体工作步骤由 TaskLead 判断。
- 接通目标确认、创建 Task、委派 Worker、OpenSpec Todos、验证修复、本地整合、启动成果和自动交付的真实链路。
- 全局会话连接 Main，Task 会话连接同一个 TaskLead；Task 进展、暂停原因和交付结果汇报到创建它的 Main 会话。
- Task 会话中的“暂停任务”暂停整个 Task 和 Workers。执行中的目标变更经 Main 明确后，在暂停状态更新工件，再恢复同一 Task。
- 完成功能验证并启动成果后自动标记完成；后续反馈经 Main 明确后创建关联的新 Task，保留原交付记录。
- 首条真实验收交付支持新增、完成、删除的待办 Web 应用，用户能从 Main 消息直接打开运行中的成果。该应用是验收样例，不是内置固定生成模板。

## Capabilities

### New Capabilities

- `task-runtime`: 两个固定 Layer、独立角色执行上下文、Task/Scope、共享结果、目标变更、暂停续跑、执行上限及真实状态记录。
- `openspec-delivery`: 每 Task 的 OpenSpec/Worktree、权威 Todos、验证与本地整合、运行中的成果及可核对的交付证据。
- `task-workbench`: 参考 v31 原型实现的 Chat/Session、看板、详情、Worker/日志、任务演进和交付反馈，映射真实后台对象。

### Modified Capabilities

无；当前项目没有正式 capability spec。

## Impact

- 新增 Server、Web UI、共享协议、启动配置与针对真实交付路径的测试；原型归档保留为 UI 参考。
- 使用用户确定的 Node.js LTS、strict TypeScript、pnpm、Pi SDK、Fastify、Zod、SQLite/Drizzle、SSE、React/Vite、Tailwind/shadcn、TanStack Query/Zustand、Pino、Vitest 和 Playwright。Commander 先承担服务启动，构建工具按实际需要选用一个。
- `child_process` 用于 Git、OpenSpec、测试、构建和成果启动；不为 Worker 建立独立进程。
- 首版为单用户、单项目、本机浏览器访问，仅装载用户信任的 packages。角色配置保留当前值并直接覆盖，不建立每 Task 的配置版本或安装隔离。
- 本次先证明一个 Task 的真实交付，并覆盖其基本暂停/变更及后续关联任务。多 Task 并发交付、完整崩溃自动恢复、运行中配置热替换和不可信扩展沙箱仍是本次验收范围之外的后续工作。
