<p align="center">
  <img src="docs/assets/pidone-logo.svg" width="112" alt="PiDone 图标" />
</p>

# PiDone

**本地运行的 AI 任务开发工作台。**

与 Main 讨论需求、试用原型并确认工程目标，由 TaskLead 在独立工作区组织一名或多名 Worker 实施，独立复核并交付。你可以同时推进多个任务，并在同一工作台持续观察和参与开发过程。

[English](README.md) · [快速开始](#快速开始) · [下载发行包](https://github.com/pphboy/pidone/releases) · [使用指南](docs/usage.md)

![PiDone 任务看板与 Main 对话](docs/assets/screenshots/01-workbench.png)

> 本文截图来自当前版本的真实界面，使用同一个笔记应用演示项目及受控执行记录，不作为真实模型自主交付或性能测试的证据。

## 快速开始

### 启动

**前置要求：**

- Node.js 24 和 npm（见 [.node-version](.node-version)）。
- Git 2.43.0 或更新版本，Windows 使用 Git for Windows。确保启动环境的 PATH 中可以执行 `git --version`；版本或入口不满足要求时，PiDone 会提示并退出。

**通过 npm 启动**

支持 Linux x64、Windows x64、macOS Intel（x64）和 macOS Apple Silicon（arm64）。从任意目录运行以下命令。首次使用时，npm 会下载 PiDone 及其运行依赖。

```sh
npx @pphboy/pidone
```

打开 [http://127.0.0.1:14310](http://127.0.0.1:14310)。需要换端口时，运行 `npx @pphboy/pidone serve --port 4400`。在启动终端按 `Ctrl+C` 停止服务。

如果之前使用 `http://127.0.0.1:4310`，请更新书签和指向旧地址的代理配置。换端口不会移动或更改服务端数据，但浏览器本地的草稿和偏好不会自动转移到新来源。切换前请保存未发送的草稿。若要继续使用旧来源，确认端口空闲后运行 `npx @pphboy/pidone --port 4310`。

**使用发行包（Windows x64 / Linux x64）**

从 [GitHub Releases](https://github.com/pphboy/pidone/releases) 选择适合本机的发行归档：

| 平台 | 文件名格式 |
| --- | --- |
| Windows x64 | `pidone-<version>-win32-x64.zip` |
| Linux x64 | `pidone-<version>-linux-x64.tar.gz` |

解压发行包（Linux 使用 `tar -xzf`），进入解压后的 `pidone/` 目录运行：

```sh
node dist/server/cli.js serve
```

发行包包含已构建程序、生产依赖及锁定版本的 OpenSpec CLI，无需另行安装依赖、pnpm 或全局 OpenSpec。Git 仍由宿主系统提供，其外部工具要求见 [系统 Git](docs/usage.md#系统-git)。

**从源码运行**

在 PiDone 仓库根目录，使用 [package.json](package.json) 指定的 pnpm 10 版本：

```sh
pnpm install
pnpm build
pnpm start
```

发行包、`pnpm start` 和 `pnpm dev` 均默认使用 `http://127.0.0.1:14310`。服务启动不绑定项目。若要在构建版上继续使用旧端口，运行 `node dist/server/cli.js serve --port 4310`。

### 首次使用

1. **选择全局 Skills 并连接模型（也可稍后设置）**：首次确认既没有全局默认模型，也没有可用的用户级 Pi 模型配置时，引导先打开「全局 Skills」。可选择加载发现的外部 Skills，或切换「连接模型」，填写接口类型、API 地址和 API Key。Key 可填普通密钥或 `${OPENAI_API_KEY}` 等完整引用，见 [API Key 环境变量引用](docs/usage.md#api-key-环境变量引用)。模型 ID 可直接手填，也可用框尾图标获取候选并在原框筛选。可先测试连接，再保存为默认模型。Skills 加载与模型设置可独立使用。无需打开项目；稍后可从首页齿轮进入全局设置。详见[按需获取模型列表](docs/usage.md#按需获取模型列表)。
2. **打开项目**：在浏览器首页的「项目」表格用「+」添加本机 Git 仓库根目录，或用行尾图标在当前页或新标签页打开已登记项目。项目内还会发现外部 Skills；发现或加载不等于分配角色。可在 [Skills 设置](docs/usage.md#项目-skills-与-agent-设置)中分配，或[在 Main Chat 中查找 Skill](docs/usage.md#在-main-chat-中查找和使用-skill)，确认仅本次使用或为本项目 Main 启用。不同项目可在不同浏览器 Tab 中打开。若工程前提尚未满足，先参照[准备目标项目](#准备目标项目)。
3. **创建任务**：在 Main 对话提出工程需求，[审阅范围](docs/usage.md#任务执行与后续沟通)后点「按此范围拟提案」图标，点「查看提案」审阅后选择「创建并执行」。在看板查看进度，在共用紧凑头部核对并复制完整 Task ID。进入验收后可用顶部图标打开原 TaskLead 对话，不必离开成果页（见[查看与验收交付](docs/usage.md#查看与验收交付)）。交付完成后从发起 Main 会话查看成果：应用交付可打开运行入口，非应用交付查看实际工件和记录。

在工作台或项目状态页点击 PiDone 品牌可在当前 Tab 返回首页；相邻项目名打开项目弹窗。同页离开前会提示待发附件丢失风险，文字草稿在同一项目和会话中恢复。详见[项目导航](docs/usage.md#项目控制面板)。在 Chat 会话列表，通过 Main 行的 `⋯`（触屏点时间）打开操作。清理空闲对话前，参见[永久删除 Main 会话及其限制](docs/usage.md#永久删除-main-会话)。

同一系统用户的项目共用模型配置；模型用量仍在各项目内查看。已有明确配置且受支持的 Pi 模型，在尚未启用全局模型设置时仍可使用。缺少模型配置不影响管理项目或查看历史。详见 [模型设置](docs/usage.md#模型设置)。已有项目的启动、停止或重启也可直接在 Main 对话中提出。

### 准备目标项目

Git 仓库即使缺少初始提交或 OpenSpec 配置，仍可登记并打开。正式创建 Task 前需具备可用的 Git 分支、初始提交及已提交的本地 OpenSpec 配置（`openspec/config.yaml`）。

如目标仓库尚未初始化 OpenSpec，使用 npm 启动的用户可以运行以下命令。

```sh
npx @fission-ai/openspec@2.0.0 init "<目标项目路径>" --tools none
```

使用平台归档或源码的用户也可从 PiDone 安装目录执行随包的 OpenSpec。

```sh
node node_modules/@fission-ai/openspec/bin/openspec.js init "<目标项目路径>" --tools none
```

将占位路径换成实际 Git 仓库根目录，核对生成的工件并在目标仓库提交 OpenSpec 配置和需要纳入版本管理的文件，再重新打开项目。已配置的项目不需要重复初始化。

Task 的成果浏览器检查需要匹配版本的 Playwright Chromium。按本版依赖安装浏览器后再执行这类检查，具体方法见[浏览器检查](docs/validation.md#浏览器检查)。

```sh
npx playwright@1.65.0 install chromium
```

## 工作方式

### 1. 讨论需求，确认方案

Main 负责探索工程目标。先审阅范围，再查看 OpenSpec 提案中的待办、适用的设计和规格及已选材料。创建任务前可沿用默认配置，也可[选择本次 TaskLead 和 Worker 的模型与 Skills](docs/usage.md#执行方案与任务交接)，将常用组合另存为个人方案供其他项目使用。确认创建后才启动正式实施。已有任务可[从「团队 → 成员」旁的滑杆查看并应用后续配置](docs/usage.md#调整已创建任务的执行方案)。

空间足够时可并排查阅任务资料，也可在居中弹窗放大阅读；提案仍可放大至整个工作台。Chat 原型可原位或在居中弹窗试用；Chat 原型、任务原型预览和只读源码的 **↗** 可直接在浏览器新窗口或标签页运行当前原型。导航和版本边界见[阅读资料与原型](docs/usage.md#在-main-对话中看图和试原型)。

![Main 中的 OpenSpec 提案评审](docs/assets/screenshots/02-planning.png)

### 2. 分工实施，持续沟通

TaskLead 在独立工作区核对计划和代码，优先让一名 Worker 连续处理相关工作。发现可以独立推进的部分时，TaskLead 可增派 Worker 并行处理。用户可以查看团队及公开日志，与 TaskLead 对话了解进展或调整分工，也可以暂停任务。

![TaskLead、Workers 与公开执行日志](docs/assets/screenshots/03-execution.png)

### 3. 验证交付，查看项目演进

任务通过正式验证和整合后，Main 会话为应用交付提供运行成果入口，非应用交付查看实际工件和记录；任务演进图根据实际 Git 版本关系展示任务的分出、并行和汇入，不将普通日志当作版本更新。

参见[自动交付与人工验收](docs/usage.md#查看与验收交付)，了解团队如何修复、复测范围内的问题，以及何时仍需你决定。

![任务演进图中的交付、并行执行与暂停任务](docs/assets/screenshots/04-evolution.png)

## 核心特性

- **需求讨论与方案评审**：在 Main 对话中澄清目标、试用交互原型、审阅范围和实施计划，再决定是否开始开发。
- **多 Agent 协作**：TaskLead 组织 Workers 按依赖及写入范围分工，独立的分工可以并行执行。
- **独立任务工作区**：每个 Task 对应独立 Git Worktree 和 OpenSpec change，任务并行开展，交付时核验实际成果并整合。
- **OpenSpec 驱动**：以真实工件记录需求和计划，待办状态来自任务追踪文件，验收绑定实际目标和版本。
- **可观察的执行过程**：在看板、任务详情中查看团队、进度、公开执行日志、Token 用量与交付记录，并随时与负责人沟通。
- **本地多项目管理**：一个本机服务管理多个 Git 项目；可配置兼容模型、角色 Harness、Skills 和记忆。

- **受管 MCP**：在全局设置添加和测试 STDIO 或 Streamable HTTP，也可在 Main 原消息中确认提议。按项目和角色授权具体工具；创建任务时可缩减授权，已有任务可单独调整 MCP，不必同时应用模型与 Skills。见 [MCP 使用指南](docs/usage.md#mcp-服务器)和[隔离试用](docs/validation.md#native-mcp-validation)。

## 数据与运行边界

- **本机服务**：默认仅监听 `127.0.0.1`，校验本机 Host 和浏览器来源。应用及工作台数据保存在本机，模型请求由 Server 发往配置的模型服务；已保存的 API Key 不返回浏览器明文。
- **数据归属**：项目数据自动保存在 `~/.pidone/projects/<ProjectID>/`；模型库及分配、MCP 服务器库、全局 Skills 与 Global 记忆由同一系统用户共享，浏览器偏好独立保存。详见 [数据与配置](docs/usage.md#数据与配置)。
- **工程边界**：确认创建 Task 后先在目标仓库的 `.pidone/worktrees/<TaskID>` 建立独立工作区，再发布任务卡。Agent 保留原生文件及命令能力，项目和 Worktree 隔离不是操作系统沙箱。
- **输入材料**：支持 PNG、JPEG、WebP 图片及 UTF-8 文本 / 代码文件；图片取决于模型能力，当前不支持 PDF、Office 或压缩包。详见 [Chat 输入与参考材料](docs/usage.md#chat-输入与参考材料)。
- **运行恢复**：正常关闭服务会停止受管理的成果进程，代码与报告保留；重启时如实标记已中断的 Task，当前不会自动续跑，需由用户处理。

## 文档导航

| 内容 | 阅读入口 |
| --- | --- |
| 产品操作、模型、任务与对话 | [使用指南](docs/usage.md) · [控件提示、操作反馈与 ID 复制](docs/usage.md#操作反馈与-id-复制) |
| 源码结构、开发命令与工程约束 | [AGENTS 开发指引](AGENTS.md) |
| 角色方法、Harness package 与资源加载 | [Harness 维护指南](docs/harness.md) |
| 自动检查、打包、真实模型验收与历史证据 | [验证指南](docs/validation.md) · [工作台交互回归](docs/validation.md#工作台交互回归) |
| 本地模型跑分、Harness 前后对照、公开成绩 | [Harness Benchmark](benchmarks/harness/README.md) |
| 模型与统一设置的历史验收记录 | [模型设置验收记录](docs/model-settings-validation.md) |
| 正式产品行为要求 | [OpenSpec 规格](openspec/specs/) |

## 许可证

PiDone 采用 [Apache License 2.0](LICENSE)。
