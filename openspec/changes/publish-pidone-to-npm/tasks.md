# Tasks

## 1. 生成 npm 成品

- [x] 1.1 添加 `pnpm package:npm`，复用应用构建，在临时目录生成公开的 `@pphboy/pidone` 清单、Node 可执行入口、发布 README 及运行资源。以 `npm pack --dry-run --json` 和实际归档检查包名、版本、平台、入口、Server、Web、Harness 及文件边界，并在验证指南记录生成命令和归档位置。
- [x] 1.2 在发布清单和随包的 `npm-shrinkwrap.json` 固定 SDK 家族及关键运行依赖。用 npm 从候选 tarball 安装到空缓存，验证实际 SDK 组件与源码锁定版本一致，核对 OpenSpec、Playwright、SQLite 版本，且 SQLite 原生绑定可打开内存数据库。

## 2. 适配 npm 工程工具与快速开始

- [x] 2.1 以实际解析到的 OpenSpec 包为依据定位启动器，覆盖应用自身及 npm 提升后的依赖目录。复用 Git / OpenSpec 现有夹具，定向验证宿主 Git、冲突 PATH、Server 与 Agent 的 OpenSpec 版本、入口缺失及恢复。运行适用的 Git CLI、Agent、工程和 Harness 现有用例。
- [x] 2.2 在 README 和验证指南补充 `npx @pphboy/pidone`、Node 24 和宿主 Git 要求、默认地址、项目及模型准备、与发行版本匹配的 Chromium 安装方式，并保留源码与平台归档入口。对照实际 CLI、包版本和现有文档核对示例、路径和链接。

## 3. 验收最终 tarball

- [ ] 3.1 以同一个 `.tgz` 和 SHA-256 在 Linux x64、Windows x64 的空 npm 缓存、临时用户数据目录和独立 Git 仓库执行 npm 入口验收。确认帮助、默认端口、`serve --port`、缺少或过旧 Git 时的诊断、服务关闭、实际页面及静态资源、SQLite 项目登记及换安装缓存后读取同一测试数据。检查默认 Harness 随包可加载，通过受控 SDK 测试确认宿主 Git、Server 和 Agent 的 OpenSpec 一致性，并记录两平台结果及实际依赖树。
- [x] 3.2 运行 `pnpm typecheck`、现有平台归档的构建和启动验收、`openspec validate publish-pidone-to-npm --strict` 及差异检查。保留最终归档清单、校验值和命令结果，注明任何未验证的平台或行为，并区分受控 SDK 证据与真实模型验收。

## 验证记录

- Linux x64 使用 Node.js 24.2.0、npm 11.21.2、pnpm 10.29.2 和 Git 2.52.0。`pnpm package:npm` 及 `npm pack --dry-run --json` 通过。最终 `.tgz` 含清单、README、`npm-shrinkwrap.json`、Server、Web 静态资源及三个默认 Harness。`tar -tzf` 确认 19 个文件，SHA-256 为 `ee840c1ae9b2942ace5eb21ed0cbf740ac32b9735b20d614c95ab86d0d565b66`。
- `node scripts/verify-package.mjs release/pphboy-pidone-0.1.0.tgz --npm` 在 Linux x64 通过。两个空缓存分别通过 npm 入口启动，核对实际 Web 资源、帮助、指定端口、停止后再启动、SQLite 项目登记持久化及缺失或过旧 Git 的诊断。运行时依赖包括 Pi SDK `1.0.2`、Pi telemetry `1.5.0`、OpenSpec `2.0.0`、SQLite `12.11.1` 和 Playwright `1.65.0`。使用受控模型调用真实 SDK 工具验证宿主 Git、OpenSpec 版本及缺失后恢复。
- `pnpm exec vitest run tests/git-cli.test.ts tests/git-agent.test.ts tests/git-execution.test.ts tests/engineering.test.ts tests/harness.test.ts tests/agents.test.ts` 共 6 文件、120 项通过。`pnpm typecheck`、`pnpm package`、Linux 原生归档的 `node scripts/verify-package.mjs <解压目录>/pidone --in-place`、`openspec validate publish-pidone-to-npm --strict` 及 `git diff --check` 通过。CLI 与浏览器安装参数和新增本地文档链接亦已检查。
- Windows x64 的 npm 与原生归档仍待同一 GitHub Actions 运行验收。此轮证据来自受控 SDK，正式真实模型验收及公开发布属于后续操作。

## Workflow follow-up

- 维护者确认 `@pphboy` 的公开发布权限、可用版本和授权条款。授权文件或发布元数据改变后，使用最终 `.tgz` 复跑双平台验收。
- 经明确授权，使用 `npm publish <已验收的.tgz> --access public --registry https://registry.npmjs.org` 发布。比对 Registry 中的版本及 tarball 完整性，从新 npm 缓存用 `npx @pphboy/pidone@<版本>` 和公开默认入口验证启动。
