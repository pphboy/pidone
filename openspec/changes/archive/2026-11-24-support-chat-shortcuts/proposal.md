# Proposal

## Why

PiDone 的 Chat 目前依赖手输文件路径、描述要用的 Skill 或移开焦点寻找工作台操作。用户希望沿用 Codex 的键盘习惯，在当前输入框内查找命令、引用文件和显式调用 Skill，并已选定原型 B 的行内标签。

## What Changes

- 在 Main 和 Task 的现有 Chat 输入框提供 `/`、`@`、`$` 三种候选菜单，支持继续输入过滤、键盘选择和点击。
- `/` 提供 `/new`、`/resume`、`/model` 和 `/thinking`。两种会话都能打开会话选择器和模型设置，`/new` 和 `/thinking` 用于 Main。
- `@` 搜当前会话工作目录中的文件，`$` 列当前会话角色可用的项目 Skills。选中后在草稿光标处显示原型 B 的行内标签，可继续输入或整块删除。
- 同一条消息可以携带正文、多个文件和 Skill 引用以及已有附件。发送时由实际接收该消息的 Agent 使用引用，已接受的会话历史可辨认所引用的文件路径和 Skill。

## Capabilities

### New Capabilities

### Modified Capabilities

- `task-workbench` 描述候选菜单、键盘优先级、四条工作台命令和行内引用草稿。
- `task-runtime` 将工作区文件和显式 Skill 带入实际接收消息的 Main 或 TaskLead，并沿用会话的接受和续接规则。
- `agent-harness` 规定显式 Skill 调用的当轮加载语义，保留原有按需发现、角色清单和参考文件解析规则。

## Impact

- 主要涉及共享 Chat 输入区、会话草稿、会话消息接口、现有角色资源和运行时上下文构建。
- 四条工作台命令调用现有入口。手输的其他 Pi 扩展命令和提示模板继续走现有 SDK 路径。
- 浏览器草稿沿用现有会话存储，已接受消息沿用现有文本历史和附件存储。
