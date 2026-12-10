---
name: openspec-propose
description: 按已确认的范围和项目 OpenSpec schema 编写候选工件，发布 PiDone 提案供用户评审。
license: MIT
metadata:
  author: openspec
  adapted-from: .agents/skills/openspec-propose/SKILL.md
---

# Propose

在当前范围卡获得「按此范围拟提案」答复后编写实施计划。用户审阅并点击「创建并执行」后，PiDone 将已审工件交给 TaskLead。

## 准备会话草稿

- 以范围卡的 `question.id` 为 `scopeId`，调用 `prepare_task_plan`。服务端从项目已提交的 OpenSpec 配置准备规划根，并通过 OpenSpec CLI 建好 change。
- 使用返回的 `cwd`、`changeName`、`writeDirectory`。在该 `cwd` 运行 `openspec context --json`，以工具给出的草稿作为本次规划根。项目实现和测试来自原项目，提案工件写入会话草稿。
- 同一范围内修订已存在的提案时，沿用已有 change 及规划根。同一范围有多个独立候选 Task 时，逐个准备和发布。范围发生实质变化时，先重新发布范围卡。

## 按 schema 编写和核对工件

1. 在规划根运行 `openspec status --change "<changeName>" --json`，查看实际 schema、工件路径及依赖。以 `applyRequires`、其传递依赖和 schema 定义的规划工件确定本次需要哪些产物。
2. 按依赖顺序对适用工件运行 `openspec instructions "<artifact-id>" --change "<changeName>" --json`。读回返回的已完成依赖文件，遵循 `template`、`instruction`、项目 `context` 和 `rules`。
3. 把工件写入 `writeDirectory` 内与 `resolvedOutputPath` 对应的文件。通配路径选取实际 capability 目录，规格增量沿用项目的 capability 路径。适用条件以 schema 和 CLI 状态为准。
4. 写完一个工件后复核状态和实际文件内容。按项目的追踪工件格式写出有内容、可验证的 TODO，使已确认行为、规格和检查方式能互相对应。
5. 发布前运行 `openspec validate "<changeName>" --type change --strict --no-interactive`，并核对实际工件和 TODO。若准备或校验失败，先依据错误在授权的候选规划区修正，或告知用户真实阻塞。

## 发布评审

使用当前 `scopeId`、`changeName`、目标、验收条件和用户选定的材料引用调用 `propose_task`。发布后请用户打开提案审阅，下一步由其在该提案上点击「创建并执行」。
