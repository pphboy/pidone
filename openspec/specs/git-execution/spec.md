# git-execution Specification

## Purpose

PiDone 使用运行服务端的宿主系统所提供的原生 Git 管理开发项目及 Task 工作区，而不负责 Git 软件本身的分发、更新或附属资源维护，并保留工程执行与数据保护的既有语义。

## Requirements

### Requirement: Git is an external system dependency

PiDone 源码运行、构建产物及原生发行包 MUST 使用宿主系统提供的 Git。构建、打包和运行 MUST NOT 下载、分发、校验或启用应用自带的 Git 及其专属 helper、证书、模板、源码分发材料或备用运行时。Git 的安装、更新及 LFS、凭据管理、SSH 等外部工具由宿主环境负责。

#### Scenario: Build and package without bundled Git
- **WHEN** 开发者在已准备应用依赖的受支持平台构建并打包 PiDone，而源码目录内没有内置 Git 资源或下载缓存
- **THEN** 构建与打包不需要 Git 发行资源、下载、校验或源码包，最终发行包不含 PiDone 专用 Git 运行时
- **AND** 应用及锁定版本的内置 OpenSpec CLI 仍按既有方式构建和分发

#### Scenario: Use the released application with installed Git
- **WHEN** 用户在 PATH 中已安装满足要求的 Git 的受支持系统上运行源码或移动到含空格和中文路径的 PiDone 发行包
- **THEN** PiDone 使用宿主 Git 完成项目登记、Task 工作区及工程操作，不依赖应用目录内的 Git 文件

### Requirement: CLI checks system Git before serving

PiDone CLI 启动 Server 时 SHALL 在监听端口和初始化项目服务前对当前宿主 PATH 选择的 Git 执行一次有界的入口与版本轻量检查，检查其可执行性和已声明的最低兼容版本。Git 不可用或不满足要求 MUST 明确报告原因和安装、升级或修正 PATH 的建议，并以非零状态退出；不自动安装、切换至备用 Git 或进入降级服务。

#### Scenario: System Git meets the prerequisites
- **WHEN** CLI 在非 Git 目录启动 Server，PATH 中的原生 Git 可执行且版本满足已声明最低要求
- **THEN** 检查通过，Server 按既有方式启动，无需登记项目或创建测试仓库

#### Scenario: Git is missing, unusable or too old
- **WHEN** CLI 启动 Server 时 PATH 中找不到 Git，或选择的 Git 无法在限定时间内成功报告可接受的版本
- **THEN** CLI 明确报告 Git 前置条件故障，以非零状态退出，不监听端口，不启动项目 Runtime
- **AND** 用户自行安装、升级或修正环境后可正常重新启动

#### Scenario: Help does not require project setup
- **WHEN** 用户只请求 CLI 帮助而未启动 Server
- **THEN** 不因缺少系统 Git 阻止查看帮助

### Requirement: Native Git process execution and shell environment

Server 管理的 Git 操作 MUST 使用由宿主 PATH 选择的原生可执行入口，以 argv、二进制流、stdin、独立诊断、原生命令退出状态、超时与取消执行。默认 Agent shell、SDK Git 包加载和工程子进程 SHALL 使用宿主 Git 环境，不注入内置 Git 路径、资源或 Shell。系统、用户和仓库配置保留 Git 的原生语义；应用 MUST 保留既有仓库绑定隔离、受控显式覆盖、非交互执行和凭据诊断保护。

#### Scenario: Server and default Agent tools use host Git
- **WHEN** Server、Main、TaskLead、Worker、SDK Git 包加载或检查/预览子进程运行普通 Git 命令
- **THEN** 操作使用宿主环境提供的 Git 及其资源，PiDone 添加的命令目录不抢占宿主 Git 的正常查找顺序
- **AND** Server 管理的操作使用经宿主 PATH 选定的原生 Git，而非目标仓库中的同名文件；显式用户 Shell 或命令选择仍保留既有能力

#### Scenario: Repository bindings and configuration remain correct
- **WHEN** 启动环境含有其他仓库的 Git 绑定变量，或项目及用户已有 Git 配置
- **THEN** 应用管理的操作作用于指定仓库或工作区，仍允许本次内部操作显式指定私有索引和对象目录
- **AND** 不改写用户或仓库 Git 配置，宿主 Git 的系统配置、证书、模板和按项目配置的外部工具继续生效

#### Scenario: A Git command fails after startup
- **WHEN** 一次 Git 操作遭遇实际命令失败、不可用入口、超时或取消
- **THEN** 使用现有的工程错误、取消及状态核对路径如实处理，不能报告虚假成功，不再进行内置资源完整性检查，也不自动重放操作

### Requirement: Existing task worktrees and delivery remain protected

使用宿主 Git MUST 保持既有项目与工作区归属校验、独立工作树索引、共享对象库、并行分支工作、冲突处理、受控交付和安全清理语义。已经存在的项目登记、Task 工作区、任务状态与交付记录无需迁移。

#### Scenario: Parallel task delivery
- **WHEN** 多个 Task 从各自工作区编辑及提交，其中一个交付发生冲突
- **THEN** 独立工作、未提交数据和交付证据仍可供解决，其他任务的工作区及分支未被混用

#### Scenario: Continue an existing task after switching to system Git
- **WHEN** 用户更新 PiDone 并继续一个此前由内置 Git 创建的有效 Task 工作区
- **THEN** 使用其现有仓库、分支、索引、记录及工作区路径进行既有工程核验与操作，无需重建工作区或迁移数据
