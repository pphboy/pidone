<p align="center">
  <img src="docs/assets/pidone-logo.svg" width="112" alt="PiDone 标志" />
</p>

# PiDone

**让你常用的模型组成一支 AI 开发团队。**

把本机 Git 仓库里的一项功能交给 PiDone。你确认方案后，团队负责实现和测试。你拿到的是可以核对的成果版本和对应的检查记录。做的是 Web 功能？创建任务时选人工验收，就能先试用，再决定是否合并。

[快速开始](#快速开始) · [English](README.md) · [官网](https://pphboy.github.io/pidone/zh/) · [下载发行包](https://github.com/pphboy/pidone/releases) · [使用指南](docs/usage.md)

[![PiDone 的对话与 Notebook 看板并排，显示进行中、待审核和已完成的任务](docs/assets/screenshots/01-workbench.png)](docs/assets/screenshots/01-workbench.png)

*聊一个新需求时，也能看到其他任务的进度。截图来自 PiDone 0.16.0 英文界面，使用隔离的 Notebook 示例。看板和保存搜索的验收来自两次独立演示，均未调用真实模型。点击任一截图可看原图。*

## 从一句需求到亲手试用

假如你每天打开 Notebook 都要重输一遍搜索词、重选一遍标签，可以请 PiDone **把当前搜索词和标签存成一个有名字的搜索**：从侧栏点开，刷新后也能找回同样的笔记。先核对范围，再查看提案的实施清单。想在目标分支更新前先试用，就在点「创建并执行」之前勾选「合并前需要人工验收」。

[![Notebook 的保存搜索提案，包含实施清单和合并前人工验收选项](docs/assets/screenshots/02-planning.png)](docs/assets/screenshots/02-planning.png)

*这是实施前的方案，不是成果。这个规划示例还没有勾选人工验收。*

团队实施和测试时，你可以查看进度，也可以追问。成果送审后，从看板打开待审卡，先核对版本和检查记录，再点「打开预览」。存一组带标签的搜索，刷新后重新打开，看搜索词、标签和匹配的笔记是否恢复。不符合预期就点「要求修改」，写明差在哪里；满意再点「验收通过并合并」。打开预览本身不会作出决定。

[![Notebook 独立预览中恢复了 onboarding 搜索词、Launch 标签和两条匹配的笔记](docs/assets/screenshots/08-preview.png)](docs/assets/screenshots/08-preview.png)

*重新打开「Launch onboarding」后，预览页恢复了搜索词、标签和两条笔记。[同一候选的验收页](docs/assets/screenshots/07-review.png)显示，v1 的保存搜索测试和 Chromium 检查已通过，仍待审核。*

## 为什么用 PiDone？

- **要交出去的是整项功能，而不只是下一处编辑。** 改一处小问题，或想边看代码边排查，用手头的助手就够了。如果你得自己拆工、来回转述、协调并行修改，还要追测试、整理交付材料，把整项变更交给 PiDone 更有意义。
- **过几天回来，还能找到当时的决定和结果。** 已确认的范围、项目约定和随版本保留的检查记录，让你不用翻聊天猜该做成什么样、哪一版通过了验证。模型更强，这些记录也依然有用。

<a name="4-配置模型核对操作"></a>

**用你熟悉的模型接口就可以。** PiDone 在自己的 Pi SDK 运行时里执行，通过兼容 API 直连模型，不依赖 Claude Code 或 Codex CLI。先保存一条默认连接，三个角色都能用。以后可给与你讨论的 Main、组织交付的 TaskLead、负责实施的 Worker 分别选模型。同一任务中的 Workers 共用该任务的 Worker 模型和 Skills，不会为每个 Worker 自动挑模型。

[![全局模型设置中，默认模型是 GPT，Main、TaskLead 和 Worker 的覆盖模型分别为 GPT、Claude 和 DeepSeek](docs/assets/screenshots/05-settings.png)](docs/assets/screenshots/05-settings.png)

*图中是用示例地址保存的角色分配，不代表三家模型已联调。实际配置见[模型设置与连接限制](docs/usage.md#模型设置)。*

## 快速开始

### 启动

请准备 **Node.js 24**、npm，以及 PATH 中 **Git 2.43.0 或更新版本**（Windows 使用 Git for Windows）。npm 包支持 Linux x64、Windows x64，以及 macOS Intel（x64）和 Apple Silicon（arm64）。

```sh
npx @pphboy/pidone
```

打开 [http://127.0.0.1:14310](http://127.0.0.1:14310)。停止时，在启动终端按 `Ctrl+C`。

### 首次使用

**先连一个模型。** 在首次引导中从「全局 Skills」切到「连接模型」；如果引导已关闭，也可从「全局设置 → 模型」添加。选一个支持工具调用的模型，填入接口类型、API 地址、Key 和准确的模型 ID，点「保存为默认模型」。回到「全局 Skills」后，点「稍后设置」进入项目列表。连接测试可跳过，测试成功也不等于验证了工具调用。见[模型设置](docs/usage.md#模型设置)和 `${OPENAI_API_KEY}` 等 [Key 引用说明](docs/usage.md#api-key-环境变量引用)。

### 准备目标项目

挑一个本机能运行、也愿意用来试改的 Web 应用。另开终端，到它的仓库根目录检查 Git：

```sh
git status --short
git branch --show-current
git log -1 --oneline
```

先切到要更新的分支，确保工作区没有未提交的改动。如果没有显示分支名，可能处于游离 HEAD，先切到一个分支。仓库可以先打开，但拟提案前要有初始提交，并提交 `openspec/config.yaml`。如果还没有任何提交，先核对并提交应纳入版本管理的应用文件；Git 可能要求配置提交者姓名和邮件地址。不要提交凭据或无关的改动。

如果还没配置 OpenSpec，初始化后先查看生成的文件：

```sh
npx @fission-ai/openspec@2.0.0 init . --tools none
git status --short --untracked-files=all
```

确认 `openspec/` 中只有这次要提交的文件，再暂存并复核差异：

```sh
git add -- openspec
git diff --cached
```

暂存内容无误后，执行 `git commit -m "Configure OpenSpec"`。如果项目已有配置，用 `git show HEAD:openspec/config.yaml` 确认文件已提交，不用重新初始化。

如果要试 Web 成果，安装与你所用 PiDone 版本匹配的 Playwright Chromium。[v0.17.0](https://github.com/pphboy/pidone/releases/tag/v0.17.0) 对应的命令是：

```sh
npx playwright@1.65.0 install chromium
```

在「项目」列表点「+」，在「仓库目录」填入仓库根目录的完整路径，再点「添加并打开」。

### 试着交付一个小功能

把这段话发给 Main：

> 请在应用顶部加一个「帮助」按钮。点开后显示一个面板，用两句话说明这个应用最常用的操作。关闭按钮和 Esc 都应能把面板关掉。尽量用现有组件，补一项定向测试；运行应用后，在浏览器里验证这两种关闭方式。

先审阅范围，点「按此范围拟提案」。从「查看提案」核对要做的事，勾选「合并前需要人工验收」，再点「创建并执行」。送审后打开看板的待审卡，查看证据并点「打开预览」。试着打开帮助，并分别通过关闭按钮和 Esc 关掉。不符合预期就退改，满意再选「验收通过并合并」。PiDone 会独立复验合入后的版本，再把交付结果发回发起任务的 Main 会话。详见[查看与验收交付](docs/usage.md#查看与验收交付)。

<details>
<summary>发行包、源码启动与旧端口迁移</summary>

**发行包：** 从 [GitHub Releases](https://github.com/pphboy/pidone/releases) 下载 Linux x64 的 `pidone-<version>-linux-x64.tar.gz` 或 Windows x64 的 `pidone-<version>-win32-x64.zip`。仍需安装 Node.js 24 和系统 Git。解压后进入 `pidone/` 目录并运行下列命令。归档已包含构建产物、生产依赖和锁定版本的 OpenSpec CLI。

```sh
node dist/server/cli.js serve
```

**源码：** 在 PiDone 仓库根目录，用 [package.json](package.json) 指定的 pnpm 10 版本执行：

```sh
pnpm install
pnpm build
pnpm start
```

使用已解压的发行包或已安装依赖的源码时，也可以从 PiDone 目录调用随包的工具：`node node_modules/@fission-ai/openspec/bin/openspec.js init "<目标仓库根目录>" --tools none`。

**端口：** 用 `npx @pphboy/pidone serve --port 4400` 可换到 `4400`。发行包、`pnpm start` 和 `pnpm dev` 默认都用 `14310`。如果原先用 `4310`，请更新书签和代理设置。服务端数据不受端口变动影响，但浏览器草稿和偏好不会迁到新地址。请先保存未发送的草稿；旧端口空闲时，也可以用 `npx @pphboy/pidone --port 4310`（构建版用 `node dist/server/cli.js serve --port 4310`）继续访问原地址。

</details>

## 工作方式

```mermaid
flowchart TD
    U["你"] --> M["Main：讨论范围"]
    M --> S["确认范围，再拟提案"]
    S --> C["创建任务时选择验收方式"]
    C --> T["TaskLead：组织分工"]
    T --> W["一名或多名 Worker：实施和测试"]
    W --> V["验证候选"]
    V --> H{"人工验收？"}
    H -->|否，默认| G["合并"]
    H -->|是| R["你验收这一版"]
    R -->|退改| T
    R -->|批准| G
    G --> I["独立复验合入版"]
    I --> D["在 Main 会话交付"]
```

<a name="1-讨论需求确认方案"></a>

你确认范围后，Main 才拟 OpenSpec 提案；从提案创建任务后才动工。每个任务有自己的 OpenSpec change 和 Git worktree，不同任务可以并行。采用团队方式时，TaskLead 在同一个任务工作区组织一名或多名 Worker，不是每人一条分支。依赖的工作先做完、写入范围不重叠的分工才会并行。

<a name="2-分工实施持续沟通"></a>

左栏依次是 **Chat、任务看板、项目文件、记忆库**。在看板查看整个项目的活跃 Worker 人数和各任务的最新动态。点任务卡查看[目标、资料和进度](docs/usage.md#实时执行展示)，或进入「团队」查看成员与公开日志。详见[看板与 Chat 并排使用](docs/usage.md#左侧导航与-chat-并排)。

[![Notebook 的独立搜索与标签任务，团队页列出索引和筛选成员，并展开公开命令日志](docs/assets/screenshots/03-execution.png)](docs/assets/screenshots/03-execution.png)

*「搜索与标签」是另一项任务。团队页可查看索引与筛选的分工，以及日志所记的命令结果。*

<a name="3-验证交付查看项目演进"></a>

无论用哪种合并方式，TaskLead 都先核验候选并提交证据。默认自动合并通过验证的候选；创建时选了人工验收，就只合并你批准的版本。退改后，团队须继续实施并验证新候选。PiDone 在合入后独立复验，通过才报告交付。Web 成果的候选版、合入版都要测试、运行应用并在浏览器核对行为；文档或脚本等任务则验实际文件或命令结果。

打开任务详情的「验收」，查看送审版或已交付版本的证据。

## PiDone 也用来开发自己

在 PiDone 的仓库里，可以从需求一直查到实现、验证和发行。比如：

- **[v0.9.0](https://github.com/pphboy/pidone/releases/tag/v0.9.0)：在任务交接时复用执行方案。** [提案](https://github.com/pphboy/pidone/blob/v0.9.0/openspec/changes/archive/2026-12-18-task-dcfa26222ea2/proposal.md)要解决的是如何为当前任务选团队，又不影响其他任务。[实现](https://github.com/pphboy/pidone/commit/89a81ad)让新任务保存各自的 TaskLead、Worker 模型与 Skills。[清单和检查记录](https://github.com/pphboy/pidone/blob/v0.9.0/openspec/changes/archive/2026-12-18-task-dcfa26222ea2/tasks.md#实施检查记录)分别记录实际工作台检查，以及真实 SDK 对受控回环端点的请求核对。
- **[v0.13.0](https://github.com/pphboy/pidone/releases/tag/v0.13.0)：调整已有任务的团队，单独管理 MCP 权限。** [执行方案切换的提案与清单](https://github.com/pphboy/pidone/tree/v0.13.0/openspec/changes/archive/2026-12-25-switch-task-execution-plans-764476)对应[调整后续执行配置的实现](https://github.com/pphboy/pidone/commit/aed4b5f)，该分支随后[整合进 MCP 任务](https://github.com/pphboy/pidone/commit/923e5a4526a790d7408f059d3a41462f4f4bc356)。[原生 MCP 的提案与清单](https://github.com/pphboy/pidone/tree/v0.13.0/openspec/changes/archive/2026-12-25-add-native-mcp-d3a9cc)可对照[单独授权工具的实现](https://github.com/pphboy/pidone/commit/98b5339)；[验证记录](https://github.com/pphboy/pidone/blob/v0.13.0/openspec/changes/archive/2026-12-25-add-native-mcp-d3a9cc/validation.md)包含在受控模型响应下实际调用本地 STDIO 和 HTTP 服务的检查。发行前还[修正了团队编辑器的键盘焦点](https://github.com/pphboy/pidone/commit/25495ce)。

<a name="核心特性"></a>
<a name="数据与运行边界"></a>

## 技术要点

- **模型与执行方案。** [Pi SDK](docs/harness.md#默认包和配置)提供 Agent 会话和原生工具，托管连接接受 OpenAI 或 Anthropic 兼容接口。[执行方案](docs/usage.md#执行方案与任务交接)可跨项目复用 TaskLead 和 Worker 的配置；[调整已有任务的模型和 Skills](docs/usage.md#调整已创建任务的执行方案)只影响后续受理的工作，不切换在途调用。
- **Main 回复中的文件。** 可请 Main 在同一条回复里发来报告、项目可见文件或任务验收材料，直接在 Chat 预览或下载。见[来源及限额](docs/usage.md#接收-main-发来的文件)。
- **项目上下文。** 按项目和角色分配 [Skills](docs/usage.md#项目-skills-与-agent-设置)，单独授权具体的 [MCP 工具](docs/usage.md#mcp-服务器)（STDIO 或 Streamable HTTP），并在可搜索的清单中浏览或编辑[项目和全局记忆](docs/usage.md#记忆库)。已存的角色偏好及记忆标题可能随请求发送给模型；记忆不是自动学习的。
- **本机工作台，不是沙箱。** 服务默认监听回环地址，[项目数据](docs/usage.md#数据与配置)保存在 `~/.pidone/projects/<ProjectID>/`，模型及部分资源库由同一系统用户共享。已保存的模型 Key 不会返回浏览器；请求仍会发送到配置的模型服务，可能计费。Git worktree 分开的是任务改动，不是系统权限，Agent 仍有原生文件和命令能力。
- **暂停和恢复。** 可以从看板暂停任务。正常停服会关掉受管的成果进程，代码和报告保留。重启后，中断的任务不会自动续跑。详见[项目运行生命周期](docs/usage.md#项目运行生命周期)。

## 愿景

我们希望人把时间花在创造和判断上，而不是反复交代同一件事。长远来看，希望团队能带着人明确保留下来的经验和项目约定继续工作，从构想到可用成果，多承担一些交付工作。

## 文档导航

- [使用指南](docs/usage.md)：[系统 Git](docs/usage.md#系统-git)、[项目导航](docs/usage.md#项目控制面板)、[任务看板](docs/usage.md#工作台与任务查找)、[在对话里试原型](docs/usage.md#在-main-对话中看图和试原型)、[附件及限制](docs/usage.md#chat-输入与参考材料)
- **主题。** 从首页齿轮，或从项目齿轮切到「全局设置」，进入[外观](docs/usage.md#外观)可选「跟随系统」「浅色」或「暗色」。
- 工作台操作：[反馈与 ID 复制](docs/usage.md#操作反馈与-id-复制)、[删除模型连接](docs/usage.md#设置窗口)、[永久删除 Main 会话的边界](docs/usage.md#永久删除-main-会话)
- [Harness 维护指南](docs/harness.md) · [AGENTS 开发指引](AGENTS.md) · [OpenSpec 规格](openspec/specs/)
- [验证指南](docs/validation.md) · [工作台交互回归](docs/validation.md#工作台交互回归) · [统一悬停提示（仓库版）](docs/validation.md#统一悬停提示) · [Harness Benchmark](benchmarks/harness/README.md) · [历史模型验收记录](docs/model-settings-validation.md)

## 许可证

[Apache License 2.0](LICENSE)。

## 致谢

感谢 [LinuxDo](https://linux.do/)。
