# Tasks

## 1. 承接主题说明与历史记录

- [x] 1.1 新增 docs/usage.md，按 design 的章节迁移表承接设置、Skills、任务、回收站、Chat 与附件、任务演进、执行展示和提醒；合并重复通知说明，移除当前操作说明中的 T2、B1 方案代号。对照原 README 与相关现行规格、源码确认支持范围、保存与生效边界、暂停和删除语义均被保留，并核对文中的源码路径及已存在目标链接。
- [x] 1.2 新增 docs/validation.md，集中现有常规检查、浏览器检查、Harness 与资源验收、真实模型和日志验收入口；说明 Chromium、前端构建、本机 ccProfile 和各脚本实际要求的独立项目及数据环境，将性能数据与首条真实交付记录单列历史区域。对照 package.json、playwright.config.ts、相关 scripts 与原 README 核对命令及环境参数，保留原测量条件、Task、版本、结果和证据引用；标明本机证据及未注明的历史信息，不读取凭据或重新声称历史验收已通过。
- [x] 1.3 在 docs/harness.md 合并从 README 迁入但尚未覆盖的必要机制说明，将重复的具体测试方法改为 validation 的对应链接；核对 Harness 配置、资源加载和旧配置迁移信息完整，仓库级与角色级 AGENTS 的路径和作用有清楚区别，现有代码示例未被改写为新的行为。
- [x] 1.4 为 docs/model-settings-validation.md 补充历史版本适用说明，并链接当前 usage 与 validation；检查原测试结果、范围、日期、版本和证据引用保留，旧“刷新默认关闭”等结论不会被读作当前通知行为，新增链接指向实际章节。

## 2. 整理根级阅读与开发入口

- [x] 2.1 新增仓库级 AGENTS.md，覆盖项目定位、src/server、src/web、src/shared、src/harness、tests、scripts 的代码地图、常用工程命令、按改动选择验证及文档更新位置，链接主题指南和相关规格。逐项核对路径和命令存在，工程约束来自现有实现或规格；确认未复制产品角色的授权与委派流程，未新增逐步骤审批、固定全套测试或强制并行代理规则。
- [x] 2.2 重组 README.md，保留简介、前置要求、安装构建启动示例、首次模型配置与任务基本路径、数据范围、主要限制和按任务组织的文档入口；示例明确独立的 --project 与 --data-dir 及访问地址。核对 .node-version、package.json、src/server/cli.ts、src/server/config.ts 与 `pnpm exec tsx src/server/cli.ts serve --help`，确认项目要求、参数、默认值和数据位置准确，详细内容均可从入口找到。

## 3. 跨文档验收

- [x] 3.1 按 design 的完整迁移表逐章比对修改前 README 与最终文档，确认独有操作限制、Harness 机制和历史证据均有去向，已确认重复内容合并，无法确认失效的内容未被无依据删除；检查本次修改文档的全部相对链接及锚点有效，并分别从 README 的使用入口和 AGENTS 的开发入口检查阅读路径，无需新增台账或检查工具。
- [x] 3.2 执行 `openspec validate reorganize-project-docs --strict` 与文档差异检查，确认 skip_specs 声明仍有效且不存在 delta spec，改动仅涉及约定六份文档及本 change 工件，src、scripts、tests、依赖、配置、角色级指令和运行数据未改；记录实际完成的内容、命令、链接和范围检查，并如实说明未运行的应用测试或真实模型验收。

## 验证记录

- 已按 design 的迁移表逐章核对原 README 的 13 个二级章节；操作限制、角色机制和历史证据均有去向。Harness JSON / TypeScript 示例及模型历史验收正文保持原样。
- `pnpm exec tsx src/server/cli.ts serve --help` 通过，参数及默认值与 README 一致；开发、测试脚本及环境参数已对照现有配置与源码核对。
- 一次性只读检查确认六份文档的 74 处相对链接与锚点有效，Markdown 代码围栏和空白检查通过；未新增检查脚本或工具依赖。
- `openspec validate reorganize-project-docs --strict` 与 `git diff --check` 通过；skip_specs 声明有效，无 delta spec。
- 范围检查仅有约定六份文档及本 change 工件，未改源码、脚本、测试、依赖、项目配置、角色级指令或运行数据。
- 本次为纯文档整理，未运行 typecheck、Vitest、构建、Playwright 或真实模型验收；历史通过记录仅保留原版本含义。
