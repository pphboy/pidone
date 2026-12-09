# Design

## Context

`run_check` 将验证结果绑定到当前目标和来源 SHA。随后 TaskLead 调用 `integrate`，Runtime 在临时工作区归档工件并准备双父合并提交，再以受控快进应用到目标分支。已有记录用候选 SHA 识别中断前准备或发布的提交。

## Goals / Non-Goals

将一条由 TaskLead 撰写的完整消息传到正式整合，目标分支上的每个新合并提交概括一个已确认 Task 的交付。检查点、归档和其他原生 Git 调用属于各自的流程。

## Decisions

1. **在现有交付回合拟写消息。** 默认 TaskLead 在 `run_check` 通过后依据已验证的改动复核 type 和 scope，调用 `integrate` 时提交纯文本。按文件路径或任务标题自动推断 type 容易把跨模块的 bug 修复判成重构。正文用于说明改动原因和背景。用 footer 关联已知 Issue，用 `!` 或 `BREAKING CHANGE:` 标明破坏性变更。常用 type 用于指导选词。
2. **在进入整合前返回可修正的格式错误。** 利用已有工具输入校验将 `message` 设为必填，识别 Conventional Commits 首行、可选 scope 和 `!`、非空且最多 50 个 Unicode 码点的 subject、句号以及正文或 footer 前的空行。祈使句、改动语义和真实 Issue 引用由 TaskLead 判断。输入错误在停止预览及记录整合阻塞之前返回，TaskLead 可用修正后的参数再次调用。
3. **通过原生 Git 写入并检查合并对象。** 新建候选时，将多行消息作为一个 argv 值传给现有 `git merge --no-ff` 的 `-m`。合并命令用 `-c i18n.commitEncoding=UTF-8` 保持消息编码一致，用 `--cleanup=whitespace` 保留以 `#` 开头的正文行，用 `--no-log` 让 footer 继续位于末尾。参数仅作用于这次合并，Git 按原生流程运行 hooks。创建后读取新提交的实际消息并复用同一格式校验，再记录并应用候选。若源已在目标历史中且 Git 无须创建提交，则照常处理已有 SHA。 [Git merge 参数](https://git-scm.com/docs/git-merge)
4. **沿用已有候选身份。** 同一目标版本、来源和目标 SHA 的已有候选，按现行条件用原 SHA 续接。若目标分支已包含候选，只核对并续办 Task 同步。新输入的消息用于本次新建的候选，提交对象按 SHA 携带实际消息。

## Risks / Trade-offs

- 仓库 hook 若将消息改成不合规格式，原有整合阻塞路径会报告具体校验原因，目标分支更新前即停止。
- 已部署的自定义 TaskLead Harness 如果直接发出 `integrate({})`，升级后会收到缺少 `message` 的输入错误。工具参数说明与维护文档提供新调用格式。

## Migration Plan

随应用一同发布新的工具参数与默认 TaskLead 指令。自定义 Harness 更新自己的 `integrate` 调用。历史提交及旧候选仍通过记录的 SHA 访问，升级和回滚沿用现有任务数据。
