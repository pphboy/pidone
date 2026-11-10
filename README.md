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

Main、TaskLead、Worker 和自定义 profile 都使用完整的 Pi SDK Agent，具备文件读取、编辑、创建和命令执行能力。角色描述分工和上下文；Task 协作工具在基础能力之上追加。所有角色正常发现 Pi 用户配置及项目中的指令、skills、extensions 和提示模板，每个角色或 Worker profile 选择独立 Harness package，默认认知和协作方法由包加载，package/skill 路径仍可作为补充。SDK 基础提示与项目指令保留。既有会话恢复后使用同一完整能力。

模型凭据使用本机 `~/.pi/agent/` 中已有的 Pi 配置，不复制到 Web UI 或项目源码。`.pidone/config.json` 中配置模型标识、Main 思考强度、package 来源与角色方法；角色配置直接覆盖。

角色配置例子（不包含凭据；省略 provider/model 时复用 Pi 默认配置）：

```json
{
  "roles": {
    "main": { "packages": [], "thinkingLevel": "low" },
    "taskLead": { "packages": [] },
    "worker": { "packages": [] },
    "reviewer": { "packages": [] }
  }
}
```

可以为不同 Worker profile 选择不同模型/package；TaskLead 可选择当前已配置的 profile。局部 package/skill 路径相对配置文件解析；安装资源在 Server 端共享，不复制到每个 Task。当前调用先结束/中止，再重新装载配置。应用不再设置模型轮数、连续执行时间或命令执行总额度；旧配置中的 limits 字段仍能读取，但不再触发自动暂停或中断。用户可主动停止当前执行或暂停后台 Task。

TaskLead 每次委派 Worker 时，会按该次任务的复杂度和判断需求自动选择 ThinkingLevel，无需用户逐次配置或确认。明确、机械的局部修改通常适合 `low`，常规实现通常适合 `medium`，复杂排障或深入审查通常适合 `high`；具体选档由 TaskLead 结合上下文判断，同一 Task 和 profile 的不同分工可以使用不同档位。选档仅用于当次委派，Pi SDK 会按所选模型能力采用可用值，执行记录保存采用值，不修改角色配置。

## Chat 输入与参考材料

`Enter` 发送，`Shift + Enter` 换行，也支持 `Ctrl/Cmd + Enter`。中文输入法确认候选词时不会发送。通过文件按钮多选、粘贴截图或拖入文件添加材料，发送前可预览和逐项移除，也可只发送附件。

首版支持 PNG、JPEG、WebP 图片和 UTF-8 文本/代码文件：每条消息最多 5 个附件，单张图片最多 5 MiB，单个文本文件最多 1 MiB，总大小最多 10 MiB。PDF、Office 和压缩包不在当前支持范围内；HTML/SVG 源文件按文本下载。图片需要目标模型支持视觉，服务端会在接受前校验。

文字和待发送文件按会话保留；未发送文件只保留在当前页面，刷新后需重新选择。已接受附件的原文件在数据目录的 `attachments/` 中保存，元数据与消息归属保存在 SQLite，刷新或正常重启后仍可回看。明确拒绝时保留输入；网络中断且状态未确认时先核对会话记录，再决定是否重发。

Main 在目标摘要中列出相关材料，确认后 TaskLead 和 Workers 可通过任务共享信息读取原文件。目标变更保留原材料，除非用户确认的摘要明确替换；失败的目标更新保留原引用。

Main 输入区的“思考强度”由所有 Main 共用，保存在 `roles.main.thinkingLevel`，刷新或正常重启后继续有效。选项来自当前模型的能力；低于或不支持保存值时显示实际有效值与原因。修改对各 Main 后续从空闲开始的新调用生效，当前回复及其已排队续接使用原档位，TaskLead 和 Worker 不受影响。界面通过 Main 设置接口读写当前值，模型凭据仍留在 Server。

Chat 收起时只显示完整圆角输入框和工具行，点击文字或输入区留白即可编辑，不会自动展开历史。通过“查看对话”（窄屏为“对话”）展开完整聊天；发送也会展开。收起和展开时均可拖动窗口，展开后还可从顶部边缘调高，或使用最大化/还原。会话列表保留切换、新建 Main 和各会话独立草稿；列表头像与当前会话身份一致，Task 使用对应 TaskLead 的真实执行头像，缺少身份记录时显示中性占位。

Main 的思考菜单显示当前有效档位，例如“思考：中”，打开后通过鼠标或键盘选择；菜单分组和可访问描述说明共享范围与生效边界。保存中暂时禁用，失败保留此前确认值；操作菜单不会展开历史或点亮文字编辑边框。Task 对话保留自己的任务操作，不显示此 Main 设置。

发送按钮旁的多行展开/收起按钮可增加编辑空间：紧凑时最多自然增长至两行，展开后至少显示四行。切换保留文字、换行和附件，并将焦点交回输入框；该按钮独立于聊天窗口整体折叠，不会发送消息。展开只保留在当前编辑视图，切换会话或刷新回到紧凑模式，各会话草稿仍按原规则保留。

## 任务演进

从顶栏“任务演进”打开树形画布，可以查看任务的分叉、开发和汇回路径。任务在项目成果线上下交错，打开时自动适应画布；滚轮围绕鼠标位置缩放，拖动画布平移，也可使用缩放按钮。画布只显示任务卡片、连续路径与简洁时间刻度，不展示额外的记录圆点、类别文案或记录数量。

点击任务卡片直接打开看板共用的任务详情，查看进度、团队和执行日志；关闭后回到演进图原来的位置与缩放。等待开始或历史暂不可用的任务也保留详情入口。任务的普通日志不会生成更新节点，成果加入项目也不会提前将未通过交付验证的任务显示为已交付。

`GET /api/evolution` 是配置项目的只读演进接口，沿用本机 Host/Origin 限制，不接受目录、版本或命令参数。它从服务端已有任务引用读取相关版本关系，不修改仓库、任务或执行事件；标题和状态仍以任务记录为准。视图开启时按需读取，并复用已有实时通道刷新任务变化；外部手工修改会在下次打开时读取，缺失历史会明确提示。

## 验证项目与真实接口测试

```sh
pnpm exec playwright install chromium
pnpm demo:prepare
pnpm exec tsx scripts/serve-cc.ts
# 另一个终端，在确认验证实例仍是空项目后：
pnpm test:live
```

`demo:prepare` 只创建空的独立 Git/OpenSpec 环境，应用功能必须由真实 Agent 写出。`serve-cc.ts` 是本次验证的可选启动器，读取用户指定的 `~/.bashrc` 中 `cc_opdsf` 字面量配置，只将凭据传给进程内 SDK Provider，不执行 shell 函数，不把 Key 写入配置或报告。正常 `pnpm start` 使用 Pi 自己的服务端配置。

该示例接入的是用户已确认支持 Thinking 和图片输入的模型，启动器声明 `reasoning: true` 和 `input: ["text", "image"]`，Main 的 low / medium / high 等有效档位可直接选择，Main / Task Chat 可向该模型发送图片。图片继续遵循上文的格式和大小限制。能力声明修改后，需正常关闭并重新运行 `pnpm exec tsx scripts/serve-cc.ts` 才会生效，原有会话和附件保留；正常 `pnpm start` 仍使用 Pi 配置中的实际模型能力，纯文本模型继续拒绝图片。

协议由 Pi Provider/model 定义选择：Anthropic Messages 使用 SDK 的 `thinking` 参数映射，OpenAI Chat Completions 使用 `reasoning_effort`，Responses 使用 `reasoning.effort`；应用复用同一份 Main 思考设置。支持的档位和关闭方式仍以对应模型定义为准。

OpenCode 接口复用 SDK 的原生 Provider，从实际 SDK 会话 ID 传递服务要求的会话路由头；不会把凭据或路由设置写入浏览器。

TaskLead 自主组织工作；Workers 共用 Task Scope 的公开结果，各自的完整模型上下文不互相复制。每个正式 Task 使用独立 Worktree，TaskLead 组织 AgentTeam，将具体实现、工件编写、测试和修复交给 Workers，复核成果并协调同一工作区的修改。Review 等分工不改变工具权限。验证记录绑定实际目标和版本，检查期间代码或目标发生变化时不能将本次结果作为当前交付已验证的证据。目标变更先暂停旧执行，再更新同一 change 工件；更新失败保持暂停。Main 会话的停止只影响该回复，Task 会话中的暂停覆盖负责人、Workers 和工具。

正式交付会完成真实验证、本地整合、启动应用和浏览器行为检查，再回到发起 Main 会话。用户明确选择新的持续交付时，后续反馈创建关联新 Task。服务关闭会停止受管理的成果进程，代码和报告仍保留；首版不实现完整的 Server 崩溃自动续跑，重启时中断任务如实显示为待处理。

## 理解需求与团队执行

Main 先调查和理解需求，整理目标与验收条件，用户明确确认执行后创建 Task。TaskLead 组织 Workers 完成实际项目修改、测试、启动服务和修复，范围内普通步骤不重复询问许可。单独“确认”或认可理解不会自动开始任务；使用目标卡的“确认目标并执行”或明确执行短语。查询现状和已运行服务的有效入口可直接完成，反馈依据本次实际事实。

暂停、失败或已完成 Task 的对话仍使用完整 Agent 和当前 Harness，讨论不会恢复旧执行；继续或改变目标经 Main 明确，已完成后的新实施需求确认后创建关联 Task。原交付证据保留。运行中的“暂停任务”停止整个 Scope；Main 及非运行中 Task 对话的“停止生成”停止当前调用及工具。

## 维护 Harness

默认包在 `src/harness/main`、`task-lead`、`worker`。通过 `roles.<profile>.harness` 指定本地、npm 或 Git Pi package，`packages` 继续装载补充资源。修改包并重新创建/加载 Agent 后生效，当前运行中的调用不热切换。旧非空内联 `prompt` 需迁入包，执行前会明确提示且保留配置原文。配置、包结构和迁移步骤见 [Harness 维护指南](docs/harness.md)。

`pnpm build` 同时复制包资源到 `dist/harness`，构建部署时需携带该目录。默认包按应用位置加载，不依赖被操作项目的目录结构。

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

## 消息提醒

Main 消息带有独立于发送者角色的用途类型，提醒只针对需要主动打扰的消息：

- `normal`：普通沟通、进展说明和流式回复，保持安静。
- `completion`：通过现有 `publish_delivery` 发布的已验证交付，显示“已完成”标签。
- `attention`：候选目标 / 目标变更确认卡片，以及 Main 通过 `send_message` 显式发送的需关注消息，显示“需关注”标签。

顶栏“开启提醒 / 关闭提醒”由用户点击后申请系统通知权限并启用声音，同时播放一次短试听；界面分别显示通知授权与声音是否可用。拒绝通知时可在浏览器网站权限中调整，声音仍可单独工作；声音不可用时通知仍可工作。

提醒只在当前页面保持打开且已开启时生效。刷新后默认关闭，需要再次点击开启；刷新、切换会话或读取历史不会补发提醒。同一消息在当前页面只提醒一次，普通消息、TaskLead / Worker / 系统消息、执行日志和任务事件不会触发，实际投递事件也不会与 Main 的完成消息重复响铃。系统勿扰模式或浏览器策略可能抑制通知或声音；点击通知会尝试回到前台并切到对应 Main 会话，未发送的会话草稿会保留。原型预览面板不属于正式功能，正式提醒使用浏览器 `Notification` 与短提示音。

## 首条真实交付记录

`build-task-delivery-mvp` 的真实 Agent 验收已通过：从正式 Web UI 确认目标，TaskLead 委派独立 Worker，自动完成代码、测试、OpenSpec 归档、本地整合与成果启动。确认之后未人工代写应用或驱动内部阶段；Playwright 从 Main 的交付链接打开实际应用，完成新增、勾选完成和删除。

- Task：`T-b215c486340d`
- 整合版本：`fd56aff4b7b796e6f55515a423e24853aa1f1e99`
- 结果与截图：`.pidone/acceptance/2026-11-09T17-10-20-557Z/evidence.json`
- 模型：用户提供接口的 `deepseek-v4.1-flash`，通过原生 Pi SDK Session 运行。

Vitest 和工作台 Playwright 另有受控 SDK 边界测试，用于验证路由、暂停、目标更新和交付门槛；这些测试不替代上述真实 Agent 验收。记录保存在本机忽略目录中，重跑真实验收需准备新的空验证实例。
