# Tasks

## 1. 评审基线与 OpenSpec CLI

- [x] 1.1 在包含 `ca93522` 引入的评审流程的基线上实施。核对 Main 范围卡、候选草稿、评审快照和 Task 交接入口，并以 `tests/harness-runtime.test.ts` 的已审工件交接用例验证基线。
- [x] 1.2 锁定 OpenSpec 生产依赖，让 `Engineering.cli` 和 Pi SDK 原生 shell 从应用安装位置使用同一版本。验收直接运行构建产物、宿主 PATH 含另一版本、已启动的同一 shell 在调用前丢失随包入口及入口恢复后的实际结果。复跑 `tests/engineering.test.ts` 核对项目 schema、任务校验和归档。
- [x] 1.3 将 CLI 纳入现有原生包校验，同步根目录和发行包 README 的安装要求。用 `pnpm package` 生成 Linux 发行包，确认解包后服务端和 SDK shell 都能运行所锁定版本。本轮发行验收范围按用户要求限于 Linux。

## 2. 默认 Main 的阶段 Skill

- [x] 2.1 将两个 Skill 放入默认 Main Harness。让 Main 在进入 Explore 时读取 `openspec-explore`，在当前范围获准拟提案时读取 `openspec-propose`。用构建后的 Harness 跑 `tests/harness.test.ts`，核对资源实际可读、普通操作的入口、自定义 Harness 和项目 Skill 选择。
- [x] 2.2 在内置 `openspec-propose` 中使用 `prepare_task_plan` 返回的 change 与路径，按当前 schema 完成和校验工件，再调用 `propose_task`。同步 Harness 维护指南，用 `tests/harness-runtime.test.ts` 核对范围授权、评审快照及确认后的同一 change 交接。

## 3. 发行包工作流验收

- [x] 3.1 在没有全局 `openspec`、Main 项目 Skill 选择为空的隔离环境中启动解包后的 PiDone，打开已配置 OpenSpec 的测试 Git 仓库。用真实模型从普通变更请求走到范围确认、提案评审及创建任务。核对两个 Skill 的实际加载时机、候选草稿与已审工件交接，并分别记录真实模型与受控 CLI/SDK 检查证据。
