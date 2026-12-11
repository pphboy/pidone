# Design

## Context

目前 `git-runtime.ts` 定位应用相对路径下的 Dugite-native、核对发行资源清单、构造 Git 环境并在 Linux 生成额外系统配置。CLI、AgentFactory、RoleResourceLoader、工程命令与预览依赖这一入口；`git-executor.ts` 实际承担原生进程执行，`git-fast-forward.ts` 与 Engineering 承担带有索引锁、工作区保护和回退的交付事务。Pi SDK 另有原生 shell 发现、package manager 与 `pi.exec()`。

构建和发行脚本同时包含普通应用打包及 Git 专属分发流程。现有双平台 Git 发行 CI 还验证了原生 SQLite 和随包 OpenSpec CLI，不能将整个应用验收随 Git 发行逻辑一起删除。

## Goals / Non-Goals

**Goals:**

- 将 Git 来源替换为 Server 所在用户环境的原生 Git，删除所有内置 Git 发行生命周期。
- 仅在 CLI 启动 Server 前一次性轻量确认外部依赖。
- 复用现有工程执行和保护路径，维持其他随包工具和应用发行能力。

**Non-Goals:** 不重写工程命令、交付事务、项目数据、Agent 原生工具或内置 OpenSpec CLI；不新增 Git 管理子系统或兼容层。

## Decisions

### 1. 以宿主 PATH 选择原生 Git，而不是寻找或下载另一个发行物

CLI 启动 Server 时，从启动环境的 PATH 选择原生 `git`（Windows 为 `git.exe`），使用 argv 对该入口执行一次带短超时的 `git --version`。选择和检查位于监听、项目注册表/Runtime 初始化之前。检查缺失、启动错误、超时、非零退出、不可识别版本或过低版本，并提供可操作的终端诊断；帮助命令不执行 Git 启动检查。

应用管理的 Git 调用继续走 `git-executor.ts`，保留选定的原生绝对入口，避免 Windows 等平台从目标仓库当前目录意外选择同名文件。不要扫描磁盘、注册表或引入独立的 Git 发现/版本服务；入口选择只依赖宿主 PATH。直接使用服务端 API 的受控测试和验证脚本共用同一小型入口选择逻辑，无需创建伪造的 Git 发行目录。运行期间实际命令错误进入既有失败路径，不为每次调用增加健康检查或重放。

版本要求不再固定 Dugite 版本。现有交付使用 `merge-tree --write-tree`、`worktree list --porcelain -z`、`rev-parse --path-format=absolute` 和 `GIT_ATTR_SOURCE` 等能力，其中 `git-fast-forward.ts` 依赖指定树的属性进行受控编码/过滤器转换，旧 Git 静默忽略属性源会影响正确性。以 Git 2.43 系列作为最低兼容版本的候选（Git 2.42 已提供属性树入口，2.43 修复了相关 merge-tree 问题：[Git 2.43 发布说明](https://github.com/git/git/blob/v2.43.0/Documentation/RelNotes/2.43.0.txt)），实施时结合现有实际工程回归确认候选；若不能通过或不能取得对应运行证据，采用足以支持现有行为且有原生验证证据的更高下限。不增加支持旧版本的回退算法。最终最低版本在 CLI、安装文档和验证条件中采用同一值。此处是兼容下限选择，不是运行时锁定具体版本或新增版本管理。

### 2. 删除资源定位，保留进程边界

- 删除 `git-runtime.ts` 中的 target、manifest、文件校验、Git 安装根、helper/CA/template/PREFIX 等内置资源查找及 Linux 专用缓存配置。删除旧模块及其构建入口，将仍需保留的共享环境处理放在简单 Git/命令环境函数内，不维护另一套 runtime。
- 原生进程执行器保持现有 argv/二进制流、退出码、标准错误脱敏、取消并等待后代结束、超时与交付内的显式索引/对象目录配置。沿用 Windows 环境键大小写处理、继承的仓库绑定/诊断变量清理和受控非交互设置，不能因去掉发行逻辑直接将所有父环境原样交给敏感工程命令。
- 不再强制 `GIT_EXEC_PATH`、`GIT_CONFIG_SYSTEM`、`GIT_TEMPLATE_DIR` 或 `PREFIX` 为 PiDone 安装路径，不再生成额外 Git 系统配置或证书文件。实际安装的系统 Git 使用自身 helper 与原生系统/用户/仓库配置；保留原有防止不安全配置注入的措施和本次事务所需的显式覆盖。清理内置相关变量操作时逐项区分它们的目的。
- `repository.ts`、`project-files.ts`、`chat-candidates.ts`、Engineering、Monitor、Evolution 和 `git-fast-forward.ts` 继续通过现有调用点执行；不改变仓库归属、路径验证、索引/ref 锁、转换、取消、回退或分支清理算法。

### 3. 让 SDK 和其他子进程继续拥有原生能力

`initializeAgentProcessEnvironment` 不再依赖内置 Git 的解析，把原有宿主 Git 搜索顺序保留给子进程；Pi SDK 的工具目录不应抢占宿主 Git（Pi 在目录缺失时会自行前置该目录，所以仍可显式把它纳入 PATH）。保留内置 OpenSpec 的命令入口优先、Node 入口与现有命令前缀接线，避免破坏独立的 OpenSpec 行为。

AgentFactory 与 RoleResourceLoader 移除 Git 发行完整性检查，包括每次工具调用的校验和 Windows 的包内 `sh.exe` 覆盖；保留 PowerShell/OpenSpec 及 Bash/OpenSpec 的既有处理。Windows 默认使用 Pi SDK 已有的 Git for Windows Bash 查找能力，其他平台使用 SDK 原生 shell；显式配置 `shellPath` 和命令前缀照常生效。不得为了统一 Git 而限制 Agent 原生工具能力。

CommandRunner、SDK Git 包加载、`pi.exec()`、检查命令与预览进程继承宿主 Git 环境。保留既有非交互 Bash 启动与导出函数处理等必要保护。默认流程不注入一份 Git 发行路径，也不为自定义 Shell 或用户明确调用其他可执行路径提供额外拦截。

### 4. 清除 Git 发行流水线，保留普通应用发行

| 位置 | 收敛方式 |
| --- | --- |
| `runtime/`、`third-party/git/` | 删除 Git 发行资源、锁定清单、inventory 与当前包专属授权/源码分发材料 |
| `scripts/prepare-git.mjs`、`package-git-sources.mjs`、`update-git-inventory.py`、`measure-git-runtime.py` | 删除；移除 package.json 中相关脚本及 build 的 Git 准备步骤 |
| `package-native.mjs`、`write-package-archive.py` | 保留匹配平台的生产 Node 依赖、SQLite 验证、应用归档和原有发布目标；删除 Git 复制、Git 资源权限 manifest、基准/增量 Git 压缩包及 Git 专属指标。最终应用只需正常打包一次 |
| `bundled-git.yml`、`ci-test-windows-git.ps1`、`verify-git-package.mjs`、`git-test-agent.mjs`、`git-test-transports.mjs` | 删除屏蔽/移动宿主 Git、损坏内置文件、捆绑 helper/LFS/GCM、私有 CA/SSH 发行验收及源码包上传；收敛为使用现有系统 Git 的原生应用打包/启动与工程验收。保留成品中真实 SDK/OpenSpec 的版本优先、缺失入口和恢复验证，而不是丢掉其中与 Git 分发无关的检查 |
| `tests/git-runtime.test.ts`、`tests/git-agent.test.ts`、`tests/git-download.test.mjs` | 删除 target/download/inventory 断言及 fixture；保留并调整 Git 原生执行、环境隔离与三个角色/SDK Git 包加载的回归；增加轻量 CLI 前提的针对性测试 |
| `package.json`、`pnpm-lock.yaml`、`.gitignore` | 清理仅由废弃流程引用的直接依赖（例如 tar、ssh2，删除前核对实际引用）及 Git 缓存/运行目录忽略项；不删除其他模块仍需要的依赖或通用运行数据忽略项 |

构建和打包均不准备 Git 运行时；无需重新构造基础包来比较 Git 大小。保持 Windows x64 / Linux x64 原有发行范围，不依据移除内置 target 检查承诺新平台。

### 5. 验收聚焦 PiDone 行为

使用隔离临时仓库、项目数据与环境，测试 CLI 在满足要求、不存在、不可执行/输出无效或较旧 Git 情况的启动结果；错误必须在服务启动前明确返回。不修改宿主 Git 安装来制造故障。

复用现有真实工程回归测试确认仓库归属、独立 worktree、并行交付、冲突、转换/编码、已有工作保护、取消和安全清理；执行器保留二进制流、命令退出状态与中断等关键验证。角色测试使用真实 Pi SDK 的受控工具调用验证 Git 与本地 Git package 加载，不以模型自述代替证据。

原生应用发行验证保留安装目录迁移、实际 CLI/HTTP 项目操作、内置 OpenSpec 优先及缺失诊断；检查归档没有 Git 发行资源。CI 使用其平台的已安装合格 Git，不再遮蔽、破坏宿主 Git 或为捆绑 Git 建立专用传输实验环境。报告实际 Git 版本、运行平台和检查结果；未实际运行的平台不得宣称通过。

## Risks / Trade-offs

- **系统 Git 版本差异** → 明确经过回归核对的最低兼容版本，采用简单的启动版本检查；不为旧 Git 削弱交付保护。
- **Windows 查找与 shell 差异** → 保留原生 argv 执行、使用宿主 PATH 选择入口及 SDK 标准 shell 能力；在实际 Windows runner 核对带空格/中文的目录、Bash 与 PowerShell，不以 Linux 或静态检查替代。
- **用户原有 helper、证书、签名或凭据环境不同** → 不再随包保证这些依赖；记录非交互操作和按项目准备外部工具的前提，保留真实命令错误。没有需求支持统一管理宿主安装。
- **误删非 Git 专属流程** → 保留应用打包、内置 OpenSpec 规格及其成品验证，保留现有工程回归和历史证据。

## Migration Plan

用户升级前安装兼容系统 Git，使启动 Server 的用户环境 PATH 能找到它；Windows 使用 Git for Windows 并按 SDK 需要提供 Bash，按项目配置凭据、过滤器等依赖。新版本使用新解包目录或新构建产物，旧内置资源不会再被程序引用；旧安装、旧缓存不作为运行时迁移或自动删除目标。

现有项目登记、仓库、Task Worktree、分支、索引、数据与证据保持不变，不新增数据库迁移。更新 README、AGENTS、使用/Harness/验证指南和发行包说明；删除或历史化当前 Git 分发说明，集中保留原版本、条件、结果与证据引用，既往发布及其对应源码义务不受新发行影响。

规格以本 change 的增量迁移：归档时添加 `git-execution`、撤销 `bundled-git-runtime` 全部要求；若工具留下已无要求的旧能力空壳，归档后清理，避免现行规格继续宣称内置发行。既往归档保持原样。回退应用版本时使用旧版完整安装，不转换用户仓库或任务数据。
