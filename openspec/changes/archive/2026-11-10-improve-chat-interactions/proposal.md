# Proposal

## Why

当前 Chat 仅支持文字与 Ctrl/Cmd + Enter 发送，图片、文本和代码文件无法随需求进入真实 Agent 上下文；Main 的 ThinkingLevel 还固定为 low。用户需要在现有任务工作台中顺畅输入需求、提交参考材料，并直接调整所有 Main 共用的思考强度。

## What Changes

- 采用 Enter 发送、Shift + Enter 换行，保留 Ctrl/Cmd + Enter，并避免中文输入法选词时误发送。
- Main 和 Task 聊天支持选择、粘贴及拖入本地图片、文本和代码文件；发送前可预览和移除，支持仅附件消息，发送后可从历史回看。
- 附件实际交给正确的 Main 或 TaskLead；Main 提议并确认任务时，将相关附件引用交给该 Task 的负责人和 Workers 按需读取。
- 切换会话保留各自待发送的文字和附件，明确拒绝发送时保留输入并给出原因；已接受消息的模型错误继续通过原会话反馈。
- 改善悬浮 Chat 的消息排版、输入框自适应高度、附件区与工具栏层次，以及窄屏下的可操作性，沿用现有折叠、移动和调整高度的入口。
- Main 输入区提供 ThinkingLevel 选择：所有 Main 会话共用一份持久化的当前配置，选项遵循当前模型能力；进行中的调用保持原设置，各会话后续新启动的调用读取最新配置。
- 修正示例启动器对用户已确认支持 Thinking 的模型的能力声明，验证 Anthropic Messages、OpenAI Chat Completions 和 Responses 经 Pi SDK 发出实际思考参数，确保运行示例能够切换并使用有效档位。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `task-workbench`: 增加 Chat 键盘、附件输入与回看、输入区布局，以及 Main 共享 ThinkingLevel 控件的可观察行为。
- `task-runtime`: 增加附件保存、真实模型输入及已确认任务的材料引用，明确 Main 共享 ThinkingLevel 的持久化、能力校验与生效边界。

## Impact

- 前端：`src/web/main.tsx`、`styles.css`、`state.ts`、`api.ts` 及必要的局部组件；继续使用 React、TanStack Query、Zustand 和现有基础控件。
- 服务端：`src/shared/contracts.ts`、`src/server/routes.ts`、`store.ts`、`runtime.ts`、`agents.ts`、`config.ts`，增加有界的附件消息输入、按会话读取附件的接口和 Main 配置读写接口。
- 数据：SQLite 记录已发送附件及其消息/目标引用，附件原文件保存在 Server 数据目录；Main ThinkingLevel 复用现有角色配置文件，旧文字消息与旧配置继续有效。
- 验证：沿用现有 Vitest 和 Playwright，覆盖键盘输入、附件真实传递与会话归属、配置共享及现有停止/暂停行为；更新使用说明。
