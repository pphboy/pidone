# Bundled Git runtime removal

## REMOVED Requirements

### Requirement: Target-specific offline distribution
**Reason**: PiDone 不再拥有和分发 Git，取消固定 Dugite-native 发行物、完整性校验及无宿主 Git 时的自包含运行保证。
**Migration**: 按 `git-execution` 安装满足要求的系统 Git 并使其可由 Server PATH 查找；新发行包不携带内置 Git。

### Requirement: Native Git execution and shell environment
**Reason**: 原要求将原生执行、Agent 环境与内置 Git 资源绑定，不再适合使用宿主 Git 的运行方式。
**Migration**: 由 `git-execution` 的原生进程执行及 Shell 环境要求完整承接仍适用的执行语义；宿主 Git 管理自身 helpers、证书和配置，保留应用的仓库绑定隔离、非交互执行与诊断保护。

### Requirement: Native task lifecycle and release evidence
**Reason**: 原要求同时规定现有 Task 生命周期保护和内置 Git 发行验收/源码分发证据；后者随内置 Git 移除而失效。
**Migration**: Task 工作区和交付保护由 `git-execution` 与既有 `openspec-delivery` 规格继续约束。保留实际应用发行与工程验收，旧版本 Git 分发证据留作历史记录。
