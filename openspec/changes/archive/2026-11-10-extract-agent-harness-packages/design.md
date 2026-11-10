# Design

## Context

动机和需求见 proposal.md。当前代码已有可复用的 Pi package 机制：`AgentFactory.createActor` 按 profile 解析 packages，并把扩展、skills、prompts 追加到正常 SDK 资源加载器。自定义 Worker profile 已能选择独立资源。

角色认知同时来自 `src/server/prompts.ts`、`ActorInput.prompt`、`profile.prompt`，以及 Runtime 的任务启动、续接、暂停、完成和目标变更消息。`leadPrompt` 与 `runTask` 都明确允许 TaskLead 直接实现。`updateGoal` 另建只带 `complete_plan_update` 协作工具的 TaskLead，要求它直接整理工件；普通 Worker 委派又要求 Task 为 running。这是采用 Worker 分工时必须处理的真实特殊分支。

当前 SDK 的 Pi package 暴露 extensions、skills、prompts、themes，普通 prompt template 是按需命令。`before_agent_start` 暴露可修改的 `systemPromptOptions.sections`，可组合角色内容而保留 SDK 基础提示和项目资源。构建目前只产生前端及 server bundle，不负责携带独立包资源。

现有 task-runtime、task-workbench、openspec-delivery 规格允许 Main 直接操作和 TaskLead 自行实现；本变更根据用户最新决定修改这些默认职责，保留完整工具、停止控制及交付真实性契约。

## Goals / Non-Goals

**Goals:**
- 每个角色/profile 有明确主 Harness，认知和方法的维护入口位于该 package。
- 所有执行入口都使用相同加载机制，包的默认认知自动生效。
- Main 理解需求并创建确认后的 Task；TaskLead 组织 Workers，Worker 完成具体工程工作。
- 维护者能更换或修改包，通过重新创建/加载 Agent 生效，不需要改应用角色 Prompt。

**Non-Goals:**
- 不增加角色工具白名单、只读模式、执行额度或逐工具审批。
- 不新增插件市场、Harness 管理页面、版本快照、热更新服务或新的 Team 数据模型。
- 不重写 SDK、通用 package 安装器或 OpenSpec/Git 交付工具；现有用户和项目指令发现继续有效。

## Decisions

### 1. 将默认认知交付为三个原生 Pi packages

采用 `src/harness/main/`、`src/harness/task-lead/`、`src/harness/worker/`，每个目录有独立 `package.json`、`pi.extensions` 入口及包内指令资源，例如 `instructions.md`；确有需要的方法再作为 package skills 提供。Worker profile 可选择自己的包，同类实例可以复用包。

包中的 extension 在加载时读取并校验必需指令资源，在 `before_agent_start` 中设置固定名称的角色 section，保留其他 sections、SDK 基础指令、项目指令、工具和已有 skills。使用确定的 section 更新，避免每轮向已有文本追加同一份指令。新建及恢复会话均由 SDK 正常运行这个 hook，模型请求中的实际内容作为验证依据。默认包不注册工具拦截或改变活动工具集合。

包资源在加载时读取，更新后新建或重新加载 Agent 才生效；不承诺当前调用或缓存 Actor 自动热更新。必需资源在扩展初始化时失败应进入已有加载错误路径，执行前报告，不能只在模型调用中记录错误后继续。

替代方案：只放到 AGENTS.md 不满足用户指定的 package 维护与角色绑定方式；只注册 prompt template 不能保证默认生效；把原字符串挪到另一个应用 TS 模块仍然不是独立 Harness。

### 2. 一个主 Harness 来源，沿用原生包解析

增加 `roles.<profile>.harness` 字符串来源字段，接受已有本地目录、npm、Git Pi package 来源。缺省时按 Main、TaskLead、Worker 选择内置包；自定义 Worker profile 缺省使用 Worker 包。既有 `packages` 继续表示补充资源，保持模型、Thinking、skillPaths 和相对路径解析规则。

工厂把主 Harness 来源和补充 packages 交给已有 `DefaultPackageManager`，继续使用正常 `DefaultResourceLoader` 与 `bindExtensions`。显式选定主 Harness 后不再同时加载默认主包；依赖 SDK 的包身份处理避免同一来源重复加载。主包必须提供可加载的常驻认知 extension，错误需要标明角色和来源。

探索时曾考虑仅复用 packages 列表。实际该列表已经装载任意补充方法，无法用“列表非空”判断用户是否选择了 Harness；再自动追加默认包会造成两个角色认知同时生效。一个来源字段明确替换对象，所需解析和分发仍复用已有能力，不新增注册系统。

### 3. 固定职责在包内，事实和工具契约留在程序

删除 `prompts.ts` 及导入，删除工厂的 `ActorInput.prompt` 和旧角色 `appendSystemPromptOverride` 拼接。用户正常配置的基础追加指令仍由 SDK 发现。

对下列入口清理行为文案：Main 创建、TaskLead 创建、Worker 创建、runTask 首次和续接输入、任务创建后的 Main 通知、暂停/失败/交付通知、updateGoal 的角色和请求拼接。Runtime 通过现有输入通道传递简洁 JSON 事实，含事件/控制阶段、Task 与目标版本、工作区、确认目标、材料引用、实际状态、验证结果；Worker 的具体 assignment 仍来自 TaskLead。无需建立新的事件总线。

Harness 负责解释事件并决定工作方式，例如 Task 已完成时 Main 发布成果、Task 未完成时 TaskLead 安排团队继续。工具说明保留真实参数/结果和状态前提；业务校验、错误事实及公开 UI 状态文案不属于角色 Prompt，不为了删除字符串而迁出代码。`scripts/probe.ts` 等显式诊断请求也不是默认角色认知，随接口调整为普通输入即可。

### 4. 默认协作流程与现有 Chat 对齐

Main Harness 允许主动读项目、调查和查询事实，项目实施与工程执行在目标确认后创建 Task。需求理解、认可方向和执行授权在认知上明确区分。已运行成果的状态/入口查询可直接返回；需要实际启动、修改或其他工程执行时由确认后的团队处理。这是对旧“普通工程操作不需要 Task”默认规则的明确替代。

保留当前目标摘要、材料和“确认目标并执行”入口、proposalId 校验及明确执行短语；移除裸词“确认”直接命中 `confirm` 的快捷路径，把它作为普通对话交给 Main。不新增意图分类服务、确认弹窗或模式开关。Main 输出目标摘要后，用户可以继续补充；明确执行确认只作用于当前候选目标，范围内普通工程步骤无需重复审批。

TaskLead Harness 将实现、工件编写、测试与修复委派给 Workers，按任务实际需要安排人数和 profile。TaskLead 读取成果、协调依赖、复核证据，继续使用 `run_check`、`integrate`、预览/浏览器检查和 `finish_task` 等交付控制工具。正式复核命令与实现工作分工区分清楚：失败后涉及修改的工作交 Worker。AgentTeam 沿用 Task Scope、执行记录及共享结果，UI 继续从真实记录展示团队。

暂停/失败后的讨论不恢复旧执行；明确继续则重读当前目标后组织 Workers。完成后的新工程需求经 Main 确认创建关联 Task，旧交付不重开。默认认知定义这些职责，Runtime 不以拒绝 Main/TaskLead 编辑工具来实施分工。

### 5. 目标更新沿用受管理的控制执行，并支持 Worker

保留 updateGoal 的序列化、目标版本比较、停止旧执行、重新打开 change、校验实际工件变化、刷新索引、推进版本及恢复流程。目标更新 TaskLead 同样加载主 Harness，得到明确的 `goal_update` 控制事实及新旧目标，不再拼接另一份角色行为。

将现有 Worker 创建/结果记录/取消与释放逻辑复用于该控制调用。目标更新 TaskLead 获得读取 scope、委派 Worker、提交工件校验所需的协作工具。委派的生命周期依据当前有效控制上下文及其 AbortSignal，而不是提前把旧 Task 改回 running；普通后台委派仍要求对应后台工作有效。控制上下文由程序创建和校验，不接受模型自行声称已获更新授权。

Worker 使用同一 Task 工作区与确认的新目标处理工件。TaskLead 核对后调用 `complete_plan_update`；所有控制 Workers 已结束且工件实际变化、验证通过后才更新目标版本并恢复。用户停止、服务关闭或失败时，等待本次 Workers 和工具停止后清理控制实例，保持 Task 暂停。无需添加持久执行状态或新的权限等级。

目标变更的串行 Promise 表仅保留尚未完成的操作，包含已排队的目标变更。公开 resume 入口据此拒绝更新全程中的并发恢复，覆盖 control 创建前的准备窗口；完成或失败后只清理自身仍占用的记录，不能解除后续已排队更新的保护。成功路径在提交新目标并结束控制 Worker 后，通过共享的内部排队方法恢复，不绕过原有任务状态和未完成工件校验。暂停的幂等快捷返回仅适用于实际已暂停的 Task，排队中的 Task 仍须转为暂停。这里保护目标更新一致性，不改变 Agent 工具能力。

### 6. 构建携带包，旧配置显式迁移

构建将 `src/harness/` 完整复制至 `dist/harness/`，保留各 package 的清单、extension 和指令/skill 资源。应用模块通过相对自身位置的 `../harness/` 定位默认包：源码 server 与构建 server 使用相同相对布局，不能从 TODO 等目标项目 cwd 推断包路径。只调整构建资源步骤，不要求发布 npm 包或建立 workspace 发布系统。

旧配置缺少 harness 时使用内置角色默认值；保留所有其他配置。空 `prompt` 兼容读取为无内容。非空旧 `roles.<profile>.prompt` 在该角色执行前给出具体配置位置和迁移说明，配置不被重写；用户将内容放入自己的 Harness 或补充 Pi package 后清空旧字段。此方式避免静默丢内容，也避免引入自动生成迁移包的子系统。新的配置和文档不再提供内联行为字段。

### 7. 验证包维护能力和真实协作，而非只检查文本

- 用真实 SDK 的不同本地 Harness 测试常驻加载、角色隔离、公共资源保留、完整工具、重复调用及恢复后的包内容更新；检查模型请求中的最终指令，不仅检查资源文件存在。
- 用受控 Runtime 测试当前目标确认、取消、后台 Worker 和目标更新 Worker 生命周期、目标版本一致性、旧 Task 历史及加载失败。已有直接调用真实 read/edit/write/bash 的能力测试保留。
- 调整依赖硬编码 Prompt 的测试与脚本；旧“Main 不创建 Task 就写文件”的行为用新协作验收替代，不能据此删除完整能力的证明。
- 在独立临时 Git/OpenSpec 项目，用实际配置模型验证“讨论不写项目→确认需求但不执行→确认执行→TaskLead 委派→Worker 实际修改/验证→复核交付”；再验证已确认目标变更由 Worker 整理。记录任务、执行者、工具结果和实际文件变化。脚本化模型可测接线，不能作为语义判断与委派行为已通过的证据；模型或凭据不可用时明确留下未完成项。
- 构建后从独立项目启动，验证内置包资源；既有 Chat/Team 显示、停止、附件和交付浏览器回归继续通过。

## Risks / Trade-offs

- [模型可能仍把讨论当实施或自行承担 Worker 工作] → 默认 Harness 提供职责、确认语义及具体场景；使用真实模型验收。此设计是可维护的行为约定，不承诺通过权限拦截实现绝对隔离，任何模型违约如实记为验收失败。
- [新旧内联指令或多个主角色包冲突] → 明确主 Harness 选择，替换默认包，旧非空 prompt 要求显式迁移；普通用户/项目指令按既有机制保留。
- [只迁正常启动会遗漏目标更新与恢复] → 统一工厂加载，并分别验证控制 Worker 停止、失败保持暂停与目标版本提交。
- [构建只复制代码而遗漏指令文件] → 将完整 package 作为构建资源，从独立 cwd 使用构建产物做加载验证。
- [旧实现契约与新职责冲突] → 本 change 修改三份现有规格，保留已归档历史，明确直接实施行为是有意替代；权限和真实交付标准不回退。

## Migration Plan

1. 实现默认包和加载接入，同步构建资源、配置默认值及测试。
2. 删除旧行为注入并调整默认工作流和控制 Worker 分支，完成规格对应的验证。
3. 升级前检查目标数据目录的角色配置；非空内联 prompt 按文档迁入 package，保留原配置备份由维护者管理，不自动改写用户内容。
4. 在用户允许的服务切换时停止旧实例并启动新构建，后续 Agent 使用当前包；不承诺运行中的旧 Actor 热更新。Task、会话与事件数据库无需迁移。
5. 若需回退，使用此前应用版本与其配置副本恢复；保留数据库及项目工件，不清空会话或覆盖工作区。回退同时恢复旧职责语义，应明确告知维护者。
