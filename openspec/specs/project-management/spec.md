# project-management Specification

## Purpose
让使用同一系统用户的 PiDone 单一服务登记并打开多个本机 Git 项目，将项目身份、各项目持久数据及运行生命周期与浏览器 Tab 分开，支持项目间独立并行开发而不会混用任务、会话或工程上下文。

## Requirements

### Requirement: One service owns the local project collection

PiDone SHALL 可从任意启动目录运行单个本机服务，不要求或接受产品级 `--project`、`--data-dir` 参数。服务 SHALL 持久保存登记项目的稳定 ID 与本机仓库绑定，而不持有整个服务的当前项目。启动服务 SHALL 不自动打开或恢复任何项目 Runtime。同一受管数据根 MUST 至多由一个运行服务拥有；重复启动相同数据根 SHALL 明确拒绝，不干扰已经运行的服务。

#### Scenario: Start without a project
- **WHEN** 用户在非 Git 目录启动 PiDone，尚未登记项目或已有多个登记项目
- **THEN** 服务正常提供项目控制面板，显示真实项目集合；不选择启动目录、不创建默认项目、不调用模型或初始化各项目 Runtime

#### Scenario: Restart the service
- **WHEN** 用户正常关闭并重新启动 PiDone
- **THEN** 已登记项目与 ID 保留，未打开的项目不显示为运行中，项目后台执行不自动恢复

#### Scenario: A second service targets the same data root
- **WHEN** 同一用户用另一个端口再次启动使用相同受管数据根的服务
- **THEN** 本次启动明确失败，既有项目登记与运行中的 Runtime 均不受影响

### Requirement: Project registration binds a verified local Git repository

项目 SHALL 通过用户选择或输入本机现有 Git 仓库根目录登记。系统 MUST 规范化并核验真实工作目录、Git 元数据归属及共享 Git 元数据的身份。相同真实目录或共享同一 Git 元数据的仓库不能形成两个独立项目；同名但不同仓库可以登记。非 Git 目录、普通子目录、裸仓库、PiDone Task Worktree 及受管运行数据目录 MUST NOT 作为项目登记。登记 SHALL 不复制、克隆、初始化或修改仓库。

#### Scenario: Add a repository and distinguish equal names
- **WHEN** 用户选择两个不同真实仓库的根目录，即使目录末级名称相同
- **THEN** 项目获得各自稳定 ID，列表展示各自路径，可以分别打开

#### Scenario: Reject duplicate and invalid directories
- **WHEN** 用户重复选择已登记目录、其路径别名、共享同一 Git 元数据的另一个工作树、已存在 Task Worktree 或不合法的目录
- **THEN** 系统明确给出原因，不创建第二个项目或隐式选择父仓库；原登记、项目数据和目录保持不变

#### Scenario: A registered directory is no longer available
- **WHEN** 原项目目录消失、不可访问或无法核验其 Git 归属
- **THEN** 项目保留原身份和历史数据，控制面板说明不可用原因；启动不得改绑其他目录，其他项目正常使用

### Requirement: Repository registration is distinct from development readiness

有效 Git 仓库 SHALL 可在缺少初始提交或本地 OpenSpec 配置等现有 Task 创建前提时登记及打开。工作台 SHALL 如实提示尚需准备的条件；创建正式 Task 仍遵循既有工作区与 OpenSpec 校验。系统 MUST NOT 因添加项目或启动 Runtime 自动初始化提交、安装 OpenSpec、修改仓库或创建 Task。

#### Scenario: Open an unprepared Git repository
- **WHEN** 用户添加缺少初始提交或 OpenSpec 配置的 Git 仓库
- **THEN** 登记成功并可进入所属工作台，开发准备提示与实际前提一致；未满足前提的 Task 确认不会产生成功的 Task Card

#### Scenario: Prepare the repository separately
- **WHEN** 用户完成该仓库所缺的准备，再次检查或打开项目并明确确认一个有效目标
- **THEN** 既有项目和数据继续使用，按原有 Task 流程准备工作区，不要求重新登记

### Requirement: Project data use a system-assigned isolated directory

PiDone SHALL 为各项目自动使用 `~/.pidone/projects/<ProjectID>/` 下独立的受管运行数据，用户无需选择或关联数据目录。任务、回收站、会话与 SDK 上下文、附件与原型、执行／用量／交付证据、项目记忆、角色配置及 Skill 选择 MUST 归所属项目。新 Task Worktree 仍归目标仓库。用户级模型配置、全局 Skills、Global 记忆及进程服务诊断为明确共享的资源，不因项目增加而复制；应用隔离不构成 Agent 原生文件工具的操作系统沙箱。

#### Scenario: Persist two project histories under the same service
- **WHEN** 项目 A、B 并行产生任务、消息、附件、记忆、项目角色设置及用量记录，随后关闭并重新打开它们
- **THEN** 各自使用固定且不同的项目数据目录，只恢复本项目的记录与角色设置，保留原 ID 和工作区引用

#### Scenario: Share only the existing user-level resources
- **WHEN** 用户在 A 修改全局模型配置或全局资源，在 B 访问这些资源
- **THEN** B 使用同一份用户级资源，已接受调用仍遵循既有空闲生效边界；A 的 Skill 选择、项目记忆、角色指令、Thinking 配置及任务历史不因共享配置而变成 B 的数据

### Requirement: Project runtimes start on demand and remain independent of tabs

用户打开项目 SHALL 按需启动项目自身 Runtime；同一服务中的一个项目 MUST 至多拥有一个可工作的 Runtime，同时打开的多个 Tab 使用它。不同项目的活动 SHALL 独立运行，单项目初始化或控制失败不得停止其他项目。关闭 Tab、刷新、退出或切换项目 MUST NOT 停止其后台执行。打开或启动 Runtime MUST NOT 自动继续已暂停 Task、生成模型回复或启动已停止的成果。

#### Scenario: Two projects execute concurrently
- **WHEN** A 已接受正式 Task 和 Main 请求，用户在另一个 Tab 打开 B 并确认其 Task
- **THEN** 两个项目的 Main、TaskLead 与 Workers 各自在自身上下文和工作区执行，A 不因 B 打开而暂停、切换 cwd 或更换 Store

#### Scenario: Open the same project from two tabs
- **WHEN** 两个 Tab 同时打开尚未启动的同一项目，或再次打开运行中的项目
- **THEN** 只建立一个项目 Runtime 和一份持久状态，两者看到同一项目的真实执行进展；重复打开不重新初始化或标记原执行中断

#### Scenario: Leave a working project
- **WHEN** A 有后台执行，用户将 Tab 切换到 B、关闭最后一个 A 的 Tab，随后再打开 A
- **THEN** A 的后台执行持续推进，再打开时读取原 Runtime 的真实进展，不依赖浏览器连接

#### Scenario: Initialization or restart finds interrupted execution
- **WHEN** 项目首次加载发现上次服务中断留下的运行与排队记录，或该项目初始化失败
- **THEN** 失去实例的旧执行如实标记中断，历史保留且不自动续跑；失败的项目显示原因，可经明确操作重试，不影响已经工作的其他项目

### Requirement: Explicit project stop closes only owned activity

项目 SHALL 支持显式启动及停止 Runtime。存在活动或已接受的执行时，停止前 MUST 明确确认影响。停止期间 SHALL 不再接受新的该项目运行操作，停止并等待所属 Main、Task、Workers、在途工具和受管理成果进程及写入安全收尾。只有确认停止后才显示已停止，任务与会话历史、工作区和交付证据保留；需中断的 Task 按既有暂停语义保存。其他项目及其受管理活动 MUST 不受影响。

#### Scenario: Cancel or confirm stopping an active project
- **WHEN** A、B 同时执行，用户在 A 的停止确认中取消，随后再次确认
- **THEN** 取消不影响执行；确认后只停止 A 的受管活动，A 在途任务结束为实际结果或暂停，B 继续执行
- **AND** A 未完成停止时表现为停止中，不能启动另一套 A Runtime

#### Scenario: A stop request races with newly accepted work
- **WHEN** 用户看到 A 空闲但提交停止前 A 已有新活动
- **THEN** 未明确确认停止活动的请求不静默中断该工作，返回需要确认的事实；确认停止后不再接受新的运行操作

#### Scenario: A stopped project remains stopped until explicitly opened
- **WHEN** 同一次服务运行中 A 已被显式停止，原 A 的 Tab 仍打开、刷新或 SSE 尝试重连
- **THEN** 页面显示该项目已停止，不偷偷启动 Runtime 或转向其他项目；明确启动或从项目管理打开 A 后才能继续使用，历史及原暂停状态保留

#### Scenario: Global service shutdown
- **WHEN** 用户正常关闭 PiDone 服务
- **THEN** 每个已启动项目按所属生命周期收尾、保存实际状态和关闭资源，释放服务运行权；下次启动不自动恢复中断任务

### Requirement: Removing registration retains the associated repository and data

用户 SHALL 能在确认后移除已停止或未启动的项目登记。未停止的 Runtime SHALL 先按项目停止规则处理。移除 MUST NOT 删除仓库、Worktree、任何项目历史或用户级资源。系统 SHALL 保留足以识别原绑定的信息；再次添加同一有效仓库路径恢复原 ID 和数据，不能创建空项目覆盖历史。

#### Scenario: Remove and re-add a project
- **WHEN** A 已停止，用户确认移除登记，随后再次添加原仓库
- **THEN** A 从日常列表移除后再以原 ID 出现，历史、配置和工作区引用仍可访问；其他项目列表与执行不变

#### Scenario: An old tab refers to a removed project
- **WHEN** 用户从另一 Tab 移除 A 后，原 Tab 再发起 A 的项目请求
- **THEN** 请求不执行并提示项目已移除，可返回项目管理，不将请求转交 B 或隐式重新登记 A

### Requirement: Requests and live events are explicitly bound to a registered project

所有项目级读写、模型或工程操作、导出、附件、预览及 SSE 连接 SHALL 携带明确的 ProjectID，并在服务端以该项目登记与当前可用 Runtime 解析归属。仅用户级和服务级操作可不依赖项目。针对未知、已移除、不可用或不接受操作项目的运行数据与执行请求 MUST 明确失败，不从启动目录、其他 Tab、任意客户端路径或默认项目推断。应用继续执行本机 Host／Origin、输入及项目内对象归属校验。

#### Scenario: Conflicting object identities in two independent projects
- **WHEN** A、B 各有相同格式甚至相同 ID 的会话、Task、附件或事件序号，客户端分别请求 A 和 B 的地址
- **THEN** 每次只访问指定项目的 Store、文件和执行上下文，SSE 只订阅该项目的事件和游标

#### Scenario: A request targets another project's private object
- **WHEN** A 的 API 请求引用仅在 B 中存在的会话、Task、文件、原型或材料，或使用无项目、无效项目或不允许来源
- **THEN** 查询或操作被明确拒绝或报告对象不可用，不在 B 查找、读取、提交或执行；原有安全及沙箱边界保持

#### Scenario: Stop while an old connection is open
- **WHEN** A 的项目 Runtime 停止或移除期间，已有 SSE 或其他项目请求仍在读取或尝试提交
- **THEN** A 的连接和在途访问按原归属结束，不读取已经关闭的数据或错误接入新 Runtime；B 的连接和可用性保持

### Requirement: Project dashboard provides a global settings entry
项目控制面板右上角 SHALL 常驻仅显示齿轮图标的全局设置按钮，提供本地化悬停提示、可访问名称和键盘操作。弹窗 SHALL 以「全局设置」为标题，提供模型、Skills、MCP、外观、通知、语言、服务日志和关于，不展示范围切换或任何项目级设置。全局设置的读写、下载与 MCP 测试 MUST NOT 要求登记、打开或启动项目，也不得因操作而启动项目 Runtime。

#### Scenario: Reach settings without opening any project
- **WHEN** 用户在空项目列表或已有项目的控制面板点击齿轮，或通过键盘激活它
- **THEN** 在当前页面打开全局设置的模型分类，按钮没有常显文字，桌面和窄屏均可使用
- **AND** 关闭后可继续使用项目管理，手动打开的弹窗将焦点还给触发入口或仍可用的齿轮

#### Scenario: Manage global settings before adding any project
- **WHEN** 项目列表为空，用户从全局设置管理 Skills、配置浏览器偏好或读取和下载可用的服务日志
- **THEN** 各操作按原业务校验工作，不创建默认项目、项目数据或 Runtime，不要求模型已经配置
- **AND** 浏览器提醒偏好可以设置和检查，但首页不接收或路由任何项目的任务提醒事件

#### Scenario: Test a global MCP server with no project
- **WHEN** 尚未登记项目或配置模型的用户在首页添加服务器，检查将运行的目标后确认测试
- **THEN** 可以独立完成保存、测试和查看工具；不创建或启动项目、不借用其他项目的工作目录、不分配角色
- **AND** 随后在项目内可读取同一份全局记录，该项目的角色权限仍需独立配置

#### Scenario: Choose an appearance before configuring a project
- **WHEN** 用户在尚无项目和模型的首页按原流程退出首次引导，从右上齿轮打开「全局设置 → 外观」并选定主题
- **THEN** 设置与首页同步改变明暗，无需配置模型或启动项目，关闭设置后继续停留在项目列表
- **AND** 本浏览器同源后续打开的项目使用相同的已保存模式，项目内更改后重新打开首页也读取该选择

### Requirement: First model setup is dismissible and absent after configuration

首次进入控制面板并确认用户无模型且未完成或跳过引导时，系统 SHALL 打开 `skills-first-run-v1` 首次引导，默认展示「加载全局 Skills」候选，与「连接模型」并列，不要求先打开 Settings、登记项目或配置模型。首次加载和连接模型 MUST 独立提交；Skills 操作不得调用模型、测试连接、提交模型草稿或持久化临时 Key。

#### Scenario: Load selected global Skills without a project or model
- **WHEN** 新用户打开控制面板，使用来源和路径筛选，再在两个筛选结果中分别勾选并加载
- **THEN** 引导首屏提供真实全局候选，选择跨筛选保留，成功后反馈实际加载数、说明进项目后分配，且不启动项目、不配置模型、不分配任何角色
- **AND** 用户可逐项勾选或全选当前结果、按名称或路径搜索、按来源筛选、展开核对路径和重扫；列表显示发现和已选数量、区分扫描中/无候选/无匹配/读取失败，并禁用空提交
- **AND** 同源浏览器刷新或回访不强制重开已完成的引导，仍可从 Settings 调整已加载项

#### Scenario: Connect a model before finishing Skills setup
- **WHEN** 用户已勾选候选，切到连接模型填写表单、进行真实连接测试并保存默认模型
- **THEN** 切换时原选择、草稿、测试状态和内存中的临时 Key 保持；成功保存模型后仍可完成或跳过 Skills，没有隐式提交两个面板的内容
- **AND** 连接模型保留真实连接测试、默认模型保存和稍后设置，遵守原模型 API 和凭据边界；未保存 Key 不进入浏览器持久存储

#### Scenario: Skip once and return
- **WHEN** 无模型用户看到候选、空状态或无法扫描提示后选择稍后设置或关闭引导
- **THEN** 不保存草稿、不阻塞项目管理；首页保留未配置提示及连接模型入口，入口和齿轮均可重新打开设置
- **AND** 在可保存偏好的同一浏览器同源刷新或回访时不自动弹出；若浏览器阻止保存偏好，当前页面仍可关闭并继续操作

#### Scenario: Recover from an empty or failed scan
- **WHEN** 引导显示无候选或扫描失败，用户重扫或切换到连接模型
- **THEN** 可得到当次真实扫描结果或继续配置模型，不要求先加载 Skills

#### Scenario: Save or return with a configured model
- **WHEN** 默认模型保存成功，或进入首页时已经有全局配置或可用的既有用户级模型
- **THEN** 首页不显示未配置提示、模型成功条或模型名称；齿轮仍可用，不自动进入添加项目流程
- **AND** 已打开的引导可继续完成 Skills；已有模型配置时不自动弹出引导，可由全局设置管理 Skills 或模型

#### Scenario: Unknown state is not an empty configuration
- **WHEN** 初始读取尚未完成，或配置读取失败
- **THEN** 不自动打开引导，不显示未配置提示；读取失败时可从设置查看错误并重试，项目管理仍可用
