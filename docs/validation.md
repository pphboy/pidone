# 验证指南

[返回 README](../README.zh-CN.md) · [使用指南](usage.md) · [Harness 维护指南](harness.md)

按改动选择已有检查。以下命令是运行方法，文末的历史结果仅适用于原记录对应版本；新的检查以本次实际输出为准。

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
node scripts/verify-package.mjs "release/pphboy-pidone-0.5.1.tgz" --npm
```

验收使用空 npm 缓存、临时用户数据目录和独立 Git 项目。核对安装后的许可证、依赖及 CLI 入口，并记录 Node.js 平台、架构、包摘要、网页、项目持久化及受控 SDK 的宿主 Git 和 OpenSpec 结果。[应用打包工作流](../.github/workflows/native-package.yml) 将单次构建的 `pidone-npm` Artifact 交给四种原生环境。公开发布使用四个验收任务均通过且 SHA-256 一致的归档。

用 `pnpm exec vitest run tests/npm-cli.test.ts` 检查 npm 入口的支持矩阵、CLI 参数传递和未支持组合的退出诊断。

## 浏览器检查

```sh
pnpm exec playwright install chromium
pnpm build
pnpm test:e2e
```

`pnpm test:e2e` 通过[隔离入口](../scripts/isolated-playwright.ts) 为 [Playwright](../playwright.config.ts) 和[受控服务](../tests/e2e-server.ts) 分配同一 HTTP 端口。追加 `--https` 时另选 TLS 端口。显式设置 `PIDONE_E2E_PORT` 和 `PIDONE_E2E_HTTPS_PORT` 优先，占用时报告失败。隔离入口等本次服务绑定完成后再核验 HTTP 和可选 HTTPS 的运行 ID。其他服务即使对所有路径都返回 200，也不会被误用。自动端口遇到绑定竞争时最多尝试三次。每次运行使用独立 `test-results/<运行 ID>/<尝试号>/`，不复用其他服务。直接运行 `pnpm exec playwright test` 仍默认使用 4410。服务直接托管 `dist/web/`，`test:e2e` 自身不执行构建，改前端后需要先运行 `pnpm build`。截图与跟踪文件由 Playwright 写入相应用例输出目录。

受控 SDK、HTTP 和浏览器夹具用于验证路由、暂停、目标更新、布局、交互及交付门槛，不作为真实模型自主交付的证据。

### 设置范围检查

构建前端后运行 `pnpm test:e2e tests/browser/settings-scope-journey.spec.ts`。综合用例从同一个隔离服务的空项目列表开始，检查首页和项目的全局设置重读，再用两个独立 Git 项目核对项目设置的数据边界。用例使用假 Key、独立 Pi 配置和服务数据，任务及用量为受控数据，不连接上游模型或改写日常配置；双语桌面及 360px 截图写入命令打印的 Playwright 输出目录。若 Node 24.2.0 下内联加载服务模块报告 `Unexpected module status 3`，使用较新的 Node 24（本次验证用 24.20.0）重试。`settings-layout`、`global-model-settings`、`model-settings`、`model-usage`、`agent-resources`、`logs-settings` 和 `task-export` 另有键盘和焦点、失败反馈、状态保留及下载的定向回归。涉及重置共享服务夹具的用例应在一次运行内使用 `--workers=1`；可并行启动多个隔离的 `pnpm test:e2e` 命令。

2026-12-13 设置范围拆分验收：`pnpm typecheck`、`pnpm build` 通过；Node 24.2.0 下 `pnpm test --maxWorkers=4` 通过 69 文件、729 项。Node 24.20.0 下串行 Chromium 综合路径通过，生成首页和项目的中英文 1280px / 360px 共 8 张截图；核对了项目 A 保存后项目 B 与首页重读、两种下载的 UTC 文件名、ZIP 的项目边界及凭据脱敏。`chat-new-main`、`workbench`、`z-chat`、`task-elapsed-layout`、`board-language`、`project-navigation`、`multi-project` 共 160 项相邻回归通过。严格校验 `task-bcdac6dc62b8` 通过；正式归档后，严格校验结果与基线一致：12 份中 9 份通过、3 份有既有长需求警告，无新增警告。

首次整合后 Chromium 回归通过 289/290 项。从提案错误进入设置的用例改为等待关闭按钮实际获得焦点再按 Escape，并断言弹窗关闭及焦点回到「配置模型」；模型与语言用例定向复测通过 15/15 项，包含首页、项目以鼠标与键盘打开原生下拉时的 Escape 顺序。在另一次重复运行中，有一轮已通过 Escape 和回焦断言，但最终任务创建未在 15 秒内完成。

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

### 任务演进非空视觉取证

先 `pnpm build`，再运行 `PIDONE_EVOLUTION_PREVIEW=1 PORT=4497 pnpm exec tsx tests/e2e-server.ts`。这会在独立临时 Git 仓库启动时创建真实分支及汇回、两个有轨执行任务、无轨执行和静态任务；不是用户数据。服务仅允许本机 Host/Origin，且测试服务只绑定 loopback；它包含强权限测试接口，不得作为生产服务或向不可信用户开放。打开 `http://127.0.0.1:4497/projects/P-000000000001`，看板点击「任务演进」。启动日志或 `GET /__test/evolution/preview` 返回本次随机 ID；打开演进后，在本机执行 `curl -X POST -H 'Content-Type: application/json' -d '{"text":"受控公开进展"}' http://127.0.0.1:4497/__test/evolution/<active ID>/output`，对应卡显示新日志并轻跳。事件经测试夹具的 Store → 现有 SSE，不是 SDK 或真实模型输出；关闭再打开不会补播。完成后停止服务。

`scripts/evolution-evidence.mjs` 在该服务上生成 1280×800 和 360×800 原型 log 版／实装截图、实际浏览器 WebM 录屏及标注实际采集区间的截图；需要本机 `/tmp/pidone-tree-worker.prototype.html`。默认保存到 `/tmp/pidone-evolution-evidence/`，支持 `EVIDENCE_URL`、`EVIDENCE_DIR` 和 `EVIDENCE_LABEL`。桌面 overview 缩小两次以容纳两条执行轨、汇回与无轨任务；小比例文字较小，另看初始视野、输出截图及录屏。截图间隔包含请求、轮询与截图开销，`frame-timing.json` 的时间不是动画开始时间；不能仅凭这些帧断言单次跳动，须查看录屏并结合浏览器测试。受控输出不代表真实 Agent 工作。

### 任务演进性能基准

使用同一机器、Node 24、Git 和已安装 Chromium，对比前后版本；先运行 `pnpm build`，然后分别运行：

```sh
pnpm exec tsx scripts/benchmark-evolution.ts 30 5 --browser
pnpm exec tsx scripts/benchmark-evolution.ts 2 5 --browser
```

脚本在临时目录建立独立真实 Git 仓库、工作树和内存任务库，退出时删除。30 任务场景有 16 个并行汇入任务、14 个空任务、一个项目提交，共返回 48 个节点；2 任务场景均有两个贡献提交，共 7 个节点。它不复用用户项目或缓存轨道。JSON 中 `samples` 是直接调用投影的总时间、Git 命令累计时间及命令分布；浏览器每次使用全新页面，`browserSamples` 从实际点击至全部任务卡片及当前真实 HEAD 的轨道路径插入并经过两帧。`refreshSamples` 先创建新的真实项目提交，再从页面调用仅在基准服务注册的通知接口，经 Store 发布 delivery 事件和真实 SSE 触发刷新，计时至新 HEAD 的路径出现在 DOM 并经过两帧；包括通知请求，不包含提交的创建时间。每次刷新多一个提交，后续首次打开也读取增加后的历史；前后比较需使用相同重复次数。默认端口 4499 可通过 `PIDONE_BENCH_PORT` 改变。时间受本机负载和缓存影响，比较时保留全部样本及中位数。

2026-11-27 同机前后对照（Node 24.2.0、桌面 Chromium、各 5 次中位数）：优化前在基线提交 `9c78231` 的隔离 worktree 中使用同一基准脚本和同一构建的前端，优化后使用当前服务端实现。

| 场景 | Git 调用 前→后 | 服务端 ms 前→后 | 首次打开 ms 前→后 | SSE 刷新 ms 前→后 |
| --- | ---: | ---: | ---: | ---: |
| 30 任务 | 191→114 | 404.55→239.93 | 429.2→275.1 | 336.7→262.3 |
| 2 任务 | 23→16 | 50.48→33.93 | 74.1→74.6 | 80.7→63.6 |

30 任务 Git 分布从 rev-parse 62、show 18、merge-base 47、log 64 降为 62、18、17、17；首次请求中位数 396.5→253.8 ms，刷新请求 304.3→218.5 ms。2 任务首次打开差异 0.5 ms，不宜视为显著变化。基准仅覆盖受控数据和本机环境，不等于真实项目端到端体验。原始任务说明的 189 次、347–352 ms 来自未提供拓扑的另一隔离数据集，不能直接与此 fixture 比较。

Chat 回复动态的定向检查使用 `pnpm exec playwright test tests/browser/reply-activity.spec.ts`。它在正式工作台中通过受控 SDK 事件检查 Main 与 TaskLead 的动态、正文、终态及会话隔离，并在 Playwright 输出目录保存桌面和窄屏截图；不是上游模型行为验收。测试服务的 `/__test/activity/enable` 与事件控制接口仅供该夹具使用，正常应用不注册。

## 项目资源检查

```sh
pnpm verify:agent-resources
```

受控资源验收在独立临时项目和隔离数据目录中导入包含 references 与二进制文件的 Skill，为 Worker 选择、读取真实 SDK 系统提示与原生文件工具，检查运行中使用保护、删除后角色引用清理和重启后的空库，并确认另一项目及来源目录未被修改。证据写入 `.pidone/agent-resources-acceptance/`，明确区分受控 SDK 验证与真实上游模型行为。正式界面流程由 [tests/browser/agent-resources.spec.ts](../tests/browser/agent-resources.spec.ts) 覆盖，截图证据保存在 `.pidone/agent-resources-ui-acceptance/`。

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

## 真实模型验收

### 本机接入与隔离

需要已有可用上游接入、符合版本要求的系统 Git 和应用依赖。涉及 UI 的验收还需 Chromium 和最新前端构建。[cc-profile.ts](../scripts/cc-profile.ts) 从本机 `~/.bashrc` 的 `cc_opdsf` 函数读取字面量地址、模型及认证配置，只将凭据传给进程内 SDK Provider，不执行 shell 函数，不把 Key 写入配置或报告。该本机接入不是通用安装前置条件。

`serve-cc.ts` 是已有本机接入的可选验证启动器。日常启动使用 README 中的 `pnpm start`，模型按已保存的全局配置或尚未启用时的受支持 Pi 配置解析。

原示例接入的是已确认支持 Thinking 和图片输入的模型，启动器声明 `reasoning: true` 和 `input: ["text", "image"]`，Main 的 low / medium / high 等有效档位可直接选择，Main / Task Chat 可向该模型发送图片。图片继续遵循[使用指南的格式和大小限制](usage.md#chat-输入与参考材料)。能力声明修改后，需正常关闭并重新运行 `pnpm exec tsx scripts/serve-cc.ts` 才会生效，原有会话和附件保留；日常启动按实际选择模型的能力处理，纯文本模型继续拒绝图片。

`serve-cc.ts` 的 `PIDONE_TEST_PROJECT`、`PIDONE_TEST_DATA` 和 `PIDONE_TEST_PORT` 分别选择验证仓库、任务数据目录和端口。`live.ts` 与 `live-logs.ts` 用 `PIDONE_LIVE_URL` 选择已有实例；两者默认地址分别为 4310 和 4320 端口。空项目检查和独立数据目录不能相互替代。

`serve-cc.ts` 沿用正常用户级模型库路径，独立 `PIDONE_TEST_DATA` 不会隔离全局模型设置；已保存的全局默认模型仍优先于其 ccProfile 回退。需要验证全局模型设置时，使用下文自行覆盖模型库位置的专用验收脚本，不把此启动器当作隔离全局设置的方式。

### 会话命名

受控服务端检查运行 `pnpm exec vitest run tests/session-name-generation.test.ts tests/session-names-api.test.ts`。先构建，再运行 `pnpm test:e2e tests/browser/chat-session-rename.spec.ts tests/browser/chat-session-copy.spec.ts --workers=1`，核对行内编辑、复制 ID、双语和窄栏。浏览器中的迟到标题由夹具经真实 SSE 推送，不代表真实上游请求。

真实模型检查运行 `pnpm exec tsx scripts/verify-session-naming.ts`。脚本只读复用 `~/.pidone` 模型库中 Main 的有效连接（可用 `PIDONE_TEST_MODEL_ID` 指定连接 ID），用独立 Git 仓库、运行数据、模型库和回环端口发送带多个 Skill 前缀的中文首轮。此检查会消耗模型 Token。脱敏结果保存在 `.pidone/session-naming-acceptance/<本次目录>/evidence.json`；核对自动标题与 HTTP 重读一致，并人工确认标题概括主题而非照抄前缀。

### Main 可视预览

从 Main Chat 发送单张流程图需求，再在另一会话请求两个有可点日志页的任务详情原型。在 Chat 试用第二个方案，打开新窗口核对页签，关闭后向关联单选卡提交第一个方案和修改意见。核对原消息 ID、内容标记、回答数和 Task 数。浏览器受控夹具可用下列命令复验，先执行 `pnpm build`。

```sh
pnpm exec playwright test tests/browser/z-chat.spec.ts --grep 'Main previews hand off|a single picture'
```

### Main 原型作为可选 Task 材料

运行 `pnpm exec vitest run tests/prototype.test.ts tests/chat.test.ts tests/store.test.ts tests/agents.test.ts tests/harness.test.ts tests/i18n.test.ts`，覆盖普通目标从确认到完成、非默认方案交接、版本更新和失败恢复。前端构建后运行 `pnpm exec playwright test tests/browser/z-chat.spec.ts --grep 'expanded history leaves offscreen|chosen prototype|ordinary task details|Main previews hand off|a single picture'`，核对双入口、只读源码、手动刷新、离线解压交互以及无原型时的页面请求。

真实模型使用上面的独立项目和数据目录。给 Main 两个带不同可见交互的原型，要求默认展示 A，选择 B 并确认按 B 实施。对照目标卡、Task 附件目录及新 Worker 的公开读取记录，核对一个只有 B 的源码中才有的函数和文案。真实接入验证与受控接线分别记录。

### 首次完整交付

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

```sh
pnpm exec tsx scripts/verify-model-settings.ts
```

它复用既有 `cc_opdsf` 接入，在独立项目和隔离的全局模型库中，通过正式 UI 测试保存/Test、三角色连接选择、图片、Thinking 和空闲切换；脱敏报告与截图保存在 `.pidone/model-settings-acceptance/`，不改写日常模型库。报告区分实际可用的上游服务与本地 HTTP 协议覆盖。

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

SQLite 夹具以 1,000 次尝试和 200,000 个片段验证合并快照，监视诊断写入 5,000 次，新增 Task 事件 0 条。一次运行（Node 24.2.0，本机临时文件，WAL checkpoint 后）数据库大小 454,656 字节，增加 294,912 字节。监视查询 3.16 ms，完整 ZIP 导出 9.77 ms，ZIP 为 699,542 字节。导出计时包含读取和 ZIP 生成，不含下载；查询与导出中的诊断条目按执行和尝试 ID 一致。运行同一测试会输出本机测量值。

真实模型对照按配对固定项目基线、已确认目标、原始材料、连接、档位和角色包；两组都采集，交替先跑仅采集或启用干预的变体。每次使用独立项目及数据目录。失败独占时间取已结束的失败尝试区间，扣除同一 Task 中其他模型尝试和工程工具的重叠区间。与 Task 自身累计执行时长分别报告。通过尝试和重试 ID 核对恢复结果，通过目标版本、提交、正式检查和交付事件核对交付。十分钟级失败独占时间下降 90% 是对照目标；如果配对未观察到可比故障，效果记为未证实。

真实 OpenCode Go 复测使用隔离实例：独立临时项目、独立数据目录和专用端口，并按 [verify-model-settings.ts](../scripts/verify-model-settings.ts) 的方式为该进程指定独立的全局模型库文件。日常 `~/.pidone/model-settings.sqlite` 只读，不写入、不重启在线服务；不在隔离验证中修改系统代理或其他连接的传输行为。复用既有接入时，凭据只在隔离进程内使用，报告、截图和命令记录不包含 Key、代理地址、认证头或会话路由值。

在基线和修正版各执行少量「测试连接」及一次使用该连接的 Agent 请求。记录 Node 版本、实际建连路径（直连或显式代理）、上游 HTTP 状态或流错误、阶段和耗时。可用 Undici 诊断事件确认 CONNECT 和模型请求实际用到的 socket；仅记录路由类别、计数与状态，不记录事件原文。受控证据与真实结果分列，不凭少量成功断言公网故障消失。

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

首次实施前核对 Main 发布 Explore 范围卡、用户显式确认、Main 编写并提交实际 OpenSpec 提案、用户创建 Task、TaskLead 读回相同 TODO 及首个 Worker 实际开工的顺序。目标变更通过同一 TaskLead 的更新控制调用验证，正式交付仍需整合后的测试与浏览器证据。

受控流程用 `pnpm exec vitest run tests/harness-runtime.test.ts tests/runtime.test.ts tests/prototype.test.ts` 核对两次确认的顺序、工件归属、历史版本、创建失败与重试及原型交接。构建后用 `pnpm exec playwright test tests/browser/z-chat.spec.ts --grep 'reviews scope and the actual change artifacts|chosen prototype|ordinary task details'` 核对评审导航、360px 窄屏、原型预览及任务清单交接。

`pnpm exec tsx scripts/verify-harness.ts` 使用现有 ccProfile 接口在独立临时项目执行真实模型协作、目标变更和恢复验收，证据保存在 `.pidone/harness-acceptance/`，结束后关闭该次验收的服务与预览。

对已真实交付、但验收收尾中断的目录，可运行 `pnpm exec tsx scripts/verify-harness.ts <验收目录>` 复核完成通知、完成卡片和恢复后的 Harness。它只接受已完成的原 Task，在临时端口检查同一交付版本，不重跑 Task、不覆盖原交付入口；报告区分临时复核入口并保留上次失败原因。验收中的澄清通过正式回答接口提交，页面标题按 `document.title` 校验。

也可设置 `PIDONE_TEST_MODEL_ID` 为已保存连接的 ID（可从所属项目 `GET /api/projects/<ProjectID>/model-settings` 查看），三个角色会在本次验收中共用该连接。脚本以只读方式读取选定连接，并在进程内使用凭据。默认沿用 ccProfile。两种方式均需 Chromium 和前端构建。新验收在 `.pidone/harness-acceptance/<本次目录>/` 创建独立项目、任务数据及隔离模型库；传入已有验收目录的用法仅复核该目录的已完成 Task。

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

`pnpm test:e2e` 覆盖首页成员自动同步及两种桌面尺寸下的运行中日志、布局和滚动。真实 Agent 日志验收使用新的独立实例，避免影响原来的任务：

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

本次多项目变更（Node 24.2.0、pnpm 10.29.2、生产构建）的实际证据：`pnpm typecheck`、`pnpm build`、`pnpm test`（52 文件/450 项）通过。Chromium 全部 256 项在最终构建的三个独立服务夹具运行（其他规格 145、workbench 26、z-chat 85），均通过；受控 HTTPS 入口的 Chromium/Firefox 原型专项共 14 项通过。真实 SDK 使用本机已保存的 Main 连接 `gpt-6.2-sol`，两个独立项目均实际读取自己的唯一标记，SDK session 存放在所属项目数据目录，无跨项目标记或 Task 创建。独立 HOME、非 Git cwd 的构建产物 CLI 启动、登记和快照检查通过。证据为 `.pidone/multi-project-acceptance/` 下的测试日志、`real-sdk.json`、浏览器截图及 `compiled-serve.log`。

本机一次性迁移记录（2026-12-11）：两个旧服务正常停服后分别备份并迁入受管项目目录，保留 79 个 Task 管理记录（78 个正常看板、1 个回收记录）、177 个会话记录、167 个 SDK session 文件、48 个已接受附件及 79 个原 Worktree 路径。实际新服务通过两个独立 Tab、SDK 历史文件读取、SQLite 记录数、附件和原型目录可读性验证；运行任务按中断状态保留，不自动恢复。第一轮复制遇到旧报告目录中的临时 IPC socket，已回退原服务，修正后演练并重新迁移；5 个非普通临时文件留在原位置，不作为持久资料迁入。旧数据和 unit 文件保留作为回退备份；实际 HTTPS 入口的项目列表、原型文档及获准沙箱子资源可读，其他 `Origin: null` 项目请求仍被拒绝。旧四个 systemd 用户单元均停止与禁用，统一 PiDone 服务及原 HTTPS 地址启用。映射与本机证明见 `.pidone/multi-project-acceptance/migration-mapping.json`、`actual-migration-verification.json`、`actual-https-verification.json` 及用户数据根中的迁移备份；这不是可供普通用户调用的迁移功能。

## 大日志详情打开基准

`tests/browser/task-detail-benchmark.spec.ts` 使用受控的 500 条公开事件、约 60 万字符输出和三个执行者，连续五次测量任务首屏与进入团队页，并以 `task-detail-benchmark.json` 附件保存全部样本。受控 fixture、同一台机器、同一 Chromium 版本和生产构建是结果可比的前提。

```sh
pnpm install
pnpm exec playwright install chromium
pnpm build   # e2e 服务直接托管 dist/web，改前端后必须重建
pnpm exec playwright test tests/browser/task-detail-benchmark.spec.ts
```

Task 详情的紧凑布局可分别用等效 CSS 视口和真实 Chromium 缩放复测。构建后运行：

```sh
pnpm exec playwright test tests/browser/task-detail-reflow.spec.ts
PIDONE_DETAIL_REAL_ZOOM=1 pnpm exec playwright test tests/browser/task-detail-reflow.spec.ts tests/browser/z-chat.spec.ts -g 'compact detail|chosen prototype'
```

第一条以 100% 缩放改变 CSS 视口，验证窄、矮及尺寸切换。第二条使用完整 Chromium 的 headless 模式和临时扩展调用 `chrome.tabs.setZoom(1.5)`，断言 1440×1000 浏览器窗口下 CSS 视口宽 960、DPR 1.5、`visualViewport.scale` 仍为 1；不使用 CSS `zoom` 或捏合缩放。

测量边界：1440×1000 视口、正常 CPU；分别从卡片激活测至任务页、从团队页签激活测至最新日志与任务头及可操作关闭入口共同可见，各经过两次 `requestAnimationFrame`。运行前先等待卡片自身的 TaskView 请求完成，因此这是暖缓存指标，不包含尚未取得数据时的网络等待；中位数只用于约定 fixture、机器与 Chromium 版本下的对照，不代表其他环境。

本次生产构建本机五轮（毫秒，任务 / 团队）：65.5 / 80.9、63.2 / 81.5、65.7 / 81.3、61.4 / 81.1、63.2 / 81.4；中位数分别为 63.2 / 81.3。原记录的测量边界不同，保留在下方历史区域，不直接比较。

2026-12-10 合并正文片段后的复测使用同一 fixture、同一测量边界（1440×1000、正常 CPU、暖缓存、生产构建）。两次独立运行的五轮样本（毫秒，任务 / 团队）分别为 64.9 / 67.2、60.4 / 64.4、62.3 / 64.7、60.6 / 64.9、60.4 / 65.0（中位数 60.6 / 64.9），以及 45.3 / 80.3、61.5 / 64.0、64.8 / 81.0、64.4 / 81.1、62.0 / 81.2（中位数 62.0 / 81.0）。合并后的记录数仍为 500，团队页首开均低于约定的 100 ms；单次样本受本机负载影响，结论以同次中位数为准。

## 历史验收记录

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
