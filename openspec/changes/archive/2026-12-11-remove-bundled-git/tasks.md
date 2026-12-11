# Tasks

## 1. 系统 Git 执行与子进程接线

- [x] 1.1 用宿主 PATH 选择原生 Git 可执行入口，保留 `git-executor.ts` 的 argv、二进制流、stdin、错误脱敏、退出状态、取消与超时语义；拆除 manifest、内置根目录、Linux 配置缓存及资源路径注入，保留 Windows 环境大小写、仓库绑定隔离、显式事务覆盖及非交互保护；验证见 1.3 系统 Git 执行回归。
- [x] 1.2 同步修改 `agent-environment.ts`、`agents.ts`、`command-process.ts`、`preview.ts` 等接线，移除包内 Git 路径优先、完整性检查、Windows 包内 shell 覆盖、遗留 runtime 引用及 MinGit 专属注释；保留宿主 Git 搜索优先顺序、必要环境保护、SDK 原生 shell/显式 shellPath 与内置 OpenSpec 命令优先。删除旧 `git-runtime.ts` 及其构建入口，不维护另一个 Git runtime；验证见 1.3 SDK/进程环境回归，并核对旧 runtime 无活动引用。
- [x] 1.3 将 `tests/git-runtime.test.ts` 收敛为系统 Git 执行与环境回归，覆盖指定仓库、宿主配置、二进制数据、非零退出、取消/超时、凭据脱敏与同名工作目录文件不会替换 Server 所选 Git；调整 `tests/git-agent.test.ts`，以真实系统 Git 验证三个角色 shell、`pi.exec()`、SDK Git 包加载、显式 shell 及 Windows 工具，验证宿主 Git 与现有 OpenSpec 入口不被 SDK 工具目录抢占。运行两组测试；同步 `docs/harness.md` 和 `docs/usage.md` 的真实环境、Shell 与非交互操作前提。
- [x] 1.4 核对项目登记、文件及 Chat 候选、Worktree、Monitor/Evolution、工程检查/预览和交付仍经过原有调用边界；运行已有 `tests/engineering.test.ts` 及适用的项目/Runtime/预览回归，核对已有工作区复用、仓库归属、并行整合、冲突、文件/索引保护与取消，无需重建 Task 或修改交付算法。

## 2. CLI 轻量启动前提

- [x] 2.1 按 design.md 以 Git 2.43 系列为最低版本候选，利用第 1 组已改用系统 Git 的工程回归核对兼容要求，确定有证据的版本下限；记录实际 Git 版本及结果，不改写算法兼容旧 Git，不将未验证的低版本当作支持保证。
- [x] 2.2 在 `src/server/cli.ts` 的 Server 启动路径加入一次有短超时的 `git --version` 检查，使用与工程执行一致的宿主入口；依赖缺失、无法执行、超时、异常版本输出与较旧版本明确报错并非零退出，帮助命令无需 Git 检查。在隔离环境测试满足要求与失败情况、含 Windows 版本后缀的版本比较、非 Git cwd 启动及失败时尚未监听；同步 README、使用指南的系统 Git 与最低版本前提，运行相关 CLI 测试。

## 3. 清除内置 Git 构建与发行材料

- [x] 3.1 删除 `runtime/` 中 Git 发行 manifest、inventory 和 asset 定义、`third-party/git/` 当前分发材料、Git 下载/更新/测量/对应源码脚本与 `tests/git-download.test.mjs`；删除 Git 专属 build 步骤和 npm 脚本，清理未再使用的直接依赖、锁文件、Git 缓存/运行目录忽略项和剩余仅服务于旧验收的构建入口。使用无旧 Git 资源及缓存的检出执行 `pnpm install --frozen-lockfile`、`pnpm typecheck`、`pnpm build`，核对不需要准备内置 Git。
- [x] 3.2 简化 `scripts/package-native.mjs` 与 `scripts/write-package-archive.py`，取消内置 Git 复制、manifest 模式修补、基准/增量包和专属指标，保留现有两平台应用归档、生产依赖和 SQLite 验证；更新 `scripts/package-readme.md`。运行本机 `pnpm package`，核对归档内容及正常解包，不含 Git 运行时或专用源码包，仍含内置 OpenSpec CLI。
- [x] 3.3 将 `.github/workflows/bundled-git.yml` 及其专用脚本收敛为原生应用打包和必要工程回归，删除宿主 Git 屏蔽、破坏发行资源、随包 helper/传输测试、Git 源码上传及相关依赖。保留/调整旧 `verify-git-package.mjs`、`git-test-agent.mjs` 中成品 CLI/HTTP、真实 SDK 与打包 OpenSpec 优先、缺失入口及恢复检查；复用已有 fixture，在宿主 Git 环境中验证移动到含中文和空格路径的成品，不依赖或修改系统 Git 安装。验证本机成品检查入口，配置原有 Windows/Linux x64 CI 使用已安装的合格 Git。
- [x] 3.4 更新 AGENTS.md、README、验证指南及所有当前 Git 分发引用；删除或改为历史说明的 Git 分发文档，保留旧发行版本、平台、结果、源码分发证据及链接所指的实际历史内容。检查活动代码、构建脚本、测试、配置和当前文档无内置 Git 接线或已删除命令/路径；历史 OpenSpec 归档和历史证据除外，不触碰用户的其他安装目录及缓存。

## 4. 整体验证

- [x] 4.1 运行 `pnpm typecheck`、`pnpm test`，确认最终实现的 `pnpm build`、`pnpm package` 及调整后的成品验收均通过（若相关内容自前述验证后有变化，重新执行对应检查）；复核新系统 Git 规格的成功/失败启动、原有工程交付约束及成品应用/内置 OpenSpec 行为。记录实测平台、Git 版本、实际命令和结果；对原有 Windows/Linux x64 runner 的验收分别说明实际证据，未执行的平台明确标注，不以静态检查冒充原生结果。
- [x] 4.2 对照两份 delta specs 核对所有旧内置 Git 要求已由本变更撤销，仍适用的原生执行和交付约束有回归证据；运行 `openspec validate remove-bundled-git --strict`，确认无剩余活动引用及非目标功能改动。

- [x] 4.3 修复验证 W1：保持宿主 Git 的 PATH 查找顺序，Agent 的 Bash/PowerShell 内置 OpenSpec 入口沿用 Server 的 Node 可执行文件与随包 CLI JS 入口；保留调用时入口缺失诊断及恢复能力。扩展现有 SDK 和成品测试，在宿主 PATH 中存在其他 Node 时验证系统 Git、OpenSpec 版本、缺失与恢复，运行类型检查和成品回归。

## Workflow follow-up

- 实施完成并核验后按 OpenSpec 流程归档；核对 `git-execution` 已同步，旧 `bundled-git-runtime` 要求已全部撤销，若归档工具留下无要求的旧能力空壳则清理。保留旧版归档和历史记录。
