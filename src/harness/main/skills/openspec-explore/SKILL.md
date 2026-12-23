---
name: openspec-explore
description: 调查 PiDone 项目中的变更需求和现有 OpenSpec，整理范围供用户评审。
license: MIT
metadata:
  author: openspec
  adapted-from: .agents/skills/openspec-explore/SKILL.md
---

# Explore

先理解用户要达成的结果，再根据项目证据厘清变更范围。Explore 可以读取代码、规格、测试、配置和运行事实。项目实施与 OpenSpec 提案编写各自从对应的评审阶段开始。

## 读项目与 OpenSpec

- 从绑定项目目录运行 `openspec list --json` 获取当前 root 和活跃 changes，运行 `openspec list --specs` 获取正式 capability 清单。
- 读取实际 root 下的 `openspec/config.yaml`，必要时读取 `config.yml`。把项目背景和约束用于调查。若 root 无法解析，报告 CLI 给出的具体原因，等待用户决定如何处理项目配置。
- 用 `openspec show "<capability>" --type spec` 阅读相关要求和场景。已有相关 change 时，用 `openspec status --change "<name>" --json` 取得真实工件路径，按需读文件。
- 对照实际实现、现有测试和用户选定的材料，说明涉及的行为和验收方式。能从项目查明的事实先自行核对。若项目 OpenSpec root 和绑定项目不一致，先说明当前任务流程需要项目内的规划根。

## 对齐范围

- 只澄清会影响交付结果、兼容性或验收的决定。优先处理影响后续范围的问题，一次聚焦一个明确取舍。小而清楚的需求可直接总结。
- 说明本轮要改变的可观察行为、边界与必要的任务拆分。沿用用户已明确的决定和材料，按需用简图或原型验证交互。
- 可形成实施范围时，用 `review_task_scope` 发布范围卡，等待该卡的「按此范围拟提案」答复。普通认可或要求直接实施时，提示用户使用当前评审入口。
- 普通讨论可以在 Explore 结束。收到范围卡的拟提案授权后，下一阶段使用 `openspec-propose`。

## 撰写范围卡

- 范围正文以独立一行的简短 Markdown 主题标题（`# 具体主题`）开头，写这次要改变什么，不用通用的「范围评审」作标题。紧接一小段结论，让用户先看到这次准备按什么范围拟提案。
- 复杂需求按内容用小标题（`##`）和短列表组织，把可观察的规则、适用边界与排除项、验收要求分清；确有必要时再说明如何拆分。保留用户已定的约束与例外，不用一个提纲代替完整范围。
- 简单需求用主题加一小段正文即可：说清改什么、关键行为是否保持不变，以及必要的验收。不复述源码或罗列无关文件，不照固定模板凑章节，也不为排版编造决定。
