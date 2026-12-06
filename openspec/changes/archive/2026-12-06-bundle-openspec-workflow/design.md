# Design

## Context

4313 使用的评审流程来自 `ca93522`，实施以该提交为基线。`Runtime.prepareTaskPlan` 校验范围授权，`Engineering.prepareDraft` 根据目标仓库已提交的 OpenSpec 配置、schema 与规格准备候选规划根，并调用 `openspec new change`。`propose_task` 校验和保存评审快照，确认创建任务时再安装快照。

基线中的 `Engineering.cli` 通过 `CommandRunner` 调用宿主机的 `openspec`。Pi SDK 的 Bash 和扩展命令继承 PiDone 进程环境，`initializeAgentProcessEnvironment` 在创建 SDK 对象前配置命令路径。发行包用锁文件安装生产依赖，构建脚本复制完整 Harness 目录。

## Goals / Non-Goals

把两个阶段的 OpenSpec 方法交给默认 Main Harness 随包提供的 Skill，Runtime 提供授权、目录、版本和交接事实。锁定 CLI 的解析范围是 PiDone 进程及其子进程，项目规划仍以实际工作目录和配置为准。

## Decisions

### 用生产依赖交付 CLI

在生产依赖和锁文件中固定 `@fission-ai/openspec`，以当前流程已使用的 CLI 2.0.0 为实施基准。从应用安装位置解析该依赖的 CLI 入口和本地命令目录，使源码启动、直接运行构建产物和解包后的启动均可用。服务端使用当前 Node 进程的可执行文件和已解析的 CLI 入口，以独立参数传给现有命令执行器。SDK 侧在现有进程环境初始化处加入相同依赖的命令目录，使 Agent 在其原工作目录运行 `openspec`。包管理器的命令入口应同时在 Linux 和 Windows 发行包的受支持 shell 中可用。

基于应用位置解析入口可以避免工作目录或宿主机安装改变实际执行版本。使用已有的生产依赖打包路径即可交付 Node CLI。SDK 原生 shell 的 `openspec` 函数绑定到随包启动器的绝对路径，每次调用时核对该入口并透传参数。这样，同一条 shell 命令先做其他工作再调用 `openspec` 时，入口在执行中丢失也会返回安装故障和非零状态。跨独立 shell 或 `env` 的调用可显式使用相同的绝对路径。原命令执行器负责取消、日志和输出边界，命令使用其调用指定的工作目录和参数。

### 让默认 Main 按阶段加载正文

在 `src/harness/main/` 内随包提供两个 `SKILL.md`，以仓库现有的 OpenSpec Skill 为来源并保留来源与许可信息。默认 Main Harness 给出这两个资源的实际路径，用 SDK 原生读取在进入对应阶段时加载正文，引用文件按需读取。Explore 复用 Main 对新实施需求的现有判断，Propose 复用来自当前范围卡的结构化授权事实。这样即使目标仓库是其他项目或全局 Skill 清单为空，默认 Main 也能读取随包的正文。

默认 Main 常驻说明负责阶段入口和工具顺序。探索方法、按 schema 判断工件依赖和编写工件的细节由阶段 Skill 承载。两份资源在默认 Main 包内以固定路径读取，项目选择的原生 Skill 清单由既有加载器维护。自定义 Main Harness 通过现有的包替换入口采用自己的工作方法。

### 将 Propose 接到已有的评审入口

用户确认范围后，默认 Main 读取 `openspec-propose`，调用 `prepare_task_plan`。内置 Propose 将原版的建目录步骤委托给该工具，由其调用 CLI 并返回 `cwd`、`changeName` 和 `writeDirectory`。读取 `status`、`instructions`、编写工件和严格校验均以这些返回值为准。用户只修改已确认范围内的提案细节时，Main 使用已有草稿和 change 名提交新的评审版本。

`propose_task` 继续固化待审版本，用户确认创建任务后由既有交接代码核验并安装快照。将 CLI 建目录动作留给 Runtime，可使草稿归属、名称和路径校验与发布、交接使用同一份记录。Explore 使用项目的只读 OpenSpec 查询及现有范围卡。

## Risks / Trade-offs

- 直接从 `node dist/server/cli.js` 或发行包启动时，应用命令目录可能没有进入 SDK shell。用无全局 CLI 和带有其他版本的宿主 PATH 分别验证服务端与真实 SDK 启动的 `openspec`，并在原生发行环境测到最终包。
- Skills 中的普通 OpenSpec 命令行流程与 PiDone 的授权和草稿路径需要衔接。验收时核对会话中的实际 Skill 读取、首次建草稿和提案发布，检查同一 change 的已审工件交接给 TaskLead。

## Migration Plan

发布更新后的 PiDone 安装包和使用说明。源码开发通过锁文件安装依赖，发行包通过现有生产依赖安装步骤携带 CLI。既有项目按其 `openspec/config.yaml`、schema 和已保存的 change 路径运行，升级仅改变 CLI 来源和默认 Main 的阶段指令。
