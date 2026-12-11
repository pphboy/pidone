# Tasks

## 1. 发布截图

- [x] 1.1 使用仓库要求的 Node.js / pnpm 构建当前版本（`pnpm build`）；若缺少 Chromium，按验证指南准备。复用现有受控服务与夹具，在独立端口、临时仓库及独立数据目录中准备同一示例项目的需求、任务、执行记录和真实 Git 演进关系；验证展示页面为当前构建产物且不连接用户实际模型或运行数据。
- [x] 1.2 按 design 的命名、取景和展示目的拍摄 `docs/assets/screenshots/01-workbench.png` 至 `04-evolution.png` 四张真实界面截图；逐张打开检查画面可读性、示例内容一致性、真实界面状态及隐私，保留最终素材，关闭受控服务并清理本次临时材料，不提交截图脚本、测试输出或演示数据库。

## 2. 仓库入口文档

- [x] 2.1 重组 `README.md`，复用现有 Logo 并引用四张截图，突出项目定位、核心特性和评审到交付流程；按发行包优先、源码其次组织启动和首次使用，保留重要数据、模型及运行边界，链接详细指南，并注明截图为受控演示。核对实际 UI 文案、现行规格、包脚本、数据路径及原 README 内容去向，确认读者可按文档找到正确的启动和首个 Task 入口。
- [x] 2.2 验证 README 中的启动参数、包名、前置条件及目标项目准备例子：对照 `package.json`、`.node-version`、CLI 实现及 `scripts/package-native.mjs`，运行 CLI `serve --help`，在独立临时 Git 仓库检查所写 OpenSpec 初始化示例；核对 `scripts/package-readme.md`，仅修正不一致内容。链接 Releases 入口但不声明未核实资产已发布，不执行实际发行。
- [x] 2.3 精简并校准 `AGENTS.md` 的代码地图、开发命令、现行工程约束和文档入口；逐项比对原规则与适用规格、指南，确认 Harness 职责、资源与数据归属、安全约束、忽略规则、UI、国际化和验证证据要求均保留，相关路径及命令可用；不新增角色行为或开发流程。

## 3. 跨文档验收

- [x] 3.1 检查改动文档及受影响的入口链接、章节锚点、图片引用与 Markdown 显示，必要时修复直接相关文档链接；从公开用户与开发代理两个入口走查，核对原有独有信息均有去向，截图符合 design 且无敏感信息，现有详细文档与历史证据未被无依据删改。
- [x] 3.2 执行 `openspec validate prepare-release-docs --strict` 与 `git diff --check`，核查最终改动仅涉及约定的文档、素材和本 change 工件，仍为 `skip_specs: true` 且无 delta spec；记录实际构建、浏览器取景、命令和文档检查结果，如实注明未执行全量应用测试、真实模型验收及发布工作。

## 验证记录

- Node.js 24.2.0、pnpm 10.29.2、Git 2.52.0；`pnpm build` 成功。构建输出包含依赖 PURE 注释与产物 chunk 大小警告，本次不涉及构建调整。
- 复用 `tests/helpers.ts`、`tests/evolution-fixture.ts`、`tests/fakes.ts` 与 `tests/project-server.ts`，一次性隔离服务展示同一 `notebook` 项目的 7 个 Task。使用实际 Git 分支、提交及合并；Playwright Chromium 核对当前 `dist/web/index.html`、任务快照与演进接口，最终拍摄过程无页面异常或外部请求。所有取景均来自 1440 × 1000 视口，执行图直接取任务详情面板（520 × 1000），其余为全窗口。四张 PNG 已逐张目视检查及解码验证，无嵌入元数据；服务已关闭，临时仓库、数据与采集脚本已清理。受控记录仅为界面演示。
- `node dist/server/cli.js serve --help` 通过，确认默认端口 4310；使用随包 OpenSpec CLI 的 README 初始化示例，在含空格路径的临时 Git 仓库成功创建配置，并验证 `HEAD:openspec/config.yaml` 与 `main` 分支。根据 Main 从已提交树读取规划上下文的实际实现，同步明确仓库及随包说明的提交前提。
- 一次性 Markdown 渲染核对 51 处本地链接、图片及锚点（含当前主题指南的 4 处入链），表格、代码块、图片 alt 文本检查通过；四张 PNG 均可解码。Releases 入口按当前 Git origin 核对，不声明已发布资产或执行发布操作。
- `openspec validate prepare-release-docs --strict`、`git diff --check`、工件空白及变更范围检查通过；保留 `skip_specs: true`，无 delta spec，未修改产品源码、测试行为、Harness、主规格、依赖或 CI。
- 未执行全量 Vitest / Playwright 套件、真实模型验收、打包或 Release 发布；这些不属于本次文档与截图整理的验收要求。
