# Proposal

## Why

PiDone 当前自行下载、校验、配置和分发完整的 Git 及其附属工具，承担了本应由宿主环境负责的版本、资源完整性和发布维护成本。将 Git 改为用户预先安装的系统依赖，彻底取消应用内的 Git 发行生命周期，同时保留现有工程能力。

## What Changes

- **BREAKING**：源码运行、构建产物运行和原生发行包均使用运行 PiDone Server 的宿主环境 PATH 中可用的原生 Git；不再随包提供 Git，用户须自行安装满足现有交付所需版本的 Git。
- CLI 启动 Server 时进行一次轻量的 Git 入口和版本检查；缺失、不可执行或版本不满足要求时明确提示安装、升级或修正 PATH 并以非零状态退出，不提供备用 Git 或降级模式。
- 移除 Dugite-native 下载、固定发行资源清单、完整性检查、包内 helper、证书与模板配置、Windows 包内 Shell 覆盖、Git 对应源码及许可材料分发、Git 专属发行测试和相关依赖。
- 保留原生 Git 进程执行、项目与工作区归属校验、工作区隔离、受控交付及数据保护；Agent、SDK 包加载、工程检查与预览使用宿主 Git 环境。Git 的用户、仓库与系统配置及外部工具由宿主环境负责。
- 保留 PiDone 应用原生包、内置 OpenSpec CLI 与相应验收，更新当前产品与开发文档，保留已归档的规划和历史发行证据。

不新增 Git 安装器、版本/路径管理 UI、备用运行时、旧 Git 兼容适配层、额外平台支持承诺或任务数据迁移。

## Capabilities

### New Capabilities

- `git-execution`：系统 Git 前置条件、原生进程执行与既有工程保护约束，接替被撤销的内置 Git 发行规格；不是新增 Git 执行子系统。

### Modified Capabilities

- `bundled-git-runtime`：撤销全部内置 Git 发行、运行和验收要求；仍适用的执行与生命周期约束移入 `git-execution`。

## Impact

- 服务端 CLI、Git 执行器、Agent/SDK 进程环境、工程命令与预览接线。
- 构建及原生打包脚本、CI、Git 发行资源与专用开发依赖、锁文件；保留 SQLite 原生绑定、应用和内置 OpenSpec CLI 的打包验证。
- README、AGENTS.md、发行包启动说明、使用/Harness/验证指南与历史证据入口。
- 不改变项目 API、工作区布局、任务和交付数据格式或工作台界面；既有项目、Task Worktree 与交付记录继续使用。
