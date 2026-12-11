# Proposal

## Why

PiDone 即将发布 Release，当前 README 偏重安装与内部使用说明，缺少能让首次访问者理解产品定位、核心工作方式和实际界面的内容。此次整理在保留现有使用、开发与维护文档分工的基础上，使公开项目首页更易理解和上手，同时校准仓库级开发指引。

## What Changes

- 重组中文 README，突出本地 AI 任务开发工作台的定位、Main / TaskLead / Worker 协作、需求评审到验证交付的流程；发行包快速开始优先，源码运行其次，保留必要的运行与数据边界和详细文档入口。
- 复用现有 Logo，以当前构建的产品界面制作四张统一示例项目的发布截图：工作台、方案评审、任务执行、任务演进；存入 `docs/assets/screenshots/` 并在 README 中引用。
- 精简与校准仓库级 `AGENTS.md` 的模块地图、开发检查、工程约束和文档维护入口，不改变产品角色指令及既有约束。
- 核对 `scripts/package-readme.md` 与仓库首页的发行包启动和项目准备前提，仅在存在不一致时修正；保留其他主题文档及历史记录，必要时修复受重排影响的链接。

## Capabilities

### New Capabilities

无。本次为文档及展示素材整理，声明 `skip_specs: true`。

### Modified Capabilities

无。现有项目管理、任务执行、Harness、OpenSpec 及 Git 交付契约保持不变；正式规格仅作为内容准确性的核对依据。

## Impact

- 主要影响 `README.md`、`AGENTS.md`、`docs/assets/` 下的发布截图；按需要调整 `scripts/package-readme.md` 与直接受影响的文档链接。
- 不修改产品源码、测试行为、角色 Harness、主规格、依赖、构建或 CI 流程；不新增常驻演示系统、截图流水线、双语 README、网站或视频。
- 不执行打包发布、创建 Release / Tag、推送仓库、决定项目许可证或修改版本。发布资产与授权方式由独立发布工作确认。
- 验收以现行实现、实际截图、启动与项目准备说明、有效链接、既有工程规则保留和无敏感信息泄露为准；受控演示截图不作为真实模型交付的证据。
