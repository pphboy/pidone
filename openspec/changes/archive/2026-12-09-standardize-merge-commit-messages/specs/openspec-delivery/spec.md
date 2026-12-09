# Spec Delta

## ADDED Requirements

### Requirement: Delivery merge commits describe the verified task changes

PiDone 正式交付在目标分支新建的双父合并提交 MUST 使用 `type(scope): subject` 或省略 scope 的 Conventional Commits 消息。Subject MUST 非空、最多 50 字符且末尾无句号。消息 SHALL 支持用空行分隔的可选正文和 footer，以及通过 `!` 或 `BREAKING CHANGE:` 标明破坏性变更。默认 TaskLead SHALL 根据当前目标的实际已验证改动选择 type，使用动词原形开头的祈使句概括成果，并在调用 `integrate` 时传入完整的 `message`。

#### Scenario: Inspect the merge commit after local integration

- **WHEN** 已验证的 Task 使用含有效标题及可选正文或 footer 的消息完成正式整合，且 Git hooks 未改写消息
- **THEN** 目标分支上的新提交有两个父提交，实际消息包含该标题及传入的正文和 footer

#### Scenario: Correct malformed input before integration

- **WHEN** TaskLead 调用 `integrate` 时缺少消息，或消息不满足可校验的格式
- **THEN** 工具在停止预览或执行整合写入前返回可修正的输入错误
- **AND** TaskLead 提交修正后的消息即可按既有验证和整合条件继续

#### Scenario: A repository hook leaves an invalid merge message

- **WHEN** Git 在临时工作区创建合并提交后，实际消息不满足可校验的格式
- **THEN** 工具报告具体格式错误，目标分支保持在原提交

#### Scenario: Resume the synchronization of a published merge

- **WHEN** 合并提交已应用到目标分支，Task 工作区同步中断，随后使用有效工具参数续接
- **THEN** 系统核对并复用同一合并提交及其消息，完成剩余同步和验证
