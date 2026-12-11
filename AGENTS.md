# PiDone 开发指引

本文件面向在 PiDone 仓库中工作的开发代理。PiDone 是本机 Task 开发工作台，运行时由 Main / Task 两个固定 Layer 与同一 Pi SDK 执行底座组成。行为要求见 [正式规格](openspec/specs/)，实施时结合当前 OpenSpec change 的任务与相关规格核对语义。

产品内各角色的方法在 [src/harness/](src/harness/) 维护。应用保存的角色补充文件位于 `<dataDir>/agent-resources/instructions/<role>/AGENTS.md`，与这份仓库通用指引分别维护；加载关系见 [Harness 维护指南](docs/harness.md#项目-skill-资源)。

## 代码入口

| 路径 | 职责 |
| --- | --- |
| [src/server/](src/server/) | `cli.ts` 启动与参数；`app.ts`、`routes.ts` 提供 HTTP / SSE；`runtime.ts` 协调任务与执行；`agents.ts` 接入 SDK；模型、资源、存储与工程操作各有对应模块 |
| [src/web/](src/web/) | React 工作台、components、样式、客户端状态与 API 调用 |
| [src/shared/](src/shared/) | 前后端共用契约、校验 schema 与数据类型 |
| [src/harness/](src/harness/) | Main、TaskLead、Worker 三个包的 `instructions.md`、extension 与资源声明 |
| [tests/](tests/) | `*.test.ts` 为 Vitest 用例；`browser/` 为 Playwright；`e2e-server.ts` 为受控浏览器测试服务 |
| [scripts/](scripts/) | 验证项目准备、已有本机接入、专项验收及构建时 Harness 资源复制 |

## 开发与验证

使用 `.node-version` 指定的 Node.js 24、package.json 指定的 pnpm 10，以及 PATH 中已安装的 Git 2.43.0 或更新版本（Windows 使用 Git for Windows）。安装与常用检查：

```sh
pnpm install
pnpm typecheck
pnpm test
pnpm build
```

`pnpm dev` 通过 tsx 运行服务端源码，`pnpm start` 运行构建产物；两者的页面均来自 `dist/web/`。单服务启动方式和自动分配的项目数据目录见 [README](README.md#启动)。

按改动选择相关已有检查，并报告实际运行的命令和结果。局部测试用 `pnpm exec vitest run <测试文件>`；前端改动先构建，再运行适用的 Playwright 用例。浏览器检查的 Chromium 前提、端口和命令见 [验证指南](docs/validation.md#浏览器检查)。纯文档改动核对内容、命令、路径和链接。

受控 SDK 测试验证接线与生命周期，角色方法的真实行为使用适用的真实模型验收；两类证据分别说明。验证项目与数据按已有脚本的隔离前提准备，已有上游接入的配置和方法见 [真实模型验收](docs/validation.md#真实模型验收)。

## 工程边界

- 新增或调整工作台 UI 时使用 [ai-workspace-ui](.agents/skills/ai-workspace-ui/SKILL.md)。工作台共用主题令牌和控件入口见 [PiDone React 适配](.agents/skills/ai-workspace-ui/references/react.md)。

- 默认角色职责、协作和沟通方法由各自 Harness package 维护；Runtime 上下文提供事实，参数、状态、目标版本和交付证据由代码校验。维护行为时避免在 Runtime 再并行维护另一份角色 Prompt。依据见 [agent-harness](openspec/specs/agent-harness/spec.md)。
- 保留各角色的完整原生工具能力。可用 Skills 来自当前项目中该角色明确选择的全局资源，发现范围不等同于对文件工具的安全隔离。依据见 [项目资源与加载](docs/harness.md#项目-skill-资源)。
- 模型请求、已保存 Key 和工程命令留在本地 Server；前端表单只临时承接用户输入的 Key，不读取已保存明文、不持久化到浏览器。保留现有 Host / Origin、输入与归属校验。依据见 [task-workbench](openspec/specs/task-workbench/spec.md)。
- 全局模型库和 Skills 库属于系统用户，项目任务、会话、Skill 选择和角色补充属于各自项目的受管数据目录，浏览器偏好有自己的保存范围；具体位置见 [数据与配置](docs/usage.md#数据与配置)。保留 `.gitignore` 中运行数据、SQLite、凭据与测试输出的忽略范围。

## 界面翻译

产品固定文案统一通过 `src/web/i18n/` 的 `defineMessages` 与 `useI18n` 提供；新增或修改文案须同时提供简体中文和英文资源，并运行 `pnpm exec vitest run tests/i18n.test.ts` 检查资源键一致性。用户和 Agent 内容、附件、原始日志及第三方诊断保持原文。

## 文档维护

- [README](README.md) 维护上手步骤、数据与限制摘要、阅读入口。
- [使用指南](docs/usage.md) 维护当前产品操作与用户可观察边界。
- [Harness 维护指南](docs/harness.md) 维护配置、加载、生效和迁移机制。
- [验证指南](docs/validation.md) 维护现有检查方法、环境前提和证据边界；历史结果集中在其历史区域及 [模型验收记录](docs/model-settings-validation.md)。

修改行为时同步对应主题说明，入口只保留必要摘要与链接。历史结果保留原版本、条件和证据引用，当前结论依据现行实现与规格；迁移说明时先确认独有内容的去向，再合并重复段落。
