# Proposal

## Why

PiDone 目前通过平台归档或源码提供。发布 `@pphboy/pidone` 可让装好 Node.js 和 Git 的用户从任意目录用 `npx @pphboy/pidone` 启动同一个本地工作台，省去下载解压和本地构建。

## What Changes

- 提供公开的 npm CLI 发行包 `@pphboy/pidone`，首发目标版本为 `0.1.0`。在 Node.js 24、Git 2.43.0+ 的 Linux x64 和 Windows x64 上运行 `npx @pphboy/pidone`，再访问 `http://127.0.0.1:4310`。
- 将已构建的 Server、Web 静态资源和默认 Harness 随 npm 包分发。适配 npm 依赖目录结构，确保 Server 与 Agent 仍使用同一锁定版本的 OpenSpec CLI，并验收 SQLite 和 Pi SDK 的运行时依赖。
- 用同一份候选 `.tgz` 在两平台以空 npm 缓存安装和运行，验证工作台入口、项目登记、默认 Harness、宿主 Git 和 OpenSpec，保留可复核的发布证据。
- 更新 README 快速开始和验证指南，说明 npm 启动、目标 Git 项目准备、模型配置及成果浏览器检查所需的 Chromium。源码和平台归档继续提供原有启动入口。

## Capabilities

### New Capabilities

- `npm-distribution`：通过 npm 分发和启动完整的本地 PiDone 工作台，包括包内容、运行先决条件和工程工具归属。

### Modified Capabilities

## Impact

- 涉及 npm 打包清单、现有构建产物、CLI 入口、OpenSpec 启动器定位、发行包验收和用户文档。沿用 `git-execution`、`openspec-delivery` 和 `agent-harness` 的既有运行契约。
- 首次公开发布使用经两平台验收的成品。npm scope 的发布权限和项目的授权条款由发布者确认，发布操作作为独立的后续步骤。
