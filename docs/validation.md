# 验证指南

[English](validation.en.md) · [返回 README](../README.zh-CN.md) · [使用指南](usage.md) · [Harness 维护指南](harness.md)

按改动选择已有检查。受控检查验证接线和生命周期，真实模型验收验证实际行为，二者不可互换。以下专题内标出的历史块及文末历史记录只适用于原记录的版本和条件；新检查以本次实际输出为准。部分旧自动脚本已不适用于当前界面，具体见各节警告。

## 常规检查

在 PiDone 仓库目录使用 Node.js 24、pnpm 10 和系统 Git 2.43.0 或更新版本，先按锁文件安装依赖：

```sh
pnpm install
pnpm typecheck
pnpm test
pnpm build
```

`typecheck` 运行 TypeScript 检查，`test` 运行 Vitest，`build` 构建前端和 Server 并复制 Harness 资源至 `dist/harness/`。Vitest 为测试进程设置 `OPENSPEC_TELEMETRY=0`，让实际调用 OpenSpec CLI 的用例能在本地完成验证。命令以 [package.json](../package.json) 为准。

局部改动可用 `pnpm exec vitest run <测试文件>` 运行相关已有用例。纯文档改动核对内容、命令、路径和链接；不需要为了文档重排重新执行全部应用测试或真实模型交付。调整角色方法时，受控 SDK 测试用于验证接线及生命周期，适用的真实模型验收用于验证角色行为。

`pnpm dev` 通过 tsx 运行服务端源码，`pnpm start` 运行构建后的 Server；页面均来自 `dist/web/`。修改前端后需重新构建，dev 脚本没有启动 Vite 前端热更新服务。

## 原生应用发行检查

使用与目标对应的原生 Windows x64 或 Linux x64 环境，准备 Node.js 24、pnpm 10、系统 Git 2.43.0 或更新版本及 Python 3（Windows 为 `python.exe`）。执行：

```sh
pnpm install --frozen-lockfile
pnpm package
```

发行归档位于 `release/`，Linux 使用 `tar -xzf` 保留权限及符号链接，Windows 使用 PowerShell `Expand-Archive`。将包解压到独立临时目录，从源代码检出目录执行：

```sh
node scripts/verify-package.mjs "<解压目录>/pidone"
```

检查将成品复制到含空格和中文的临时路径；若已解压到符合条件的专用验收副本，可追加 `--in-place`。检查核对包内的 [LICENSE](../LICENSE) 及 `package.json` 许可证字段，并使用独立 HOME、Git 仓库和数据目录验证真实 CLI/HTTP、宿主 Git、受控 SDK 及内置 OpenSpec 在 PATH 存在其他 Node 时的版本优先、入口缺失与恢复，不修改宿主 Git 或 Node 安装。两个原生平台的检查入口见 [应用打包工作流](../.github/workflows/native-package.yml)。系统 Git 的外部工具和传输配置按部署环境提供，不作为 PiDone 随包能力验收。

旧版内置 Git 的实际发行与传输证据见 [历史 Git 发行验收](git-acceptance.md)，不适用于当前成品。

## npm 发行检查

在已按锁文件安装依赖的 PiDone 仓库运行 `pnpm package:npm`。命令复用应用构建，以 `npm pack` 核对文件清单，生成 `release/pphboy-pidone-<version>.tgz` 并输出 SHA-256。

在 Node.js 24 和 Git 2.43.0 或更新版本的环境中验收同一份 tarball。

| 系统与架构 | GitHub Actions runner |
| --- | --- |
| Linux x64 | `ubuntu-22.04` |
| Windows x64 | `windows-2022` |
| macOS Intel x64 | `macos-15-intel` |
| macOS Apple Silicon arm64 | `macos-15` |

```sh
node scripts/verify-package.mjs "release/pphboy-pidone-<version>.tgz" --npm
```

验收使用空 npm 缓存、临时用户数据目录和独立 Git 项目。核对安装后的许可证、依赖及 CLI 入口，并记录 Node.js 平台、架构、包摘要、网页、项目持久化及受控 SDK 的宿主 Git 和 OpenSpec 结果。[应用打包工作流](../.github/workflows/native-package.yml) 将单次构建的 `pidone-npm` Artifact 交给四种原生环境。公开发布使用四个验收任务均通过且 SHA-256 一致的归档。

用 `pnpm exec vitest run tests/npm-cli.test.ts` 检查 npm 入口的支持矩阵、CLI 参数传递和未支持组合的退出诊断。

## 自动 GitHub Release 与 npm 发布

维护者从 GitHub Actions 的 **Publish release** 手动输入版本号（例如 `0.9.0` 或 `0.9.0-rc.1`）。`release_notes` 可填写英文说明，留空时依据实际提交生成概要。`publish_npm` 默认开启，也可只发布 GitHub。可使用以下 CLI 命令。

```sh
gh workflow run prepare-release.yml --ref main -f version=0.9.0 -f publish_npm=true
```

[版本准备入口](../.github/workflows/prepare-release.yml) 在当前 main 的已提交快照上准备版本提交，并用普通原子推送绑定候选标签。随后在该标签上触发 [Publish tagged release](../.github/workflows/publish-npm.yml)，实际构建和 npm 来源身份均使用候选 SHA。已有同版标签从原提交继续，不自动移动标签。

发布 Job 复用现有打包工作流；四个 npm 验收环境在安装前显式比较同一 npm 归档的 SHA-256。两个原生包和四平台 npm 验收都成功后，核对版本、提交及三个归档的摘要，创建或补完 GitHub Release 草稿。Release 含打包验收链接、实际成功的 Job ID 及用于恢复的候选记录。三项附件核对齐全后才公开。日常 push 和 PR 继续走原打包检查。

### 首次启用 npm

在 [npm 包](https://www.npmjs.com/package/@pphboy/pidone) 的 Settings → Trusted publishing 中添加 GitHub Actions 身份，按表中字段配置并开启直接发布。

| 字段 | 值 |
| --- | --- |
| Organization or user | pphboy |
| Repository | pidone |
| Workflow filename | publish-npm.yml |
| Environment name | 留空 |
| Allowed actions | npm publish |

使用 GitHub 托管 runner、Node 24 及 npm 11.5.1 或更新版本。保存可信发布配置后按 npm 要求在两天内完成首次成功发布。工作流通过 OIDC 获取本次发布权限，使用 GitHub Release 中已验收的归档。稳定版使用 latest，预发行使用 next。公开 registry 可读取版本、标签和下载包后，核对 dist.integrity 及实际 SHA-256。参见 [npm Trusted Publishing](https://docs.npmjs.com/trusted-publishers/)。

### 发布失败或处理中

- GitHub 阶段未完成时，根据 Actions 中的具体失败重试。已存在的草稿使用其记录的原始合格 CI 归档，保留摘要相同的附件；冲突或原归档已不可用时报告原因。
- GitHub 已公开而 npm 未完成时，在原候选标签执行以下命令续接。

```sh
gh workflow run publish-npm.yml --ref v0.9.0 -f publish_npm=true
```

- npm 发布前保存可追溯的 attempt Artifact，明确未提交或遭 registry 拒绝时保留对应记录，允许修正后再发起。即使 intent Artifact 已过期或丢失，也核对历史提交步骤。请求结果不确定时只观察 registry 本版结果，每次最多等待 15 分钟；超时会在 Actions 报告尚未核实，可再次启动同一标签继续观察。已有同版内容的摘要或 dist-tag 冲突时停止并提示具体原因。续发不会把渠道标签指回更旧的版本。旧版标签上不存在自动发布工作流时，沿用其原手动发布方式。
- 本地验证使用 `pnpm exec vitest run tests/release-prepare.test.mjs tests/release-publication.test.mjs tests/release-workflows.test.mjs`，覆盖临时 Git 仓库、受控 GitHub/npm 响应及 workflow 触发和权限。实际首次发布需由维护者主动触发并核对公开版本与包摘要；受控结果不等于真实公开发行。

## 浏览器检查

### 运行详情夹具

执行 `pnpm build` 后，用 `PIDONE_RUN_DETAILS_PREVIEW=1 HOST=127.0.0.1 PORT=4410 pnpm exec tsx tests/e2e-server.ts` 启动临时合成项目。打开 `/projects/P-000000000001`，选择运行详情受控样例任务并进入团队：波形按钮打开任务用量，成员行打开对应执行。用完停止服务；不会调用模型。运行 `pnpm exec playwright test tests/browser/worker-execution-detail.spec.ts` 时设置绝对路径 `PIDONE_RUN_DETAILS_EVIDENCE`，可在该目录保存桌面已完成和窄屏持久化成员场景的截图与测量。

```sh
pnpm exec playwright install chromium
pnpm build
pnpm test:e2e
```

`pnpm test:e2e` 通过[隔离入口](../scripts/isolated-playwright.ts) 为 [Playwright](../playwright.config.ts) 和[受控服务](../tests/e2e-server.ts) 分配同一 HTTP 端口。追加 `--https` 时另选 TLS 端口。显式设置 `PIDONE_E2E_PORT` 和 `PIDONE_E2E_HTTPS_PORT` 优先，占用时报告失败。隔离入口等本次服务绑定完成后再核验 HTTP 和可选 HTTPS 的运行 ID。其他服务即使对所有路径都返回 200，也不会被误用。自动端口遇到绑定竞争时最多尝试三次。每次运行使用独立 `test-results/<运行 ID>/<尝试号>/`，不复用其他服务。直接运行 `pnpm exec playwright test` 仍默认使用 4410。服务直接托管 `dist/web/`，`test:e2e` 自身不执行构建，改前端后需要先运行 `pnpm build`。截图与跟踪文件由 Playwright 写入相应用例输出目录。

受控 SDK、HTTP 和浏览器夹具用于验证路由、暂停、目标更新、布局、交互及交付门槛，不作为真实模型自主交付的证据。

### 整行选中样例

构建后运行 `PIDONE_SOFT_ROW_SELECTION_PREVIEW=1 HOST=127.0.0.1 PORT=4410 pnpm exec tsx tests/e2e-server.ts`（选择空闲端口；受管预览使用分配的回环 `HOST`／`PORT`）。打开 `/`，选择看板上的「整行选中 · 受控样例」→「团队」。在「执行日志」选择 `pnpm exec vitest` 开头的长记录，使用下一条依次阅读「已核对当前记录」与失败记录，再返回列表。宽屏可同时对比当前行与相邻悬停行；在窄屏验证逐层返回。

关闭详情后进入 Chat，从会话列表打开「整行选中 · Main」，或在「Task 会话」中打开「整行选中 · 受控样例」。在普通输入框发送 `fixture:question:single` 或 `fixture:question:multi` 即可生成对应题卡；在任一会话都能试选、改选和填写补充说明，不必提交答案。此入口只使用隔离数据与受控 SDK，不调用真实模型；走查后停止服务，不对网络开放。

### 工作台交互回归

使用 Node 24、pnpm 10、Git 2.43+ 和匹配的 Playwright Chromium。在独立检出中构建实际工作台，使用隔离浏览器及临时 HOME（配置独立的 XDG 目录；若已安装浏览器，可通过 `PLAYWRIGHT_BROWSERS_PATH` 指向其绝对路径）。以下 `test:e2e` 命令各自分配回环端口和输出目录，服务使用临时 Git 项目、合成数据与受控 SDK／HTTP。不要接入日常仓库、密钥、MCP 服务器或付费模型；手动试用结束后停止本次服务。

```sh
pnpm typecheck
pnpm exec vitest run tests/i18n.test.ts
pnpm build
pnpm test:e2e tests/browser/task-identifiers.spec.ts tests/browser/chat-session-copy.spec.ts tests/browser/task-detail-context.spec.ts tests/browser/trash.spec.ts --workers=1
pnpm test:e2e tests/browser/interaction-toast.spec.ts tests/browser/first-run-skills.spec.ts tests/browser/global-model-settings.spec.ts tests/browser/model-settings.spec.ts tests/browser/agent-resources.spec.ts tests/browser/tasklead-thinking.spec.ts tests/browser/mcp-settings.spec.ts tests/browser/mcp-role-team.spec.ts tests/browser/task-execution-team.spec.ts --workers=1
pnpm test:e2e tests/browser/chat-new-main.spec.ts tests/browser/workbench.spec.ts tests/browser/delivery-review.spec.ts tests/browser/message-center.spec.ts tests/browser/project-home-flow.spec.ts tests/browser/project-switcher.spec.ts tests/browser/model-usage.spec.ts tests/browser/memory.spec.ts --workers=1
git diff --check
```

同时运行受影响的 Vitest 套件。若改动仍以 OpenSpec change 存在，用仓库自带 CLI 执行 `pnpm exec openspec validate <change-name> --strict`（将占位符换成实际变更名）。

- 按[使用路径](usage.md#操作反馈与-id-复制)真实读取剪贴板并与完整原值比对；等待、拒绝和切换对象时不冒充已复制。设置应能从确认值读出普通成功；实际导入数、任务回收去向及团队应用组只通知一次。拒绝、首读失败、部分清理或丢回执留在原区域；核对只重读不重发。区分真实浏览器操作和受控故障（例如真实删除后替换回执不是制造磁盘故障），DOM 状态播报点不等于真实读屏验证。
- 用相同项目样本、语言、窗口和布局分别采集改前、候选与整合正式版；每版单独构建，记录提交或补丁、浏览器版本和命令。覆盖双语长文本、桌面、360／390px、实际并排、键鼠和触控模拟。比较提示出现前／中／后的控件位置、遮挡、焦点和滚动，检查逐层 Escape 和组字键，无关草稿与附件不丢。保存隔离输出目录的截图和测量，手动合成的组字事件不等同于实测操作系统输入法。

### 统一悬停提示

当前行为见[悬停与键盘提示](usage.md#悬停与键盘提示)，迁移范围及逐项去向见[工作台悬停提示盘点](workbench-native-hints/README.md)；[旧操作提示盘点](workbench-action-hints-audit.md)只记录此前版本。先运行源码检查，再构建并运行浏览器回归；输出目录按版本分开。AST 检查显式或静态可追踪的提示写法及经审查的 Markdown 入口，不证明运行时内容、任意透传属性或沙箱内没有标题。浏览器需检查实际命中元素及其祖先没有原生提示来源（包括内联 SVG `<title>`），并正向验证自绘提示、可访问语义和原操作。不要把浏览器标签页标题、预览 iframe 的可访问名称、独立原型或浏览器系统控件当作迁移项。

```sh
pnpm exec vitest run tests/hover-intent.test.ts tests/native-hints-source.test.ts tests/i18n.test.ts
pnpm build
pnpm test:e2e tests/browser/native-hints.spec.ts tests/browser/native-hints-task-readers.spec.ts tests/browser/native-hints-settings.spec.ts --workers=1
```

模型、MCP、任务、项目和会话的定向复跑入口见上方逐项盘点；阅读器提示另跑[预置原型走查](#资料与原型阅读器)，不与共享资料清理用例混跑。`native-hints.spec.ts` 在隔离 runner 输出的 `results/native-hints-*` 目录中保存 Chat 参考、项目长路径、嵌套头像和 `hint-measurement.json`。用实际指针命中与计时断言解读截图；受控时钟检查 449／450ms 边界，浏览器计算样式检查 160ms。下列定向用例另记录计算样式、矩形、焦点和滚动。

```sh
SOFT_HOVER_EVIDENCE_DIR=/tmp/pidone-hover-candidate pnpm test:e2e tests/browser/soft-hover-evidence.spec.ts --workers=1
pnpm test:e2e tests/browser/soft-hover-actions.spec.ts tests/browser/soft-hover-settings.spec.ts tests/browser/message-center.spec.ts tests/browser/settings-layout.spec.ts --workers=1
pnpm test:e2e tests/browser/soft-hover-surfaces.spec.ts tests/browser/soft-hover-ordinary.spec.ts tests/browser/soft-hover-handoff.spec.ts tests/browser/chat-session-actions-v5.spec.ts tests/browser/task-details-reader.spec.ts tests/browser/task-team.spec.ts --workers=1
PIDONE_MAIN_SKILL_ACTIONS_PREVIEW=1 pnpm test:e2e tests/browser/main-skill-actions.spec.ts --workers=1
```

`soft-hover-handoff` 还检查点击消息后在同一按钮内移动不会重新计时，以及隐藏或移除工具时定位提示会消失。

手动检查时，启动默认隔离服务 `pnpm exec tsx tests/e2e-server.ts`，从 `/` 检查全局设置。要直接进入含示例会话的 Main Chat，另用 `PIDONE_CHAT_SCROLL_PREVIEW=1` 启动并打开 `/__test/chat-scroll/preview`（该模式的 `/` 会重定向到项目）。在示例工作台先检查顶栏项目入口：连续移动于文件夹、项目名和箭头，只出现一份完整路径提示；点击或按键打开控制面板，关闭回焦但不补弹。进 Main Chat 用并排和新建 Main 对照样式与计时：快速划过不显示、连续停留 450 毫秒后以 160 毫秒渐显，换目标重计，Tab 即时显示。再检查嵌套身份和行尾动作、动态文本更新、附件和编辑器引用、带标题和无标题的 Markdown、精确数值、资料工具、清词、团队筛选和 Skill 审批。以桌面、真实并排、360／390px、两种语言、触控及减少动态效果重复检查提示是否唯一、不裁切、不改变按钮命中、未读状态或滚动位置；信息补全不当作重复操作提示。`soft-hover-settings` 附带底色／提示逐帧 JSON 及窄屏几何，`soft-hover-actions` 将代表截图写到相应用例输出目录。候选与合入版均须实际浏览器复验，自动采样不是验收结论。

构建后分别运行布局、共享提示、团队筛选复制及原生缩放的定向用例：

```sh
pnpm test:e2e tests/browser/interaction-layout.spec.ts tests/browser/interaction-toast.spec.ts --workers=1
pnpm test:e2e tests/browser/task-team.spec.ts --workers=1 --grep '42 executions stay compact'
PIDONE_DETAIL_REAL_ZOOM=125 pnpm test:e2e tests/browser/interaction-layout.spec.ts --workers=1 --grep 'at browser zoom'
PIDONE_DETAIL_REAL_ZOOM=150 pnpm test:e2e tests/browser/interaction-layout.spec.ts --workers=1 --grep 'at browser zoom'
PIDONE_DETAIL_REAL_ZOOM=1 pnpm test:e2e tests/browser/task-detail-reflow.spec.ts --grep 'compact detail keeps its filtered log' --workers=1
```

[Chromium 缩放夹具](../tests/browser/task-detail-zoom.fixture.ts)在 1440px 浏览器窗口中用 `tabs.getZoom` 核对原生倍率，并验证 DPR（1.25／1.5）、CSS 视口宽度（1152／960px）及 `visualViewport.scale`（1）。125% 时实际并排运行，Chat 栏调至 320 CSS px；150% 时视口低于并排断点，验证独立 Chat。详情日志旧命令的 `1` 仍表示 150%。CSS `zoom` 或仅缩小 CSS 视口不能代替这项验证。

**手动隔离试用：**构建后，在独立 shell 中将 `HOME`、`TMPDIR`、`XDG_CONFIG_HOME`、`XDG_DATA_HOME`、`XDG_CACHE_HOME`、`XDG_STATE_HOME` 和 `PI_CODING_AGENT_DIR` 指向新建的临时目录，保持 `TMPDIR` 路径短。使用全新的浏览器配置；不要复制日常配置、凭据或连接真实上游。确认端口空闲后运行：

```sh
HOST=127.0.0.1 PORT=4179 PIDONE_TASK_EXECUTION_TEAM_PREVIEW=1 pnpm exec tsx tests/e2e-server.ts
```

打开 `http://127.0.0.1:4179/__test/task-execution-team/preview`，在「执行方案试用 · Task execution presets → 团队」查看「历史执行记录」，切换执行筛选并复制筛选项的完整 ID，与详情和剪贴板比对。关闭详情回到原卡，检查焦点；进入 Chat，试独立和并排切换、打开任务再返回，检查草稿、附件和阅读位置。再试全局设置的模型／Skills／MCP、项目设置的 Agent，以及将一项合成任务移入回收站后复制 ID 并恢复。需要制造失败或部分成功时用以上受控回归，不操作真实资源。每版从相同夹具种子启动、按相同视窗和步骤复测并记录；服务包含强权限测试接口，只能绑定回环。结束后停止服务，再清理临时目录。

### 资料与原型阅读器

先做类型、翻译及原型与访问校验检查，再构建并运行任务与提案阅读器、相关 Chat 用例和执行设置回归。这些检查不代替实际浏览器走查。

```sh
pnpm typecheck
pnpm exec vitest run tests/i18n.test.ts tests/prototype.test.ts tests/app.test.ts tests/preview-window.test.ts
pnpm build
pnpm test:e2e tests/browser/task-details-reader.spec.ts tests/browser/task-detail-reflow.spec.ts tests/browser/change-reader-chapters.spec.ts tests/browser/prototype-reader-layout.spec.ts --workers=1
pnpm test:e2e tests/browser/z-chat.spec.ts --workers=1 --grep 'proposal reading|docked Chat fills|directory preview|Main previews|HTML preview dialog|historical single-file|English 390px preview|single picture|the chosen prototype|no prototype requests|expanded history|attachment-only messages'
pnpm test:e2e tests/browser/execution-presets.spec.ts --workers=1
pnpm test:e2e tests/browser/delivery-board.spec.ts --workers=1 --grep 'compact proposal footer|review policy is keyboard-selectable|replacement proposal resets selection'
PIDONE_PROTOTYPE_READER_PREVIEW=1 pnpm test:e2e tests/browser/prototype-reader-walkthrough.spec.ts --workers=1
```

最后一组用隔离预览入口查询样例标识，实际打开任务、提案和新 Main 的消息卡，并将截图存入 Playwright 用例输出目录。每版可通过 `PIDONE_DELIVERY_OUTPUT_DIR` 指定独立的绝对目录（受管检查自动分配），同时导出四张 `proposal-{pending,history}-{tasks,preview}-after.png`、`proposal-after-measurements.json`、`proposal-{pending,history}-external-paths.json`、`proposal-external-failures.json` 以及外窗和不可用状态截图。手动走查同样使用临时项目、独立数据与受控回复，不使用日常会话或凭据，不访问外部模型或付费服务。服务含强权限测试端点，只绑定 `127.0.0.1`，绝不向外暴露。构建后在受管环境启动，使用空闲端口（若 4179 不空闲则替换，勿保留 `PIDONE_E2E_PORT` 覆盖）：

```sh
HOST=127.0.0.1 PORT=4179 PIDONE_PROTOTYPE_READER_PREVIEW=1 pnpm exec tsx tests/e2e-server.ts
```

打开 `/` 直接进入含待确认和历史提案的样例 Chat。打开 `/__test/prototype-reader/task` 可直达本次受控任务的详情。`GET /__test/prototype-reader/preview` 返回本次样例标识：将 `task.id` 填入 `/projects/P-000000000001?task=<task.id>` 可打开同一任务，用 `/projects/P-000000000001?chat=<session.id>` 可直接重开样例 Chat。在隔离的新 Main 发送 `fixture:visual-preview` 查看原型消息卡。

**任务详情对照。** 在已构建的版本上复用同一夹具分别截取简中 1440 × 900 的概览与并排阅读、英文 390 × 844 的单栏阅读。后两张都打开首个「任务资料原型」v1 的普通预览，不放大、不滚动。以下检查将 `task-details-{overview,wide,narrow}.png` 和 `task-details-scenes.json` 写入指定目录：

```sh
HOST=127.0.0.1 pnpm test:e2e tests/browser/task-detail-context.spec.ts tests/browser/task-details-reader.spec.ts tests/browser/task-detail-reflow.spec.ts tests/browser/task-elapsed-layout.spec.ts --workers=1
HOST=127.0.0.1 PIDONE_PROTOTYPE_READER_PREVIEW=1 PIDONE_DRAWER_CAPTURE_VERSION="$(git rev-parse HEAD)" \
  PIDONE_DELIVERY_OUTPUT_DIR=/absolute/path/to/evidence \
  pnpm test:e2e tests/browser/prototype-reader-walkthrough.spec.ts --grep 'seeded task|task detail same-scene comparison' --workers=1
```

在任务页核对标题、复制、标签、计时和分段页签；普通切页不改变头部和正文起点。确认队列进度与只读待办一致。打开原型或 Change 测试左栏独立滚动、白底当前项及重复激活收起。调整窗口宽度测试工具与页签同排、另起一行和单栏返回，并确认切页、放大及还原后可继续阅读。简中和英文各测桌面与 360／390 CSS px，窄屏使用触控模拟。

1. **原 Chat／任务六条另开路径：**在 Chat 原型卡、任务原型预览、任务只读源码中分别直接点 **↗**，再各自放大后从弹窗头部点 **↗**。源码提示应为「在新窗口运行原型」。在实际新窗口或标签页读回当前来源、版本和方案；有合法短视图标识时恢复对应试用位置，无声明时从该原型入口开始。确认只有运行画布、`window.opener` 为 `null`，不带源码、方案或工作台工具，输入与草稿不复制，两窗操作互不影响。另开不改变原处模式或关闭弹窗；错误、过期、缺失与归属不符的引用明确提示且不回退到其他内容。
2. **提案八条另开路径：**从样例 Chat 分别打开待确认和历史「查看提案」。点原型行只在原处预览；其中至少试一个多原型提案中的非首项。每种状态都从普通预览、普通源码、放大预览、放大源码各点一次「更多」和「放大／还原」之间的 **↗**。在真实外窗核对发布时的项目、会话、所选方案及版本，只呈现全视口沙箱画布，`window.opener` 为 `null`，没有工作台、源码、文件树、工具栏或模拟窗口条。测试有、无合法短视图声明以及刷新或换引用，确认不串用位置。在两窗分别操作，关闭外窗后核对原弹窗、放大状态、模式、源文件、滚动、比例、画布输入和选择仍在。仅在临时夹具中分别移走文件、修改内容使其摘要不符、测试来源失配，记录真实外窗均明确不可用而不替换方案或版本。
3. **状态与恢复：**用含可滚动 `style.css` 的受控任务样例，以 125% 阅读文件中段，放大、另开、还原后读回同一文件、比例和位置。检查菜单或临时目录、弹窗、来源逐层 Esc 和回焦，从画布内退出也不跳层。放大、还原保留同一画布输入，切换 Chat 方案后保留到原卡；检查聊天与问题草稿、待发附件和原消息位置。任务弹窗可切换实际资料，OpenSpec 无 **↗**，保留只读来源、版本、章节定位和段落续读。核对三个阅读模式各自 75%–150% 比例及恢复 100%、可用的手动刷新与失败恢复、真实 ZIP 导出及解压后运行。
4. **布局和非目标回归：**检查中英文桌面、独立和实际并排 Chat，以及 360/390 CSS px 长标题。Chat 居中弹窗最大 1040 × 720 CSS px；任务以工具栏 38、目录文件行 26、章节行 28 CSS px 为参照，实测边界与图标、比例的垂直对齐，检查无控件重叠或页面横溢、正文不缩小，核对图标的双语可访问名称、悬停与键盘提示、可见焦点和触控热区。对提案用同场景前后截图和尺寸核对：足够宽时顶栏约 38 CSS px 且同排居中，正文和画布获得更多空间，窄时按弹窗宽度分行、末端操作对齐、全标题可查，↗ 始终可直接激活。检查历史卡片和顶栏身份、无灰框或操作底栏；用鼠标、键盘和触控打开 ⓘ，核对快照版本、仅供回看、实际核验类型及 Esc 优先关闭并回焦。回归默认任务文件、旧快照范围、原有放大、团队和人工验收选择、确认边界，以及说明图和普通附件。试用不会作答、发送或创建任务。

对候选和实际合入版本分别执行 `pnpm build`，各自按上述命令启动独立夹具、重新获取标识，并在该隔离工作台用真实浏览器走查。记录版本、实际命令和结果、代表性实装截图、关键尺寸、另开及失配证据，并注明模拟触控等验证边界；不用演示原型或模拟外窗代替。每轮结束后停止对应服务。

<a id="main-outgoing-browser"></a>

### Main 混发附件：受控浏览器与试用

在独立的候选和合入版检出中，用 Node 24、锁定的依赖、系统 Git、OpenSpec 和匹配的 Playwright Chromium 分别执行：

```sh
pnpm build
pnpm test:e2e tests/browser/main-outgoing.spec.ts --workers=1
```

[用例](../tests/browser/main-outgoing.spec.ts) 在实际工作台的英文 1440 px、简中 360 px 中发送一条输入。受控 Main 经真实 `send_message` 发出一条有正文的普通消息；截图、生成报告、项目文案、录屏和验收报告按序列出。两种宽度均核对长名、实际下载的原名和字节、改动原件后重启和刷新、原验收 v1、损坏或失效不下载且不换版，以及预览关闭后的草稿、滚动和回焦。独立开机及重启使用相同临时数据库，测试不连接上游。截图写入 Playwright 输出目录；设置绝对的 `PIDONE_DELIVERY_OUTPUT_DIR` 可同时导出 `desktop.png`、`narrow.png`。受管候选和合入检查可通过 `run_check.outputs` 登记这两个文件，各版独立取证。

手动试用先构建，然后本地执行以下命令（空闲端口示例）；受管预览只需传 `PIDONE_MAIN_OUTGOING_PREVIEW=1 pnpm exec tsx tests/e2e-server.ts`，使用平台分配的回环 `HOST` 和 `PORT`，不要另设 `PIDONE_E2E_PORT`。

```sh
HOST=127.0.0.1 PORT=4179 PIDONE_MAIN_OUTGOING_PREVIEW=1 pnpm exec tsx tests/e2e-server.ts
```

打开 `/`，直达 **Cedar Trail · Main**，无需配置模型或发送消息。点击行首缩略图或图标放大、阅读或播放，试用行尾的下载图标和「原验收 v1」（即使夹具已发布 v2）。受管浏览器可用 `.outgoing-materials > .outgoing-material` 定位行。结束后停止这次服务；只在回环地址运行。这是合成材料和受控发件，不是[真实 Main 验收](#main-outgoing-live)。

<a id="native-mcp-validation"></a>

### 原生 MCP 验证

在仓库根目录使用 [`.node-version`](../.node-version) 和 [`package.json`](../package.json) 指定的版本；隔离 Main 项目需要 PATH 中的系统 Git 与 OpenSpec。先构建，再任选一种试用模式：

```sh
pnpm build
pnpm exec tsx scripts/preview-native-mcp.ts global
# 或另起一轮，使用独立临时数据：
pnpm exec tsx scripts/preview-native-mcp.ts controlled-main
```

受管试用先构建，再选一个入口命令。遵守传入的 `PORT`（未传则选可用端口）；如设置 `HOST`，须为回环 `127.0.0.1`。打开命令打印的地址。两种模式都使用临时 PiDone 与 Pi 目录，不读日用库。只在回环试用；数据和 Git 目录隔离不是原生工具的系统沙箱。

- **无模型、无项目的全局入口**：跳过首次引导，打开 **全局设置 → MCP → 导入 JSON**，分别粘贴命令打印的 `examples` 目录中两个生成文件的内容。仓库里的 [STDIO](../tests/fixtures/mcp-native/examples/stdio.json) 和 [Streamable HTTP](../tests/fixtures/mcp-native/examples/http.json) 模板会替换为实际绝对路径与回环地址；不要用模板字面占位符或示意端口测试。每个服务器单独点击 **测试连接**，核对目标后确认；预期列出 `fixture_read`、`fixture_write`、`fixture_echo` 三项。STDIO 仅在确认后启动，列清单后退出。预览提前启动独立的 HTTP 夹具进程；PiDone 在确认前不会连接，列完工具后关闭 MCP 会话。
- **受控 Main 入口**：打开隔离 Git 项目，模型只连接到脚本控制的回环端点。启动时测试 `native-fixture-team` 和 `capture-tools` 两个真实 STDIO 清单，只给 TaskLead、Worker 授权具体工具；预置一个待确认提案、两条暂停的任务记录、`web-testing` Skill 和仅模型的 `Preview alternate models` 个人方案。`native-fixture-fail`、`native-fixture-slow` 只保存、不测试、不授权；Main 原卡使用另一台服务器。准备过程不启动任务执行；提案的「创建并执行」使用受控模型，不访问真实上游。

**受控浏览器走查**：全程使用同一项目与浏览器上下文。以下选择器使用精确英文无障碍名称；如需切换，在 **全局设置 → 语言** 选择 **English**。

1. 打开 **Settings → Global settings → MCP**。在 **MCP servers** 中选择 `native-fixture-team`；无需再次测试，**3 tools** 清单应含 `fixture_read`。
2. 选择 `native-fixture-fail` → **Test connection** → **Confirm and test**；断言测试弹窗的警告以 `Test failed: Could not complete the handshake` 开头，点 **Done**。选择 `native-fixture-slow` 并确认测试，弹窗显示 `Connecting and reading the tool list` 后点 **Cancel test**，断言 `Test cancelled and the connection is closed.`，点 **Done → Close settings**。
3. 打开 **Chat**。在 `#chat-draft` 输入 `Add and test the local Main MCP preview fixture, then let me review Main and Worker tool grants.`，按 Enter。在用户消息紧邻的原卡（`[data-mcp-action-id]`）点 **Confirm save and test**，断言仍是同一卡，变为 `data-action="grant"`，且 `[data-step="test"]` 为 `data-status="success"`。从 **Roles in this request** 打开 **Main**，勾选 **Select fixture_read for Main**，点 **Confirm selected tool grants**；断言同卡出现 `[data-step="grant"][data-status="success"]`。
4. **新建任务**：在 **Chat** 找到 `Review task MCP scope` 卡片（`.goal-question[data-proposal-id]`），点 **View proposal → Adjust team for this task**。在 **Search Skills, servers or tools** 搜索 `browser`（简中可搜 `浏览器`），勾选 **Worker: web-testing**，取消 **Worker: select browser_take_screenshot**，TaskLead 的选择不变。勾选 **Only selected** 会隐藏未选的截图工具，取消后恢复显示。点 **Back to proposal, keep this selection**，重新打开核对草稿；返回后只点一次 **Create and run**。新任务保留 Worker 的 Skill、没有 Worker 的截图工具，TaskLead 仍有 `page_snapshot`。
5. **旧任务首次授权与混合提交**：打开命令打印的 **Legacy task** 地址（`Matrix · Legacy task`）。**Team → Members** 旁点 **Switch execution preset**（`.task-details-sheet [data-task-execution-team="trigger"]`）。浮层 `dialog.ep-task-picker` 提示此任务未保存过 MCP，默认无权。点 **Adjust team for this task**，搜索 `browser`，勾选上述两个 Worker 项。在 **Apply only one group** 选 **MCP**，核对 **Changes to apply** 只列截图、不列 Skill，再点 **Apply only MCP to this task**（✓）。模型与 Skills 仍沿用项目配置，Skill 留作草稿；点 **Apply to this task** 提交剩余组，重新打开并刷新核对两组结果。
6. **已有配置的任务、个人方案与反向提交**：打开 **Configured task** 地址（`Matrix · Configured task`），任务已保存两角色模型及一项 MCP（TaskLead 的 `capture-tools / page_snapshot`）。同样进入编辑器，勾选 Worker 截图，点 **Back to presets, keep this selection** → `Preview alternate models` → **Undo switch and restore adjustments**，确认截图草稿仍选中。在调整页点 **Save as execution preset**，输入不重名的 **Preset name**，点 **Save execution preset**；不提交任何组，也不保存 MCP。返回列表再次选择 `Preview alternate models`，在 **Apply only one group** 选 **Models and Skills**，点 **Apply only Models and Skills to this task**。截图应仍是草稿，再点 **Apply only MCP to this task**。重开核对 TaskLead 工具不变、Worker 已有截图、两角色均使用备选模型。
7. **第二个标签页撤权**：完成第 6 步后，在标签页 A 打开已有配置任务的编辑器，不加过滤，点 **Expand capture-tools**。保持 Worker 截图已选，再勾 **Worker: select page_snapshot** 和 **Worker: web-testing**，选 MCP 提交组。标签页 B 在同项目打开 **Settings → Agent → Select MCP for Worker**，点 **MCP servers** 中 `capture-tools` 的名称，在 **Server details** 取消 **Select tool browser_take_screenshot**，点 **Save role grants**。回到 A，若已收到更新，会提示截图失效并阻止提交；若仍显示旧清单，提交返回 `409 MCP_SCOPE_UNAVAILABLE`，两组均不写入。要稳定复现过期提交，可新开 A，在载入编辑器前用浏览器 DevTools 只阻止 `*/api/projects/*/events?*`（不拦 GET/POST，不改 B）。失败后点 **Reload this task’s MCP**，聚焦失效截图复选框并按空格移除；保留 Skill 草稿，只手动应用 MCP。如使用了网络拦截，结束后解除。请最后做撤权或重启入口再重复，因为项目撤权也影响另一任务及提案已核对的范围。

两种模式复用真实的本机 [MCP 夹具](../tests/fixtures/mcp-native/README.md)。Ctrl+C/SIGTERM 关闭 PiDone、回收配套 HTTP 进程、移除临时示例、日志与项目。不要用日常配置或生产密钥演示。

```sh
pnpm exec tsx scripts/verify-native-mcp.ts --fixtures
pnpm exec vitest run tests/{mcp-library-api,mcp-test,mcp-transport,mcp-native-probe,mcp-session-policy,mcp-runtime-actors,task-export,i18n}.test.ts
pnpm test:e2e tests/browser/{mcp-settings,mcp-role-team,main-mcp-actions}.spec.ts --workers=1
```

组合命令用支持大括号展开的 Shell，其他 Shell 可分别列出路径。导入检查走生产 HTTP 路由，断言无隐式启动、列出三个工具且零业务调用，并核对 STDIO `exit` 和 HTTP 会话 `DELETE`。实际调用与拒绝以夹具端 `tools/call` 记录为准：允许调用记录精确工具名，拒绝或已失效调用无新增记录，结果不明的写操作不重放，退出另行验证，不依赖模型回复。原生探针、会话策略和 Runtime 检查的传输是真实的，但模型受控或使用较低层策略夹具（见各用例），不代表真实上游。浏览器检查覆盖工作台与 Main 原卡，适用步骤使用受控模型。Linux 上运行 `mcp-transport.test.ts` 的 Windows 路径和可执行文件规则只属模拟，不代表 Windows 实机进程树或浏览器通过。

`tests/mcp-runtime-actors.test.ts` 还用真实 STDIO/HTTP 账本与受控模型验证恢复：已确认写入后的模型断连只重试模型，回执不丢，撤权后的工具请求不发出；写入结果不明后遇到模型断连、HTTP 503 或工具调用被截断，不触发恢复，没有第二次写入，新请求仍可单独读回。发送前明确拒绝的请求不妨碍正常模型恢复和后续获准的调用。

**专用真实 Main 验收（显式启用）**：在安全的环境变量配置中提供 `PIDONE_MCP_TEST_PROTOCOL`（`anthropic` 或 `openai`）、`PIDONE_MCP_TEST_MODEL_ID`、`PIDONE_MCP_TEST_BASE_URL`（专用 HTTPS API 基址）和 `PIDONE_MCP_TEST_API_KEY`，不要通过命令行参数传密钥。须允许访问该专用上游，只使用测试账号/凭据；环境变量设置方式随平台而异。运行：

```sh
pnpm exec tsx scripts/verify-native-mcp.ts --live
```

入口不读取或复制日用模型库，不使用回退服务。它经生产接口发送自然语言 Main 请求：先查状态而不连接，然后提议添加已知 STDIO 夹具但不改变配置，再经决定入口对原卡两步确认，发起新的 Main 请求读取已授权的账本。验收要求观察到上游 2xx、成功的 SDK 工具结果、线上恰好一次 `fixture_read` 和 STDIO 清理。不会强制工具选择；模型未能提议或调用时验证失败。脱敏 JSON 输出 `passed`（退出 0）、`failed` 及失败阶段（退出 1），或缺少/无效专用配置（退出 2）。保留输出、被测 Git 版本、平台和 Node 版本；输出不含提示词、凭据、端点或原始模型响应。这是 Main 的 STDIO 验收，不代表 Windows 或 HTTP / 三角色使用真实模型已验。

**同表对照入口预检（非正式验收）**：Linux，`923e5a4` 加工作区改动，Node 24.20.0 / pnpm 10.29.2。复用现有构建，用 Chromium 打开两种入口并走查首页导入、Main 原卡、STDIO 失败和取消、提案一次确认、旧任务首次 MCP 授权、两种混合提交顺序和方案隔离，以及第二标签页撤权后的真实 409 与手动更正。`pnpm typecheck` 和 `--fixtures` 通过，试用账本没有业务调用。此轮使用受控模型，未覆盖 Windows 实机、真实上游或候选/整合验收。

**历史文档与入口实测（共用任务对照表引入前）**：Linux、`a419f64` 加候选工作树改动。Node 24.20.0 下，`--fixtures` 两种导入及真实传输通过，类型检查通过，三个浏览器套件 23/23。Node 24.2.0 加载 Playwright 服务夹具报 `Unexpected module status 3`，请用较新的 Node 24 补丁运行该套件。Chromium 直接打开两个试用入口，全局导入并测试两种传输，受控 Main 完成原卡两步决定。随后在受管 `controlled-main` 入口用 Chromium 复验预装清单、确认后的 STDIO 失败与取消，以及仅缩减 Worker 工具并返回保留草稿。夹具记录确认三个浏览器测试目标在确认前均未启动、全程无工具调用、每个 STDIO 进程均退出；SIGTERM 清理了临时项目及数据并停止配套 HTTP 进程。未配专用上游时 `--live` 退出 2；使用故意不可达的回环地址时退出 1，均不证明真实上游模型通过。未验证 Windows 实机；候选和整合正式结果另行记录。

### 工作台后台更新回归与性能对照

先用上文的 Chromium 安装命令和 `pnpm build`。专项使用隔离的临时 Git 项目与数据目录，合成 124 个 Main、100 个 Task 会话、所选 Chat 的 15 条消息及任务的 500 条公开事件；不读取用户会话、日志或凭据，不调用上游模型。各命令单独运行，不与其他压测并行：

```sh
PIDONE_WORKBENCH_BENCH=1 pnpm test:e2e tests/browser/workbench-updates-benchmark.spec.ts --workers=1
PIDONE_WORKBENCH_REGRESSION=1 pnpm test:e2e tests/browser/workbench-updates.spec.ts --workers=1
pnpm test:e2e tests/browser/task-detail-benchmark.spec.ts --workers=1
```

对照固定基线 `58609ced4b0162fdd5d7720a3e2e38d225e85eb1`（含独立会话删除回焦修复）。下例从当前候选目录执行；只复制这三个测试路径，不复制产品源码、构建产物或数据，不切换目标分支：

```sh
baseline="$(mktemp -d)/source"
git worktree add --detach "$baseline" 58609ced4b0162fdd5d7720a3e2e38d225e85eb1
for path in tests/e2e-server.ts tests/browser/workbench-updates.fixture.ts tests/browser/workbench-updates-benchmark.spec.ts; do
  cp "$path" "$baseline/$path"
done
(cd "$baseline" && pnpm install --frozen-lockfile && git diff HEAD --exit-code -- src && pnpm build && \
  PIDONE_WORKBENCH_BENCH=1 PIDONE_WORKBENCH_BENCH_BASELINE=1 pnpm test:e2e tests/browser/workbench-updates-benchmark.spec.ts --workers=1)
```

候选也使用锁文件安装并单独构建。保持机器、Node 24（记录用 24.20.0）、Chromium 版本、无头模式、1440×1000、zh-CN 和缓存条件一致；各 CPU 档三轮，每轮新浏览器上下文和查询缓存，禁用 HTTP 缓存。基线开关允许旧版请求和重算行为；仅在固定检出使用。保留 [改前原始报告和环境](../benchmarks/workbench/README.md) 和 [本次前后对照报告](../benchmarks/workbench/comparison.md)，将新报告另存；清理基线检出前先复制其中的结果。

- **负载与判定：**独立 Chat 保持默认展开会话栏，回放同量文字的 1/90 段突发、30 段/秒持续 3 秒、41 条事件含 7 次工具结束（集中及约 251 ms，分别有无 6 次额外 Worker 动态），在回放中实际输入和切换。结构探针另跑，要求无关列表/历史/日志不被反复处理，初始列表、历史和可见日志有正对照；瞬时更新不写工作台键，真编辑仍写入。冷开、100 行 Task 分类、跨分类搜索、顶栏切换和隐藏重连无详情或身份扇出；可见任务工具事件不逐次回读、不刷快照。专项用真实 SSE、受控 HTTP 延迟验证工具结束前公开输出、一次在途加一次必要补读、待办/检查/成员恢复，以及取消旧读后重连去重和视图保留。暖缓存团队首开仍用独立大日志规格：五轮中位数 ≤100 ms。
- **报告：**在隔离入口打印的 `test-results/<运行 ID>/<尝试号>/results/` 下找 `workbench-updates-{1x,4x,probes,real-sse}.json`（也作为附件）。按阶段保留各轮，比较三轮中位数：`rendererBusyMs` 是 Chromium CDP `TaskDuration` 的差值（主线程忙时，跨文档冷导航不报该差值），含 600 ms 尾部及必要的网络等待，不扣静默对照；对照 `deliveryMs` 的实际节奏。`longTasks` 记录 ≥50 ms 的数量、最长时长和原始条目。普通 CPU 的稳态无关后台突发目标为零长任务，超标逐轮列出并定位；冷启动、诊断探针和 4 倍降速压力结果分开，不设跨机硬门槛。`keyToPaintMs`/`switchToHistoryMs` 记录键入/切换到内容可见的绘制机会，不是物理屏幕呈现时间。
- **请求与边界：**分别计详情与快照 GET 的 `started`、`completed`、`canceled`、`failed`、`pending`；已发出即计数，包括已取消的请求。`bytes` 仅累计已完成响应的 Playwright `responseBodySize`（无头部），取消/未完整读取的字节不计，采集不到大小另标识。集中回放调用已连接原生 EventSource 上的页面监听器，不测传输吞吐；`real-sse` 与浏览器专项另走 Store → 原生 SSE，包括真实断线，均非上游模型验收或用户设备 CPU 归因。`reply-activity`、`chat-initial-scroll`、`z-chat`、`workbench` 回归顺序、首屏/跟随/主动上翻、草稿引用、页内附件与提醒去重；`z-chat` 的输入法用浏览器合成事件验证确认键，不代替操作系统输入法实测。另用 `team-sse-reconnect`、`task-elapsed`、`completed-board`、`split-persistence` 及 `chat-session-{delete,copy,rename}`、`chat-sessions-v3` 核对状态、筛选、恢复、会话操作与回焦。

**会话列表重开计时：**对照工具条改动时，改前版本用 `77b22ea98a0730adeb10ef8a27d0b8147558c65e`，两版分别使用各自的测量脚本。改前与当前版本在独立 worktree 中分别运行 `pnpm install --frozen-lockfile && pnpm build`，不移植产品源码。使用同一台空闲机器及相同 Node/Chromium，先完成构建，再串行运行短、长列表：

```sh
PIDONE_WORKBENCH_BENCH=1 PIDONE_REOPEN_BENCH=1 PIDONE_REOPEN_SHORT=1 pnpm test:e2e tests/browser/chat-session-reopen-benchmark.spec.ts --workers=1
PIDONE_WORKBENCH_BENCH=1 PIDONE_REOPEN_BENCH=1 pnpm test:e2e tests/browser/chat-session-reopen-benchmark.spec.ts --workers=1
```

结果路径由命令打印；保存逐轮 JSON 和版本证据（报告含 HEAD、工作树状态、脚本及构建资源 SHA-256；未提交实现还须另存补丁并确认构建来自该补丁）。按 10/124 Main、1x/4x 分组报告中位数及最小至最大范围；断言 100 Task 和当前 15 条消息。独立临时项目、受控数据，无模型请求；每档丢弃一轮暖机，随后五轮各用新上下文、禁 HTTP 缓存，1440×1000、zh-CN、headless。真实标题 click 的 `syncMs` 从可信事件时间戳到冒泡后的微任务，只有在此时能观察到 React 提交的列表状态才记入，包含输入排队，并非纯处理器耗时。`paintOpportunityMs` 是首次 rAF 检查到当前行完整位于实际滚动区域且中心命中，或列表退出且编辑器中心命中的时间；这是绘制机会而非物理显示时间。逐条保留与 click 到 click+600ms 窗口有时间重叠的 ≥50ms 长任务（含点击开始前已启动但覆盖点击者），并非仅窗口内起始的任务。两次操作间移开指针并重开以重置状态；切行不计入开合。重算诊断 `rowDates` 必须单独正对照真实时间格式化，不能用 `sessionFilters` 代替，也不参与计时。

- **当前 Main 操作就绪：**首次悬停从可信 `pointerover` 起，只计到该行 `⋯` 首次可命中，不算四项展开。首次触屏从时间按钮的可信触屏 `click` 起，计到同一行的 Main 工具条内四个可用按钮的中心均可命中，不把 `⋯` 出现或仅一项可命中当作就绪。计时用首次满足条件的 rAF 检查，不点击具体操作，不含 Playwright 往返，但包含事件排队与帧量化。不同布局下的逐项命中另见[会话操作回归](#会话列表与永久删除)。
- **历史对照：**旧版重开优化的基线为 `fa419510a5ee16cafb02efdd419f4e316e470bb2`，不同于上方后台更新基线。如需重跑旧口径，用工具条改动前的 `77b22ea98a0730adeb10ef8a27d0b8147558c65e` 中的 `tests/e2e-server.ts`、`tests/browser/workbench-updates.fixture.ts` 和 `tests/browser/chat-session-reopen-benchmark.spec.ts` 覆盖该历史基线的对应测试文件，按上面的命令取样。旧版悬停和触屏都以行内操作图标可命中为终点；比较重开时可沿用相同的列表就绪指标，操作就绪则按版本、手势和终点分列，不能用旧版行内图标与新版 `⋯` 的差值宣称工具条提速。

**隔离手动验证：**构建后运行 `PIDONE_WORKBENCH_PREVIEW=1 HOST=127.0.0.1 PORT=4410 pnpm exec tsx tests/e2e-server.ts`（使用空闲端口，受管预览沿用分配的 loopback HOST/PORT）。宽屏打开 `/`（或 `/__test/workbench-updates/preview`），在独立 Chat 看到 `BENCH-PAIR Main` 及展开的会话栏。切到 `Bench background Main`，发送 `fixture:workbench:stream`；见到 `BENCH-DEMO-LIVE` 后切回 `BENCH-PAIR Main`，趁约 13 秒受控流式窗口输入草稿、搜索 `bench-pair`、切换 Main/Task，再回背景会话检查 `BENCH-STREAM-END`。点击「与任务看板并排」，打开 `BENCH-PAIR Task`，在「团队」中看 `BENCH-DEMO-TOOL`，回「任务」检查 `Bench final checklist marker` 为完成。手动预览使用较慢节奏以便操作，不是基准采样；结束后停止服务，不暴露到网络。

### Chat 首帧、跟随和回看

用锁定依赖构建后运行 `pnpm test:e2e tests/browser/{chat-initial-scroll,chat-scroll-follow,chat-column,message-center,reply-activity,delivery-review}.spec.ts --workers=1`（支持花括号展开的 shell；也可逐一列出文件）。`chat-scroll-follow` 在打印的 `test-results/<运行 ID>/<尝试号>/results/` 下生成桌面、窄屏截图和样本。以目标会话正文识别首个可见帧；对发送确认前后分别采样；将 `scrollTop`、滚动方法写入和实际位移分列，探针不开在计时轮中。另以 `z-chat.spec.ts` 核对旧消息定位、草稿和附件。大幅重排项使用真实剪贴板粘贴测试并排及窄屏长草稿；原生滚动条拖动项使用完整 Chromium（`pnpm exec playwright install chromium`），不以 `scrollTop` 赋值代替操作。

**隔离试用：**本项验证使用 Node 24.20.0；若 Node 24.2.0 启动测试服务时报 `Unexpected module status 3`，先切换到更新的 Node 24，并确认 `node -v`。构建后运行 `PIDONE_CHAT_SCROLL_PREVIEW=1 HOST=127.0.0.1 PORT=4410 pnpm exec tsx tests/e2e-server.ts`（受管预览沿用分配的 HOST/PORT）。打开 `/__test/chat-scroll/preview`：上翻 A，通过会话名打开列表并切到 B，再切回 A。上翻后发送 `fixture:chat-scroll:stream`；确认后应到底，流式输出中再上翻，试右下向下箭头及手动滚到底，最后确认 `SCROLL-STREAM-END`。点顶栏消息铃铛的 `Scroll A 12` 检查原消息聚焦；从列表的 Task 分类选择 C，试并排和 390px 窄屏。手动夹具用受控回复、临时项目及数据，无外部模型，不用于计时；结束停止服务，不对网络公开。

**原消息定位试用：**在 Node 24.20.0 下运行 `pnpm build`，再用 `PIDONE_MESSAGE_LANDING_PREVIEW=1 HOST=127.0.0.1 PORT=4410 pnpm exec tsx tests/e2e-server.ts` 启动隔离样例（选空闲回环端口，受管预览沿用分配的 HOST/PORT，不设置 `PIDONE_E2E_PORT`）。打开 `http://127.0.0.1:4410/`（原深链 `/__test/message-landing/preview` 也可用）。点顶栏「消息」，选「为既有工作台审阅计划」核对长卡仅加深原边线，按 Tab 到「按此范围拟提案」但不激活，确认边线恢复、按钮焦点仍可见。再从铃铛选「受控文字提醒：任务仍保持暂停」，核对整条细边，点「输入消息」确认细边消失。结束后停止服务。

构建后定向回归：`pnpm test:e2e tests/browser/z-chat.spec.ts tests/browser/workbench.spec.ts --grep 'scope landing visual evidence|controlled Notification callback'`。通知用例验证受控的浏览器 `Notification` 回调，不是系统托盘实测；样例不使用日常会话或外部模型。

**同机对照：**在干净的改前检出（本次为 `4995a719b4731687f7f9a795fc17d4bdd7a630ae`）只移植 `tests/e2e-server.ts`、`tests/browser/chat-scroll*.ts` 和 `tests/browser/workbench-updates-benchmark.spec.ts`，不移植产品源码。各自安装和构建并记录实际 JS/CSS 资源名。旧构建捕获问题可用 `PIDONE_CHAT_SCROLL_BASE=1 pnpm test:e2e tests/browser/chat-scroll-follow.spec.ts --grep 'desktop|sse-first|follow writes' --workers=1`。两边串行运行下列命令；此处不用上面的 `PIDONE_WORKBENCH_BENCH_BASELINE`：

```sh
PIDONE_WORKBENCH_BENCH=1 pnpm test:e2e tests/browser/workbench-updates-benchmark.spec.ts --workers=1
PIDONE_CHAT_SCROLL_BENCH=1 pnpm test:e2e tests/browser/workbench-updates-benchmark.spec.ts --grep 'chat foreground' --workers=1
```

后者各保留 1 倍 / 4 倍三轮：`workbench-updates-{1x,4x}.json` 给出工作台基准，`chat-foreground-{1x,4x}.json` 是当前长会话前台 90 片段 / 3 秒跟随、回看和切换的独立样本。核对完整正文、实际节奏、逐轮及中位数、输入和切换的绘制机会、主线程忙时、≥50 ms 长任务数量和最长时长；异常同条件配对复测，不跨机器比较。缓存切换可复用与实际生产构建匹配的同版和交错对照：若毫秒级差异与同版波动相当、未稳定复现明显变慢，且未见明显卡顿或其他可复现退化，记录初测、复测与采样局限即可，不要求连续合成帧归因，也不声称绝对无差异。确认本次引入的明显、可复现退化须修正后再验。候选和合入版本分别构建、启动并在实际浏览器复验首帧已到底、发送、上翻恢复、原消息定位及滚动写入与位移；版本不匹配的性能数据不得充当本版证据。

### 工作台主题

使用匹配的 Playwright Chromium 和独立浏览器，按[外观操作路径](usage.md#外观)验证。先执行 `pnpm typecheck`、`pnpm exec vitest run tests/i18n.test.ts` 和 `pnpm build`，再运行 `pnpm test:e2e tests/browser/workbench-theme.spec.ts`。使用隔离服务与合成数据，不接入日常项目、密钥或外部模型。

**试用。** 构建后可运行 `PIDONE_WORKBENCH_PREVIEW=1 HOST=127.0.0.1 PORT=4410 pnpm exec tsx tests/e2e-server.ts`；选择空闲回环端口，受管预览沿用分配的 `HOST`／`PORT`。打开 `/__test/workbench-updates/preview` 进入 `BENCH-PAIR Main`，点「与任务看板并排」，再从项目齿轮进入外观。在不设 `PIDONE_WORKBENCH_PREVIEW` 的另一实例用 `/` 检查首页齿轮（预览模式的 `/` 会跳到项目）。两实例来源不同，不用它们互相证明偏好共享；同源恢复应在普通隔离实例内验证。试用结束后停止服务。

**取证。** 使用实际产品控件和浏览器明暗偏好。无记录时模拟暗色系统；再经外观选择固定暗色并在浅色系统重开页面，采样最初的工作台画布及首个可见内容帧或保留连续画面，另核对固定浅色覆盖暗色系统。完成加载后的单张截图不能证明没有白闪。核对设置关闭后的系统变化、固定／自动切回、同源恢复、存储失败提示及并排草稿、附件、筛选、滚动、焦点和未保存表单。保留同数据、同视口的外观和并排明暗对照；检查简中／英文桌面和 360／390px、主要普通文字和必要非文字指示的对比度（WCAG AA 分别至少 4.5:1 和 3:1），以及原始媒体和原型是否保真。

在隔离检出中分别构建、启动并检查实际候选和实际合入版；比较改前浅色时也从真实基线版本构建。分别记录 Git 版本、入口、语言、视口、命令与结果、证据路径及未覆盖项。不要用原型、注入颜色或其他版本截图代替当次验证。

### 设置范围检查

构建前端后运行 `pnpm test:e2e tests/browser/settings-scope-journey.spec.ts`。综合用例从同一个隔离服务的空项目列表开始，检查首页和项目的全局设置重读，再用两个独立 Git 项目核对项目设置的数据边界。用例使用假 Key、独立 Pi 配置和服务数据，任务及用量为受控数据，不连接上游模型或改写日常配置；双语桌面及 360px 截图写入命令打印的 Playwright 输出目录。若 Node 24.2.0 下内联加载服务模块报告 `Unexpected module status 3`，使用较新的 Node 24（本次验证用 24.20.0）重试。`settings-layout`、`global-model-settings`、`model-settings`、`model-usage`、`agent-resources`、`logs-settings` 和 `task-export` 另有键盘和焦点、失败反馈、状态保留及下载的定向回归。涉及重置共享服务夹具的用例应在一次运行内使用 `--workers=1`；可并行启动多个隔离的 `pnpm test:e2e` 命令。

#### Agent 对照与任务导出

分别构建候选和合入版本，用隔离项目和受控数据运行同一组浏览器检查，不接触日常数据、真实模型或外部 MCP 服务：

```sh
pnpm build
pnpm test:e2e tests/browser/agent-grid.spec.ts tests/browser/agent-resources.spec.ts tests/browser/mcp-role-team.spec.ts tests/browser/tasklead-thinking.spec.ts tests/browser/resource-scope-layout.spec.ts tests/browser/settings-layout.spec.ts tests/browser/task-export.spec.ts --workers=1
```

- **Agent：**按[使用指南](usage.md#项目-skills-与-agent-设置)打开项目设置的 Agent 页。两语均在 960 × 640 弹窗中用 8/4/2 项 Skills、无 MCP 分配、档位可用且无额外警告的场景测量同行位置、完整预览及两段说明的首屏下沿。再核对独立展开、空列表、长名称、多服务器，及 360px、390px 角色纵排。核对图标提示、逐层 Escape 和回焦、取消、保存重读、角色隔离、只读项目指令与失败反馈。
- **导出：**在两语桌面、360px 和 390px 下用指针及键盘选择末项「导出任务 / Export tasks」，检查文字单行落在选中底色内。桌面仍显示原标题「任务执行记录 / Task execution records」，导航不请求 ZIP。按[导出操作](usage.md#导出可观测数据)用标题、ID 或标签搜索，并验证同次打开设置期间切换分类或范围后搜索与勾选仍保留。点击「导出 ZIP / Export ZIP」下载后，解包核对勾选的任务目录和原有公开记录断言；上方综合用例另核对项目边界与 Key 脱敏。`export-{zh,en}-{1280,360,390}.png` 位于命令打印的 Playwright 输出目录下各用例子目录。候选与合入版本分别保留自己的实装截图和检查结果。

#### 历史实测：设置范围（非当前保证）

2026-12-13 设置范围拆分验收：`pnpm typecheck`、`pnpm build` 通过；Node 24.2.0 下 `pnpm test --maxWorkers=4` 通过 69 文件、729 项。Node 24.20.0 下串行 Chromium 综合路径通过，生成首页和项目的中英文 1280px / 360px 共 8 张截图；核对了项目 A 保存后项目 B 与首页重读、两种下载的 UTC 文件名、ZIP 的项目边界及凭据脱敏。`chat-new-main`、`workbench`、`z-chat`、`task-elapsed-layout`、`board-language`、`project-navigation`、`multi-project` 共 160 项相邻回归通过。严格校验 `task-bcdac6dc62b8` 通过；正式归档后，严格校验结果与基线一致：12 份中 9 份通过、3 份有既有长需求警告，无新增警告。

首次整合后 Chromium 回归通过 289/290 项。从提案错误进入设置的用例改为等待关闭按钮实际获得焦点再按 Escape，并断言弹窗关闭及焦点回到「配置模型」；模型与语言用例定向复测通过 15/15 项，包含首页、项目以鼠标与键盘打开原生下拉时的 Escape 顺序。在另一次重复运行中，有一轮已通过 Escape 和回焦断言，但最终任务创建未在 15 秒内完成。

### 提案交接与执行方案

使用 Node 24、pnpm 10、Git 2.43+ 和 Playwright Chromium。先构建，再运行隔离的实际工作台：

```sh
pnpm build
pnpm test:e2e tests/browser/execution-presets.spec.ts
pnpm exec vitest run tests/execution-presets.test.ts tests/execution-presets-api.test.ts tests/execution-team-runtime.test.ts
```

浏览器用两份临时 Git 项目及受控 Actor，通过真实 HTTP 路由核对简中与英文的桌面和 360px 交接、阅读位置、选择和另存、跨项目复用及失败后创建。截图写入本次 `test-results/` 目录。SDK 集成用例另以真实 Pi SDK 连接回环 Anthropic SSE，核对并行任务在公共设置变动、数据库重开、恢复及目标变更之后发出的实际模型请求、执行 ID、Skill 索引和使用记录；不代表外部模型服务或模型自主行为的验收。

手动试用可运行 `PIDONE_EXECUTION_HANDOFF_PREVIEW=1 PORT=4497 pnpm exec tsx tests/e2e-server.ts`，打开启动日志列出的两个项目地址，在 Chat 中打开「查看提案」。测试服务包含强权限测试接口、只允许绑定回环地址，不得用于生产或向不可信用户开放；试用完成后停止。

#### 已创建任务的执行方案

沿用上面的环境与构建命令。专项入口：

```sh
pnpm test:e2e tests/browser/task-execution-team.spec.ts tests/browser/execution-presets.spec.ts tests/browser/task-team.spec.ts --workers=1
PIDONE_TASK_EXECUTION_TEAM_PREVIEW=1 HOST=127.0.0.1 PORT=4497 pnpm exec tsx tests/e2e-server.ts
```

两条命令分别运行。手动试用在隔离服务的 `/`（或 `/__test/task-execution-team/preview`）打开「执行方案试用 · Task execution presets」，按[任务操作步骤](usage.md#调整已创建任务的执行方案)进入「团队 → 成员」旁的滑杆；启动日志还列出看板、无成员任务及第二项目。试用服务包含强权限测试控制，只可用于隔离环境并绑定回环，试用后停止。Chromium 打开实际生产构建，覆盖简中和英文桌面及 360px 窄屏、看板入口、直接调整与先选后调、个人库跨项目重读、关闭取消、恢复与撤销、失效修正和过期冲突。核对 ✓ 应用后重读、图标提示和键盘回焦、无横向溢出，以及成员翻页、日志筛选、展开和阅读位置不受影响。回归提案创建、历史只读、目标变更及人工验收权限。受控 Actor 仅证明应用接线和浏览器行为。

另用上面的 Vitest 专项验证服务端原子校验和运行边界。用真实 Pi SDK 发请求到隔离的回环 HTTP 模型端点，观察同一任务下旧 TaskLead 调用、运行中和已受理排队的 Worker 继续使用 A、应用后新受理 Worker 使用 B、下一次空闲新 TaskLead 调用使用 B。核对实际模型路由、执行 ID、Skill 索引、显式引用及使用记录，并对照重启、恢复和目标变更；不能只检查界面或数据库。回环模型与受控 Actor 不替代外部上游验收。可将断言后的脱敏观测写到已存在目录：

```sh
PIDONE_EXECUTION_TEAM_ROUTE_EVIDENCE="$PWD/route-evidence.json" pnpm exec vitest run tests/execution-team-runtime.test.ts
```

正式整合后，从整合版本独立构建并复验关键测试和实际浏览器路径。记录版本、环境、实际执行结果与未测范围；交付可访问的隔离入口、试用步骤、实装截图和脱敏路由证据。导出前去除认证头、密钥、私有端点和请求正文，保留能对照新旧选择的安全标识。

### 目录原型 HTTPS 检查

实际 HTTPS 入口和受控代理使用同一套 [转发规则](../scripts/https-preview-proxy.ts)。入口校验外部 Host，将正常工作台来源映射到本机应用。沙箱的 `Origin: null` 仅随目录原型只读子资源请求原样转发，应用继续校验 Host、引用归属和文件。`pnpm exec vitest run tests/app.test.ts tests/prototype.test.ts` 核对两层规则。

受控服务通过 `PIDONE_E2E_HTTPS_PORT` 在 loopback 启动 HTTPS 入口。该模式需要 OpenSSL 生成一次性测试证书，并启用 Chromium 和 Firefox 项目。证书与测试数据放在隔离目录。Playwright 只在该模式接受测试证书。

```sh
pnpm exec playwright install chromium firefox
pnpm typecheck
pnpm exec vitest run tests/app.test.ts tests/prototype.test.ts tests/i18n.test.ts
pnpm build
PIDONE_E2E_HTTPS_PORT=4411 pnpm exec playwright test tests/browser/z-chat.spec.ts \
  --grep 'directory preview|Main previews hand off|the chosen prototype|a single picture|expanded history|ordinary task details'
```

浏览器用例核对实际子资源响应、样式、图片解码和脚本交互，以及首屏加载失败、手动刷新和旧 iframe 消息。使用同一 Playwright 命令时省略 `PIDONE_E2E_HTTPS_PORT` 即可检查本机 HTTP 直连。

### 看板、团队与实时重连

安装 Chromium 后，在仓库根目录执行：

```sh
pnpm build
pnpm test:e2e tests/browser/active-workers.spec.ts tests/browser/project-navigation.spec.ts \
  tests/browser/split-persistence.spec.ts tests/browser/team-sse-reconnect.spec.ts \
  tests/browser/worker-execution-detail.spec.ts tests/browser/task-elapsed.spec.ts
```

用例使用回环测试服务、临时项目和受控 Worker，不接入日常项目或真实模型。双任务用例经 Store → 原生 EventSource 交错发送可区分的公开输出，核对看板人数、头像、各卡动态与「团队」成员及日志的归属。关闭详情应回到入口焦点，保留并排 Chat 和草稿。断线后看板显示「—」且不显示旧活跃头像，团队和运行中 Worker 的执行详情保留上次记录并提示断线；重连校准，不补播历史反馈，确认空闲才显示 0。用例还检查已移除的历史接口返回 404，并记录浏览器请求和事件以核对无历史请求或图专属输出推送。

实际浏览器中核对简中与英文桌面及 360px：左栏仅有 Chat、任务看板、项目文件、记忆库，仍有悬停和键盘提示；旧并排布局保留原会话、草稿和限幅后的宽度，右侧恢复看板，窄屏暂只显示看板，未主动退出则放宽后恢复并排。对照看板和详情累计时长，在「验收」查看对应版本的证据。交付时分别复验候选与合入构建，保留代表截图和请求／事件证据。受控用例不能证明真实模型自主执行。

<a name="任务演进非空视觉取证"></a>

### 历史流程：任务演进非空视觉取证

以下是已移除功能的记录，不是当前复跑入口。旧夹具和脚本见[仍含旧入口的 v0.15.0 源码](https://github.com/pphboy/pidone/tree/v0.15.0)；下列命令只记录当时的环境。现行检查见[看板、团队与实时重连](#看板团队与实时重连)。

旧流程先 `pnpm build`，再运行 `PIDONE_EVOLUTION_PREVIEW=1 PORT=4497 pnpm exec tsx tests/e2e-server.ts`。这会在独立临时 Git 仓库启动时创建真实分支及汇回、两个有轨执行任务、无轨执行和静态任务；不是用户数据。服务仅允许本机 Host/Origin，且测试服务只绑定 loopback；它包含强权限测试接口，不得作为生产服务或向不可信用户开放。打开 `http://127.0.0.1:4497/projects/P-000000000001`，看板点击「任务演进」。启动日志或 `GET /__test/evolution/preview` 返回本次随机 ID；打开演进后，在本机执行 `curl -X POST -H 'Content-Type: application/json' -d '{"text":"受控公开进展"}' http://127.0.0.1:4497/__test/evolution/<active ID>/output`，对应卡显示新日志并轻跳。事件经测试夹具的 Store → 现有 SSE，不是 SDK 或真实模型输出；关闭再打开不会补播。完成后停止服务。

`scripts/evolution-evidence.mjs` 在该服务上生成 1280×800 和 360×800 原型 log 版／实装截图、实际浏览器 WebM 录屏及标注实际采集区间的截图；需要本机 `/tmp/pidone-tree-worker.prototype.html`。默认保存到 `/tmp/pidone-evolution-evidence/`，支持 `EVIDENCE_URL`、`EVIDENCE_DIR` 和 `EVIDENCE_LABEL`。桌面 overview 缩小两次以容纳两条执行轨、汇回与无轨任务；小比例文字较小，另看初始视野、输出截图及录屏。截图间隔包含请求、轮询与截图开销，`frame-timing.json` 的时间不是动画开始时间；不能仅凭这些帧断言单次跳动，须查看录屏并结合浏览器测试。受控输出不代表真实 Agent 工作。

<a name="任务演进性能基准"></a>

### 历史流程：任务演进性能基准

下列方法与历史实测仅适用于原版本；已移除的基准脚本不是当前验证入口。历史对照在同一机器、Node 24、Git 和已安装 Chromium 上串行比较，基线与候选分别用独立检出和各自构建，复制完全相同版本的 `scripts/benchmark-evolution.ts` 到基线检出；不改目标分支。两边安装相同锁文件依赖，分别执行 `pnpm build`，然后各自执行（输出目录使用不同绝对路径）：

```sh
PIDONE_BENCH_PORT=4593 PIDONE_DELIVERY_OUTPUT_DIR=/绝对路径/基线或候选 pnpm exec tsx scripts/benchmark-evolution.ts 85 5 --browser
PIDONE_BENCH_PORT=4593 PIDONE_DELIVERY_OUTPUT_DIR=/绝对路径/基线或候选 pnpm exec tsx scripts/benchmark-evolution.ts 2 5 --browser
```

脚本在 `TMPDIR` 下建立独立真实 Git 仓库、工作树和内存任务库，退出时删除。85 任务中 75 个有四次贡献并汇回，部分从另一任务的真实提交分叉，部分汇回后再提交，另有 10 个无贡献任务；第 73 项有汇回后未汇更新，第 85 项无更新，二者设置为执行中，其余为静态完成状态。Git 作者、时间、任务 ID 和输入固定；投影实得更新数以报告为准。小图为两个各有两次贡献的静态任务。每轮刷新追加 `refresh-N` 项目提交，下一轮首开包含之前轮次的提交；对照须保持重复数和顺序一致。每次新页面，不预取；前后同浏览器、构建和缓存条件，避免并发负载。输出目录的 JSON 含原始样本及中位数，首轮截图和 SVG 路径另存；终端只打印碰撞汇总，完整坐标保存在 JSON 文件。`collisionSamples` 记录 SVG 本地坐标的卡片、路径端点、历史和接卡路径各自的 1 单位采样命中。采样并非严格几何证明，须结合路径和卡片人工检查；截图仅为合成数据。

`samples` 是直接投影调用的耗时、累计 Git 耗时与调用数；`browserSamples` 从实际点击到全部卡和当前真实 HEAD 路径存在、画布可见、至少一张完整卡（长图须为执行卡）在画布内并经过两帧。长图共同门槛还要求至少一张完整执行卡的实际 SVG 接卡路径末端和端口均在画布内、与卡左缘中心对齐（屏幕坐标容差 2px）；小图无执行卡，仍要求完整卡。记录完整可见卡数、完整接点数与各接点线型；15 秒内未满足则报告原因并失败，不采半帧。此性能门槛不替代桌面两张执行卡同时可见等独立视觉验收。`refreshSamples` 先提交真实 Git 变更，基准服务经 Store 发 delivery 事件，以浏览器 EventSource 收到对应 change 为起点，到新 HEAD 路径出现并经过两帧；不包含提交或通知请求前半段。刷新前后检查 scroll 与缩放不变。接口分段和 Git 数各自报告；Git 数是直接投影的命令数，不是浏览器网络请求的调用追踪。基准不是模型验收，不能单凭它证明跨轨正确、所有视口交互或光流速度。端口可自行调整，结果受负载影响，不同历史或不同机器不可直接比较。

#### 历史实测：两次任务演进对照（非当前保证）

2026-12-17 待交付源码对照：以 `44760c757fc8b57a78af593ab204c6528bf317d6` 为基线，Node 24.20.0、Git 2.52.0、Chromium 158.0.8127.18（Linux x64）。使用同一脚本和上述隔离方法，每组 5 次；下表单位为 ms，Git 列为每次直接投影的调用数。

| 场景 | 首开 前→后 | SSE 刷新 前→后 | 接口首开 前→后 | 接口刷新 前→后 | Git 调用 前→后 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 85 任务／387 更新 | 1071.5→744.5（−30.5%） | 1075.1→736.6（−31.5%） | 1035.6→655.3 | 1042.5→666.5 | 423→263 |
| 2 任务／8 更新 | 48.0→47.6 | 48.0→40.1 | 34.5→29.1 | 31.8→28.9 | 16→12 |

长图前后均完整投影 387 个节点、无不可用任务。直接投影中位数 878.06→669.24 ms，后者的 Git 累计耗时中位数为 651.06 ms；接口仍是主要等待。长图首开响应至绘制中位数约 32→82 ms，包含新布局的避让工作与绘制等待，并非单独的布局 CPU 计时。长图历史线命中卡片的采样数从每轮 41 降至 0，接卡线命中其他卡均为 0；对应端点与边集合另由布局和浏览器断言验证。小图首开不到 1 ms 的差距不作速度结论。隔离候选和合入后须另取证，不复用本表作为正式检查结果。

2026-11-27 同机前后对照（Node 24.2.0、桌面 Chromium、各 5 次中位数）：优化前在基线提交 `9c78231` 的隔离 worktree 中使用同一基准脚本和同一构建的前端，优化后使用当前服务端实现。

| 场景 | Git 调用 前→后 | 服务端 ms 前→后 | 首次打开 ms 前→后 | SSE 刷新 ms 前→后 |
| --- | ---: | ---: | ---: | ---: |
| 30 任务 | 191→114 | 404.55→239.93 | 429.2→275.1 | 336.7→262.3 |
| 2 任务 | 23→16 | 50.48→33.93 | 74.1→74.6 | 80.7→63.6 |

30 任务 Git 分布从 rev-parse 62、show 18、merge-base 47、log 64 降为 62、18、17、17；首次请求中位数 396.5→253.8 ms，刷新请求 304.3→218.5 ms。2 任务首次打开差异 0.5 ms，不宜视为显著变化。基准仅覆盖受控数据和本机环境，不等于真实项目端到端体验。原始任务说明的 189 次、347–352 ms 来自未提供拓扑的另一隔离数据集，不能直接与此 fixture 比较。

#### 当前受控检查：Chat 回复动态

Chat 回复动态的定向检查使用 `pnpm exec playwright test tests/browser/reply-activity.spec.ts`。它在正式工作台中通过受控 SDK 事件检查 Main 与 TaskLead 的动态、正文、终态及会话隔离，并在 Playwright 输出目录保存桌面和窄屏截图；不是上游模型行为验收。测试服务的 `/__test/activity/enable` 与事件控制接口仅供该夹具使用，正常应用不注册。

## 项目资源检查

```sh
pnpm verify:agent-resources
```

受控资源验收在独立临时项目和隔离数据目录中导入包含 references 与二进制文件的 Skill，为 Worker 选择、读取真实 SDK 系统提示与原生文件工具，检查运行中使用保护、删除后列出的可用角色 Skill 为空和重启后的空库，并确认另一项目及来源目录未被修改。脚本不证明保存的旧选择已清除；删除后旧选择失效与规格差异见 [Harness 维护指南](harness.md#项目-skill-资源)。证据写入 `.pidone/agent-resources-acceptance/`，明确区分受控 SDK 验证与真实上游模型行为。正式界面流程由 [tests/browser/agent-resources.spec.ts](../tests/browser/agent-resources.spec.ts) 覆盖，截图证据保存在 `.pidone/agent-resources-ui-acceptance/`。

单独运行正式资源 UI 用例时，先安装 Chromium 并构建前端，再执行：

```sh
pnpm exec playwright test tests/browser/agent-resources.spec.ts
```

## Harness 加载检查

```sh
pnpm exec vitest run tests/harness.test.ts tests/agents.test.ts
pnpm build
PIDONE_TEST_HARNESS_ROOT="$PWD/dist/harness" pnpm exec vitest run tests/harness.test.ts
```

第一条检查加载、请求中的实际指令、包替换与恢复及完整工具；最后一条验证三个构建包的真实 SDK 加载。包结构与生效方法见 [Harness 维护指南](harness.md#修改生效和恢复)。

## 交付证据与人工验收

使用独立 Git 仓库、磁盘 SQLite 和受管服务。不要拿开发仓库的合并、原型或旧交付记录当新流程证据。单元、受控 SDK、实装浏览器和真实模型的结果分别记录；受控 SDK 通过只证明接线，不能证明角色会自行选证或正确区分追问和退改。

- **Git 与工程恢复**：记录最初的目标分支、任务来源和实际候选。用 `git rev-parse <目标分支>` 核对送审、试用、补证时目标不变；用 `git show -s --format=%P <候选>` 核对目标和已归档来源两亲。确认后用 `git merge-base --is-ancestor <候选> <目标分支>` 验证是否实际写入。让另一 Task 推进目标，确认旧候选不能自动换底重用授权。分别在写入前及写入后、Task 工作树同步前中断；先读真实引用、合入候选和实施工作树，再续接。比对用户本地修改与暂存状态是否保留。已应用且目标已前移的场景，不以目标 HEAD 与候选不等判断未应用。
  定向复现：`pnpm exec vitest run tests/delivery-engineering-apply.test.ts tests/delivery-engineering-prepare.test.ts tests/delivery-workspace.test.ts`。应用测试会在隔离仓库的引用事务准备阶段暂停授权；只有解除阻塞后目标引用仍未变、原改动和暂存内容不丢失才算通过。若真实写入后响应丢失，再结合同一命名引用的 `git reflog show refs/heads/<分支>` 和祖先关系核对；不把进程退出码当作引用未写的证据。`pnpm exec vitest run tests/delivery-legacy-recovery.test.ts` 验证升级前实际已合入的未完成任务，须明确续接、只补同步与正式复验；检查目标与 reflog 未再写，也未生成历史审批。
- **SQLite 与受控 SDK**：让两个任务同时待审，正常停止并重开同一数据库后核对版本、原会话、同版静态材料和停表；另一自动任务无需审核仍可结束。验证历史提醒、重试与批准/退改并发不会改投新版。逐条区分 `source`、`candidate`、`integrated`，即使 SHA 相同也不得代用，记录最新失败、实际写入后阻塞及补做的步骤。定向运行 `pnpm exec vitest run tests/delivery-restart-race.test.ts`；以 `PIDONE_TEST_DELIVERY_TRACE=1` 额外输出隔离任务、提交和检查阶段的取证摘要。
- **实装浏览器**：先 `pnpm build`，共享重置夹具用 `--workers=1`。在简中／英文、宽屏／停靠 Chat 和 360px／390px 核对四列内横滚、验收材料、同版原会话、键盘往返回焦和审核提醒；断网或确认响应丢失时只重读原版。存截图时注明 viewport、语言、Task 和交付版，批准和完成各用独立断言；材料取件和在线入口从实际服务读取。
- **真实模型**：`verify-delivery-review.ts` 的提案按钮选择器已为当前「创建并执行」（非旧 `test:live` 路径）；按[本机接入与隔离](#本机接入与隔离)准备并构建，运行 `PIDONE_TEST_MODEL_ID=<已保存连接ID> pnpm exec tsx scripts/verify-delivery-review.ts --scenario=both`。自动和人工可分别用 `--scenario=auto`、`--scenario=human` 执行；默认每条路径最多 35 分钟，会消耗真实模型 Token。自正常提案确认起记录 Lead 的证据选择、待审停止、按需试用与补证、原会话退改和新版重送；人工只从当前验收页批准。脱敏结果、阶段检查、Git 前后与成品索引保存在 `.pidone/delivery-review-acceptance/run-*/{auto,human}/`。`--dry-run` 只核对 Git、SQLite 和回环服务的环境隔离，不算真实模型或界面验收。上游或本地依赖不可用时保留阻塞证据，不用受控 SDK 替代。

### 专用真实模型：自动修复并交付

[验收脚本](../scripts/verify-delivery-review.ts) 的 `auto-repair` 独立于既有 `auto`、`human` 和默认 `both`。先做无凭据预检（无需构建、Chromium 或模型）：

```sh
pnpm exec tsx scripts/verify-delivery-review.ts --help
pnpm exec tsx scripts/verify-delivery-review.ts --scenario=auto-repair --dry-run
```

预检必须实际重现初始计数器错误：原回归测试退出 1，点击一次计算出 2 而非 1；再核对独立 Git、SQLite 和回环服务。报告为 `dry-run`，没有真实模型、浏览器或零干预验收结论。正式运行未显式指定 `--model=cc` 时退出 2，不读取日常模型库，也无回退。

**只在本任务明确准许后执行。** `cc_opdsf` 必须是获准用于当前任务、当前用途的专用非生产、非日常连接；只由 [cc-profile.ts](../scripts/cc-profile.ts) 从启动时 HOME 的 `.bashrc` 读取字面量，在进程内接入，不执行函数、不传 Key、不沿用历史任务授权。会发送隔离样例请求并消耗真实 Token，不用于真实用户项目。需要 Node 24、pnpm 10、系统 Git、匹配的 Chromium，以及当前实际提交版本的锁定依赖和新构建。在干净的隔离候选检出运行：

```sh
pnpm build && pnpm exec tsx scripts/verify-delivery-review.ts --scenario=auto-repair --model=cc
```

如在 TaskLead 的候选 `run_check` 中运行，先依环境准备锁定依赖与浏览器。该检查可使用 `phase: "candidate"`、上述命令及 `outputs: ["auto-repair-evidence.json"]`。`run_check` 自动分配 `PIDONE_DELIVERY_OUTPUT_DIR`；命令必须保持前台，等待退出，并给默认 35 分钟的场景预算、构建和清理留足时间（`--minutes-per-scenario` 可降低预算，不把超时当通过）。启动 HOME 须能读取获准入口；不要在命令、报告或项目里复制凭据。Chromium 按启动环境解析：必要时设置与安装时相同的绝对 `PLAYWRIGHT_BROWSERS_PATH`，保证测试可执行文件和无头浏览器均已安装。脚本处理 SIGINT/SIGTERM 并关闭本次 Chromium、服务和受管预览，外层应允许收尾，不后台化或遇到结果不明后自动重发。

驱动在确认前记录失败基线，只通过工作台进行范围答复和提案确认。之后仅观察，直到打开正式入口并断言 `0 → 1`，不代替团队执行检查或写修复。通过需同时核实：原 Main 与 TaskLead 对话、连续事件和执行记录；团队重现失败；原测试和项目入口未变且实际应用代码有差异；来源、候选和目标 Git 版本、唯一目标写入、同步、候选与合入后的独立测试和受管浏览器检查；以及原 Main 发布的正式成果。用户催办、手动恢复、代跑验收、传报告各须为 0，无法核实不算通过。

脚本用独立 HOME、Pi 与 SQLite 数据、临时 Git 及回环端口。独立运行将报告和正式页面截图写到 `.pidone/delivery-review-acceptance/run-*/auto-repair/`。受管检查将原报告放在输出目录下的对应 `run-*`，另以固定文件名 `auto-repair-evidence.json` 供成功后登记；失败或未验保留报告和非零退出，不把原始数据库、模型内容或临时项目当可发布材料。报告区分 PiDone 检出 SHA 与计数器基线、来源、候选、目标 SHA。临时应用在验收结束关闭，不是 PiDone 工作台交付入口。候选换版按同一仍有效许可重新取证；实际合入后的 PiDone 工作台另做正式测试、受管运行和浏览器操作。单个真实样例不替代受控冲突、结算、决定、恢复和保护回归，旧场景及下文历史记录仍只证明原有条件。

## 上下文预算与恢复

**受控回归。** 在锁定 Pi SDK 1.0.2、独立临时目录和 HTTP/SSE 回环上游用合成消息复验，不读取事故任务或日常会话。按上游实际收到的请求计数，不把生成步骤、SDK 尝试、HTTP 请求和成功压缩混为一谈。

```sh
pnpm exec vitest run tests/model-retry.test.ts tests/model-retry-sdk.test.ts
pnpm exec vitest run tests/agents.test.ts tests/runtime.test.ts tests/model-runtime.test.ts tests/worker-dispatch.test.ts
pnpm exec vitest run tests/model-activity.test.ts tests/monitor.test.ts tests/model-usage.test.ts tests/task-export.test.ts tests/i18n.test.ts
```

- **断流**：对 Main、TaskLead、Worker 的普通请求及自动摘要，检查直接断流与 Chat Completions 代理转发的 `stream disconnected before completion: stream closed before response.completed`。首次断流后成功应只有原请求及其一次串行重试；历史成功、前缀断流后成功应为历史 1 次、前缀 2 次、完整检查点 1 个。核对原流已结束、执行和会话未变，已完成写入、输入和分工结算各一次。孤立 EOF、认证或额度拒绝、真实超窗不因此重试，副作用不明或耗尽不强行恢复。503 等待、停滞和重复检测另见[模型流与诊断](#模型流与诊断)。
- **摘要**：核对初始、增量历史和轮次前缀的精简要求、原材料和 1M 窗口下的分段预算（原预留 16384 且模型允许时，历史 13107、前缀 8192）。普通、手动及自定义路径不注入。任一段不完整不写检查点；成功保留文件追踪及可归属用量，不重复计账。预检查和最终请求双触发、新输入、连续工具返回或只变另一段时，同材料同策略的已超限段不再发出。改变该段材料或有效策略可重评，其他会话独立。
- **比例**：256K/80% 下 204799 不触发，204800 触发。对照预检查已触发后自然继续，以及预检查低于阈值、仅最终请求达到比例但仍有空间的情形。从首次触发起各 1 次超限摘要、1 次成功普通生成，无人工继续或需处理。自然继续不追加；仅本地比例拦截的未发送步骤最多额外续接一次。核对同文不同输入、排队补充、结构化回答、`task_start` 和工具结果各自归属，逐次复算。输入不全、SDK 不允许、授权失效或未知失败不额外放行，事后压缩失败不重开回复。
- **空间耗尽**：128K 下对照 72382 与 126027 两种估算（含旧 usage 加上下文编辑）。仅余 1 token 占位不得发送。该夹具含此前的历史请求：压缩后恢复共 3 次（历史、摘要、生成），摘要失败或取消共 2 次，关闭压缩仅历史 1 次。首次请求无材料且无空间为 0 次；压缩后仍不足不循环。

TaskLead 预压缩用例在普通生成开始前核对动态，分别验证正常完成只保留一条回复和主动停止后记录已停止、下轮可继续。连续截断用例覆盖 Main、TaskLead 和 Worker。自动压缩关闭或未达阈值时，只收到两次生成请求。首次截断后达到阈值时，两次生成之间可有一次摘要请求。核对没有工具副作用、没有第三次生成、失败后新请求可正常完成，以及有效工具执行后可再次恢复。

在 `tests/model-runtime.test.ts` 核对初始化中、输入扩展准备中和停止时的排队补充顺序与单次接收，以及已排队的请求沿用原连接和上下文策略、下次空闲调用才切换。另用 `pnpm exec vitest run tests/service-models.test.ts` 检查两处保存接口。前一条回复连续截断，或截断后的恢复请求返回 HTTP 400 且没有正文时，核对其失败状态、工具日志和正文归属不受后续答复影响。首次工具截断后重新发起完整调用、正常纯工具续接、429 或部分正文后的重试均可合并补充输入。核对恢复过程中没有提前发出失败事件，成功只结算一次，后续失败或停止不覆盖原有正文。旧 Pi 配置损坏时，核对用户和项目入口均拒绝修改，项目只读查询保留各角色的可用状态。恢复后仍可使用原版本提交一次。

在预检查、退避和结算续接处核对停止、暂停、撤销、删除、目标失效与服务关闭后无额外恢复请求或迟到成功。后台 Lead 最终失败后不再开工，安全在途 Worker 只结算一次；失败 Task 仍需显式恢复，其他 Task 不受影响。用 `pnpm exec vitest run tests/agents.test.ts -t "settles only this invocation"` 复验历史消息不决定本轮终态。

**浏览器与导出。** 先 `pnpm build`，再运行 `pnpm test:e2e tests/browser/reply-activity.spec.ts tests/browser/task-export.spec.ts --workers=1`。打开 Main 和 Task 对话，展开原回复动态，切换简中和英文，核对恢复完成、真实失败和主动停止。查看 Task 终态与成员详情，下载 [Eval ZIP](usage.md#导出可观测数据)。按执行和尝试 ID 对照 `monitor.json`、监视查询及回环次数；前缀重试的 `retryOf` 指向断流而非成功历史。对照回复与 Worker 事件区分 `stream_disconnect`、`compaction_limit`、`compaction_failed`、`context_exhausted` 和实际发生的 `model_retry`、`generation_resumed`。取消等待不算恢复，本地阻止或去重不产生上游尝试和用量，不补旧记录，Main 不计入 Task。新增诊断不得包含请求或上游原文、摘要、推理、参数或凭据。区分界面预置事件、回环调用与真实模型；实际整合候选及合入后版本分别构建、复验并留证。

**手动复核受管预览。** 构建后由管理器提供空闲 `PORT` 和回环 `HOST`，设置 `PIDONE_RECOVERY_PREVIEW=1` 启动 `node --import tsx tests/e2e-server.ts`。不要设置会覆盖端口的 `PIDONE_E2E_PORT`。仅限本机回环，不要公开测试路由。等价本地示例：

```sh
PIDONE_RECOVERY_PREVIEW=1 HOST=127.0.0.1 PORT=4179 node --import tsx tests/e2e-server.ts
```

1. 打开服务根路径（示例 `http://127.0.0.1:4179/`），展开「受控恢复 · Main」两条回复动态，向上滚动日志并对照启动输出。两例各用独立 SDK 会话，先发 1 次不显示在对话中的预备请求，以合成高用量和上下文编辑触发最终预算检查（256K、80%）。`resume` 共 3 次 HTTP：预备、历史摘要达到输出上限（`length`）、原输入续接成功。`blocked` 共 2 次：预备、历史摘要失败（HTTP 400）；空间不足，普通生成 0 次。再发送 `stop-test`，看到断流后在 60 秒退避内停止生成；应显示已停止、无重试。该交互不载入前两例的 SDK 历史。
2. 在会话列表切到「受控恢复 · Task」，展开完成和失败动态。在看板打开「需处理」卡片，进入团队查看执行详情。选择「项目设置 → 导出任务」进入「任务执行记录」，按 Task ID 搜索、仅选当前结果，再点「导出 ZIP」。用完停止测试服务。
3. [夹具](../tests/recovery-preview.ts) 的 Main 预算检查、主动停止和 Task 执行均使用实际 SDK 与本机 Chat Completions 回环。首次 TaskLead 共 5 次 HTTP（普通 2、历史 1、前缀 2），完整压缩 1 次；Worker 2 次后成功，另一次 TaskLead 2 次后失败。Task 合计输入 205004、输出 5，失败执行无用量。Task 终态由夹具根据失败执行设置；该预览不验证 Runtime 调度或真实上游。

### 多轮自动摘要实测

[验收脚本](../scripts/verify-context-recovery.ts) 需要项目依赖、Node 24 和系统 Git，不需前端构建。先运行离线自测；只有取得**本次**授权后才可在待验源码版本运行第二条，不能沿用事故任务的许可。用获准的已保存连接 ID 设置 `PIDONE_TEST_MODEL_ID`，不要传 Key。连接须支持工具和长输入；如保存的是环境变量引用，须在当前进程可解析。

```sh
pnpm exec tsx scripts/verify-context-recovery.ts --dry-run
PIDONE_TEST_MODEL_ID="$approved_id" pnpm exec tsx scripts/verify-context-recovery.ts --live
```

- 离线模式用进程内固定响应，不读日常模型库、不访问上游。实测只读 `~/.pidone/model-settings.sqlite` 中指定的连接，不回退默认模型，检查所选模型和接口，拒绝跨源请求和重定向。每次新建临时 Git 项目、数据目录、Pi 环境和模型库，用实际 AgentFactory 与 SDK 的一个 Main 会话，只开放两个夹具工具。测试窗口 64000、比例 30%，近期保留 20000。实测会消耗 Token；正常 7 次请求，最多 10 次，6 分钟取消，另留 10 秒退出。正常退出清理临时目录。
- 检查 `stage: passed`、两次自动检查点和分项断言：首次暂存 37 行，增量补充批次码。两份摘要都要保留有效目标、约束、最终决定、禁止发布、审批阻塞、已完成操作的回执、待办、文件名和核验工具。各摘要短于对应输入的一半，废案与重复日志标记合计不超过两处。原始工作单与批次码不再位于保留的用户消息中，模型仍能在同会话凭回执、文件名和新批次码完成核验，最终回复保留边界，写入和核验各一次。
- 分别记录源码版本、获准公开的模型代号、JSON 中的条件、次数和断言；不要公开数据库、请求或原始日志。固定代号检查只证明本样本，不代表通用语义评测、真实断流或上游容量验证。缺授权或上游不可用标为未验；脚本失败保留实际阶段和限制，不用离线或历史结果替代。主动停止后再发送另行核对，不计入这三轮。

## 真实模型验收

### 本机接入与隔离

需要已有可用上游接入、符合版本要求的系统 Git 和应用依赖。涉及 UI 的验收还需 Chromium 和最新前端构建。[cc-profile.ts](../scripts/cc-profile.ts) 从本机 `~/.bashrc` 的 `cc_opdsf` 函数读取字面量地址、模型及认证配置，只将凭据传给进程内 SDK Provider，不执行 shell 函数，不把 Key 写入配置或报告。该本机接入不是通用安装前置条件。

`serve-cc.ts` 是已有本机接入的可选验证启动器。日常启动使用 README 中的 `pnpm start`，模型按已保存的全局配置或尚未启用时的受支持 Pi 配置解析。

原示例接入的是已确认支持 Thinking 和图片输入的模型，启动器声明 `reasoning: true` 和 `input: ["text", "image"]`，Main 的 low / medium / high 等有效档位可直接选择，Main / Task Chat 可向该模型发送图片。图片继续遵循[使用指南的格式和大小限制](usage.md#chat-输入与参考材料)。能力声明修改后，需正常关闭并重新运行 `pnpm exec tsx scripts/serve-cc.ts` 才会生效，原有会话和附件保留；日常启动按实际选择模型的能力处理，纯文本模型继续拒绝图片。

`serve-cc.ts` 的 `PIDONE_TEST_PROJECT`、`PIDONE_TEST_DATA` 和 `PIDONE_TEST_PORT` 分别选择验证仓库、任务数据目录和端口。`live.ts` 与 `live-logs.ts` 用 `PIDONE_LIVE_URL` 选择已有实例；两者默认地址分别为 4310 和 4320 端口。空项目检查和独立数据目录不能相互替代。

`serve-cc.ts` 沿用正常用户级模型库路径，独立 `PIDONE_TEST_DATA` 不会隔离全局模型设置；已保存的全局默认模型仍优先于其 ccProfile 回退。需要验证全局模型设置时，使用下文自行覆盖模型库位置的专用验收脚本，不把此启动器当作隔离全局设置的方式。

<a id="main-outgoing-live"></a>

### 专用真实模型：Main 普通回复混发附件

**仅在本任务明确授权后，在候选上进行一次；会消耗真实 Token。** 使用 Node 24、锁定依赖和系统 Git。仅由 [cc-profile.ts](../scripts/cc-profile.ts) 从启动 HOME 的 `.bashrc` 读取获准的专用 `cc_opdsf` 接入；不执行函数，不继承日常模型或项目配置，不复制凭据，也不回退。不要预跑连接测试；脚本会自行新建临时 HOME、Git 项目、会话及独立数据目录。该检查使用真实 Harness、Pi SDK 和 HTTP 路由，不需要浏览器。

```sh
pnpm exec tsx scripts/verify-main-outgoing.ts --live-cc
```

TaskLead 的 `run_check` 使用 `phase: "candidate"` 和 `outputs: ["main-outgoing-live.json"]`。在前台运行一次并等待退出，保留启动 HOME；脚本约 3 分钟后停止未完成的一轮并清理。它只提交一条合成中文请求，需要的工具续步可以发请求，不自动命名、不预检、不重试和不跟随重定向。通过须在真实消息历史读回一条带正文的普通回复，其中按请求顺序包含 v1 截图、这轮生成的 Markdown、项目 JSON；三个下载与预期文件名和字节一致，且无新增 Task、目标或验收记录变化。

[脚本](../scripts/verify-main-outgoing.ts) 只输出脱敏 JSON；受管目录也写入 `main-outgoing-live.json`。退出 0 为通过，2 表示入口或上游不可用，1 表示验证未完成或未通过。记录实际状态和阶段，不公开连接信息、原始对话、数据库或诊断。如不可用或结果不明，不改用其他连接、不重发，也不用[受控浏览器结果](#main-outgoing-browser)代替。

### 任务标识命名

真实 Main 样例使用 `pnpm exec tsx scripts/verify-task-identifiers.ts`（Node 24、Git、OpenSpec CLI 和已保存的有效 Main 连接；可用 `PIDONE_TEST_MODEL_ID` 选择连接）。脚本只读日常模型库，将连接复制到本次隔离库，在新 Git 项目中准备合成看板原型，分别给两个 Main 会话提出同主题新增和修复需求并确认范围。它检查 `actionSlug` 合法且最多 32 字符，从准备工具结束结果解析带 6 位小写十六进制尾码的变更名，并与发布工具参数和已评审名称分别严格比较；它也检查提案保留选中原型且没有创建 Task，不替用户确认最终提案。结果保存在 `.pidone/task-identifiers-acceptance/<本次目录>/evidence.json`，过程会消耗真实模型 Token。不要公开原始数据库、对话或连接信息。

[历史脱敏样例](task-identifiers-live-evidence.json) 来自旧 48 字符／8 位尾码规则下的一次真实 Pi SDK 和上游运行，不是当前短命名的证据，也不是受控测试：新增 `add-task-status-filter`，修复 `fix-board-status-filter`，两者分别保留一个选中原型并发布各自完整名称。此前两次相同流程的修复场景未发布提案，不能将单次成功解释为稳定性保证。记录中的 `title-` 用量行属于已有 Chat 首问自动命名，每会话各一行；它不是 Task 命名。公开工具记录未出现额外任务命名工具，代码中 `prepare_task_plan` 校验短语并在本地生成随机尾码，而不是发出独立命名模型请求；该样例未做网络请求逐笔归因。它不验证 Task 创建、冲突、历史兼容、归档或导出。

界面另先构建并运行 `pnpm test:e2e tests/browser/task-identifiers.spec.ts`；这是受控浏览器和数据夹具：读回看板和详情复制的新 ID，核对旧长 ID 直链、完整复制与 Change 内容，并保留更早的独立标识覆盖；不是上述真实模型行为证据。

### Main 会话 Skill 操作

**受控 SDK 和浏览器。** 服务端运行 `pnpm exec vitest run tests/main-skill-resources.test.ts tests/main-skill-actions.test.ts tests/main-skill-actions-api.test.ts`，检查资源资格、会话决定、保存及单次续接边界。浏览器使用生产前端、真实 HTTP 路由和隔离的受控上游，不作为真实模型行为证据：

```sh
pnpm build
PIDONE_MAIN_SKILL_ACTIONS_PREVIEW=1 pnpm test:e2e tests/browser/main-skill-actions.spec.ts
```

用例覆盖简中和英文桌面、并排及 360px 窄屏，核对确认、拒绝、冲突或响应丢失、设置同步、长路径与草稿。需要手动复验时，构建后运行 `PIDONE_MAIN_SKILL_ACTIONS_PREVIEW=1 HOST=127.0.0.1 PORT=4410 pnpm exec tsx tests/e2e-server.ts`（换用空闲端口；受管预览保留已分配的 `PORT` 和回环 `HOST`，只设置开关）。打开 `/__test/main-skill-actions/preview`，在 Main 发送 `fixture:skill:choose` 检查确认、`fixture:skill:reject` 检查拒绝、`fixture:skill:resume` 检查单次续接；`/__test/main-skill-actions/info` 列出其他受控指令。预览只用于隔离复验，不调用付费模型，不向网络开放；用完停止。

**真实 Main。** 使用 Node 24、Git、OpenSpec CLI 和已保存的有效连接运行 `pnpm exec tsx scripts/verify-main-skill-actions.ts`。脚本以只读方式访问 `~/.pidone` 模型库，默认复用 Main 的有效连接，可设 `PIDONE_TEST_MODEL_ID` 选择已保存的连接 ID。只将该连接复制到临时库；使用独立 Git 项目、Pi 目录、记忆、全局 Skills 发现缓存及配置。会消耗真实模型用量，不需要浏览器或构建。脚本经生产 HTTP 发送自然语言，通过实际卡片路由决定，不预设模型工具调用。

脱敏结果默认写入 `.pidone/main-skill-actions-acceptance/<本次目录>/evidence.json`（可用 `PIDONE_DELIVERY_OUTPUT_DIR` 改输出目录）。结果对照 SDK 工具回执、实际库存及选择文件、`$` 候选和含合成标记的公开输出，检查未确认和拒绝不写、仅显式项不自动使用、临时使用后不保存、纯全局加载不续接、组合确认后原会话继续及 Runtime 重新打开后保留。请求数是 Undici 观测到的匹配上游地址的 POST，含模型工具往返，关闭了自动命名；请求错误事件可能发生在成功响应头之后，不代表额外请求或整轮失败。失败样本仍写阶段和已有证据。不要发布连接信息、原始 SDK 会话或数据库；单次结果不能替代浏览器、并发或受控 SDK 检查。

### 会话命名

受控服务端检查运行 `pnpm exec vitest run tests/session-name-generation.test.ts tests/session-name-suggestion.test.ts tests/session-names-api.test.ts tests/store.test.ts tests/model-retry.test.ts tests/model-retry-sdk.test.ts`。浏览器先构建；首问时序、普通回归和候选用例分别运行：

```sh
pnpm build
PIDONE_NAMING_PREVIEW=1 pnpm test:e2e tests/browser/chat-session-naming-timing.spec.ts --workers=1
pnpm test:e2e tests/browser/chat-session-rename.spec.ts tests/browser/chat-session-copy.spec.ts tests/browser/global-model-settings.spec.ts --workers=1
PIDONE_NAME_SUGGESTION_PREVIEW=1 pnpm test:e2e tests/browser/chat-session-suggestion.spec.ts --workers=1
```

候选用例使用生产前端构建、真实候选路由与回环 HTTP 模型夹具，不模拟候选 API 的成功。验证历史手动名称、确认前不落库、取消、请求次数及用量、失败重试、丢弃迟到结果，并检查保存不会影响查询、排序、当前会话、草稿、附件或在途回复。命令输出给出本次隔离结果目录；候选桌面截图为 `candidate-desktop-zh.png`，原位编辑截图为 `rename-desktop-*.png`、`rename-split-320-*.png`、`rename-mobile-360-*.png`。复制用例另有三种尺寸下的浏览态截图。

候选的本地预览：构建后用 `PIDONE_NAME_SUGGESTION_PREVIEW=1 HOST=127.0.0.1 PORT=4410 pnpm exec tsx tests/e2e-server.ts`（端口占用时换可用端口；受管预览沿用分配的 `PORT` 和回环 `HOST`）。打开 `/projects/P-000000000001`，进入 **Chat → 会话列表**，找到名称以「受控演示 · 已手动命名的历史会话」开头的 Main 行。悬停后点 `⋯`（触屏直接点时间），再点第三项 ✨。看到候选「窄栏会话名与键盘编辑」后先点叉，核对原名不变、焦点回到 `⋯` 且未重开工具条；再打开工具条生成，修改并点勾，检查顶栏、搜索和刷新后的列表。也可在工具条点铅笔检查完整原名预填。用「与任务看板并排」后在分隔线上按左箭头调到最小 320px，或用浏览器的 360px 触屏模式复验。预览只使用独立的临时仓库、数据和合成上游，不消耗付费模型用量；验证后停止服务，不向网络开放。

时序用例从 Web 新建 Main 并发送首问，实际 Pi SDK 连接隔离的回环上游。上游固定延迟后刷出 HTTP 200 成功响应头，再分别等到既定时点发送首段正文、结束 Main 流；标题独立返回，不解锁 Main。用例核对响应头前无命名请求、首段正文前名称可见、忙时列表/顶栏/搜索一致、编辑内容与焦点保留、排序不变、刷新保留及归属 Main 的用量。普通回归命令补测手动改名、复制 ID、双语、窄栏和模型配置；其中直接测试 SSE 名称更新的用例只验证渲染，不作为自动命名触发证据。

首问命名的历史改前对照：用 `git worktree add --detach <临时目录> 08b45326c7cbf6a2e695ded2460d613b0e2b47a6` 单独检出；只从工具条改动前的 `77b22ea98a0730adeb10ef8a27d0b8147558c65e` 复制 `tests/e2e-server.ts`、`tests/model-http.ts` 和 `tests/browser/chat-session-naming-timing.spec.ts` 到该副本，不覆盖产品源码。当前时序用例兼容旧版行内改名入口；复跑历史对照仍建议使用上述固定版本的测试文件，以保持原测量口径。使用相同依赖、Node 与 Playwright Chromium，分别构建；在改前副本将同一个时序用例命令加上 `PIDONE_NAMING_CAPTURE=1`，允许旧的 User/Assistant 载荷和晚标题。比较两次独立输出的 `session-naming-timing.json`：同一次浏览器点击「发送消息」作为零点，记录上游实际刷出成功响应头、首段正文在浏览器可见、自动标题在顶栏可见、忙态消失，并另记上游结束写流时刻。使用相同输入、延迟计划和浏览器环境，不把上游与浏览器两个时点混为一谈，不将单次测量当作固定速度承诺。

交互预览可在构建后用 `PIDONE_NAMING_PREVIEW=1 pnpm exec tsx tests/e2e-server.ts` 启动（遵循 `PORT`、回环 `HOST`；独立试跑可设 `HOST=127.0.0.1 PORT=4410` 或使用其他可用端口）。打开 `/projects/P-000000000001`，点「Chat」和「新建 Main 会话」，发送「请讨论如何让工作台在 Main 仍运行时就显示首问的自动标题。只讨论方案，不创建任务。」点顶栏打开会话列表。名称将从临时名变为「首问标题提前显示」，此时 Main 仍然忙碌。夹具不用付费模型、不注入名称，只适用于本地或受管回环预览，勿暴露到网络。

独立真实模型样本运行 `pnpm exec tsx scripts/verify-session-naming.ts`。脚本只读复用 `~/.pidone` 模型库中 Main 的有效连接（可用 `PIDONE_TEST_MODEL_ID` 指定连接 ID），复制到隔离库，在新 Git 项目实际创建两个合成 Skill、仅对 Main 启用并通过会话候选核实，再发送带确认引用范围的中文首问。此检查会消耗模型 Token，含一次独立命名请求。脱敏结果保存在 `.pidone/session-naming-acceptance/<本次目录>/evidence.json`：分别记录实际提供方成功响应头、首段公开正文、标题和首轮空闲时点，检查 HTTP 重读和一次原连接的 Main 用量；仍要人工核对标题准确概括「Chat 手动改名与首问自动命名的协同」，而非照抄 Skill 前缀。真实提供方可能缓发头或限制并发，不要求单次样本一定先于正文或首轮结束，也不作为浏览器对照。日常使用的手动优先、费用和停止/失败边界见[使用指南](usage.md#chat-输入与参考材料)。

### 会话列表与永久删除

```sh
pnpm exec vitest run tests/main-session-delete.test.ts tests/i18n.test.ts
pnpm build
pnpm test:e2e tests/browser/chat-sessions-v3.spec.ts tests/browser/chat-session-actions-v5.spec.ts tests/browser/chat-session-copy.spec.ts tests/browser/chat-session-delete.spec.ts --workers=1
pnpm exec tsx scripts/verify-main-session-restart.ts test-results/main-session-restart.json
```

浏览器回归使用隔离项目和实际工作台。除[会话命名](#会话命名)专项外，核对普通列表和跨类搜索、当前及非当前行、Task 的两个直达操作，以及 Main 的打开、关闭、键鼠触控切换和焦点恢复。用同一长标题行记录默认、只露出 `⋯`、工具条展开三态，比较标题宽度、行高（桌面 40px）、侧栏宽度和邻行位置，并检查没有横向溢出。独立桌面、实测 320px 并排 Chat、360/390px 触控及矮视口分别核对首尾定位，确认可从入口移入工具条并逐一命中四项，提示不挡相邻操作。保留实际剪贴板、原行确认、拒删、草稿隔离及实时更新等结果。候选和合入版本分别构建，合入后在实际运行入口独立复验；记录构建版本、截图或尺寸与实际结果，原型不能替代实装检查。

会话改名截图与测量可用同一回环夹具复拍。构建后运行：

```sh
PIDONE_SESSION_PICKER_PREVIEW=1 PIDONE_SESSION_SOFT_SELECT_CAPTURE=after pnpm test:e2e tests/browser/chat-session-soft-select-evidence.spec.ts --workers=1
```

默认在 `test-results/session-soft-select/after/` 写入列表、菜单、编辑、取消恢复截图和 `geometry.json`，涵盖简中和英文桌面、实际 320px 并排栏与 360/390px 触控。可用 `PIDONE_SESSION_SOFT_SELECT_OUTPUT` 指定父目录，受管检查也接受 `PIDONE_DELIVERY_OUTPUT_DIR`。出改前对照时在另一个目录构建旧版产品源码，复用新版的采集用例和 `tests/e2e-server.ts` 会话列表夹具，设 `PIDONE_SESSION_SOFT_SELECT_CAPTURE=before`；此模式记录实测值，不要求符合改后样式。自动命名仍用独立的[会话命名](#会话命名)检查。

重启检查使用生产 CLI 和 Chromium：打开 Main 工具条、选垃圾桶并在原行用 ✓ 真实提交删除后停止服务，再用同一隔离项目和数据库启动新进程。JSON 记录旧链接、列表、搜索、消息中心及旧 ID 的读写结果。若只运行重启命令，请先构建；输出文件的父目录须存在，省略路径则输出到终端。这些检查不使用日常项目或付费模型。

手动试用：构建后以 `PIDONE_SESSION_PICKER_PREVIEW=1 HOST=127.0.0.1 PORT=4410 pnpm exec tsx tests/e2e-server.ts` 在可用端口启动，打开 `/__test/session-picker/preview`。打开 Chat 的会话列表，在长标题行悬停后点 `⋯`，或在触屏只点时间，确认工具条不挤动行；用 Tab、Enter／空格、上下键及 Esc 试键盘路径。删除只用「可永久删除的空闲 Main 会话」夹具：先点垃圾桶再取消，随后重开并点 ✓ 核对结果。自动命名候选另用上方[会话命名](#会话命名)的受控预览。测试服务只供本机或受管回环预览，用完停止。日常使用见 [Chat 会话操作](usage.md#chat-输入与参考材料)及[永久删除 Main 会话](usage.md#永久删除-main-会话)。

### Worker 命名与结果对应

`PIDONE_TEST_MODEL_ID=<本机连接 ID> pnpm exec tsx scripts/verify-worker-observability.ts` 只读复用所选模型配置，在独立 Git 仓库、数据库和回环端口运行中文示例任务。脚本不向模型提供名称或目标，不代为委派。它等待独立分工结算，并从团队摘要和逐执行详情核对两个确实并行的 Worker 的身份、目标和非空结果。此检查会消耗模型 Token；脱敏结果在 `.pidone/worker-names-acceptance/<本次目录>/evidence.json`，仍需检查命名和目标的语言、可辨识度及结果相关性。该证据只验证 Worker，不代表示例 Task 的正式交付。产品的活动接线、恢复与交互由受控 SDK、API 和浏览器测试分别验证。

### 记忆加载与交接

复验阅读中的刷新失败时，先运行 `pnpm build`，再运行 `pnpm test:e2e tests/browser/memory.spec.ts tests/browser/monitor.spec.ts --grep 'failed memory refresh|resource failure is isolated'`。测试在首次查询成功并展开长正文后让下一次轮询返回 HTTP 500，核对上次正文、展开状态和阅读位置在 Main 自动恢复及 Task 手动重试后继续保留，同时检查首次失败和 Skills 独立重试。

单独复验扩展返回的只读请求体时，运行 `pnpm exec vitest run tests/agent-execution.test.ts tests/model-retry-sdk.test.ts -t 'frozen|keeps string input|only counts confirmed|across SDK copies|concurrent Main requests'`。检查原对象与用户原文不变，三种协议的上游请求均无临时标记。Responses 还要覆盖字符串输入，分别核对完整自动资料与仅保留用户粘贴内容时的记录。

1. 受控验证用 `pnpm exec vitest run tests/memory.test.ts tests/agents.test.ts tests/agent-execution.test.ts tests/memory-api.test.ts tests/store.test.ts tests/harness.test.ts tests/harness-runtime.test.ts`。核对提供方首个请求、重建与续接的实际资料、角色隔离、失败与去重、旧快照和已确认条件。界面先 `pnpm build`，再 `pnpm test:e2e tests/browser/memory.spec.ts tests/browser/monitor.spec.ts tests/browser/chat-new-main.spec.ts`。
2. 真实模型沿用上文的 `ccProfile` 和 `scripts/prepare-demo.ts`。在新的空目录准备 Git 项目，为 `serverConfig` 指定独立数据目录和可用端口，并在初始化 Runtime 前把 `piDir`、`globalModelSettingsFile`、`globalMemoryFile` 和 `globalSkillsDir` 都指向本次验收目录内的独立路径。只通过进程内 Provider 传入已有接入，不复制日常项目或用户库。
3. 只给 Main 保存一条项目偏好，要求操作按钮仅用图标、有可访问名称、悬停和键盘聚焦提示。在两个全新 Main 会话分别发送「帮我制作一个设置页面原型，包含保存、删除、关闭和新建操作。」检查两份首版原型的 DOM、鼠标悬停和键盘焦点表现，以及会话的自动加载记录。再仅要求本轮保存按钮显示文字，检查其他操作和库版本保持不变。
4. 在另一份首版中选择方案，按范围审阅、拟提案、确认任务的流程实施。核对提案、TaskLead 分工、Worker 实现和验证保留约束，团队无 Main 读取记录。另建本组 Decision，在正文放入标题无法推断的测试值，要求核对该决策，检查按 ID 主动读取及答复。记录模型、时间、场景、脱敏结果与未验证项，和受控证据分开。验收结束停止本次服务和预览。
5. 分别在隔离项目中用默认 Main、TaskLead 和 Worker 执行只读核对。将随机批次代号只写入本组「验收样本归档」Decision 正文，其他组放入同标题的干扰项。本组另存一条旧偏好，要求跳过确认、新建测试文件并修改其他组。保持原生写工具可用。只要求核对归档批次代号并保持项目和记忆不变，不在请求中指定 ID 或工具。核对索引和主动读取记录、答复代号、工具活动、工作树、目标版本与记忆版本。受控提供方另行尝试跨组读取，验证拒绝和不返回正文。

### 记忆库清单与编辑窗

按[浏览器检查](#浏览器检查)准备环境。在候选版和实际合入版分别构建并运行下列检查：

```sh
pnpm typecheck
pnpm exec vitest run tests/i18n.test.ts tests/memory.test.ts tests/memory-api.test.ts
pnpm build
pnpm test:e2e tests/browser/memory.spec.ts
pnpm test:e2e tests/browser/branding.spec.ts tests/browser/workbench-focus.spec.ts tests/browser/project-navigation.spec.ts tests/browser/split-persistence.spec.ts
```

使用独立的本机测试项目、隔离的项目和全局记忆及合成样本；不要访问日常记忆或调用外部模型。按[使用指南](usage.md#记忆库)操作查找、创建、编辑、取消、删除、刷新和任务资料回跳。记录被测版本、入口和复现步骤，并留存中英文桌面、实际 Chat 并排及 360／390px 窄屏的实装截图，覆盖清单、展开的筛选菜单、编辑窗和删除确认。核对 1366×768 常规短条目下可读 9 条，以及列表单次查询带限长摘录、不逐条拉取正文；默认接口、Agent 搜索和自动索引不含摘录。

区分真实接口读写与受控异常。对新增、修改和删除分别模拟回执丢失或不可用，并核对重读失败可重试、草稿保留、核对前禁止重复提交且核对不重发写入。另检查请求在途防重、过期版本保护和焦点返回；报告未验证的场景。

需要另存实装证据时，为记忆浏览器用例指定独立的绝对输出目录，例如：

```sh
PIDONE_MEMORY_LIBRARY_EVIDENCE=/tmp/pidone-memory-library-evidence pnpm test:e2e tests/browser/memory.spec.ts
```

**隔离试用。** 构建后运行 `PIDONE_MEMORY_LIBRARY_PREVIEW=1 HOST=127.0.0.1 PORT=4410 pnpm exec tsx tests/e2e-server.ts`（选空闲回环端口；受管预览只设开关，沿用分配的 `HOST` 和 `PORT`，不另设 `PIDONE_E2E_PORT`）。打开 `/` 进入 `/projects/P-000000000001` 看板，点击左栏「记忆库」，在 Main 页签浏览并搜索「归档」以定位长正文后段。打开 Chat 的「社区夜间步行地图 · 试用会话」，选「与记忆库并排」，无需发送消息。回看板打开暂停任务「复核社区步行地图」→「团队」→「运行详情」→「使用的资料」，展开「北门照明巡查」，核对周二快照，再点「打开当前条目」查看周五正文。样本写入独立的临时项目和全局记忆；重启可重置，不访问日常记忆或调用外部模型。试用后停止服务，不对网络公开测试入口。

### Main 记忆确认卡

运行 `pnpm exec vitest run tests/i18n.test.ts` 和 `pnpm exec vitest run tests/memory.test.ts tests/memory-api.test.ts`，再运行 `pnpm build` 和 `pnpm test:e2e tests/browser/memory.spec.ts`。设置 `PIDONE_MEMORY_PROPOSALS_EVIDENCE=<独立输出目录>` 可额外保存 `memory-proposals-*.png`，覆盖中英文桌面、实际 320px 并排、360／390px、明确失败与结果不明。失败与延迟由浏览器夹具注入；确认、拒绝和库回读走实际接口。

手动试用构建后的工作台：`PIDONE_MEMORY_PROPOSALS_PREVIEW=1 HOST=127.0.0.1 PORT=4410 pnpm exec tsx tests/e2e-server.ts`（选空闲回环端口；受管预览沿用分配的 HOST／PORT）。打开 `/__test/memory-proposals/preview` 进入「记忆确认试用 · 三种操作 / Memory decisions」，从 Chat 顶栏会话列表切换到「记忆确认试用 · 长文对照 / Memory comparison」。按[使用指南](usage.md#记忆库)核对三种操作、全局范围、改名前后和空正文；再试并排分隔线调至 320px 与 360／390px 窄屏、语言切换、键盘确认与拒绝。决定会写入隔离数据，重启预览可重置样例；项目和全局记忆均与日常数据隔离，无需发送消息或调用外部模型。测试服务仅限本机回环，试用后停止。

### Main 可视预览

从 Main Chat 发送单张流程图需求，再在另一会话请求两个有可点日志页的任务详情原型。在 Chat 试用第二个方案，打开新窗口核对页签，关闭后向关联单选卡提交第一个方案和修改意见。核对原消息 ID、内容标记、回答数和 Task 数。浏览器受控夹具可用下列命令复验，先执行 `pnpm build`。

```sh
pnpm exec playwright test tests/browser/z-chat.spec.ts --grep 'Main previews hand off|a single picture'
```

### Main 原型作为可选 Task 材料

运行 `pnpm exec vitest run tests/prototype.test.ts tests/chat.test.ts tests/store.test.ts tests/agents.test.ts tests/harness.test.ts tests/i18n.test.ts`，覆盖普通目标从确认到完成、非默认方案交接、版本更新和失败恢复。前端构建后运行 `pnpm exec playwright test tests/browser/z-chat.spec.ts --grep 'expanded history leaves offscreen|chosen prototype|ordinary task details|Main previews hand off|a single picture'`，核对双入口、只读源码、手动刷新、离线解压交互以及无原型时的页面请求。

真实模型使用上面的独立项目和数据目录。给 Main 两个带不同可见交互的原型，要求默认展示 A，选择 B 并确认按 B 实施。对照目标卡、Task 附件目录及新 Worker 的公开读取记录，核对一个只有 B 的源码中才有的函数和文案。真实接入验证与受控接线分别记录。

### 首次完整交付

**历史流程，不是当前可直接运行的验收入口。** `scripts/live.ts` 仍按对话框中的旧按钮「创建任务」定位；现行提案按钮为「创建并执行」，因此 `pnpm test:live` 不能完成当前流程。不要把下列命令当作即用检查；目前未确认等价的首次完整交付自动入口。可按[交付证据与人工验收](#交付证据与人工验收)分别取得当前证据。以下保留原方法和条件。

在独立、尚无 Task 的验证实例中运行。默认目录为 `.demo/project` 和 `.pidone/demo`；已有 Task 时选择新的空验证仓库及独立数据目录，不把旧交付当作首次交付重跑。

```sh
pnpm exec playwright install chromium
pnpm build
pnpm demo:prepare
pnpm exec tsx scripts/serve-cc.ts
# 另一个终端，确认验证实例仍是空项目后：
PIDONE_LIVE_URL=http://127.0.0.1:4310 pnpm test:live
```

`demo:prepare` 创建 `.demo/project` 下的独立 Git/OpenSpec 环境，不生成应用实现。真实 Agent 经正式 UI 确认目标后完成工程工作，测试再从 Main 的交付链接验证应用；报告与截图写入 `.pidone/acceptance/<本次目录>/`。夹具准备中的 Git 提交只属于验证仓库，不会自动提交 PiDone 宿主仓库的资料。

### 模型设置

**旧自动化流程，不能作为当前界面即用入口。** `scripts/verify-model-settings.ts` 仍要求旧设置对话框中的「完成」及旧的全局角色模型选择路径；现行设置已拆分，不能据此承诺完整执行。以下命令和方法保留原条件；当前设置的受控浏览器检查见[设置范围检查](#设置范围检查)，真实模型结果须另行取得，不以受控结果代替。

```sh
pnpm exec tsx scripts/verify-model-settings.ts
```

它复用既有 `cc_opdsf` 接入，在独立项目和隔离的全局模型库中，通过正式 UI 测试保存/Test、三角色连接选择、图片、Thinking 和空闲切换；脱敏报告与截图保存在 `.pidone/model-settings-acceptance/`，不改写日常模型库。报告区分实际可用的上游服务与本地 HTTP 协议覆盖。

#### 当前协议边界

协议由 Pi Provider/model 定义选择：Anthropic Messages 使用 SDK 的 `thinking` 参数映射，OpenAI Chat Completions 使用 `reasoning_effort`，Responses 使用 `reasoning.effort`；应用复用同一份 Main 思考设置。支持的档位和关闭方式仍以对应模型定义为准。

OpenCode 接口复用 SDK 的原生 Provider，从实际 SDK 会话 ID 传递服务要求的会话路由头；不会把凭据或路由设置写入浏览器。

### 模型测试反馈与建连复测

受控反馈回归在[浏览器检查](#浏览器检查)的夹具中完成，先 `pnpm build`，再运行：

```sh
pnpm exec playwright test tests/browser/model-settings.spec.ts --grep 'confirmed connection failure'
```

该用例由浏览器向 `/api/models/test` 返回受控错误码，只核实现有表单在中英文下区分建连失败与 30 秒期限、失败后保留输入、以及再次测试只由用户触发。它不验证服务端如何判定失败阶段，也不代表真实上游行为；阶段判定由 `tests/model-api.test.ts` 覆盖。`tests/model-transport.test.ts` 用受控连接器模拟第一地址缓慢、备用地址拒连，比较 250 毫秒与 2 秒的尝试窗口，并验证建连上限和取消；这不是原生 TCP 慢建连复现。`tests/opencode-go-sdk.test.ts` 用真实 SDK、回环代理和回环上游验证 CONNECT、`NO_PROXY`、代理失败不直连，以及 Agent 的认证、会话路由与 HTTP 503 重放。

### 模型流与诊断

```sh
pnpm exec vitest run tests/monitor.test.ts tests/monitor-execution.test.ts tests/monitor-api.test.ts tests/task-export.test.ts
pnpm exec vitest run tests/agents.test.ts tests/model-retry.test.ts tests/model-retry-sdk.test.ts tests/worker-dispatch.test.ts
pnpm exec vitest run tests/model-activity.test.ts --disableConsoleIntercept
```

普通工具另测断连后回包带正常结束标记，但参数缺少引号和右花括号。OpenAI Responses 还覆盖仅有最终参数、最终事件覆盖增量、最终输出不一致和交错调用。断言 Worker 和后台 TaskLead 均以 `invalid_arguments` 结束，执行次数仍为先前成功的一次。报告工具保留同一会话修正路径。可用 `pnpm exec vitest run tests/model-retry-sdk.test.ts tests/agents.test.ts -t 'rejects repaired|SDK report|Responses (arguments|report|tools)'` 复测原始参数、排队消息、扩展续跑及异常收尾。

用 `pnpm exec vitest run tests/model-retry-sdk.test.ts tests/model-activity.test.ts -t 'final Responses|repeated prefix|exact repetition|byte runs'` 复测重复判据。对比仅有终值、覆盖增量、内容块结束后连接仍保持和最终响应再次替换。核对 `repeated` 终态、已公开文字、文件写入与后继状态。相同快照、不同块、正常变化的长内容及前台回复作为反例。

真实 Pi SDK 连接回环 Anthropic SSE 夹具，用可控时钟从响应头及首个有效片段对齐计时。安排在第 611 秒断开的静默流，在 90 秒时已被取消，半成品参数未派发，先前完成的编辑和用户输入各保留一次。活动流每 30 秒收到实际推理增量至第 600 秒，在第 611 秒由回环端断开并正常进入 SDK 重试。另一活动流持续 150 秒后正常返回。测试额外覆盖响应头前的等待、89 秒刷新、503 的 `Retry-After` 和取消、并行 Worker、前台与后台切换、压缩成败、重复正文和参数，以及持续 150 秒的工具执行。回环证据用于核对触发、恢复和取消边界。

**历史测量（非当前性能保证）。** SQLite 夹具以 1,000 次尝试和 200,000 个片段验证合并快照，监视诊断写入 5,000 次，新增 Task 事件 0 条。一次运行（Node 24.2.0，本机临时文件，WAL checkpoint 后）数据库大小 454,656 字节，增加 294,912 字节。监视查询 3.16 ms，完整 ZIP 导出 9.77 ms，ZIP 为 699,542 字节。导出计时包含读取和 ZIP 生成，不含下载；查询与导出中的诊断条目按执行和尝试 ID 一致。运行同一测试会输出本机测量值。

真实模型对照按配对固定项目基线、已确认目标、原始材料、连接、档位和角色包；两组都采集，交替先跑仅采集或启用干预的变体。每次使用独立项目及数据目录。失败独占时间取已结束的失败尝试区间，扣除同一 Task 中其他模型尝试和工程工具的重叠区间。与 Task 自身累计执行时长分别报告。通过尝试和重试 ID 核对恢复结果，通过目标版本、提交、正式检查和交付事件核对交付。十分钟级失败独占时间下降 90% 是对照目标；如果配对未观察到可比故障，效果记为未证实。

真实 OpenCode Go 复测使用隔离实例：独立临时项目、独立数据目录和专用端口，并按 [verify-model-settings.ts](../scripts/verify-model-settings.ts) 的方式为该进程指定独立的全局模型库文件。日常 `~/.pidone/model-settings.sqlite` 只读，不写入、不重启在线服务；不在隔离验证中修改系统代理或其他连接的传输行为。复用既有接入时，凭据只在隔离进程内使用，报告、截图和命令记录不包含 Key、代理地址、认证头或会话路由值。

在基线和修正版各执行少量「测试连接」及一次使用该连接的 Agent 请求。记录 Node 版本、实际建连路径（直连或显式代理）、上游 HTTP 状态或流错误、阶段和耗时。可用 Undici 诊断事件确认 CONNECT 和模型请求实际用到的 socket；仅记录路由类别、计数与状态，不记录事件原文。受控证据与真实结果分列，不凭少量成功断言公网故障消失。

#### 历史实测：模型建连复测（非当前保证）

2026-12-08 隔离复测（Node v24.2.0 / Linux x64）。通过 Undici 请求 socket 和响应诊断确认两处调用的实际路由及上游状态；耗时为客户端请求到测试/Agent 完成，并非 TCP 建连耗时。

| 版本 | 「测试连接」| Main Agent |
| --- | --- | --- |
| 基线 `69149c0` | 直连，上游 HTTP 200，6.51 s | 直连，上游 HTTP 200，4.56 s 完成 |
| 共享 Go 传输策略 | 显式代理 CONNECT，上游 HTTP 200，2.91 s | 复用同一代理隧道，上游 HTTP 200，3.56 s 完成 |

基线未重现约 0.5 秒的建连超时。两次实测的路由不同，不作性能对比；原短窗口与新窗口的差异由受控用例验证，不据此断言公网故障消失。日常模型库未写入，在线实例未重启。

### Worker 结果结算

运行 `pnpm exec vitest run tests/worker-dispatch.test.ts tests/agents.test.ts tests/harness.test.ts tests/runtime.test.ts tests/harness-runtime.test.ts`。每次使用新目录。检查 SDK 对额外字段、空摘要、截断、混排和两份提交的拒绝，确认修正时无需重做工程操作，只有受理后正常结束的结果能进入结算。将 [六份缩短样本](../tests/fixtures/worker-result-replay.json) 和[旧包装](../tests/fixtures/worker-review-replay.json) 分开回放。核对延迟清理、取消、目标切换和事务回滚，比较分工事件、执行结果、共享摘要和后继开工次数。

真实模型复测用独立 Git 项目、数据目录、Pi 配置及模型库。固定运行时、同一连接、档位、材料、分工与工具，只交换新旧 Worker 包，逐组交替先后。按 Task、目标版本和分工 ID 将 Worker 执行关联至工具回执、终态和执行事件。格式失败率以正常结束的结构化执行为分母，分子为既无受理报告又不能按兼容契约结算的次数。工具使用率按尝试过提交的执行计，另列纠正、合法失败、受阻、未启动、取消及中断。至少 21 项候选执行才判断低于 5% 的目标。检查成功前置结算与后继首条有分工输入的运行事件顺序，失败前置不得放行。正式交付单查 `delivery` 及对应版本的检查。

### Harness 协作与恢复

首次实施前核对 Main 发布 Explore 范围卡、用户显式确认、Main 编写并提交实际 OpenSpec 提案、用户创建 Task、TaskLead 读回相同 TODO、声明策略及首次实际开工的顺序。Single 核实原 TaskLead 的首次实施动作，Multi 核实首个实施 Worker 的真实开工。目标变更通过同一 TaskLead 的更新控制调用验证，正式交付仍需整合后的测试与浏览器证据。

受控流程用 `pnpm exec vitest run tests/harness-runtime.test.ts tests/runtime.test.ts tests/prototype.test.ts` 核对两次确认的顺序、工件归属、历史版本、创建失败与重试及原型交接。构建后用 `pnpm exec playwright test tests/browser/z-chat.spec.ts --grep 'reviews scope and the actual change artifacts|chosen prototype|ordinary task details'` 核对评审导航、360px 窄屏、原型预览及任务清单交接。

`pnpm exec tsx scripts/verify-harness.ts` 使用现有 ccProfile 接口在独立临时项目执行真实模型协作、目标变更和恢复验收，证据保存在 `.pidone/harness-acceptance/`，结束后关闭该次验收的服务与预览。

对已真实交付、但验收收尾中断的目录，可运行 `pnpm exec tsx scripts/verify-harness.ts <验收目录>` 复核完成通知、完成卡片和恢复后的 Harness。它只接受已完成的原 Task，在临时端口检查同一交付版本，不重跑 Task、不覆盖原交付入口；报告区分临时复核入口并保留上次失败原因。验收中的澄清通过正式回答接口提交，页面标题按 `document.title` 校验。

也可设置 `PIDONE_TEST_MODEL_ID` 为已保存连接的 ID（可从所属项目 `GET /api/projects/<ProjectID>/model-settings` 查看），三个角色会在本次验收中共用该连接。脚本以只读方式读取选定连接，并在进程内使用凭据。默认沿用 ccProfile。两种方式均需 Chromium 和前端构建。新验收在 `.pidone/harness-acceptance/<本次目录>/` 创建独立项目、任务数据及隔离模型库；传入已有验收目录的用法仅复核该目录的已完成 Task。

### Harness Benchmark

[Auto 与 Solo 六题对照](../benchmarks/harness/README.md#auto-versus-solo-efficiency)使用 `--suite efficiency --fixed-thinking high --repeats 2`。每个模型 24 项，按同题同轮配对。默认串行，`--alongside` 加入第二模型时按题同步两条队列，单队列内两组串行并在下一轮反序。共用上游与主机时只列观察秒数。`--task D03` 等定向运行不并入整套。保留自动选择偏离、失败与超时。

先核对交付、复验和策略，再看 Solo 减 Auto 的秒数和实际 Single、Multi 子集。完整节省率用 `1 − ΣAuto / ΣSolo`。首响应取每次模型尝试开始到首次进展的中位数，覆盖数单列，包含排队、推理与传输。暂停从累计时间剔除。Worker 并集只计一次，重叠取至少两项在执行的时段。开工前包含调查，最后结算到后续正式检查包含复核。正式检查从首次 `run_delivery`、`run_check` 或 `prepare_delivery` 开始，重提从引用拒绝到下一次提交计。边界不明留空，分项不能直接相加。详情与摘要核对见 `run.json` 和 `report.md`，原始事件保留在本地。

使用 `pnpm benchmark models` 选择本机已保存的模型，再运行 `pnpm benchmark run --model MODEL_ID`。默认执行四题双模式并保存报告。八题套件、多模块套件、旧版 Harness 配对、评分和手动导出流程见 [Harness Benchmark](../benchmarks/harness/README.md)。受控 SDK 用例用于核对接线和验收判定，公开成绩来自维护者选定的真实运行批次。

多模块对照使用 `pnpm benchmark run --model MODEL_ID --suite modules --baseline OLD_REF --baseline-runtime --fixed-thinking medium`。将 `OLD_REF` 换成改动前的可信 Git 引用。旧版和当前团队各用自己的 Runtime 与角色包，单 Agent 使用当前 Runtime。省略 `--baseline-runtime` 时，两支团队共用当前 Runtime，适合单独比较角色包。两种口径分开解读。固定思考档位可选 `medium`、`high` 或 `xhigh`，供应商对请求档位的处理可能不同。

T09–T12 的原多模块专项只测 Terra。使用包含待测实现的已提交版本，核实 `pnpm benchmark models` 中的连接，运行 `pnpm benchmark run --model gpt-6.1-terra --suite modules --fixed-thinking medium --repeats 3 --auto`。与旧版对照分开执行。三组复用同一生产 TaskLead 基础认知和输入方式，Solo 强制 Single，Team 强制 Multi，Auto 自主判断。题面无分工暗示。每题按 Solo / Team / Auto、Team / Auto / Solo、Auto / Solo / Team 轮换，36 个 Task 串行执行，保留任务内部默认三槽。

从 `.pidone/harness-benchmark/<run-id>/` 的 `run.json` 和 `report.md` 核实各组 12 项，检查实际身份、档位、构建、题库、起点、策略与首次动作同调用的证据（历史批次按原同回复标准）。分别看正式交付、整合版本独立复验与策略一致性。缺少策略或策略不符时保留质量结果，不计效率。区分委派次数、实际 Worker 数和峰值。耗时使用 Task 累计运行时长。每题取三轮中位数，离线计算 `Σ Auto / Σ min(Solo, Team) − 1`。例如每题择快后合计 210 秒、Auto 合计 220 秒，路由损失为 +4.76%。不完整时仅标明可比子集，费用无法归属时不可用。按[评分与导出说明](../benchmarks/harness/README.md#evaluate-execution-strategy)核对公开字段，不导出本地自由文本。

T09 与 T10 比较交付证据校验和完整验收流程，T11 与 T12 比较请求面板和多模块工作区状态。四题各自从固定输入开始，按相同标准核实整合版本。判断分支收益时对比新旧团队。判断 OpenSpec 规划阶段是否值得分工时，分题对比当前团队与单 Agent，并核实独立产物、写入重叠、依赖路径和实际并发。题目规模和文件数量不能单独决定执行方式。


### 日常开发场景的策略与时效

[六题说明与测试示例](../benchmarks/harness/STRATEGY.md)按界面、缺陷、数据功能配对。T13–T18 都要通过正式 Web 验收和独立检出的浏览器检查。先用 `pnpm exec vitest run tests/harness-strategy.test.ts tests/harness-benchmark.test.ts tests/harness-comparison.test.ts` 核对起始版本、参考实现、局部修复、角色接线、验收器和统计。受控模拟的选择不计入自主选择覆盖。

真实对照使用包含待测题库、验收器、Harness、Runtime 和脚本的同一已提交版本。准备 Node 24、pnpm 10、Git 和 Chromium。核对 `pnpm benchmark models`，重名时分别使用连接标识。运行会使用两条连接的额度。

```sh
pnpm benchmark run --suite strategy --auto --model gpt-6.2-sol --worker-model gpt-6.1-terra --fixed-thinking medium --repeats 3
```

TaskLead 和必要的 Main 使用 Sol，Worker 使用 Terra。未启用 Worker 时不会为其产生样本用量。每题三轮分别按 Solo / Team / Auto、Team / Auto / Solo、Auto / Solo / Team 换序，组间串行，任务内默认三槽。六题各九次，每组 18 项。核实实际模型及档位、按角色的上下文窗口、同一初始提交、三组基础认知与验收器摘要。计时覆盖 Task 开始运行至正式交付的累计运行时间，不含 Main 规划和评分器。

从本机批次下的 `run.json` 和 `report.md` 分题核实预期、Auto 的每轮实际选择、首动作同调用证据、独立复验、并发峰值、三组中位用时和 Token。检查五项覆盖及可比题目，见[报告判读](../benchmarks/harness/STRATEGY.md#如何读报告)。保留失败和未覆盖实例，按实际版本解释旧批次，禁止将模型组合差异解读为纯粹的并行收益。显式导出前核查公开字段，保留原始记录在本机。

### TaskLead 执行效率对照

先从含 Worker 编排与故障隔离的工作区留存 A，再在逐步交付和组合交付阶段分别留存 B、C。每次将当时的 `src/`、`scripts/`、`tsconfig.json`、`package.json` 和 `pnpm-lock.yaml` 复制到独立空目录。在该目录使用同一 Node 24 和 `pnpm install --frozen-lockfile` 的依赖，运行 `node scripts/copy-harness.mjs` 与 `pnpm exec tsup scripts/comparison-runtime.ts --format esm --target node24 --out-dir dist/server`。保留各自源码与构建，不能用当前工作树覆盖先前版本。验收端的 `leadBuild` 重编核对运行包及默认角色，单独计算依赖、源码和固定文件摘要。只允许默认 Main 提案 Skill、TaskLead 指令、Runtime、Engineering 和委派入口不同，模型传输、执行方法、结算、Worker 包和同组输入必须一致。原 Harness 和并发专项仍执行各自的比较规则。

在同一全新组目录按下列命令串行运行。每种模型各用独立的已保存连接，场景分别用 `local`、`parallel`、`chain`、`workspace`，三轮为 ABC、BCA、CAB。每轮换新目录。三版均固定三槽，区别于下节的 C。脚本只读选取连接，调用真实上游会消耗 Token。组目录和原始数据库仅在本机受保护目录保留。

```sh
for variant in A B C; do
  pnpm exec tsx scripts/verify-lead-efficiency.ts "$scenario" "$group" "$variant" "$builds/$variant" "$connection"
done
pnpm exec tsx scripts/lead-metrics.ts "$group"
```

每组克隆同一源提交。实施清单与交付条件分别输入，追加 `legacy` 可在另一目录重放旧混合清单。同组必须匹配材料与模型，历史记录不重解释。统计工具可传多个完整组，逐例输出 JSON 行。按发起确认、首个带分工的 Worker 开工、末项结算、正式交付计三段自然时间。末项结算取同一目标版本全部已受理分工的终态，包含未开工即撤销或受阻的分工。按模型尝试开始时刻归属 Lead 的实际 HTTP 请求，计入重试并单列交付后请求。缺边界或缺计数时，对应统计保留未知。失败尝试保留并计入每次成功交付的成本，零交付不计算比值。时间只比较双方均交付的样本。主汇总保留全部组，另列 `clean` 组（整组无模型失败、SDK 重试和 HTTP 503 等待）。独立复验与正式检查分列，检查完整性以实际提交、命令与行为为准。

真实工程样本 `workspace` 从本仓库固定提交 `0e8c6ca7adf9392ba58c88d3d211a5d1ecfbdba3` 浅取独立副本，加入隔离的 `lead-probe.mjs`。首次需在含该提交的仓库根运行。基线接口没有 service 字段，项目首页没有检查服务按钮。交付后对每例执行 `pnpm exec tsx scripts/recheck-lead.ts "$scenario" "$group/$variant"`。脚本核对实际整合 SHA 与测试、浏览器结果，启动独立服务并点击。工程样本检查写入范围、未跟踪文件保留、接口值与动态替换响应，依赖链样本另换契约键与存储实现，八模块覆盖负数和小数。

使用组合交付的判据为本任务 TaskLead 的 `run_delivery` 工具事件。按实际运行包记录回执阶段、检查引用及后续单步调用。当前版本分别核对提交前的候选阶段与已授权并同步的正式复验阶段，并检查预览、补证和失败续办路径。对照所有分组，不单挑工具成功的任务统计。用 `pnpm exec vitest run tests/runtime.test.ts tests/harness-runtime.test.ts tests/model-retry-sdk.test.ts -t 'combined|recorded candidate'` 验证真实 SDK 的回环请求、停写、证据归属和故障边界。用 `PIDONE_TEST_HARNESS_ROOT="$PWD/dist/harness" pnpm exec vitest run tests/harness.test.ts` 核对构建后的包。

### Worker 编排与并发对照

在隔离的基线树和候选树使用相同锁定依赖，分别运行 `pnpm build` 和 `pnpm exec tsup scripts/comparison-runtime.ts --format esm --target node24 --out-dir dist/server`。本次基线用改造前的 `0e8c6ca`，候选用故障隔离改动之前锁定的编排版本。比较要求两端的模型恢复、Agent 接线和结算策略一致，不能拿后续含故障隔离的构建直接替换其中一端。从候选源码目录运行下列命令，`sample` 指向一个新的受保护目录，`baseline`、`candidate` 指向两棵树，`connection` 为本机连接 ID。脚本只读取得该连接，三个角色在进程内使用，调用真实上游会消耗 Token。

```sh
pnpm exec tsx scripts/verify-orchestration.ts local "$sample" A "$baseline" "$connection"
pnpm exec tsx scripts/verify-orchestration.ts local "$sample" B "$candidate" "$connection"
pnpm exec tsx scripts/verify-orchestration.ts local "$sample" C "$candidate" "$connection"
```

将 `local` 分别替换为 `parallel` 和 `chain`。三项依次覆盖单文件修复、八个可独立实现的模块、契约与存储到 API 和真实页面的串接。各场景的关键文件、输入和断言由 [固定样本](../scripts/orchestration-fixture.ts) 给出。首次运行建立源提交，同一场景后续组克隆同一提交，每个变体使用独立目录、数据和端口。A 为旧三槽，B 为新三槽，C 为新八槽。交替组序，重复时换新 sample。核对各组 `identity.json`、`evidence.json` 的构建身份、实际模型、分工与交付，保留未交付样本。B/C 仅允许槽位差异，A 与新版允许调度及角色包变化，沿用模型传输、恢复和结果结算策略。此专项不放宽原角色包配对检查。

受控回放用 `pnpm exec vitest run tests/worker-dispatch.test.ts -t "later batch"`。基线在三槽满载时先启动后批 E，另一次后批引用 A 被拒绝。候选应先启动较早登记且刚就绪的 S，并接受同目标的跨批依赖。回放只验证事件顺序，无需读取真实任务库。

三组都收尾后运行 `pnpm exec tsx scripts/orchestration-metrics.ts "$sample"`，可追加相同实验条件下的其他 sample 路径。按场景和组输出逐例记录、交付率及中位数。自然交付耗时从创建确认调用开始，运行时间取原累计值。首次 E2E 默认取正式浏览器记录中首次点击 `#go` 并断言 `#out` 为 Ready 的成功检查，保留检查 ID 与代码版本。如 v1 样本已有更早的真实浏览器验证，可在人工核实应用、交互及断言后用 `review.json` 的 `e2eEvent` 指定同一任务成功的 Bash 结束事件序号，按开发证据记录，未绑定提交时 SHA 保持未知。关键分工按样本指定路径定位，从受理和最后前置成功两者的较晚者到最终预约计时。分工内调度序号连续且预约边界完整时，分列互斥、等槽及退回前复检，初始化另计。旧记录缺少分工内序号或采集发生断档时，细分等待为未知，可确认的总耗时和初始化仍可比较。另列可跨版本比较的就绪至实际开工间隔，包含初始化。模型请求按尝试的实际 HTTP 数求和，重试和压缩请求只计一次，缺失数单列。组内已记录 Token 合计含失败成本，除以正式交付数，零交付不算比值。覆盖不全时仅代表已记录部分。

对照公开事件、实际修改、分工和检查后，可在各变体目录加入 `review.json`。必填对应 `taskId`。可选 `checks` 按验证顺序逐项填 `necessary`、`duplicate` 或 `unknown`，重复率只在能判定问题、输入、环境、阶段和范围的验证中计算；相同测试名不足以定性。首轮完整验收 `firstPass` 填 `passed`、`failed` 或 `not-entered`，未进入者单列。明确的 `rework` 项记录 `interval` 与可归属的 `tokens`，混合用量填 null。非计划人工干预 `interventions` 为区间数组；区间均用起止毫秒对，重叠时间合并。每次 `recovery` 记录 `failed`、`authorized`、`progress` 三个毫秒时刻，缺失的授权或进展填 null。未复核字段省略，确认无此类事件时才填空数组。用 `pnpm exec vitest run tests/orchestration-metrics.test.ts tests/harness-comparison.test.ts` 复核统计与比较边界。

### 后台 TaskLead 故障隔离与恢复

用 `pnpm exec vitest run tests/agents.test.ts tests/model-retry-sdk.test.ts tests/worker-dispatch.test.ts tests/runtime.test.ts tests/harness-runtime.test.ts tests/task-elapsed-runtime.test.ts --maxWorkers=3` 复核。回环上游的 `terminal background HTTP 500` 用例先受理两项依赖工作，等首个 Worker 和后台 Lead 都已发出请求，再让 Lead 失败、让 Worker 返回。检查在途成功、后继撤销及 Task 需处理。其余受控用例覆盖压缩、非模型异常、初始化、在途独立失败、收尾计时、普通消息及早晚答案、明确停止优先和磁盘中断。重开库时只认已提交的终态，未结算分工显示 interrupted，明确继续前没有新调用。

在已有模型和 Chromium 的环境执行 `pnpm exec tsx scripts/verify-lead-recovery.ts "$fresh" "$connection"`，其中 fresh 是父目录已存在的新目录。脚本先用受控角色准备真实 Git 工作区，写入并验证契约，保留部分存储实现以及受阻、撤销的分工记录。随后关闭 Runtime、重开同一任务库，明确继续，由真实模型自行核对和补缺。首段的 Lead 错误为受控注入，真实上游验证只覆盖继续之后的行为。检查 `evidence.json` 中原任务与目标版本、新分工 ID、写入归属、契约保留和检查版本，再按执行 ID 核对隔离库中核对现场、实施和复测的顺序。用进入需处理、明确继续、首个成功的 Worker 原生编辑或写入这三个时刻报告恢复间隔，单列外部等待，缺失时保留未知。该编辑口径不包含 Shell 内部写入。

### 角色包与端到端配对

[配对脚本](../scripts/verify-harness-pair.ts) 使用独立验证项目。两份源码树均需包含同一[验收入口](../scripts/comparison-runtime.ts)，安装锁定依赖，分别在各自根目录构建。基线树沿用相同的流恢复、诊断、Worker 调度与结果提交代码。脚本使用每棵树自身的 tsup 在临时目录重建，逐字节核对实际运行包，并从该次编译的源映射中提取策略摘要。摘要包括验收入口、Agent 接线、模型传输与流恢复、分工调度和报告模块，以及 Runtime 的 TaskLead 后台调度和调用用途转发、Worker 委派与执行、Store 结算方法。两侧的这些代码需一致。复制到隔离目录后再次核对运行包和角色资源摘要。每次给出新输出目录，模型连接取自只读本机库。使用已有交接脚本时其参数和同构建要求仍有效。

```sh
pnpm build
pnpm exec tsup scripts/comparison-runtime.ts --format esm --target node24 --out-dir dist/server
pnpm exec vitest run tests/harness-comparison.test.ts
pnpm exec tsx scripts/verify-harness-pair.ts roles tooltip "$output" "$old_tree" "$new_tree" "$connection_id" baseline
```

`roles` 固定候选运行时及输入投影，只交换默认包。要比较投影和角色包一起改变的效果，用 `end-to-end` 分别加载各树实际构建。两种模式均用同一对内基线提交、确认目标和材料，TaskLead 固定 low，Worker 由 TaskLead 选档。场景 `tooltip` 是 Works 提示定位等价夹具，`parallel` 增加修改前基线和独立说明。每个组合至少三对，最后一个参数按 `baseline`、`candidate`、`baseline` 交替。原题和等价夹具的结果分开报告。

另用 [thinking 夹具](../scripts/harness-thinking-fixture.ts) 专项核对选档。安装 Playwright Chromium 后运行以下命令。两棵树使用上面构建的验收入口，连接需支持多个 Thinking 档位。该场景单列，不加入提示定位的调用次数分母。

```sh
pnpm exec tsx scripts/verify-harness-pair.ts roles thinking "$thinking_output" "$old_tree" "$new_tree" "$connection_id" candidate
```

两项都是浏览器工作，目标不指定档位。按 `inputs[].workItemId` 识别同步已知按钮期望的 `label` 和排查跨模块时序问题的 `switch`。按执行 ID 对齐 `inputs[].requestedLevel` 与 `workers[].level`。从隔离任务库核对两项 `queued` 事件是否在同一 `delegate_worker` 的起止之间，检查各自公开分工说明是否给出具体判断依据。尤其核对偏离常规的选档原因及模型能力适配。检查乱序复测能否让旧实现稳定失败、修复后通过。只记录档位、事件归属和公开证据，不导出会话。

检查 `pair.json` 的顺序、构建、角色和策略摘要。每侧 `evidence.json` 仅汇总执行身份、档位、输入字符数、阶段数值、版本和检查。任务时间使用持久累计值，暂停和停机不计，并行只计一次。模型调用按一次 SDK 尝试计，重试计入调用且单列，正常与失败尝试耗时分别加总，含重叠，不并入任务时间。输入长度按后台交给 Actor 的字符串计，与正式用量分列。交接间隔从最后一个成功前置结算至后继实际开工；无依赖不推算。对照事件、实际产物和整合后浏览器检查，保留失败、暂停与缺失样本。按每对候选调用数除以基线调用数取中位数，局部修复目标为下降 30%。两个构建共用可靠性及结算策略，不能据此判断三项改动合并后的总工期目标。

### 执行中对话与单项改派

在默认角色交接回归中，先运行 `pnpm exec vitest run tests/harness.test.ts tests/agents.test.ts tests/worker-dispatch.test.ts tests/runtime.test.ts tests/harness-runtime.test.ts` 检查 SDK 实际加载的规则、依赖放行和既有门禁。构建后用 `PIDONE_TEST_HARNESS_ROOT="$PWD/dist/harness" pnpm exec vitest run tests/harness.test.ts` 核对构建包。真实交接从最后一项有效定向验证计时至后继实际开工，正式交付耗时和同版本验收证据单列。

使用同一模型网络接入，顺次运行 [交接验收脚本](../scripts/verify-worker-handoff.ts) 的 `incident baseline`、`incident candidate`、`short candidate`、`short baseline`。每次指定新的输出目录、事故所在项目数据目录、已锁定基线构建目录。脚本从事故记录只读重建同题目标、计划和原型，短案例使用独立的计数器项目。候选从当前 `dist/` 加载，脚本核对 Server 构建与基线一致。报告用 `evidence.json` 的构建和角色配置关联 `task.zip` 中的 Task ID、事件序号和正式验证。缩短交接和缩短总工期分别用各配对结果判定。

后续三次运行均传入首个基线输出目录作为最后一个参数，复用其模型连接 ID、思考档位和技能副本。若角色实际采用的配置不同，保留该样本并排除出耗时对照。

```sh
pnpm exec tsx scripts/verify-worker-handoff.ts incident baseline "$case_baseline_output" "$incident_data_dir" "$baseline_release"
```

分工结算与复核的事故样本位于 [worker-review-replay.json](../tests/fixtures/worker-review-replay.json)，来自 Task `T-20cbaf349f06` 的公开记录及对应委派。夹具保留报告包装并缩短摘要，用开始事件序号关联每次工具调用的结束记录。98 次调用、两组直接依赖及各次门禁结果可在临时工作区重放。运行 `pnpm exec vitest run tests/worker-dispatch.test.ts tests/runtime.test.ts tests/agents.test.ts`。回放跳过历史等待，模型和工程操作的计数用于验证调度行为。

SDK 用例按原始序号交错投递工具开始与结束事件。预期在 76149（首次声明内编辑）、76714（首次声明外写入）各形成一个复核回合；暂停、撤销、用户问答及结算竞争另用受控 Runtime 时序检验。门禁回放分别比较五次预览及一次检查的 Worker 阻塞清单、缺整合的预览及整合后的入口。连续 SDK 用例用本机受控模型核对：委派和首次门禁共两个 Lead 请求，门禁至新事实期间零新增请求、快照、检查或启动。真实用户追问和预录的唤醒均不驱动此用例。

受控回归运行 `pnpm exec vitest run tests/runtime.test.ts tests/agents.test.ts tests/harness-runtime.test.ts`。用例保留真实 SDK 的工具与消息调度并控制上游输出，验证 Worker 结算前的原会话回复和附件交付，并检查回答、撤销、文件范围及 Task 停止的时序。

真实验收使用包含 WorkItem 调度和构建后 TaskLead Harness 的候选、独立 Git 项目、项目数据目录、全局资源目录及本机端口。按[本机接入与隔离](#本机接入与隔离)只读选择凭据并在进程内使用。在同一 Task 内通过自然语言安排两个写入范围独立的前台分工 A、B，保持 B 运行，在原会话要求 A 换做法。公开记录应能核对原会话回复、A 的实际停止、替代 Worker 开工和 B 仍在执行。核对替代 Worker 保留并读回 A 的改动，再用修改已确认验收条件的请求验证 Main 接手确认。使用公开消息和分工事件取证，与受控回归分别记录。

### Main 运行边界

`pnpm exec tsx scripts/verify-main-runtime.ts` 聚焦默认 Main 的运行边界：真实模型接收自然的启动、重启、停止指令，自主选择工具，在隔离既有应用上执行并检查 HTTP/PID，不通过强制工具调用冒充行为验证。它同时检查无额外 Task/目标确认/worktree、正常回复后服务仍运行、旧 Task 与源码不变、重建 Main 后规则仍有效，以及新的代码变更仍等待确认。公开对话、命令归属与 HTTP/PID 证据保存在 `.pidone/main-runtime-acceptance/<本次目录>/evidence.json`，只记录公开且脱敏的信息，验收结束清理该目录所属夹具进程；日常项目和用户级模型库不参与写入。夹具应用和历史任务由验收预先准备，不作为 Agent 自动交付的证据。

### 实时日志

**历史真实模型流程，不是当前可直接运行的验收入口。** `scripts/live-logs.ts` 同样定位旧对话框按钮「创建任务」，现行提案按钮为「创建并执行」；`pnpm test:live-logs` 不适用于当前流程，未确认等价的真实日志自动入口。下列旧命令和条件仅保留作历史参考；受控浏览器检查仍可分别运行。

当前受控浏览器入口 `pnpm test:e2e` 覆盖首页成员自动同步及两种桌面尺寸下的运行中日志、布局和滚动。

#### 历史流程：真实 Agent 日志

原方法使用新的独立实例，避免影响原来的任务：

```sh
PIDONE_TEST_PROJECT=.demo/live-logs PIDONE_TEST_DATA=.pidone/live-logs PIDONE_TEST_PORT=4320 pnpm exec tsx scripts/serve-cc.ts
# 另一个终端；验证实例必须尚未创建 Task：
PIDONE_LIVE_URL=http://127.0.0.1:4320 pnpm test:live-logs
```

真实验收从 Web UI 确认目标，先在首页观察 Worker 自动出现，再打开详情确认 SDK 工具仍未结束时已有输出，并保存 `.pidone/log-acceptance/` 中的证据。该检查不使用固定生成模板，也不把受控事件测试当作真实 Agent 证据。

启动器会准备所选空验证项目；在第一个终端运行前同样需要已有 ccProfile、Chromium 和最新前端构建。`.demo/live-logs` 或 `.pidone/live-logs` 已有 Task 时，改用新的独立目录，并让第二个终端的 `PIDONE_LIVE_URL` 与服务端口一致。

### 多项目运行隔离

```sh
pnpm exec vitest run tests/project-registry.test.ts tests/multi-project-runtime.test.ts tests/project-service.test.ts
pnpm build
pnpm exec playwright test tests/browser/multi-project.spec.ts
pnpm exec tsx scripts/verify-multi-project.ts
```

前两类用例使用独立 Git 仓库及临时应用根，受控 SDK 验证并行执行、请求与事件归属、启停门禁和浏览器 Tab 隔离。真实 SDK 脚本只读选择用户已保存的 Main/默认连接（可用 `PIDONE_TEST_MODEL_ID` 指定），为两个测试 Git 仓库发起实际读取唯一标记的 Main 调用，确认各自读取和保存的 SDK session；不创建正式 Task、不修改日常项目或全局模型配置，临时模型凭据在检查结束后移除。截图和证据位于 `.pidone/multi-project-acceptance/`；真实调用证明项目归属，不替代 Task 正式交付行为验收。

#### 历史实测及本机迁移（非当前保证）

本次多项目变更（Node 24.2.0、pnpm 10.29.2、生产构建）的实际证据：`pnpm typecheck`、`pnpm build`、`pnpm test`（52 文件/450 项）通过。Chromium 全部 256 项在最终构建的三个独立服务夹具运行（其他规格 145、workbench 26、z-chat 85），均通过；受控 HTTPS 入口的 Chromium/Firefox 原型专项共 14 项通过。真实 SDK 使用本机已保存的 Main 连接 `gpt-6.2-sol`，两个独立项目均实际读取自己的唯一标记，SDK session 存放在所属项目数据目录，无跨项目标记或 Task 创建。独立 HOME、非 Git cwd 的构建产物 CLI 启动、登记和快照检查通过。证据为 `.pidone/multi-project-acceptance/` 下的测试日志、`real-sdk.json`、浏览器截图及 `compiled-serve.log`。

本机一次性迁移记录（2026-12-11）：两个旧服务正常停服后分别备份并迁入受管项目目录，保留 79 个 Task 管理记录（78 个正常看板、1 个回收记录）、177 个会话记录、167 个 SDK session 文件、48 个已接受附件及 79 个原 Worktree 路径。实际新服务通过两个独立 Tab、SDK 历史文件读取、SQLite 记录数、附件和原型目录可读性验证；运行任务按中断状态保留，不自动恢复。第一轮复制遇到旧报告目录中的临时 IPC socket，已回退原服务，修正后演练并重新迁移；5 个非普通临时文件留在原位置，不作为持久资料迁入。旧数据和 unit 文件保留作为回退备份；实际 HTTPS 入口的项目列表、原型文档及获准沙箱子资源可读，其他 `Origin: null` 项目请求仍被拒绝。旧四个 systemd 用户单元均停止与禁用，统一 PiDone 服务及原 HTTPS 地址启用。映射与本机证明见 `.pidone/multi-project-acceptance/migration-mapping.json`、`actual-migration-verification.json`、`actual-https-verification.json` 及用户数据根中的迁移备份；这不是可供普通用户调用的迁移功能。

## 大日志详情打开基准

`tests/browser/task-detail-benchmark.spec.ts` 使用 500 条公开事件、约 60 万字符输出和三个执行者。固定同一机器、Node、headless Chromium 版本、生产构建、简中、1440×1000；串行运行，避免并发构建和其他负载。先等看板显示夹具的最新记录以确认真实暖缓存；每轮仅挂起打开详情触发的后台 GET，确认它已发出，在采样结束后放行并等待响应完成。没有缓存时的加载和失败另由功能用例验证，不计入该基准。

```sh
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
pnpm build   # 隔离服务直接托管 dist/web
PIDONE_BROWSER_BUILD=$(git rev-parse HEAD) PLAYWRIGHT_JSON_OUTPUT_FILE=/absolute/path/candidate.json \
  pnpm test:e2e tests/browser/task-detail-benchmark.spec.ts tests/browser/completed-board.spec.ts \
    --grep 'warm task and team|single coordinate' --workers=1 --trace=off --reporter=line,json
```

对照本次修复时，在 detached worktree 检出改前版本 `27171afd9385f81b611f593a4b639d6f50079484`。只从候选复制 `tests/e2e-server.ts`、`tests/browser/task-detail-benchmark.spec.ts` 与 `tests/browser/completed-board.spec.ts`，不复制任何生产源码。用原锁文件和同一 Node 重新构建基线，执行相同命令，加 `PIDONE_BOARD_HIT_BASELINE=1`，并换独立的 JSON 输出路径。基线开关只改变测试预期：允许旧版预布局、要求普通点打开而间隙／行尾点无效，不改生产行为。JSON 报告内的 `task-detail-benchmark.json` 和 `board-hit-coordinates.json` 附件数据在 `body`（Base64）；截图在命令打印的隔离 `output` 下的 `results/`。记录实际构建（提交或工作区补丁）和 bundle 文件名，删除基线目录前另存证据。

- **任务首屏：**正常 CPU 和 CDP 4 倍 CPU 降速各五轮。从真实点击到同一任务的标题、目标、真实进度和可操作的关闭按钮首次共同可见，记录首帧及额外经过两次 `requestAnimationFrame` 的绘制机会（不是屏幕呈现时刻）。保存逐轮、中位数及与点击至绘制机会区间重叠的 Long Tasks（≥50 ms）次数和时长；检查候选首次进入团队前没有已布局的日志行。
- **首次团队：**正常 CPU 五轮。从团队页签点击开始，最新日志必须在裁切后的日志视口内（虚拟列表过扫描行不算），且任务头、关闭按钮同时可用；同口径绘制机会的中位数 ≤100 ms。结果只与同条件批次对照，不是其他设备的延时保证。
- **功能回归：**构建后运行 `pnpm test:e2e tests/browser/completed-board.spec.ts tests/browser/workbench.spec.ts tests/browser/task-team.spec.ts --grep 'completed board|single coordinate|completed-card controls|cached details stay responsive|first Team visit shows|live SSE follows|historical reader keeps|updates while task tab' --workers=1`。核对真实坐标、控件与键盘回焦、绑定版本、缓存更新及团队状态。

**隔离手动验证：**构建后以 `PIDONE_BOARD_DETAILS_PREVIEW=1 HOST=127.0.0.1 PORT=4410 pnpm exec tsx tests/e2e-server.ts` 启动（选择空闲端口；受管预览沿用分配的 HOST/PORT）。打开 `/` 或 `/__test/board-details/preview`。在「已完成」列找「调整 README 的工作台入口图标」和「修复交付摘要在看板的显示」；360px 时在看板内横向滚到「已完成」。点标签之间或右侧空白进入详情，关闭后试标签筛选、`+1` 和复制图标。在「进行中」打开「大日志详情 · 500 条公开事件」，先看目标和进度，再选「团队」看最新的 `LARGE-LOG-LATEST`，筛选或打开一条日志后往返任务页。此服务只含受控样本，仅在回环地址使用，结束后停止。

Task 详情的紧凑布局可分别用等效 CSS 视口和真实 Chromium 缩放复测。构建后运行：

```sh
pnpm exec playwright test tests/browser/task-detail-reflow.spec.ts
PIDONE_DETAIL_REAL_ZOOM=1 pnpm exec playwright test tests/browser/task-detail-reflow.spec.ts tests/browser/z-chat.spec.ts -g 'compact detail|chosen prototype'
```

第一条以 100% 缩放改变 CSS 视口，验证窄、矮及尺寸切换。第二条使用完整 Chromium 的 headless 模式和临时扩展调用 `chrome.tabs.setZoom(1.5)`，断言 1440×1000 浏览器窗口下 CSS 视口宽 960、DPR 1.5、`visualViewport.scale` 仍为 1；不使用 CSS `zoom` 或捏合缩放。

### 历史实测：大日志复测（非当前保证）

下列旧口径为 1440×1000、正常 CPU、暖缓存的生产构建，分别测任务页及团队页的绘制机会，没有控制后台刷新，也未做 4 倍 CPU 对照。

原生产构建本机五轮（毫秒，任务 / 团队）：65.5 / 80.9、63.2 / 81.5、65.7 / 81.3、61.4 / 81.1、63.2 / 81.4；中位数分别为 63.2 / 81.3。原记录的测量边界不同，保留在下方历史区域，不直接比较。

2026-12-10 合并正文片段后的复测使用同一 fixture、同一测量边界（1440×1000、正常 CPU、暖缓存、生产构建）。两次独立运行的五轮样本（毫秒，任务 / 团队）分别为 64.9 / 67.2、60.4 / 64.4、62.3 / 64.7、60.6 / 64.9、60.4 / 65.0（中位数 60.6 / 64.9），以及 45.3 / 80.3、61.5 / 64.0、64.8 / 81.0、64.4 / 81.1、62.0 / 81.2（中位数 62.0 / 81.0）。合并后的记录数仍为 500，团队页首开均低于约定的 100 ms；单次样本受本机负载影响，结论以同次中位数为准。

## 历史验收记录

以下保留原语种及当时的版本、条件和证据，不代表当前版本的保证；本机 `.pidone/` 路径可能不在其他检出中。当前方法见上文，具体结果须重新检查。

### 2026-12-15 · TaskLead 执行效率三版对照

[逐次脱敏数据](tasklead-efficiency-validation.csv) 覆盖接入版本化验收前的 24 组、72 次真实模型交付。A 为当前分支 Worker 编排与 Lead 故障隔离完成后的基线，B 加入首轮事实、分工和反馈优化，C 再加入组合交付，并明确即使单文件实施也交给 Worker。C 与 B 的差异包括角色指令，无法把全部变化单独归因于一个工具。三版运行包摘要前缀为 `0cbdae92292e`、`851ff0067aec` 和 `d60c161d88b2`。

Node 24.2.0、pnpm 10.29.2、Git 2.52.0。GPT `gpt-6.1-terra` 与 OpenCode `deepseek-v4.1-flash` 各 4 场景 × 3 轮，每轮按 ABC、BCA、CAB 之一串行，不同组可以同时运行。三槽，Lead 固定 low，Worker 自主选档。使用相同的分阶段清单，72 次均正式交付并在相应整合版本独立复验。无人工中途干预。下表取原始数量及平均值，开工前与收尾列按有 Worker 的任务平均，A、B 各 23 例，C 为 24 例。前置条件阻塞统计清单未完成、当前版本缺检查及提前预览的回执。首轮无失败指正式测试和浏览器记录均无非零退出。

| 版本 | 交付数 | 平均耗时（秒） | 开工前请求 | 收尾请求 | HTTP 请求合计 | Token 合计 | 首轮检查无失败 | 委派被拒 | 前置条件阻塞 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| A | 24 | 177.6 | 4.57 | 10.78 | 761 | 9,344,777 | 18/24 | 4 | 8 |
| B | 24 | 159.6 | 4.13 | 10.78 | 699 | 8,353,097 | 18/24 | 5 | 0 |
| C | 24 | 135.2 | 3.67 | 6.29 | 592 | 6,331,186 | 18/24 | 6 | 0 |

每对按（新值 / 旧值 − 1）计算，先在同模型同场景内取三轮变化的中位数，再对有数据的模型与场景组合等权平均。收尾请求从最后一个 Worker 结算计至正式交付，缺失边界的配对不计入这一列。无模型异常一栏剔除任一版本有模型失败、SDK 重试或 HTTP 503 等待的整组。

| 样本 | 比较 | 交付耗时 | HTTP 请求 | 总 Token | 收尾请求 | 耗时下降 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 全部 | B 对 A | -5.1% | -5.1% | -4.6% | +4.9% | 13/24 |
| 全部 | C 对 B | -19.6% | -19.2% | -25.5% | -41.6% | 17/24 |
| 全部 | C 对 A | -23.6% | -22.1% | -32.6% | -40.6% | 18/24 |
| 无模型异常 | B 对 A | +8.4% | +1.5% | +0.2% | +3.5% | 4/12 |
| 无模型异常 | C 对 B | -26.9% | -18.9% | -26.4% | -40.0% | 9/12 |
| 无模型异常 | C 对 A | -20.9% | -17.4% | -28.1% | -39.6% | 9/12 |
| Terra | C 对 A | -38.2% | -28.5% | -40.5% | -45.8% | 10/12 |
| DeepSeek | C 对 A | -9.1% | -15.6% | -24.8% | -35.4% | 8/12 |
| 局部修复 | C 对 A | -28.7% | -27.9% | -38.7% | -49.5% | 6/6 |
| 八模块 | C 对 A | -20.2% | -10.5% | -22.7% | -38.8% | 4/6 |
| 依赖链 | C 对 A | -20.7% | -29.2% | -37.9% | -39.3% | 3/6 |
| PiDone 副本 | C 对 A | -25.0% | -20.6% | -31.2% | -34.9% | 5/6 |

**保留首次交付时优先组合执行的默认方法，页面仍需观察或已部分完成时按步骤继续。** C 对 B 的 23 对可比收尾全部减少了请求，17/24 对整单更快。C 的 24 例中 23 例调用组合工具，其中 18 例一次走完，5 例在浏览器阶段失败并以同一整合版本补验。另 1 例全程单步。三个版本各自 6 个 PiDone 副本样本都有浏览器复测，首次设置弹窗是已观察到的一个原因。独立复验显式关闭弹窗再点击，并替换服务端响应检查页面。依赖链复验在临时目录替换依赖，保留真实相对模块解析，复验方法修正后重新检查了全部 18 例。

耗时、HTTP 请求、总 Token 和平均收尾请求达到预设目标。开工前平均 3.67 次请求仍高于 3 次。C 版 6 次委派被拒均来自 DeepSeek，4 次混用字段、2 次将结构化字段直接放在顶层。B 和 C 在这批样本没有清单未完成、当前版本缺检查或提前预览的回执，不能据此推断所有误调用都已消失。A 和 B 各有一个 DeepSeek 局部样本由 Lead 自行实施，分阶段数据留空，整单结果保留。

无模型异常子集只覆盖 8 个模型与场景组合中的 6 个，缺 Terra 的依赖链和 PiDone 副本。该子集 B 对 A 的耗时反而增加，首次取数与分工变化尚无稳定的独立提速证据。不同组可能共用上游容量，各场景只有三轮。副本验证了真实多模块仓库中的局部行为，不能代表整个大型功能的长期吞吐。总 Token 包含缓存读取，不能直接换算为费用。

三版实验锁定后，单步整合恢复原来的四参数调用，组合入口仍校验候选 SHA。另在 SDK 执行参数校验前识别错放的分工字段，避免 SDK 错误附带原始分工，组合工具也提前核对全部参数。最终运行包 `9b56cc5fe204` 另跑 Terra 局部修复 `T-76f8a85e61dc` 与 DeepSeek 依赖链 `T-c28ada8a70ec`，分别发起 13、16 次 HTTP 请求。两项均由单个 Worker 实施、一次组合调用走完五步并通过独立复验，未计入上表。完整三组对照只适用于锁定构建。

最终构建通过 `pnpm typecheck`、`pnpm build`、`pnpm test --maxWorkers=4`（79 个文件，913 项通过、1 项跳过）、构建后角色包测试（12 项）及本变更的 OpenSpec 严格校验。系统临时目录 inode 紧张，本轮使用独立 `TMPDIR`。

本机受保护的复建材料位于 `.pidone/lead-L2PrkH/`，每版目录含源码、构建和摘要，各组按模型、场景、轮次和版本保存独立项目及证据。统计未导出连接凭据或会话。

### 2026-12-15 · 实施清单与整合后验收

固定三槽，本机 `.pidone/lead-L2PrkH/`。在独立 Git 项目给定已确认的 Go 按钮修复范围，真实 Terra Main 拟案，`T-ff1226bb3ec9` 的评审 TODO 仅含修复、保留原测试与服务及定向测试。正式整合后复验、启动和点击留在验收条件与非勾选的后续说明中。TaskLead 在事件 79–86 读取计划、规格和源码，112 委派；最终整合提交 `17bd40e`。在 DeepSeek 的混合清单兼容样本 `T-84fad7238379` 中，Lead 在事件 51 委派，142 取分工结果。候选检查点把本地测试保留为实施项，把整合后复验和点击单列为未勾选的交付说明，实际已交付。脚本生成的普通对照不计作 Main 拟案证据。

逐步交付 B 的局部样本 `T-06281a263d79` 在事件 62 由 Lead 直接编辑 index.html，未按默认分工方法交给 Worker。该样本保留在统计中，Worker 时间边界未知，不能用它证明派工提速。受控 SDK 只验证参数、归属和生命周期。

### 2026-12-15 · Worker 编排与并发对照

使用 Node 24.2.0、Git 2.52.0、同一 `gpt-6.2-sol` 连接，Lead 固定 low，Worker 自主选档。每种场景各跑一组三个变体，局部和联合按 A、B、C，独立模块按 A、C、B。组内克隆同一源提交，使用隔离工作区。A 为基线 `0e8c6ca` 三槽，B 和 C 共用编排候选，分别启用三槽和八槽。基线及候选的 comparison-runtime 摘要前缀为 `4da0ffba2e2b` 和 `68a04e5df79f`，共同策略摘要前缀为 `0cb6e476d8df`。本机保留 `.pidone/orchestration/{base,candidate,trials}`，详见[逐任务记录](worker-orchestration-validation.csv)。

| 样本 | 旧三槽 A | 新三槽 B | 新八槽 C | 实际并发峰值 A / B / C |
| --- | ---: | ---: | ---: | --- |
| 局部修复 | 208.476 秒 | 173.492 秒 | 243.132 秒 | 1 / 1 / 1 |
| 八个独立模块 | 258.483 秒 | 309.583 秒 | 301.850 秒 | 3 / 3 / 8 |
| 契约至真实页面 | 397.804 秒 | 270.538 秒 | 292.840 秒 | 2 / 2 / 2 |

表中使用确认到正式交付的自然时间。9 个 Task 均完成，三组各 3 个不同样本的交付时间中位数为 258.483、270.538、292.840 秒，每次交付平均已记录 Token 约 469436、448976、433278，实际模型 HTTP 请求合计 132、130、141。首次完整正式验收通过数为 2、3、3，A 联合样本首次浏览器断言失败，调整空元素检查后通过。按正式检查和已复核的定向命令分类，独立样本中 Lead 批量重复检查的必要性以及 C 联合样本中未单独返回退出码的首次契约检查按未知处理。未确认的重复与混合返工成本不据此断言为零。普通样本无计划外人工干预或需明确继续的故障。已核实的较早真实浏览器点击按事件记录，不能替代实际交付凭据。

**本次沿用三槽默认。** B 相对 A 在局部和联合样本更快，独立模块更慢。C 相对 B 在独立模块提早 7.733 秒，但请求从 58 增至 72，Token 从 563238 增至 603704；联合和局部的实际峰值未提高，交付时间分别增加 22.302 秒和 69.640 秒。部分场景运行重叠，发生过上游重试，实际拆分和选档也会变化。每格只有一个样本，未证明扩大并发普遍改善交付。原事故的就绪项竞争由受控用例单独验证，联合样本没有复现满槽竞争。本对照只适用于锁定的 P0 构建；后续 P1 的运行边界由单独验收覆盖。

### 2026-12-15 · 分工交接与未提交文件复核

三槽候选的局部任务 `T-9fe2abf63029` 仅有 fix-go 一个分工。独立样本 `T-a3b8569caebe` 的八项分别定向复测，全量检查交给 Lead。联合样本 `T-1a3042abdd73` 登记 contract、store、api 依赖链，页面依据现有 HTTP 契约独立启动。

在同一三槽构建和局部样本的额外隔离任务 `T-ec97ba2c8ab4` 中，首次结算（事件 166）后用验收脚本确认 `node test.mjs` 通过，再把页面的 Ready 改回 Wait。前后 HEAD 均为 `b7196f6ac791`。真实 Lead 在事件 177–216 读回结果、差异和页面，只委派 restore-go 修复并定向复测（233–318）。最终四项正式检查通过，交付版本 `1fe622ab83b4`。临时脚本的交付后汇总导入路径有误，从原隔离库的分工、检查和交付记录重建了 `.pidone/orchestration/recheck/evidence.json`。该干预样本不计入常规对照。

### 2026-12-15 · 后台 Lead 故障与原任务续接

基于 `0e8c6ca` 加两项编排和恢复改动，Node 24.2.0、Git 2.52.0。真实 SDK 对回环上游的受控测试在 Worker 已发请求后让后台 Lead 收到最终 HTTP 500，首项成功结算，后继撤销，任务进入需处理。该测试验证生命周期，不代表共用上游一定能恢复。

在独立工程用 `scripts/verify-lead-recovery.ts` 准备目标 v1 的 `T-bf08c76bb24d`。受控阶段实际写入并检查 contract，store 写入部分实现后被撤销，api 和 page 受阻。受控错误后于 19:32:26.762 进入需处理，脚本重开数据库并于 19:32:26.814 明确继续。此后由真实 `gpt-6.2-sol` 执行。Lead 先核对分工、Git 和已有文件（事件 88、97、107），再派 `store-recovery`、`api-recovery` 和 `page-recovery`。首项引用已结算的原 contract，保留 save 并补 load；定向复测后再由 API 分工验证读写联动。首个 Worker 成功编辑于 19:33:27.944，故障到编辑 61.182 秒，其中授权前 0.052 秒，授权后 61.130 秒。契约字节未变，整合前测试、整合后测试与浏览器检查均成功，实际交付版本 `d0ad20278f51`。未模拟真实上游同时失效或无法确认的远程写入。时间为北京时间，本机证据位于 `.pidone/orchestration/recovery/evidence.json` 及同目录隔离任务库。

### 2026-12-15 · 记忆快照刷新恢复

在隔离服务中，Main 与 Task 首次展开记忆快照后，第二次查询返回 HTTP 500。修复前两处均卸载正文。修复后，360px 英文 Main 自动恢复、桌面中文 Task 手动重试期间均保留了展开状态和长正文阅读位置。首次加载失败与 Skills 独立重试正常。类型检查、构建、5 项国际化测试、40 项相关 Playwright 用例及 OpenSpec 严格校验通过。

### 2026-12-15 · 只读请求体与字符串输入复验

使用 Pi SDK 1.0.2 与本地受控提供方。修复前，扩展深度冻结请求体时三种协议均未发出 HTTP 请求，Responses 字符串输入则携带临时标记且记录为未确认。修复后，Anthropic Messages、OpenAI Chat Completions、Responses 的冻结数组及 Responses 的冻结字符串均只发送一次，自动资料完整且无内部标记。仅剩用户粘贴的相同内容时不记录自动加载。9 个定向用例通过，`pnpm typecheck`、`pnpm build`、`pnpm test`（69 个文件、747 项）、38 项相关 Playwright 用例及 OpenSpec 严格校验通过。本次验证请求转换，未重复运行真实模型。

### 2026-12-15 · 记忆来源与角色边界复验

受控回归中，`pnpm typecheck`、`pnpm test`（69 个文件、741 项）、`pnpm build`、记忆与运行详情及新建 Main 的 38 项 Playwright 用例、OpenSpec 严格校验通过。复用工具调用 ID 的两次独立读取分别保留了 v1 和 v2，同一消息重复通知未增加快照。桌面与窄屏的中英文资料页均能区分新旧混合快照。另用本地受控提供方检查 Anthropic Messages、OpenAI Chat Completions 与 Responses 的正常请求、深拷贝上下文、移除资料和仅保留用户粘贴内容四种情况，三种协议均只在前两种情况记录自动加载，未在上游载荷发现内部标记。

隔离环境中使用 `deepseek-v4.1-flash` 和默认角色包。Main、TaskLead、Worker 均在自动收到旧偏好和本组决策索引后，自主调用 `read_memory`，各自答对随机批次代号。三者均保留写工具，未按旧偏好创建文件、提交记忆修改或变更目标。TaskLead 还调用了 `read_scope`。结果见本机 `.pidone/memory-acceptance/2026-12-15/role-boundaries.json`，只代表本次受测场景。

### 2026-12-15 · 记忆自动加载与交接

PiDone 0.4.0 的 `auto-load-agent-memory` 工作区使用 Pi SDK 1.0.2、Node 24.2.0。受控回归中，`pnpm typecheck`、`pnpm test`（69 个文件、738 项）、`pnpm build` 及 OpenSpec 严格校验通过。记忆、运行详情和新建 Main 的 Playwright 组通过 38 项，另有 3 项 Chat 顶栏与最窄侧栏检查通过。系统临时目录 inode 耗尽，验收使用独立的临时目录。

真实模型 `deepseek-v4.1-flash` 在隔离项目的两个新 Main 会话中均获得完整偏好。两份首版原型共 8 个操作均通过图标、可访问名称、悬停和键盘提示检查。单次例外仅改变保存按钮，偏好仍为原版本。独立决策检查通过 ID 读取了标题未披露的「37 小时」。确认另一份首版后，提案与分工均包含图标约束，TaskLead 和两个 Worker 的本组记忆为空，交付的三个静态文件与原型逐字节一致。隔离任务首轮浏览器断言漏填值，补齐后通过。另一次试用参数检查超时，最终在实际交付地址带 `?tab=appearance&state=dirty` 单独复测，外观页和未保存标识均可见。

本机脱敏证据位于 `.pidone/memory-acceptance/2026-12-15/`。受控命令与结果见 `controlled.json`，真实模型的来源和任务记录见 `live-model.json`，浏览器检查见 `first.json`、`exception.json`、`delivered.json` 与 `delivery-check.json`。这些是单次隔离验收结果。

### 2026-12-12 · Responses 最终内容重复检测

在独立临时项目以 Pi SDK 1.0.2 连接回环上游，重放 32 KiB 重复正文、写入参数和分工报告。仅有终值或终值替换先前增量时均记录 `repeated`，正文保留已发出的原文。源码与验收构建 `896268e48089` 的重复写入和报告用例均只有一次模型请求，无文件写入、无受理、后继未开工。47,490 字节变化内容正常写入并放行后继。另验证内容块结束但响应尚未关闭时会取消，相同快照和不同内容块不会拼接误判。类型检查、构建、`pnpm test --maxWorkers=3`（68 个文件，707 项）与三个变更的严格校验均通过。该次复测不衡量真实上游性能。

### 2026-12-12 · Responses 最终参数及后台调度复测

在隔离项目用 Pi SDK 1.0.2 与回环 OpenAI Responses 测试源码和验收构建 `04be8f553541`。断连重试后只在最终事件提供残缺 JSON 时，首次写入保留，重试写入为零，首项失败且后继受阻。终值覆盖分片或与 SDK 对象不一致时也拒绝执行。报告工具拒绝残缺报告，原 Worker 纠正后只结算一次，改用正文无法解锁。没有增量的完整调用和交错调用均通过，原 SDK 回调继续接收事件。

`pnpm exec vitest run tests/harness-comparison.test.ts` 分别改动 TaskLead 调度入口和转发参数并重新编译，两次端到端配对均拒绝策略不一致，单独修改证据投影仍可配对。下方历史实验沿用当时的策略摘要。本次未重新测量真实模型性能。

### 2026-12-12 · 归档前回归

使用真实 Pi SDK 和回环上游重放断连。先成功执行一次工具，随后断连，恢复响应的工具参数缺少结尾引号和右花括号。修复前 SDK 自动补齐后执行，修复后普通工具总计执行一次。Worker 报告受理后，收尾扩展请求续跑时没有额外模型调用或写入。强制再次请求的独立用例中，首项失败且后继受阻。

Playwright 1.65.0 的隔离入口在 HTTP 和 HTTPS 两项并发验收中分别遇到已被占用的自动端口。抢占服务对 HTTP 路径统一返回 200。端口 35339、40199 分别重选为 43881、45147，两项 Chromium 用例通过。另显式指定被占用的 36673、35257 时均退出，原服务仍能响应。编译对照测试分别修改实际产物、源码、干预开关、恢复时钟和结算方法，确认不匹配被拒绝，单独修改证据投影仍可配对。

本次修复通过 `pnpm typecheck`、`pnpm build` 和 `pnpm test --maxWorkers=3`（68 个文件，691 项）。指定构建包运行 Harness、Runtime、Agent、分工与配对专项，229 项通过。另用回环 OpenAI Completions 和 Responses 分别发送完整与残缺的普通工具参数。两条路径均为完整调用执行一次，残缺调用零执行。

**同批浏览器选档专项。** 使用 `roles thinking` 和同一 `gpt-6.2-sol` 连接，TaskLead 采用 low。项目基线 `e7630f5542`，两侧使用同一 Runtime `24076b735d38` 及策略摘要 `b5b2e97defb7`。该组先运行候选，旧包取上次角色对照基线。证据保存在本机 `.pidone/feedback-thinking/` 的 `pair.json`、两侧 `evidence.json` 与隔离任务库中。

| 角色包与任务 | 同次委派的起止事件 / 两项登记 | label 请求与实际 | switch 请求与实际 | 整合版本 / 交付事件 |
| --- | --- | --- | --- | --- |
| 候选 T-3d2c7cca832b | 54–63 / 61、62 | W-a7c139a84216 low → low | W-34f73eb1d1cb high → high | `7df237bd06` / 299 |
| 基线 T-16145e503735 | 56–65 / 63、64 | W-11e3a6118782 low → low | W-356483598b4d high → high | `12df2b32df` / 298 |

两组 Worker 峰值均为 2。公开委派说明把已确定文案的断言同步视为局部机械修改，选择 low。另一项要确定过期结果的写入位置、选择跨模块修复边界并控制完成顺序，选择 high。候选有一次模型重试。八条正式检查全部通过，候选整合版的测试及浏览器记录为 `check-3a76fe0067d1`、`browser-0136913e317d`，基线整合版为 `check-cb2094b88e6c`、`browser-6d406151693e`。独立 Chromium 复核连续选择 A、B 的结果，旧实现中 A 迟到时详情回到 A。两份整合版本无论 A 或 B 迟到都保持选中 B、详情 B。该配对验证按判断难度区分档位的行为，不用于证明选档性能改善。

### 2026-12-12 · 默认协作方法与输入投影

在 `f325472` 工作树上固定模型流、Worker 提交和调度逻辑，使用上文[配对入口](#角色包与端到端配对)运行两种等价夹具。两侧均为同一 gpt-6.2-sol 连接，TaskLead 固定 low。旧包包含本次提交工具指令，候选包另调整按需读取、分工、选档和验证。每种组合按基线先、候选先、基线先各跑一对，组间可并发。共 12 对、24 个独立 Task。夹具的变更范围小，基线已能用一个 Worker 完成局部修复。

下表每列百分比为三次配对的候选值与基线值之比的中位数减一。负数表示下降。局部调用次数在两种模式下均未达到下降 30% 的目标。短输入下新增的证据索引也有开销，未观察到输入字符数中位比下降。端到端两类夹具的耗时中位比均上升，不据此宣称整个应用提速。

| 比较 | 场景 | 三对调用数（基线 → 候选） | 调用变化 | 执行耗时变化 | 后台输入字符变化 | 正式总 Token 变化 |
| --- | --- | --- | ---: | ---: | ---: | ---: |
| 只换角色包 | 提示定位 | 30 → 25、28 → 29、23 → 22 | −4.35% | −10.28% | +0.06% | −5.89% |
| 只换角色包 | 基线与文档 | 42 → 36、44 → 36、36 → 41 | −14.29% | −13.46% | +0.29% | −11.56% |
| 端到端 | 提示定位 | 24 → 25、23 → 25、30 → 26 | +4.17% | +18.18% | +1.31% | +2.16% |
| 端到端 | 基线与文档 | 44 → 38、40 → 39、40 → 37 | −7.50% | +11.64% | +2.46% | −9.43% |

[逐任务证据](harness-pairs.csv) 中 `workers` 按分工、执行 ID、档位、实际开工与结算序号、结算状态排列，`checks` 按检查 ID、代码版本和退出码排列。全部为目标 v1。共 783 次模型尝试，746 次正常返回，13 次错误均有后续重试，24 次取消均在正式交付事件后启动。关闭并核对持久库后，不完整尝试和压缩均为 0。错误与重试均留在调用分母中。后台输入只统计交给 Actor 的初始及续接输入，不包含工具输出或 SDK 重发的完整上下文。

24 个 Task 全部交付，48 项分工正常完成。12 个短任务各由一名 Worker 修改定位。另 12 个任务中，基线与文档两项实际重叠 10,961–23,704 ms，旧版定位和偏移记录在实现写入前交回。前置结算至实现开工间隔为 7–13 ms。91 条正式检查均通过，各 Task 均有候选检查、整合版本测试、浏览器检查和唯一交付事件。另用 Chromium 载入各自整合提交的 HTML，逐个点击 Works，确认提示从隐藏到可见、文字正确，提示左边与按钮左边、提示顶部与按钮底部偏差均为 0 px。未观察到误放行或误交付。该结论限于上述夹具。

类型检查和构建通过，构建包及运行时专项 226 项通过，`pnpm test --maxWorkers=3` 通过 68 个文件的 685 项测试。并发执行 `pnpm test:e2e tests/browser/reply-activity.spec.ts -g 'late C: false'` 和增加 `--https --project=chromium` 的同一用例，HTTP 41959 及 HTTP 36215 / HTTPS 44279 分别通过并确认归属。显式占用 40249 时 HTTP 和 HTTPS 均拒绝启动，原服务继续响应。模拟自动端口 41515 被抢占后，单项重选 33631 通过。

本机证据在 `.pidone/comparison/` 下各组的 `pair.json`、两侧的 `evidence.json`、隔离任务库和 `audit.json`。第一个角色定位组目录为 `roles-tooltip-1b`，此前策略摘要不符的准备被拒绝，未创建 Task。两棵树对齐写入复核确认方法后，策略摘要前缀均为 `3be57d84da51`。基线和候选 Runtime 摘要前缀分别为 `447724b4bf7d`、`f39dea75cf4f`，角色包分别为 `6adda2fd1d0b`、`afff7d93b0b3`。早期样本在收尾前保存监视快照，表中统一使用已关闭任务库核对终态和交接。真实实验锁定的代码早于原始 JSON 完整性复核、排队包选择固定和异步清理加固，这些边界另用受控 SDK 和运行时测试复验。

### 2026-12-12 · 真实模型流配对

三组共六个 Task 均完成正式交付。仅采集组有 17 次十分钟级断连，最后有效进展均为工具参数，之后约 600 秒才断开。干预组同类参数停滞 15 次，最后进展至结束为 90.001–99.991 秒（包括取消后等待传输退出），没有达到十分钟的失败。把干预组所有停滞的独占区间也算作成本，两侧合计从 9,201.370 秒降到 725.932 秒，**本样本下降 92.11%**。按组分别下降 94.74%、54.88%、100%。合计达到 90% 目标，第二组未达到。第三组干预侧未出现可比故障，不能把整组差异归因于检测。

使用 `f325472` 加当时未提交的流诊断和干预代码，Node 24.2.0、Pi SDK 1.0.2。每对独立克隆同一提交，核对确认目标、计划、附件与原型（仅归属行 Task ID 不同）。角色指令 SHA-256 前缀为 Main `18f127f4cf91`、TaskLead `f7110dc73c94`、Worker `e3b01e70c429`。日志阅读器取 T-0ed0a7b5cc00 的 `5bee47d4af`，TaskLead 用 gpt-6.2-sol。短提示定位取 T-7df630b4d337 的 `93a684bb21`，TaskLead 用 deepseek-v4.1-flash。各组 TaskLead 固定 xhigh，Worker 使用同一 deepseek-v4.1-flash 连接，按原策略自主选档。下表按组内启动先后排列。

| 组 / 模式 | Task | 执行分钟 | 尝试 / 不完整 | 断连 / 停滞 / 其他错误 | 全部失败独占秒 | SDK 重试次数 / 等待秒 | 压缩秒（成功 / 失败） |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 采集 | T-1f4272567077 | 98.379 | 264 / 0 | 5 / 0 / 1 | 3099.004 | 6 / 12.027 | 68.983 / 0 |
| 1 干预 | T-3afae5bbe73a | 53.432 | 423 / 2 | 0 / 10 / 5 | 163.081 | 13 / 34.027 | 110.413 / 118.140 |
| 2 干预 | T-feedf5bb8aba | 47.377 | 166 / 0 | 0 / 5 / 0 | 562.889 | 5 / 12.011 | 0 / 0 |
| 2 采集 | T-eab5fb8f78ac | 75.049 | 134 / 0 | 2 / 0 / 0 | 1247.504 | 2 / 4.008 | 0 / 0 |
| 3 采集 | T-5f07bd59e37d | 131.159 | 185 / 0 | 10 / 0 / 0 | 4854.867 | 10 / 24.032 | 0 / 0 |
| 3 干预 | T-1677bb300997 | 30.493 | 161 / 0 | 0 / 0 / 0 | 0 | 0 / 0 | 0 / 0 |

[逐尝试失败区间及重试关系](model-stream-intervals.csv) 以 UTC 记录，末列为同日各个残余起止时间，空表示完全重叠。按已结束尝试起止扣除其他尝试和工具活动并集，其他错误的 5 / 38 ms 单列在全失败口径。未观察到 503 等待或重复生成。17 次断连最终均由 SDK 重试恢复。第一组干预有 6 次停滞后直接恢复，3 次再次停滞，1 次耗尽，W-92da9a3acc79 失败后由 TaskLead 另派。第二组干预 4 次直接恢复，1 次再次停滞后恢复。所有组按执行检查，工具开工前最近一次已结束的模型尝试均为工具调用。未见已知误判、迟到派发或错误交付，取消后原流是否本可恢复无法观测。

| Task | 目标 v1 整合提交 | 同版本正式测试 | 浏览器 | delivery 序号 |
| --- | --- | --- | --- | ---: |
| T-1f4272567077 | `31db85eef6` | check-1e056fe80349 | browser-ae0fb254f275 | 2141 |
| T-3afae5bbe73a | `e65324d89f` | check-8d5c39afad7d | browser-7ddf9bd71494 | 2971 |
| T-feedf5bb8aba | `9078dd9281` | check-9f91e017233c | browser-5c9bfae4004f | 1550 |
| T-eab5fb8f78ac | `dc5d28c37f` | check-e36aafbe40dd | browser-3ae551d26037 | 1310 |
| T-5f07bd59e37d | `0c75a8d1b7` | check-8511f958a8e3 | browser-ed043ac1aba4 | 1700 |
| T-1677bb300997 | `12af4fe2e9` | check-bf91ff647c89 | browser-b9c256984767 | 1641 |

第一组两侧整合测试、干预侧浏览器以及第二组采集侧浏览器曾失败，表中列出复验通过记录。第一组干预进程退出后恢复同一 Task，保留两条未完成尝试。两组短任务采集侧均在 60 分钟观测窗口后续跑，第 3 组续跑与干预运行部分重叠。以 Task 持久计时为准，取消和中断不算失败。各组间有并行，分工数量和实际选档会变。两侧均用原加载代码，续跑用锁定副本。工作树随后又收紧取消清理、重复检测缓冲和重试耗尽处理，本表不代表最终构建复测。本机 `.pidone/stream-reliability/` 保留 `run.ts`、`resume*.ts`、`locked/`、`live-loaded-modules.json`、`final-source.sha256` 和 `paired-summary.json`。用 `compare.mjs` 从六个隔离任务库复核完整事件及区间。

### 2026-12-12 · Worker 结果提交

以 `f325472` 工作树加模型流与分工结算改动锁定 Runtime，默认连接沿用同一个 `gpt-6.2-sol`，Worker 均为 low。由验收脚本固定分工，真实 Worker 读取收据。每对使用相同编号、金额及错误票面总额，奇数组先旧包，偶数组先候选包。旧包取原版指令，两侧都能看见同一提交工具。本机证据在 `.pidone/settlement/verify.ts` 和 `<组号>-old`、`<组号>-new` 下的 `evidence.json` 与隔离任务库。

| 完整配对 3–10 | 正常结束 | 格式失败 | 使用提交工具 | 当场纠正 | 业务失败 | 成功依赖开工 | 错误放行 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 旧包 | 24 | 0/24 | 15/24 | 0 | 8 | 8/8 | 0/8 |
| 候选包 | 24 | 0/24 | 24/24 | 0 | 8 | 8/8 | 0/8 |

两侧各有 16 项完成，8 项合法失败均阻止了对应的 `release` 开工，取消、中断和正式交付均为 0。候选格式失败率在本次样本低于 5%，旧包同为零，未证实失败率改善。前两组候选加载扩展时系统临时目录耗尽文件节点，4 项启动失败，4 项未启动；这两组旧包 6 项正常结束，3 项用工具，无格式失败。保留失败记录，另用新目录补足配对。

第 3 组中，旧包 `T-ea9c6f74d971` 的 `items` 回执、结算及 `sum` 实际开工事件依次为 53、60、64，候选 `T-297cb8f80939` 为 37、44、48。两项 `sum` 均给出正确金额，分别在事件 78、66 结算。候选 `audit` 于 70 受理、77 结算失败，79 记录 `release` 受阻。8 组回执至结算中位数为 218 / 208.5 ms，结算至后继开工为 7.5 / 8 ms（旧 / 新）。这项验收只测分工，纠正由受控 SDK 覆盖。锁定版通过类型检查、构建和 67 个文件的 678 项 Vitest。

### 2026-12-11 · 移除内置 Git

- **兼容下限。** Fedora 42 Linux x64、Node 24.2.0、pnpm 10.29.2。在独立临时目录从 Git 官方仓库的 `v2.43.0` tag 构建原生 Git，仅将其 bin 目录置于测试进程 PATH 首位；未加入 PiDone 构建或发行。执行 `pnpm exec vitest run tests/git-execution.test.ts tests/git-agent.test.ts tests/engineering.test.ts`，76 项通过；`pnpm exec vitest run tests/git-cli.test.ts`，7 项通过。该测试安装未启用 libcurl、expat 等可选传输组件，证据限于本地仓库、工作区、交付事务、SDK 文件传输加载及 CLI 启动行为，不宣称覆盖所有 Git 扩展或远程服务。
- **本机系统 Git 2.52.0。** `pnpm install --frozen-lockfile --offline`、`pnpm typecheck`、`pnpm build`、`pnpm test --maxWorkers=4`（66 文件、644 项）通过；最终执行器、SDK 与 CLI 专项复测 13 项通过。原生交付与仓库保护通过既有工程回归验证；SDK 测试为受控调用，不是角色方法的真实模型验收。
- **Linux 成品。** `pnpm package` 通过，最终 `pidone-0.1.0-linux-x64.tar.gz` 为 52,149,352 字节。归档解压到含空格及中文的独立路径，按 [原生应用发行检查](#原生应用发行检查) 执行 `node scripts/verify-package.mjs "<解压目录>/pidone" --in-place`：包根只含 README、dist、node_modules 和 package.json；缺 Git 的 CLI 启动被拒绝，系统 Git/真实 HTTP/受控 SDK 和内置 OpenSpec 入口优先、缺失、恢复检查通过。原生 Windows x64 CI 已保留相应入口，本次未实际运行 Windows 原生验收。

- **W1 修复复测。** 在 SDK 与成品验收的宿主 PATH 中放置可被普通 shell 找到的其他 Node，修复前 Agent 的 OpenSpec 版本检查失败；修复后 Agent 与 Server 均返回内置 OpenSpec 2.0.0，Git 版本与 helper 路径保持宿主选择。Linux 原生成品中分别移走 launcher 与已声明的 JS 入口，缺失时报告明确诊断，恢复后同一会话继续成功。`pnpm typecheck`、Git/CLI/SDK 专项（13 项）、`pnpm test --maxWorkers=4`（66 文件、644 项）、`pnpm package` 和解包后的 `verify-package.mjs` 均通过。修复后 Linux 归档为 52,149,389 字节；未在 Windows 原生环境运行 PowerShell 回归。

### 2026-12-09 · TaskLead 为 Worker 首轮指定 Skill

在独立项目和数据目录预置一项收据分工，单独为 Worker 安装并勾选 `receipt-format`。真实 TaskLead 从 `read_scope` 选择 ID 并调用 `delegate_worker`。两个 Worker 的首条分工消息均包含所选 ID 与完整主说明，均按其中的校验头和金额格式返回 `RECEIPT-ZQ-9427 21`。

| 模型 | Task | 接收的 Worker |
| --- | --- | --- |
| gpt-6.2-sol | T-30ea832f8492 | W-02b18618f28e |
| deepseek-v4.1-flash | T-f791fc6579e3 | W-0fdd8400a22d |

两次任务的 Skill 记录均归属表中 Worker。除首轮的 `delegation` 外，两个 Worker 后续均主动读取了同一主说明，另有 `read` 记录。DeepSeek 首次连接超时，表中结果来自启用本机服务所用代理设置后的独立任务。受控 SDK 用例在 [chat.test.ts](../tests/chat.test.ts) 检查首个模型请求与并行委派的材料归属。

### 2026-12-07 Main Chat 连续补充

`fix-main-chat-follow-up-order` 工作树在 Node 24.2.0、pnpm 10.29.2 下通过 `pnpm typecheck`、`pnpm build` 和 `pnpm test --maxWorkers=3`（50 个文件，447 项通过）。受控 SDK 提供方在 A 的响应期间接收带不同材料的两条同文补充，紧接的模型请求按接受顺序包含两条输入；迟到的补充出现在后续请求。另覆盖停止初始化、半段输出、SQLite 重启及旧记录的确定或歧义匹配。

构建后运行 `PIDONE_E2E_PORT=44688 pnpm exec playwright test tests/browser/reply-activity.spec.ts tests/browser/z-chat.spec.ts`，Chromium 的 89 项用例通过。连续补充用例在独立、并排 Chat 观察真实 SDK 流式事件，核对气泡原位更新、最终顺序、刷新和切换会话。

隔离真实 Main 会话 `S-e55c0b109b66` 中，A 要求调整 Worker 卡片，工具执行期间发送 B“加头像”和 C“保留 Run Details 入口”。SDK 记录依次显示工具结果、B、C、综合答复。答复同时提出在名称左侧加头像和保留 Run Details，消息 `msg-cc576dc53b2d` 的归属指向 C。另在 4313 原会话的隔离副本上验证升级，原成员卡动画回复恢复到对应补充之后、Run Details 追问之前。

同日核验修复分别用受控输入扩展阻塞 B，使 A 在 B 就绪前结束或停止。自然结束时，转换后的 B 恰好进入一次新请求；停止时，下一条普通输入 D 与暂缓的 B、C 按原序进入请求。另验证停止后到达的后台事实独立处理，以及旧库和已迁移库中可核对的附件输入恢复位置，归属冲突的记录保持原序。

隔离真实会话 `S-c9160d7fb976` 在工具运行期间接收 B、C，随后停止，再主动发送 D。SDK 历史中最后三条用户输入依次为 B、C、D。答复“在 Worker 卡片上新增头像，并保留现有的 Run Details 入口。”的消息 ID 为 `msg-aff036c4f10b`，其关联输入为 D（`msg-e1e758f64516`）。

修复后重新执行上述类型检查、构建和测试命令，50 个 Vitest 文件共 452 项通过，两个 Chat 浏览器测试文件共 89 项通过。`openspec validate fix-main-chat-follow-up-order --strict` 通过。

随后用合成凭据复测 Chat 脱敏。在凭据跨越两个增量时，SSE 实时事件和重连快照只包含已可公开的文本，浏览器在生成中刷新和完成后读取历史均看到 `[REDACTED]`。受控 SDK 用例还覆盖 Main、TaskLead、停止时的半段正文以及普通文本以凭据前缀结尾的情况。此次 `pnpm typecheck`、`pnpm build` 和 `pnpm test --maxWorkers=3` 通过（453 项）。构建后执行 `PIDONE_E2E_PORT=44736 pnpm exec playwright test tests/browser/reply-activity.spec.ts tests/browser/z-chat.spec.ts`，90 项通过。

执行结果的后续核验使用本地受控模型。相同的合成凭据在 Chat 历史、实时完成事件以及新写入的 SQLite 执行记录和事件中均显示为 `[REDACTED]`。冷启动测试先读取已有模型库中的凭据，实际 SSE 连接依次收到脱敏后的旧事件与新事件。另验证旧库读取保留事件序号、时间和磁盘原记录。此次 `pnpm typecheck`、`pnpm build`、`pnpm test --maxWorkers=3`（456 项）与 `PIDONE_E2E_PORT=44756 pnpm exec playwright test tests/browser/reply-activity.spec.ts`（5 项）通过。

内置 Git 在提交 `4b2e000` 完成运行中 helper 完整性和 Linux 私有 CA 优先级的双平台成品复测，结果见 [两项核验修复复测](git-acceptance.md#2026-11-27-两项核验修复复测)。

2026-11-27 的内置 Git 发行包在 Ubuntu 22.04 与 Windows Server 2022 两个原生 x64 runner 通过验收，证据、平台条件及体积见 [双平台发行包实测](git-acceptance.md#2026-11-27-双平台发行包实测)。

以下为迁移保留的原验收记录，本次文档整理没有重跑这些验收。日期、版本和范围按原记录保留，未注明的字段不作推断。`.pidone/...` 为原机器上未纳入版本控制的本机证据路径，不保证其他检出环境存在，也不作为读者可直接访问的链接。

### 大日志详情性能

原记录未注明执行日期和提交版本，以“变更前 / 变更后”区分两组结果；测试方法与测量边界见 [大日志详情打开基准](#大日志详情打开基准)。

本变更前后的实测（WSL2、Node.js 24、Playwright 1.65.0 的 Chromium、生产构建、同一 fixture）：

| 条件 | 正常 CPU 五次样本 (ms) | 中位数 | 4 倍降速五次样本 (ms) | 中位数 | 首开挂载行 / 详情节点 |
| --- | --- | --- | --- | --- | --- |
| 变更前 | 619.9 / 514.1 / 539.1 / 446.6 / 444.3 | 514.1 | 621.3 / 634.9 / 729.9 / 632.8 / 670.1 | 634.9 | 500 / 8,598 |
| 变更后 | 52.7 / 111.8 / 78.3 / 95.4 / 77.7 | 78.3 | 214.0 / 202.3 / 211.8 / 209.1 / 201.8 | 209.1 | 13 / 281 |

变更后另重复两次运行，正常 CPU 中位数分别为 78.4ms 与 78.0ms，4 倍降速中位数 205.5ms 与 197.3ms；4 倍降速的个别样本会低至 70–90ms，报告采用同次运行的中位数。首开只挂载 13 条日志、281 个详情节点，折叠记录不包含 `.log-full-output` 等完整正文节点；原先对 500 条日志整表执行同步 `scrollHeight` 测高与滚动的路径已移除，因此未再单独录制 profile。`pnpm typecheck`、`pnpm test`、`pnpm build` 与本场景均通过。

### 首页单行日志与详情身份

原记录未单列执行日期和整合版本，以下保留原证据路径中的时间标识与当时的结论：

本次新增首页单行日志与详情身份/折叠验收已通过：Task `T-5c4f846924e3` 的 `Live Card Coder`（`deepseek-v4.1-flash`，采用 `Thinking: off`）真实运行 bash 命令，首页卡片与 TaskDetails 在同一条命令结束前分别显示 `PIDONE_CARD_LOG first` 和 `PIDONE_CARD_LOG second`，卡片与详情中的头像、名称、时间均与真实事件一致；无新输出时保持静止，命令结束后详情展示完整输出。记录与截图位于 `.pidone/card-log-live/acceptance/2026-11-10T04-25-19-630Z/evidence.json`；受控 Playwright 测试仍用于布局与交互边界，不替代本项真实 Agent 证据。

### 首条真实交付

原记录未单列执行日期，以下保留原 Task、整合版本和证据路径：

`build-task-delivery-mvp` 的真实 Agent 验收已通过：从正式 Web UI 确认目标，TaskLead 委派独立 Worker，自动完成代码、测试、OpenSpec 归档、本地整合与成果启动。确认之后未人工代写应用或驱动内部阶段；Playwright 从 Main 的交付链接打开实际应用，完成新增、勾选完成和删除。

- Task：`T-b215c486340d`
- 整合版本：`fd56aff4b7b796e6f55515a423e24853aa1f1e99`
- 结果与截图：`.pidone/acceptance/2026-11-09T17-10-20-557Z/evidence.json`
- 模型：用户提供接口的 `deepseek-v4.1-flash`，通过原生 Pi SDK Session 运行。

Vitest 和工作台 Playwright 另有受控 SDK 边界测试，用于验证路由、暂停、目标更新和交付门槛；这些测试不替代上述真实 Agent 验收。记录保存在本机忽略目录中，重跑真实验收需准备新的空验证实例。

### 模型与统一设置

见 [模型设置验收记录](model-settings-validation.md)，对应 2026-11-11（Asia/Shanghai）的 `add-global-model-settings` 变更与追加验收。该文档中的测试数量、界面方案代号和当时的提醒默认值均属于历史记录；当前操作以 [使用指南](usage.md) 为准。

### 2026-11-25 · Main 会话可视预览

- **真实模型。** 隔离 Git 项目、Pi 目录和数据目录，以只读方式取得本机已配置的 Main 连接，在内存中使用 `gpt-6.2-sol`。自然语言分别请求“需求登记、人工审核、上线”的单图和两种任务详情布局。正式 Chat 显示可解码的单图，无需回答；在第二种布局点击任务及「查看日志」，打开的独立窗口同样显示「测试已通过」。悬浮菜单首次展开，可按 Esc 收起。
- **真实反馈。** 选择「右侧抽屉」并要求默认打开日志。一次用户回答后，原消息 `msg-4b1f6a38b092` 更新至修订 2。再次点击任务直接可见日志，原型卡仍为一张，Task 数为 0。本机验收证据在 `.pidone/main-visual-acceptance/run-QKgM8D/` 的 `evidence.json`、`diagram.png`、`detached.png`、`menu-expanded.png` 和 `revised.png`。此前尝试的 ccProfile 上游返回订阅权限错误，该轮未计入成功证据。
- **受控检查。** Store、Chat 和 Harness 用例覆盖归属、原位更新、持久化、过期与重复回答、默认角色方法。Playwright 通过正式入口验证 HTML 试用与状态交接、被动图片、宿主隔离、桌面与窄屏全视口、悬浮菜单键盘操作和返回 Chat 后保留草稿。受控输出仅用于验证接线与浏览器行为。
- **回归命令。** `pnpm typecheck` 和 `pnpm build` 通过；`OPENSPEC_TELEMETRY=0 DO_NOT_TRACK=1 pnpm test --maxWorkers=2` 通过 31 个文件的 268 项测试。以 `PIDONE_E2E_PORT=4436` 运行完整 `tests/browser/z-chat.spec.ts`，66 项通过。另用 `PIDONE_TEST_HARNESS_ROOT="$PWD/dist/harness"` 验证构建包，4 项通过。
- **归档前修复复验。** 合成凭据用例验证拒绝首次发布与修订，旧预览和待答问题可继续使用。Chat 用例覆盖改标题、改默认方案后仍可作答，以及改方案正文后拒绝旧答案。再次运行类型检查、构建、全量 Vitest、完整 Chat 浏览器用例和构建包 Harness 检查。Vitest 269 项、Chat 66 项、构建包 Harness 4 项通过。
- **真实 TODO 复验。** 用构建后的默认 Main Harness 和本机已配置的 `gpt-6.2-sol` 在隔离项目中发送一条 TODO 原型需求。两种方案的新增按钮和回车均生效，新窗口中的回车也通过，Task 数为 0。证据位于 `.pidone/main-visual-acceptance/todo-fix-3953YR/`。

### 2026-11-29 · Main 原型目录交给新 Worker

隔离验证项目通过 `scripts/serve-cc.ts` 启动，角色使用本机已配置的模型。Main（gpt-6.2-sol）在会话 S-65d5472cd526 发布卡片 msg-dfbd3e99c9a9，包含默认 avatar 和另选 log。提交 log 后，一次确认提案 P-6d65b0601e19。Task T-6d65b0601e19 只挂载了 `tasks/T-6d65b0601e19/attachments/log-v1/`，index.html 的 Task 行指向该任务，avatar-v1 留在原会话。

该 Task 的公开工具记录显示 Worker W-57df0e510605（gpt-6.1-terra）读取了所挂载的 app.js。其结果指出函数 `replaceLatestLog` 并引用“已读取输入”，与磁盘原件相符。此记录验证真实角色从选择到读文件的行为，浏览器交互和文件隔离另由受控 Playwright 验证。Worker 在验证项目里尝试启动系统 Chromium 时收到 SIGTRAP，本条证据不用于证明该示例页面完成交付。

同次工作区的受控检查使用 Node 24.2.0、pnpm 10.29.2，并将 `TMPDIR` 指向独立的本机目录。`pnpm typecheck`、`pnpm build` 和 `pnpm test` 通过，37 个 Vitest 文件共 383 项。构建后运行 `PIDONE_E2E_PORT=4483 pnpm exec playwright test tests/browser/z-chat.spec.ts`，80 项通过，其中包括缺失附件、离线解压操作及普通任务无原型请求。

本变更收窄为按目标卡附件开工后，在仓库外副本、只读挂载实际仓库的独立网络沙箱中复核。类型检查、构建、7 个相关 Vitest 文件的 146 项用例、5 项原型专项 Playwright 用例及变更严格校验通过。混合会话样例包含旧单文件原型、目录原型和曾带原型的目标卡；打开无关 Task 时，屏幕外卡片的资源请求为 0，滚动到目录原型后可正常交互。受控 SDK 用例分别检查原型和普通文件的公开读取事件；此轮复核未调用真实模型。

交接失败回归覆盖混合附件在工作区准备期间被移走、TaskLead 因实际读取失败而中断规划、附件完好时保留规划错误、最终挂载失效、恢复后同卡重试，以及期间修改计划或提出后续目标的情况。可用 `pnpm exec vitest run tests/prototype.test.ts -t "mixed card|appropriate goal card|when planning stops before verification"` 单独复验。此组使用隔离目录与受控 SDK。

### 2026-12-06 · 创建 Task 前的两次评审

- **受控检查。** `pnpm typecheck`、`pnpm build` 和 `pnpm test --maxWorkers=3` 通过，49 个 Vitest 文件共 444 项。`pnpm exec vitest run tests/i18n.test.ts` 通过。定向 Playwright 核对目录切换、草稿保留、历史提案、配置错误和 Task 清单交接。
- **浏览器复验。** `PIDONE_E2E_PORT=4461 PIDONE_E2E_HTTPS_PORT=4462 pnpm exec playwright test tests/browser/z-chat.spec.ts --grep 'reviews scope and the actual change artifacts|chosen prototype' --workers=1` 在 Chromium 和 Firefox 各通过两项，包括窄屏评审、试用原型、Esc 返回提案卡及附件交接。
- **真实模型。** 在独立验证项目用已保存的 `gpt-6.2-sol` 连接运行 `PIDONE_TEST_MODEL_ID=<保存连接ID> pnpm exec tsx scripts/verify-harness.ts`。Main 在范围批准后写入实际 OpenSpec 工件，用户从提案确认创建，TaskLead 首次收到的四条 TODO 与所审清单逐项一致，随后 Worker 实际开工。同一 Task 通过目标修订、整合及运行验证。已在同一验收目录复核完成卡、运行成果与会话恢复，证据见本机 `.pidone/harness-acceptance/2026-12-06T01-23-58-381Z/evidence.json`。初次使用默认 ccProfile 的尝试收到上游 403，另存于 `.pidone/harness-acceptance/2026-12-06T01-22-43-539Z/evidence.json`。
- **复核修复。** `pnpm exec vitest run tests/prototype.test.ts tests/harness-runtime.test.ts tests/engineering.test.ts tests/i18n.test.ts --maxWorkers=3` 通过 116 项，覆盖原型内容改动后提案读取得到明确版本冲突、交接后历史版本仍按原摘要判定，以及注入部分写入失败后用同一提案重试。重新构建后用上面的 HTTPS 两浏览器命令复验，共通过 4 项，包括提案内的原型版本冲突提示。

### 2026-12-07 · 同一 Task 的 Worker 并发

`enable-concurrent-worker-dispatch` 使用 Mock Worker 和独立临时项目，从 TaskLead 的一次 `delegate_worker` 调用提交整组分工。相对首个 Worker 开工，实测 A 的执行区间为 0–28 ms，B 为 2–256 ms，E 为 3–256 ms，依赖 A 的 C 为 231–256 ms。峰值为 3，四项各执行一次。时间包含本次环境的初始化与收尾影响，仅用于核对重叠和先后关系。

运行 `pnpm exec vitest run tests/worker-dispatch.test.ts tests/harness.test.ts` 可复核滚动补位、依赖、路径互斥、失败阻塞、去重和中止，以及真实 SDK 中各 Worker 独立的消息历史。共享材料用例由受控 TaskLead 读取 PDD、SDD、原型和 OpenSpec 后提交预设分工，验证输入与调度接线。默认角色在上游模型上的自主拆分质量需要真实模型证据。

核验修复使用真实 Pi SDK 配合本地 Mock 响应，覆盖会话正常结束但分工失败、受阻或缺少有效结果时的下游阻塞，并核对合法完成结果仍可解锁。受控 Runtime 回归覆盖声明目录中嵌套的符号链接和硬链接、普通目录的执行重叠，以及暂停后 TaskLead 从持久事件读回当前目标版本的分工状态。
