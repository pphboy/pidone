# PiDone

本机运行的 Task 开发工作台，运行时由 Main/Task 两个固定 Layer 和同一 Pi SDK 执行底座组成。当前正式规格见 `openspec/specs/`。

## 开发

使用 Node.js 24 LTS 与 pnpm 10：

```sh
pnpm install
pnpm build
pnpm start --project /absolute/path/to/your/git-project
```

浏览器访问 `http://127.0.0.1:4310`。`--port` 修改本机端口，`--data-dir` 修改数据目录。服务仅接受已配置的 loopback 地址与浏览器来源。

项目必须有可用的 Git 初始提交和本地 OpenSpec 配置。验证使用独立仓库，PiDone 不自动提交当前宿主仓库里的资料。

## 数据与配置

运行数据默认保存在启动目录下的 `.pidone/`，包括 SQLite、当前角色配置、模型会话和 Task 工作区。Task 状态/公开事件归 SQLite，需求和检查项归 OpenSpec 工件，原始模型上下文归 Pi SDK SessionManager。

模型凭据使用本机 `~/.pi/agent/` 中已有的 Pi 配置，不复制到 Web UI 或项目源码。`.pidone/config.json` 中只配置模型标识、用户信任的 package 来源与执行上限；角色配置直接覆盖。

角色配置例子（不包含凭据；省略 provider/model 时复用 Pi 默认配置）：

```json
{
  "roles": {
    "main": { "packages": [] },
    "taskLead": { "packages": [] },
    "worker": { "packages": [] },
    "reviewer": { "packages": [], "prompt": "进行只读 Review，给出证据和具体问题。" }
  },
  "limits": { "taskMinutes": 30, "modelTurns": 100, "commandSeconds": 180 }
}
```

可以为不同 Worker profile 选择不同模型/package；TaskLead 只能选择已配置的 profile。局部 package/skill 路径相对配置文件解析；安装资源在 Server 端共享，不复制到每个 Task。当前调用先结束/中止，再重新装载配置。执行上限限制一次持续运行，暂停后由 Main 与用户讨论继续。

TaskLead 每次委派 Worker 时，会按该次任务的复杂度和判断需求自动选择 ThinkingLevel，无需用户逐次配置或确认。明确、机械的局部修改通常适合 `low`，常规实现通常适合 `medium`，复杂排障或深入审查通常适合 `high`；具体选档由 TaskLead 结合上下文判断，同一 Task 和 profile 的不同分工可以使用不同档位。选档仅用于当次委派，Pi SDK 会按所选模型能力采用可用值，执行记录保存采用值，不修改角色配置。

## 验证项目与真实接口测试

```sh
pnpm exec playwright install chromium
pnpm demo:prepare
pnpm exec tsx scripts/serve-cc.ts
# 另一个终端，在确认验证实例仍是空项目后：
pnpm test:live
```

`demo:prepare` 只创建空的独立 Git/OpenSpec 环境，应用功能必须由真实 Agent 写出。`serve-cc.ts` 是本次验证的可选启动器，读取用户指定的 `~/.bashrc` 中 `cc_opdsf` 字面量配置，只将凭据传给进程内 SDK Provider，不执行 shell 函数，不把 Key 写入配置或报告。正常 `pnpm start` 使用 Pi 自己的服务端配置。

TaskLead 自主组织工作；Workers 共用 Task Scope 的公开结果，各自的完整模型上下文不互相复制。每个 Task 使用独立 Worktree，写代码委派串行化。目标变更先暂停旧执行，再更新同一 change 工件；更新失败保持暂停。Main 会话的停止只影响该回复，Task 会话中的暂停覆盖负责人、Workers 和工具。

交付会完成真实验证、本地整合、启动应用和浏览器行为检查，再回到发起 Main 会话。已完成后的反馈创建关联新 Task。服务关闭会停止受管理的成果进程，代码和报告仍保留；首版不实现完整的 Server 崩溃自动续跑，重启时中断任务如实显示为待处理。

## 实时执行展示

首页任务卡片的 Workers 会随实际成员创建和信息变化自动同步，无需先打开详情。卡片显示前三个头像及额外人数 `+N`，名称 / 模型提示与详情一致；完成或暂停的成员仍保留在团队记录中。团队头像与进度之间还有一行实时执行日志：显示实际执行者的头像与名称、当前动作或最新公开输出以及事件时间。它随真实公开事件到达即时更新，同一动作的输出增量替换当前内容，新动作向上滚入；没有新输出时保持静止，不轮播历史。卡片高度固定，点击卡片仍进入同一 Task 详情查看完整公开记录；启用减少动态效果时不播放滚入动画。

展开 Task 详情中的 Worker Team，即可在每个 Worker 的模型旁看到 `Thinking: <level>`；首页头像提示也显示同一档位，无需刷新或等待执行结束。这里显示 Pi SDK 为该次执行采用并保存的档位：`Thinking: off` 表示采用关闭推理的档位，可能是模型不支持推理；`Thinking: 未记录` 表示历史执行没有保存该信息。已完成、暂停或失败的 Worker 继续保留当次档位，不按当前配置推测历史值。成员行左侧是头像，中间以名称为主、模型与 ThinkingLevel 为次，右侧是状态和复制 Worker ID；长名称或模型会换行，团队区域独立滚动，为下方日志保留可见空间。

Task 详情中的日志列表默认展开，每条日志首行展示 `头像 → Agent Name → MSG TYPE → 时间`，下一层直接显示简短动作和最新公开输出预览。完整命令、长输出、模型和执行 ID 收在默认折叠的本条“执行详情”中；新输出不会自动展开详情，用户主动展开的条目也不会因其他日志更新而重置。工具和命令执行中有输出就自动更新，无需刷新；打开、重新展开及新内容到达时，日志自动滚到最新记录。无新增内容时可查看历史，新内容到达后仍自动跟随最新。Todos / Team 的长内容独立滚动，不把日志挤出可视区域。私有推理不进入日志。

`pnpm test:e2e` 覆盖首页成员自动同步及两种桌面尺寸下的运行中日志、布局和滚动。真实 Agent 日志验收使用新的独立实例，避免影响原来的任务：

```sh
PIDONE_TEST_PROJECT=.demo/live-logs PIDONE_TEST_DATA=.pidone/live-logs PIDONE_TEST_PORT=4320 pnpm exec tsx scripts/serve-cc.ts
# 另一个终端；验证实例必须尚未创建 Task：
pnpm test:live-logs
```

真实验收从 Web UI 确认目标，先在首页观察 Worker 自动出现，再打开详情确认 SDK 工具仍未结束时已有输出，并保存 `.pidone/log-acceptance/` 中的证据。该检查不使用固定生成模板，也不把受控事件测试当作真实 Agent 证据。

本次新增首页单行日志与详情身份/折叠验收已通过：Task `T-5c4f846924e3` 的 `Live Card Coder`（`deepseek-v4.1-flash`，采用 `Thinking: off`）真实运行 bash 命令，首页卡片与 TaskDetails 在同一条命令结束前分别显示 `PIDONE_CARD_LOG first` 和 `PIDONE_CARD_LOG second`，卡片与详情中的头像、名称、时间均与真实事件一致；无新输出时保持静止，命令结束后详情展示完整输出。记录与截图位于 `.pidone/card-log-live/acceptance/2026-11-10T04-25-19-630Z/evidence.json`；受控 Playwright 测试仍用于布局与交互边界，不替代本项真实 Agent 证据。

## 首条真实交付记录

`build-task-delivery-mvp` 的真实 Agent 验收已通过：从正式 Web UI 确认目标，TaskLead 委派独立 Worker，自动完成代码、测试、OpenSpec 归档、本地整合与成果启动。确认之后未人工代写应用或驱动内部阶段；Playwright 从 Main 的交付链接打开实际应用，完成新增、勾选完成和删除。

- Task：`T-b215c486340d`
- 整合版本：`fd56aff4b7b796e6f55515a423e24853aa1f1e99`
- 结果与截图：`.pidone/acceptance/2026-11-09T17-10-20-557Z/evidence.json`
- 模型：用户提供接口的 `deepseek-v4.1-flash`，通过原生 Pi SDK Session 运行。

Vitest 和工作台 Playwright 另有受控 SDK 边界测试，用于验证路由、暂停、目标更新和交付门槛；这些测试不替代上述真实 Agent 验收。记录保存在本机忽略目录中，重跑真实验收需准备新的空验证实例。
