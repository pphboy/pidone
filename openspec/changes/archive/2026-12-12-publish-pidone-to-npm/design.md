# Design

## Context

现有 `pnpm build` 生成 `dist/server`、`dist/web` 和 `dist/harness`。`scripts/package-native.mjs` 按平台安装并携带生产依赖，以 ZIP 或 tar.gz 交付。`package.json` 当前为私有的 `pidone@0.1.0`，构建后的 CLI 没有 npm 所需的可执行入口。`src/server/openspec-runtime.ts` 已通过 Node 解析 OpenSpec 的脚本，但命令启动器目录仍固定在应用自己的 `node_modules/.bin`。

仓库通过 `pnpm-lock.yaml` 和 `pnpm.overrides` 对齐 Pi SDK 的相关包。SDK 自身存在 `^1.0.2` 的传递依赖，npm 按这些范围重新解析时可能装入较新的版本。项目锁定的 `better-sqlite3@12.11.1` 提供 Linux x64、Windows x64 的 Node 24 预编译绑定，首次安装仍需在两平台验证。

## Goals / Non-Goals

**Goals**

- 复用当前工作台构建和服务入口，生成可独立检查的 npm tarball。
- 通过 npm 实际安装后的依赖布局验证 OpenSpec、Pi SDK、SQLite 和工作台资源。

**Non-Goals**

- 更换源码开发包管理器、重做平台归档、增加支持平台、增加自动发布工作流。
- 引入应用安装器、后台更新服务、数据迁移或额外的 CLI 子命令。

## Decisions

### 1. 在独立目录生成发布清单

从同一次 `pnpm build` 复用 `dist/server`、`dist/web` 和 `dist/harness`，在临时 staging 目录生成 `@pphboy/pidone` 的发布清单。版本读取源码 `package.json`，首发基线为 `0.1.0`。声明 ESM、Node `24.x`、Linux 与 Windows 的 x64 支持范围、公共访问以及仓库地址。让 `bin.pidone` 指向带 Node shebang 的构建入口，并复用其默认 `serve` 和 `--port` 行为。

产物使用允许列表，包含应用构建、npm 所需元数据及面向用户的 README。通过 `npm pack --dry-run --json` 和最终归档清单确认应用文件齐全，排除运行数据、凭据、源码开发文件和测试材料。根目录继续承担 pnpm 开发和平台归档构建。独立清单让 npm 发布所需的字段与现有开发清单各自服务于其消费者。

### 2. 由 npm 安装依赖并验证版本

声明运行依赖，由 npm 在目标机器安装 SQLite 原生绑定。OpenSpec、Playwright、SQLite 和 Pi SDK 家族从 pnpm 锁文件读取确切版本。以发布清单作为 npm 解析的根，生成可随包发布的 `npm-shrinkwrap.json`。本地 tarball 的 `npm exec` 实测会重新解析 SDK 传递版本，因此发布清单同时直接固定 Pi SDK 家族。验收实际安装的依赖树，确认各 SDK 组件从自己的入口解析到所需版本。

单个 tarball 可在两平台复用，SQLite 绑定由其依赖的安装流程选取。平台归档仍适用于希望直接解压已有运行依赖的用户。Playwright 的 Chromium 由用户按文档安装与发行版本匹配的版本，下载时机与工作台启动分开。

### 3. 从已解析的依赖定位 OpenSpec 入口

复用 `bundledOpenSpecEntry()` 的 Node 模块解析，以解析到的依赖为依据寻找对应的命令启动器，覆盖应用自身及 npm 提升后的 `node_modules/.bin` 布局。Bash 和 PowerShell 继续用服务端的 `process.execPath` 执行同一已解析入口，保留缺失诊断和工具路径优先规则。以 PATH 中存在其他 `openspec` 或 `node` 的夹具验证，避免按启动目录或全局 PATH 猜测 OpenSpec 版本。

服务的 `127.0.0.1` 监听、项目登记及 `~/.pidone` 数据归属复用当前 CLI 及配置。Windows 验收发现服务数据根和项目数据目录使用了不同的路径解析实现，因此启动时改用与项目校验一致的原生 `realpath`，保留受管路径和链接检查。npm 缓存目录只存放安装内容，升级或清理缓存后仍通过既有用户级目录打开项目。

### 4. 验收后由维护者发布同一文件

打包一次，记录 `.tgz` 的 SHA-256。复用现有 Linux x64 和 Windows x64 验证环境，两平台从相同的归档以新 npm 缓存运行 `npm exec --yes --package <绝对路径.tgz> -- pidone`。验证帮助、默认启动、端口参数、实际页面和资源、独立 Git 项目登记以及受控 SDK 对宿主 Git 和 OpenSpec 的调用。沿用 `scripts/package-test-agent.mjs` 的受控验证和现有原生归档验收，npm 验收以安装后布局为准。

发布者确认 `@pphboy` scope 权限、版本占用和项目授权条款后，可发布经验证的 `.tgz`。如授权文件或元数据改变候选成品，重新核对最终归档并验收该文件。发布后用公开 Registry 和版本限定的 `npx` 命令确认结果。

## Risks / Trade-offs

- **npm 解析到较新的 SDK 组件。** 锁定生成时的解析并在实际安装目录核对每个相关组件的版本。
- **SQLite 安装回退到本机编译。** 记录两平台首次安装使用的 Node、npm、架构和绑定加载结果。预编译绑定下载受环境限制时，发布验收须如实记录阻塞。
- **依赖提升导致定位到其他 OpenSpec。** 包级验证同时覆盖 Server、Agent 及冲突 PATH 情况，现有源码与平台归档测试覆盖原布局。

## Migration Plan

先构建和验收 tarball，再更新快速开始和维护验证步骤。发布者提交已验收版本后从空缓存验证公开入口。发行包继续使用现有 `~/.pidone`，用户可通过现有平台归档或已知可用版本启动同一工作台。
