# Proposal

## Why

PiDone 的交付记录在目标分支上显示为 `Merge commit '<SHA>' into HEAD`。查看 `git log --first-parent` 时，用户必须继续展开提交才能知道每次交付改了什么。

## What Changes

- 默认 TaskLead 根据已验证的任务改动撰写 Conventional Commits 消息，让目标分支上的每条新合并提交说明该 Task 实际交付的内容。
- Runtime 校验消息格式，并在现有整合流程中将消息写入双父提交。输入格式错误时，TaskLead 获得可直接修正的提示。
- **BREAKING** 对自定义 TaskLead Harness，正式整合工具 `integrate` 的调用须提供 `message`。

## Capabilities

### New Capabilities

### Modified Capabilities

- `openspec-delivery` 规定 PiDone 正式交付中新建合并提交的消息及校验行为。

## Impact

涉及默认 TaskLead Harness、Runtime 的 `integrate` 工具、本地整合、相关验证和使用文档。本次范围是目标分支上由正式交付新建的 merge commit。
