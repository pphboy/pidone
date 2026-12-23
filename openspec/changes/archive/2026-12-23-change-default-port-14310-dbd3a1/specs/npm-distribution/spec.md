# Spec Delta

## MODIFIED Requirements

### Requirement: PiDone starts through npx

公开包 `@pphboy/pidone` SHALL 提供 `pidone` CLI。在 Linux x64、Windows x64、macOS Intel x64 和 macOS Apple Silicon arm64 上具备 Node.js 24、npm 及 PATH 中的 Git 2.43.0 或更新版本时，用户 SHALL 能通过 `npx @pphboy/pidone` 启动本机服务。npm 入口 SHALL 沿用现有 `serve`、`--port`、帮助和停止行为，默认只监听 `127.0.0.1:14310`。PiDone MUST 在服务启动前按既有规则校验宿主 Git。

#### Scenario: Start from a directory without PiDone source files
- **WHEN** 用户在任一受支持的系统与架构组合上，从普通目录用 `npx` 首次运行 npm 发行包，未指定端口，且本机满足运行前提、默认端口可用
- **THEN** npm 安装完成后 CLI 启动工作台并输出 `http://127.0.0.1:14310`，浏览器可打开该地址，项目由用户在工作台登记
- **AND** 用户无需克隆 PiDone、运行本地构建或安装 pnpm

#### Scenario: Inspect help and choose an alternate port
- **WHEN** 用户通过 npm 入口请求帮助，或以 `--port` 或 `serve --port` 指定有效且可用的端口（包括 `4310`）
- **THEN** 帮助命令可在未登记项目时使用，`serve --help` 显示默认端口 `14310`，指定端口启动时仅在所选本机端口提供服务并输出对应地址

#### Scenario: Selected port is in use
- **WHEN** 其他进程已占用默认或显式指定的监听地址，导致 PiDone 无法绑定
- **THEN** CLI 报告启动失败并以非零状态退出，不自动改用其他端口

#### Scenario: System Git does not meet the prerequisite
- **WHEN** 用户通过 npm 入口启动服务时没有可用的 Git，或 Git 版本低于最低要求
- **THEN** CLI 按既有规则说明原因并以非零状态退出，服务未监听端口

#### Scenario: npm accepts the package on an unsupported system and architecture combination
- **WHEN** npm 完成安装并在支持矩阵之外的组合上调用 PiDone 入口，例如 Linux arm64 或 Windows arm64
- **THEN** PiDone MUST 报告当前操作系统和 Node.js 架构以及支持范围，并以非零状态退出
- **AND** PiDone 不初始化服务数据或监听端口
