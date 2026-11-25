# Proposal

## Why

新 Task Card 当前会先出现，直到排到工程执行时才创建 Git Worktree。一次失效的 Git 工作目录配置还曾使项目根校验直接报错，用户只能从底层路径错误判断如何继续。

## What Changes

- 用户确认创建 Task 时，先在绑定项目的 `.pidone/worktrees/<TaskID>` 建立独立 Git Worktree，再发布 Task Card。已经排队的卡片也有自己的工作区。
- Git 工作目录异常时，PiDone 先核对绑定目录与 Git 元数据。能验证归属时在命令内校正路径并继续。需要用户判断时，在发起 Main 会话说明阻塞和需要确认的事项，初次创建保留原目标供重试。
- 已记录的 Worktree 路径继续用于对应 Task。数据库、会话、附件及角色资源仍按 `--data-dir` 定位。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `openspec-delivery`：明确 Worktree 的创建时机、项目级目录、一对一归属，以及项目 Git 工作目录异常的处理。

## Impact

- 涉及 Server 的任务确认与工程准备、项目 Git 校验及整合，复用 Main Chat 的确认和错误反馈。
- **BREAKING** 对新 Task，Worktree 由 `--project` 决定目录，原先用 `--data-dir` 定位新工作区的调用方需改用项目路径。
- 实施时同步 README 和使用指南，并用真实 Git 夹具验证排队、异常路径和重试行为。
