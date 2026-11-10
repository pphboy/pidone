# PiDone 原型与架构文档归档 (2026-11-09)

此压缩包收录当前会话从可访问历史文件中恢复的 PiDone / Pi-Agent-Team 设计工件。**不是 PiDone 的可运行源码仓库，也不是浏览器中的所有原始对话逐字导出。**

## 从这里开始

- `prototypes/Pi-Agent-Team-Task-Details-v31.html`：最新收录可交互 HTML 原型（双击浏览器打开；部分内容为模拟数据）。
- `architecture/01-CURRENT-ARCHITECTURE.md`：2026-11-09 当前架构，含 Server + Web UI、PiDone Runtime、Task/Scope/change 对应关系和角色 package 装载设计。
- `architecture/04-DESIGN-DECISIONS.md`：历史决策及新旧路线对照；**优先遵循较新的决策**。
- `architecture/PRODUCT-SPEC.md`：早期产品评审稿；与最新决策冲突处，以当前架构、UI 合约和最新决策记录为准。
- `architecture/03-UI-CONTRACT.md`：UI 交互规范。
- `reviews/`：原型演进的需求对齐与审核记录。
- `archive/`：较旧的资料，可能出现 DSH/TUI 等已废弃设计，**不可直接当作现行架构**。
- `visuals/`：历史架构/MVP 示意图片，可能保留 CoreFlow 等旧命名。

## 当前有效方向

PiDone：以交付可验证的软件为目标的 **本地 Server + Web UI** 系统，首版在开发电脑上运行，通过本机浏览器访问。Task 是一等公民，一个 Task 对应一个 Scope 和一个 OpenSpec change；TaskLead 与 Workers 共用该 Scope，change 内的检查项作为 Todos。Main 在全局 Layer 中支持多路独立讨论，确认目标后创建 Task，负责明确目标变更及跨 Task 协调。

TaskLead 决定具体步骤与分工；**PiDone Runtime** 统一负责 TaskStore、Session、消息路由、调度和工具执行，以及验收、预算和恢复约束。各角色共用 Pi SDK，分别装载模型配置和 Pi packages。CoreFlow 不再作为独立组件；OpenSpec 提供需求、设计和计划工件。

## 资料完整性限制

- 旧架构曾引用 `diagrams/*.svg/.dot/.png`，原始图文件本次未检索到；当前架构使用文内 Mermaid，既有 PNG 总览图保留作历史参考。
- 初始 `pi-agent-team-init.zip` 本体没有找回，`archive/` 中为另外检索到的旧架构文件，不代表整个初始化 ZIP。
- V18 至 V31 之间仅收录目前找回的这些版本；不存在完整逐版本历史保证。
- 所有 HTML 均为原型，不代表已经接入真实 Pi SDK 或 Git Worktree。
- 如需真正的开发代码导出，应另从 PiDone 的实际代码仓库/工作目录导出。
