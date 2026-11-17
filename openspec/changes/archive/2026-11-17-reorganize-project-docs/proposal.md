# Proposal

## Why

当前 README 约 35 KB，将上手步骤、产品操作、Harness 机制、验证方法与历史验收结果混在一起，重复说明和不同时期的结论增加了查找与维护成本。仓库尚无根级 AGENTS.md，需要为开发代理提供与产品角色指令区分清楚的项目开发入口。

## What Changes

- 重组 README.md，保留项目简介、前置要求、安装启动、首次模型配置与任务基本路径、数据范围、主要限制和文档导航；明确 `--project` 与 `--data-dir` 独立解析。
- 新增仓库级 AGENTS.md，说明代码入口、已有开发命令、按改动选择验证的方法、现有工程边界和文档维护位置；不复制 Main、TaskLead、Worker 的角色工作流程。
- 新增 docs/usage.md，承接当前设置、Skills、任务、回收站、Chat 附件、任务演进、执行展示与提醒等操作说明，合并重复内容，保留影响用户判断的限制。
- 新增 docs/validation.md，集中说明已有检查及验收入口、环境前提和证据边界，并将 README 中的性能数据与真实交付记录放入有明确时效的历史区域。
- 复用 docs/harness.md 作为 Harness 机制与维护指南；保留 docs/model-settings-validation.md 的历史记录并补充时效说明和当前指南链接。迁移前确认内容去向，仅删除已确认重复或失效的说明。

## Capabilities

### New Capabilities

无。本次为纯文档整理，在本 change 的 .openspec.yaml 声明 `skip_specs: true`，不新增产品能力规格。

### Modified Capabilities

无。既有角色指令加载、任务执行、设置、数据保存及交付要求保持原义，相关规格仅作为核对依据。

## Impact

- 文档范围：README.md、新增 AGENTS.md、docs/usage.md、docs/validation.md，以及上述两份现有主题文档的必要链接与说明调整。
- 规划范围：仅本 change 的元数据、proposal、design 与 tasks，不改写主规格或其他 change。
- 不修改 src/、scripts/、tests/、依赖、锁文件、构建配置、OpenSpec schema、运行数据或角色级 AGENTS.md，不增加自动化文档系统。
- 验收聚焦内容迁移完整性、命令与路径准确性、相对链接和锚点、当前说明与历史结论的区分，以及仓库级指引不覆盖既有角色职责。此次整理不重新声明历史测试已通过。
