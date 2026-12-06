# Proposal

## Why

现在用户确认的是交付目标，首次 OpenSpec 计划由 TaskLead 在创建后编写。用户在授权开工前需要先确认本轮范围，再直接审阅实施团队将使用的任务清单、规格和已选原型。

## What Changes

- Main Chat 接收变更需求后做 Explore，给出本轮范围。用户点「按此范围拟提案」后，Main 为新 Task 编写当前 schema 所需的实际 OpenSpec 工件。
- 用提案卡和同会话弹窗承载第二次 Review。左侧仅列本次 change 的工件，右侧默认预览任务追踪文件（默认 schema 为 `tasks.md`）。明确引用的原型从同一目录区域打开，并标明版本。
- **BREAKING** 新 Task 以当前有效提案上的「创建任务」作为执行授权。旧版目标确认和聊天中的执行短语不能直接创建未通过两次 Review 的新 Task。已有 Task 的目标更新沿用对应确认路径。
- 创建时将所审版本的 change 和选定材料交接到正式工作区。任务创建即授权自动推进，TaskLead 核对已经就绪的计划并组织实施。创建后显示的 TODO 来自所交接的 OpenSpec 文件。

## Capabilities

### New Capabilities

### Modified Capabilities

- `agent-harness`：Main 负责首次 Explore 与 change 编写，TaskLead 核对并执行交接计划。
- `task-runtime`：校验两次确认的归属、版本和顺序，在创建前验证工件和材料。
- `openspec-delivery`：按确认版本交接实际 change，延续工作区、TODO 和交付证据约束。
- `task-workbench`：Main Chat 的范围卡、提案目录预览和创建入口，创建后的实际 TODO 与开工状态。

## Impact

涉及 Main 和 TaskLead Harness、Runtime 创建流程、OpenSpec 工件读写、会话存储与 Web Chat。复用已有问题卡、确认路径、原型查看器及独立 Task Worktree。使用指南、Harness 维护指南和验证指南随行为更新。
