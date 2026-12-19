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

- 根据已确认范围，用用户语言概括动作与结果作为简短任务标题；不要用原型版本或会话名代替工作内容。提炼对应的简短英文 `actionSlug`，如“修复会话栏切换后焦点丢失”对应 `fix-chat-sidebar-focus`。它须以小写英文动词开头，其余词段由小写字母或数字组成，至少两段，单连字符分隔。总长最多 32 个 ASCII 字符（含连字符），只保留能区分任务的动作和对象，不必写满上限。
- 以范围卡的 `question.id` 为 `scopeId`，连同必填 `actionSlug` 调用 `prepare_task_plan`。服务端校验短语并追加 6 位小写十六进制随机尾码，从项目已提交的 OpenSpec 配置准备规划根，通过 OpenSpec CLI 建好 change；使用返回的完整名称，不自行改写。
- 使用返回的 `cwd`、`changeName`、`writeDirectory`。在该 `cwd` 运行 `openspec context --json`，以工具给出的草稿作为本次规划根。项目实现和测试来自原项目，提案工件写入会话草稿。
- 同一范围内修订已存在的提案时，沿用已有 change 及规划根。同一范围有多个独立候选 Task 时，逐个准备和发布。范围发生实质变化时，先重新发布范围卡。

## 按 schema 编写和核对工件

1. 在规划根运行 `openspec status --change "<changeName>" --json`，查看实际 schema、工件路径及依赖。以 `applyRequires`、其传递依赖和 schema 定义的规划工件确定本次需要哪些产物。
2. 按依赖顺序对适用工件运行 `openspec instructions "<artifact-id>" --change "<changeName>" --json`。读回返回的已完成依赖文件，遵循 `template`、`instruction`、项目 `context` 和 `rules`。
3. 把工件写入 `writeDirectory` 内与 `resolvedOutputPath` 对应的文件。通配路径选取实际 capability 目录，规格增量沿用项目的 capability 路径。适用条件以 schema 和 CLI 状态为准。
4. 写完一个工件后复核状态和实际文件内容。按项目的追踪工件格式写出有内容、可验证的 TODO，使已确认行为、规格和检查方式能互相对应。
   - 追踪清单必须非空，只列整合前可核实的工作，如实现、定向测试、验收脚本准备。
   - 整合后复验、正式预览和浏览器验收写入提案的验收条件与交付说明，保留操作、预期结果和验证时点，不作为整合前必须勾选的 TODO。
5. 发布前运行 `openspec validate "<changeName>" --type change --strict --no-interactive`，并核对实际工件和 TODO。若准备或校验失败，先依据错误在授权的候选规划区修正，或告知用户真实阻塞。

## 发布评审

使用当前 `scopeId`、`changeName`、目标、验收条件和用户选定的材料引用调用 `propose_task`。发布后请用户打开提案审阅，下一步由其在该提案上点击「创建并执行」。
