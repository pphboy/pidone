# Proposal

## Why

propose 完成时系统确实发了一条 `attention` 消息，但聊天里它的正文被提案卡替换成空，只剩一句「OpenSpec 提案」和「查看提案」按钮。用户读完 spec 之类的预期落空：聊天流里读不到一句"这一步要你确认创建任务"的话，只能靠弹窗底栏，或者靠 Main 自由发挥（真实会话 `S-67162a508085` 里 Main 写成「点击『创建任务』」，而弹窗按钮实际叫「创建并执行」）。

结果是一次 propose 之后，用户看不到产品自己对"待确认"的说明，也容易漏掉这一步。

## What Changes

- 待确认的提案消息在聊天里显示可读正文，按界面语言说明"预览提案后确认创建任务，确认即自动安排执行"。
- 该正文只在会话仍在等待这份提案确认时显示；已确认、被替换或历史提案不显示要求再次确认的文案，卡片仍按「仅供回看」呈现。
- 升级前保存的提案消息也按当前待确认状态显示同一正文，不依赖当时保存的记录文案，也不需要数据迁移。
- Main Harness 的交接措辞与实际按钮「创建并执行」对齐，不再指向不存在的「创建任务」按钮。
- 不新增消息条数、消息类型、系统消息、常驻提示条或浮层；提案记录的存储文案保持原样。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `task-workbench`: 新增"等待确认的提案消息说明下一步"的要求，并明确已处理与历史提案不显示催确认文案。

## Impact

- 前端：`src/web/components/chat.tsx`（公告正文的渲染分支）、`src/web/i18n/chat.messages.ts`（新增中英正文）。
- Harness 文本：`src/harness/main/instructions.md`、`src/harness/main/skills/openspec-propose/SKILL.md`。
- 文档：`docs/usage.md`。
- 测试：`tests/browser/z-chat.spec.ts` 提案流用例、`tests/i18n.test.ts`。
- 不变：消息类型仍为 `attention`，`pendingProposal` 状态机、确认接口、提案快照与原型校验、消息面板的 kind 与摘要均不改；服务端存储文案不改。
