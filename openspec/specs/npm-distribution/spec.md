# npm-distribution Specification

## Purpose

通过公开 npm 包交付可直接启动的本地 PiDone 工作台，让用户使用宿主 Node.js 和 Git 管理项目，并从已安装的同一版本加载 Web 界面、角色资源与工程工具。

## Requirements

### Requirement: PiDone starts through npx

公开包 `@pphboy/pidone` SHALL 提供 `pidone` CLI。在 Linux x64 和 Windows x64 上具备 Node.js 24、npm 及 PATH 中的 Git 2.43.0 或更新版本时，用户 SHALL 能通过 `npx @pphboy/pidone` 启动本机服务。npm 入口 SHALL 沿用现有 `serve`、`--port`、帮助和停止行为，默认监听 `127.0.0.1:4310`。PiDone MUST 在服务启动前按既有规则校验宿主 Git。

#### Scenario: Start from a directory without PiDone source files
- **WHEN** 用户在普通目录用 `npx` 首次运行 npm 发行包，且本机满足运行前提
- **THEN** npm 安装完成后 CLI 启动工作台，浏览器可打开默认本机地址，项目由用户在工作台登记
- **AND** 用户无需克隆 PiDone、运行本地构建或安装 pnpm

#### Scenario: Inspect help and choose an alternate port
- **WHEN** 用户通过 npm 入口请求帮助，或以 `serve --port` 指定有效端口
- **THEN** 帮助命令可在未登记项目时使用，启动命令在指定的本机端口提供服务

#### Scenario: System Git does not meet the prerequisite
- **WHEN** 用户通过 npm 入口启动服务时没有可用的 Git，或 Git 版本低于最低要求
- **THEN** CLI 按既有规则说明原因并以非零状态退出，服务未监听端口

### Requirement: The npm package provides the complete workbench

npm 发行包 MUST 提供已构建的 Server、实际 Web 静态资源、默认 Main、TaskLead、Worker Harness 和运行依赖。工作台 SHALL 使用现有本机 Host / Origin 校验、项目登记、SQLite 和用户级数据位置。npm 安装目录或启动目录改变时，用户的项目与数据位置 SHALL 继续按现有规则解析。

#### Scenario: Open the workbench and register a separate project
- **WHEN** 从 npm 缓存启动已安装的 PiDone，用户在工作台登记一个独立的 Git 项目
- **THEN** 页面及其资源可加载，项目登记会保存到既有受管数据目录，默认 Harness 可从发行包加载

### Requirement: npm-installed Server and Agents use the packaged OpenSpec version

npm 版 Server 发起的工程操作以及 Agent 在 PiDone 命令环境中运行的 `openspec` MUST 使用当前 PiDone 发行包选定的同一锁定版本。共享运行时 SHALL 沿用宿主 Git 及项目的 OpenSpec 配置。发行依赖中的 OpenSpec 入口缺失或不可用时，PiDone MUST 明确报告该原因。

#### Scenario: npm installs OpenSpec in a shared dependency directory
- **WHEN** npm 将依赖提升到 PiDone 包目录之外的 `node_modules`，并且 PATH 中另有 OpenSpec 或 Node 命令
- **THEN** Server 与 Agent 都能从独立 Git 项目运行 PiDone 指定的 OpenSpec 版本，并依据目标工作目录解析配置

#### Scenario: The installed OpenSpec entry becomes unavailable
- **WHEN** PiDone 依赖的 OpenSpec 入口缺失或不可用
- **THEN** 工程操作报告发行依赖缺失或不可用，任务状态反映实际操作结果
