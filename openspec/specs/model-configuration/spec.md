# model-configuration Specification

## Purpose

让同一台机器、同一用户的全部 PiDone 项目共用模型连接、默认模型和三个角色的可选覆盖。模型测试、配置保存及实际调用具有明确边界，用户无需逐个配置 Agent，凭据和模型执行由本地服务端管理。

## Requirements

### Requirement: Model configuration is durable and shared across projects

系统 SHALL 为同一台机器、同一用户维护一份 PiDone 模型配置，包含模型库、默认模型及 Main、TaskLead、Worker 的可选覆盖。配置 SHALL 独立于项目及其任务数据目录，刷新、正常重启和打开另一项目后继续有效。一次修改 SHALL 完整生效或明确失败；同一服务不同项目 Runtime 或 Tab 并发修改时 MUST NOT 静默覆盖其他已提交修改。无效引用、过期修改和写入失败 SHALL 保留此前配置，不通过自动重试覆盖较新内容。

#### Scenario: Configure once and use another project
- **WHEN** 用户在项目 A 保存默认模型，随后打开同一用户的项目 B，或正常重启 PiDone 服务后重新打开这两个项目
- **THEN** 两个项目读取同一份模型库、默认模型和角色覆盖，无需重新填写连接信息

#### Scenario: Reject an invalid or failed save
- **WHEN** 保存包含不存在的模型引用，或配置无法完整写入
- **THEN** 修改被明确拒绝，此前模型、角色分配和凭据保持有效

#### Scenario: Reject a stale concurrent edit
- **WHEN** 两个项目基于同一份配置编辑，项目 A 已先提交，项目 B 随后提交过期内容
- **THEN** B 得到配置已更新的明确反馈，其输入保留，A 的提交不被覆盖

#### Scenario: A project stops while another uses shared configuration
- **WHEN** A、B 在同一服务使用全局模型配置，用户停止 A 后在 B 读取配置或发起新调用
- **THEN** 全局模型配置与 B 的有效连接继续可用；停止 A 不关闭或重置 B 的资源，重新打开 A 后仍使用同一份当前用户级设置

### Requirement: Model connections use the supported interfaces and fixed capabilities

模型连接 SHALL 由接口类型、API 地址、API Key 和模型 ID 定义，允许添加及编辑多个连接。每个连接 SHALL 允许另行指定上下文窗口或恢复自动选择，首次保存无需填写窗口。接口类型 SHALL 仅为 Anthropic 或 OpenAI，支持兼容这些接口的第三方 HTTP(S) 地址；模型 ID SHALL 可直接填写。新建连接 SHALL 提供非空 Key，编辑未填写新 Key 时保留原值。应用管理的模型 SHALL 按用户约定声明支持现有图片等多模态输入及 Thinking，不提供高级能力开关。相同模型 ID 指向不同连接时 SHALL 能被分别选用。调用失败 SHALL 如实反馈，MUST NOT 静默换用其他模型或宣称已验证未实际测试的能力。

#### Scenario: Add a third-party connection
- **WHEN** 用户为第三方兼容服务填写受支持的接口类型、有效 API 地址、凭据和模型 ID
- **THEN** 系统能保存并选用该连接，不要求模型先出现在远端目录或用户配置能力开关

#### Scenario: Keep connections with the same model ID distinct
- **WHEN** 两个已保存连接使用相同模型 ID，但服务地址不同
- **THEN** 选择其中一个时，调用使用该连接对应的信息，不覆盖另一个连接

#### Scenario: Reject unsupported configuration
- **WHEN** 请求使用其他接口类型、无效 API 地址、空模型 ID 或新建连接未提供 Key
- **THEN** 服务端拒绝保存或测试，并说明具体输入问题

#### Scenario: Test a window setting without certifying its capacity
- **WHEN** 用户编辑已保存的连接，指定 1M 上下文窗口并测试连接
- **THEN** 测试仍只验证此草稿的一次最小请求，不改变已保存的窗口、凭据或分配，不宣称已验证 1M 容量

### Requirement: Roles inherit the global default unless explicitly overridden

启用全局配置后，Main、TaskLead 和 Worker SHALL 默认使用同一个默认模型；角色覆盖 SHALL 只影响被指定的角色，并允许使用不同接口和连接。已有任务选择的 TaskLead 和 Worker SHALL 使用本任务相应角色选定的模型连接。同一任务所有 Worker SHALL 使用 Worker 角色的有效模型、Harness、Skills 与补充指令，分工不另行选择预设或模型。改变默认模型 SHALL 影响继承它的角色，显式覆盖和任务选择保持原选择。清除角色覆盖 SHALL 恢复默认继承，不重置已有任务选择。第一个模型 SHALL 在同一次保存中成为默认模型，不要求额外设置三个角色。

#### Scenario: Save the first model without assigning each role
- **WHEN** 用户首次保存一个模型
- **THEN** 默认模型和继承关系同时建立，三个角色均能使用它

#### Scenario: Override Worker on another interface
- **WHEN** 默认模型采用 Anthropic，而 Worker 显式指定一个 OpenAI 连接
- **THEN** Main 和 TaskLead 继续继承默认模型，新任务默认及无独立选择任务中新启动的 Worker 使用指定的 OpenAI 连接
- **AND** Worker 的 Harness 和补充资源按该角色适用配置加载

#### Scenario: Change the default and then restore inheritance
- **WHEN** Worker 已有覆盖，用户更换默认模型，随后将 Worker 改回使用默认模型
- **THEN** 更换默认时 Worker 保持覆盖，清除覆盖后 Worker 的默认分配跟随当前默认模型，已绑定的任务不变

### Requirement: Existing supported configuration remains usable before global setup

尚未保存 PiDone 全局默认模型时，系统 SHALL 保留既有角色及 Pi 配置中受支持接口的解析，并如实区分既有配置和全局配置来源，不要求已经可用的用户重新配置才能继续使用。原配置文件 MUST NOT 被自动改写。全局配置一旦启用 SHALL 成为三个角色的默认模型来源；无效全局配置 MUST NOT 静默回退到旧配置或任意其他模型。缺少明确模型配置时 MUST NOT 仅因存在模型目录而任意选择一个模型。

#### Scenario: Continue using an existing supported model
- **WHEN** 尚无全局默认模型，但既有配置能解析出明确的、使用受支持接口且具有本地可用认证配置的模型
- **THEN** 原有调用及新提案默认创建继续可用，界面如实标明既有配置来源，不显示虚假的未配置阻断
- **AND** 新任务保留明确解析到的模型身份，不能把项目私有配置当作用户级可复用连接转移到其他项目

#### Scenario: Make global selection authoritative
- **WHEN** 用户保存全局默认模型，而项目数据目录仍含旧角色或 Worker profile 模型字段
- **THEN** 新任务默认选择、Main 和未绑定任务的后续新调用按全局默认和角色覆盖选择模型，旧文件保持原文，不借此改派已有独立选择的任务

#### Scenario: Report unusable configuration instead of guessing
- **WHEN** 全局配置不可读取或引用无效，或既有模型使用不支持的接口
- **THEN** 系统提供具体配置错误及设置入口，不换用目录中其他模型继续执行

### Requirement: Stored credentials remain server-owned

已保存的模型凭据 SHALL 只保存在本地服务端的用户配置中，受到本机文件访问权限约束。服务端 MUST NOT 把来自模型配置或认证请求的 Key 和认证头明文带入配置响应、消息、公开事件或日志。浏览器 SHALL 只临时保存用户正在输入的 Key，不写入浏览器持久存储。编辑已保存模型时 SHALL 以已保存状态代替明文，不填写新 Key 表示保留原 Key。配置、测试及正式模型调用的失败反馈 SHALL 保护该操作使用的凭据，包括上游错误中回显的值。模型 Key MUST NOT 用于过滤本地业务正文。任务执行记录 ZIP 的导出副本按导出规则单独处理。

#### Scenario: Edit without reading back the stored key
- **WHEN** 用户打开已保存模型并只修改模型 ID 或地址，未填写新 Key
- **THEN** 浏览器只得到 Key 已保存的状态，保存及测试在服务端使用该记录原有 Key

#### Scenario: Replace a key and receive an error
- **WHEN** 用户提交新 Key 测试或保存，服务端或上游返回失败
- **THEN** 反馈及公共日志不包含新旧 Key，失败保存不破坏原有凭据

#### Scenario: An active request fails after a key change
- **WHEN** 一次正在运行的模型调用及其已排队续接仍使用旧连接，另一项目已成功替换 Key，原调用收到带认证信息的错误
- **THEN** 错误分类和可公开的原因可见，反馈、事件与公共日志不回显请求凭据，下一次空闲调用采用新配置

#### Scenario: Reject a stale save without affecting other work
- **WHEN** 两个项目同时编辑模型配置，其中一次提交携带短 Key 并因版本冲突失败
- **THEN** 已提交配置继续生效，失败的输入不影响两个项目的正文、预览或后续任务执行记录导出

### Requirement: New idle calls use current configuration without switching running calls

新建 Agent 及已有 Main、TaskLead、Worker 从空闲状态开始的新调用 SHALL 使用当时最新的适用模型配置，无需重启 Server 或新建 UI 会话。有任务选择时仅从该角色的已选连接取得当前有效配置，其余沿用当前默认及角色覆盖规则。进行中调用及其已排队续接 SHALL 使用原模型完成或被用户停止。模型变更 MUST NOT 改变 Task、Scope、会话身份或丢弃已有上下文，也不批量改写历史事件及已结束 Worker 记录中的模型信息。界面和执行事件 SHALL 如实区分配置已保存与当前调用实际采用的模型；图片校验 SHALL 使用实际将接收该消息的模型。

#### Scenario: Update while Main is responding
- **WHEN** Main A 正在回复且已有续接，用户修改默认模型，同时空闲 Main B 开始新调用
- **THEN** A 及其已排队续接继续使用原模型，B 使用新模型
- **AND** A 完成或停止后，下一次从空闲开始的调用使用届时配置

#### Scenario: Reuse an idle TaskLead after another project updates settings
- **WHEN** 项目 A 的 TaskLead 已空闲，项目 B 修改公共角色模型分配，随后用户继续 A 中同一 Task 对话
- **THEN** 无独立选择的旧任务使用更新后的模型，有独立选择的任务继续使用原连接，原 Task、Scope、会话与历史保持不变

#### Scenario: Create a Worker after updating its role
- **WHEN** Worker 角色模型已更新，TaskLead 后续委派新 Worker
- **THEN** 有任务选择时新 Worker 使用该任务的 Worker 连接，否则使用更新后的模型；均使用当次选择的实际 Thinking 档位，先前 Worker 的记录不被回填

### Requirement: Context defaults are shared across projects

同一台机器、同一用户的所有 PiDone 项目 SHALL 共享默认上下文窗口、自动压缩开关和压缩触发比例。缺少这些字段时 SHALL 使用 256,000 tokens、开启、80%。窗口按十进制计量，自定义值为正安全整数 tokens，比例为 1 至 99 的整数百分比。关闭自动压缩 SHALL 保留已保存比例。上述设置遵循已有全局配置的原子保存、过期修改拒绝和凭据保护约定，MUST NOT 因调整上下文而切换默认模型或角色分配。

#### Scenario: Upgrade a saved library without reconfiguration
- **WHEN** 升级前已保存多个连接及角色覆盖，记录中没有上下文设置
- **THEN** 用户可直接沿用全部连接及分配，连接均采用自动窗口，全局初值为 256K、开启、80%，无需重新输入 Key

#### Scenario: Share settings and keep the last percentage
- **WHEN** 在首页保存默认窗口 512K、触发比例 85%，在项目 A 关闭自动压缩，重启后在项目 B 重新开启
- **THEN** 两个项目及首页均能读取 512K 和恢复的 85%，且角色分配保持原样

#### Scenario: Reject invalid or stale settings
- **WHEN** 提交零、负数、非整数或超出安全整数范围的窗口，提交 0%、100% 或非整数比例，或另一标签页已先保存新版本
- **THEN** 服务端拒绝该次无效或过期的修改，给出可公开的原因，保留最后成功提交的配置和凭据

### Requirement: Each connection resolves its effective context window

系统 SHALL 按连接单独指定值、自动识别的有效模型窗口、全局默认窗口的顺序确定有效容量，并返回有效值及其来源。相同模型 ID 的不同连接 MUST 独立设置。恢复自动 SHALL 清除该连接的显式值。调整窗口 MUST NOT 改变模型单次最大输出、Thinking 或图片能力，也不得推断上游一定接受该容量。

#### Scenario: Resolve known and unknown windows
- **WHEN** 全局默认窗口为 256K，三个自动连接的已识别窗口分别为 128K、1M 和未知
- **THEN** 有效窗口依次为 128K、1M、256K，前两项标记自动识别，第三项标记全局默认
- **AND** 将全局默认改为 512K 后，只有第三项的有效窗口随之改变

#### Scenario: Override and reset one connection
- **WHEN** 两个同名、未识别窗口的连接共享 256K 默认值，为其中一个指定 350000 tokens
- **THEN** 该连接的有效窗口为 350000，来源为单独指定，另一连接仍为 256K
- **AND** 将该连接恢复自动后，重新按识别结果和当前全局默认值解析

### Requirement: Context settings apply at the idle call boundary

Main、TaskLead 与 Worker SHALL 在从空闲开始的新调用中采用当时有效的窗口和共享压缩策略。进行中调用及其已排队续接 SHALL 保持已接受的设置。配置更新 MUST NOT 丢弃既有上下文、要求另建会话或重启服务、改写历史执行与用量，或改写既有 Pi 配置文件。

#### Scenario: Change only the context policy
- **WHEN** Main 正在执行且有排队补充，另一项目只修改压缩比例，同时有空闲的 TaskLead 和即将创建的 Worker
- **THEN** Main 及排队补充沿用原比例，TaskLead 的下一次新调用、新 Worker 和 Main 下次空闲后发起的调用采用新比例，即使模型连接完全未变

#### Scenario: Lower the window of an existing chat
- **WHEN** 已有会话空闲期间，用户把该连接从 1M 调至 128K 后继续发送
- **THEN** 同一会话使用 128K 重新检查预算，历史保持可读，已结束执行的窗口快照不变

### Requirement: Connection tests use the current draft without saving it

用户 SHALL 能独立测试添加或编辑表单中的当前接口、地址、Key 和模型 ID。测试 SHALL 由本地服务端发起一次最小模型请求；只有实际获得有效模型响应才报告成功。测试 MUST NOT 保存草稿、改变默认或角色分配、创建 Agent/会话/Task，或执行工程工具。测试输入 MUST NOT 改变同一服务内并发或后续业务的内容处理规则。输入无效时 SHALL 在发起上游请求前拒绝。认证失败、模型不可用、连接失败及超时 SHALL 给出真实且脱敏的反馈；测试期限为 30 秒，关闭或取消测试时释放相应请求。失败后的再次测试 SHALL 由用户明确触发，不自动重试或切换接口。测试成功 SHALL 只表示该次输入能完成最小请求，不表示所有多模态、Thinking 或工具行为已经验证。

#### Scenario: Test an unsaved new model
- **WHEN** 用户填写有效新模型信息并点击测试连接，上游成功响应
- **THEN** 界面得到该草稿的真实测试成功结果，已保存模型库和分配完全不变

#### Scenario: Test with an existing stored key
- **WHEN** 用户编辑已有记录、未填写新 Key，使用当前草稿执行测试
- **THEN** 服务端从对应已保存记录取得 Key，并向草稿指定的受支持接口和地址请求，不把 Key 返回浏览器

#### Scenario: Fail or time out without automatic replay
- **WHEN** 上游拒绝认证、无法使用所选模型、连接失败或在测试期限内没有完成
- **THEN** 界面得到相应失败反馈，配置不改变，不自动再发送模型请求

#### Scenario: Distinguish connection failure from responses and deadline
- **WHEN** OpenCode Go 测试在期限内明确未能建立连接
- **THEN** 现有反馈以当前界面语言提示建连失败，而不是测试期限用尽
- **AND** 测试期限用尽仍报告超时；已收到的 HTTP 错误及响应流中的错误不因含有超时字样而被归类为建连失败

#### Scenario: Stop a test when leaving the form
- **WHEN** 用户关闭或取消正在测试的表单
- **THEN** 对应请求被取消或有界结束，结果不再作用到后来打开的表单

#### Scenario: A temporary key has no effect outside the test
- **WHEN** 项目 A 使用单字符草稿 Key 测试连接，测试正在进行或已成功、失败、取消、超时
- **THEN** 项目 A 和同服务的项目 B 都能正常显示包含该字符的 Chat 正文并发布有效原型
- **AND** 仅用于测试的值不会成为任务执行记录导出的匹配依据

### Requirement: Managed OpenCode Go requests share a connection policy

PiDone 托管的 OpenCode Go 连接在测试与 Agent 调用中 SHALL 使用一致的建连策略，给可用但响应较慢的网络地址留出完成建连的机会。该策略 SHALL 遵守服务进程显式配置的 HTTP(S) 代理和 `NO_PROXY`，代理失败 MUST NOT 改为直连。其他模型连接的传输策略保持不变。

#### Scenario: Connect on a slower but usable address
- **WHEN** 测试或 Agent 调用同一 OpenCode Go 连接，第一个可用地址在原短窗口之后、改进后的建连窗口内完成连接
- **THEN** 修正后的路径允许该地址建立连接，无需重发模型请求，也不改变进程内其他连接的地址族策略

#### Scenario: Follow proxy configuration without bypass
- **WHEN** 支持的代理环境变量为 OpenCode Go 指定代理，且目标未被 `NO_PROXY` 排除
- **THEN** 测试与 Agent 调用均使用代理，代理失败时不直连
- **AND** 同一目标命中 `NO_PROXY` 排除规则时按直连策略处理

### Requirement: User-level model setup works without a project runtime
用户 SHALL 无需登记、选择、打开或启动任何项目即可从全局设置读取、添加、编辑和测试模型连接，设置默认模型及各角色覆盖。全局入口与项目内入口 SHALL 操作同一用户级配置，遵循相同的凭据保护、版本冲突、测试和生效规则。全局操作 MUST NOT 获取项目私有数据或启动项目 Runtime。

#### Scenario: Configure the first model before registering a project
- **WHEN** 用户在没有项目时填写支持的接口类型、API 地址、非空 API Key、模型 ID，并直接保存为默认模型
- **THEN** 无需先测试，首次保存一次完成添加和设为默认；Main、TaskLead、Worker 均继承该默认模型，之后打开项目时可使用此配置
- **AND** 浏览器不持久化 Key，读取结果不包含已保存 Key 明文

#### Scenario: Test a draft independently
- **WHEN** 用户在全局设置中测试当前连接草稿
- **THEN** 服务端按已有测试规则执行单次测试，不保存、不启动 Agent 或项目；失败反馈脱敏，可修正后手动重测，关闭时取消在途测试

#### Scenario: Manage assignments from either entry
- **WHEN** 用户从任一入口添加或编辑连接、修改默认模型、指定或清除角色覆盖后，从另一入口重新读取
- **THEN** 两处看到一致的最新模型库与分配，编辑留空 Key 时保留已有 Key；项目内原有配置和项目用量仍能正常访问

#### Scenario: Protect a newer configuration
- **WHEN** 首页和项目内同时编辑，一方先提交，另一方以旧版本保存，或提交无效输入
- **THEN** 服务端拒绝过期或无效写入，返回不泄露凭据的错误，较新的有效配置不变；界面不误报成功，可重新读取后再操作

### Requirement: A task references the actual model connection rather than a role setting

任务和命名方案 SHALL 按实际连接身份引用两个角色的模型，不按模型显示名匹配，不保存认证信息。服务端 SHALL 在确认及后续需要新连接时检查相应身份和可用配置；找不到、身份不符或无法解析时明确指出角色及问题，MUST NOT 自动换用同名连接、当前默认值或其他模型。正在运行的调用及其已接受续接仍保留原配置。

#### Scenario: Resolve the second of two connections with the same model ID
- **WHEN** 两条连接使用同一模型 ID，用户在交接时为 Worker 指定第二条，随后将公共 Worker 覆盖改成第一条
- **THEN** 该任务后续 Worker 的真实请求仍发往第二条连接，执行记录与实际使用的连接一致
- **AND** 只更新第二条的密钥时，新空闲调用由服务端使用新密钥，任务、方案和公开反馈均不携带密钥

#### Scenario: The chosen connection can no longer supply the selected model
- **WHEN** 已选连接失效，或原连接身份已指向不同模型，另有可用默认值
- **THEN** 交接前要求重新核对并可重选；已创建任务中需要该连接的新调用报告配置错误，不向其他模型发请求、不改写原选择

### Requirement: Provider model lists are read on demand from connection drafts

PiDone Server SHALL 根据用户主动提交的连接草稿读取 OpenAI 或 Anthropic 兼容服务的模型列表，保留 API 地址的服务路径前缀，沿用对应连接的服务端传输策略。查询 SHALL 只依赖有效接口类型、HTTP(S) API 地址和可用 Key，不要求模型 ID、窗口、连接测试、已保存默认模型或运行项目。查询 MUST NOT 保存配置、改变分配、调用推理、启动项目或 Agent、计入模型用量或持久化供应商目录。

#### Scenario: Query an OpenAI-compatible service without a model ID
- **WHEN** 用户尚未登记项目，以 OpenAI、以 `/gateway/v1/` 结尾的 API 地址和临时 Key 获取列表
- **THEN** Server 向该地址下的 `/gateway/v1/models` 发起带 Bearer 认证的 GET，返回响应中的模型 ID，不使用内置目录替代
- **AND** 不发送聊天或测试请求，不创建模型连接、会话或任务，配置版本不变

#### Scenario: Query an Anthropic-compatible service under a prefix
- **WHEN** 用户对以 `/gateway` 为服务前缀的 Anthropic 兼容地址请求列表
- **THEN** Server 以 Anthropic Key 与版本头向 `/gateway/v1/models` 发起 GET，已含末段 `/v1` 时不重复拼接
- **AND** 仅返回可用的 ID 字符串，保留原大小写及命名空间，不把供应商的其他字段变成连接设置

#### Scenario: Reject unusable inputs before any provider request
- **WHEN** 接口类型不受支持、地址不满足现有连接地址校验、引用的连接不存在，或没有可用 Key
- **THEN** Server 拒绝查询并指出输入问题，不向上游发请求，不放宽测试和保存原有的必填校验

### Requirement: List requests confine credentials to their intended destination

列表查询 SHALL 优先使用当前明确输入的临时 Key。未输入新 Key 时，仅允许由 Server 按连接 ID 取用该记录的凭据并确认草稿仍指向已保存的服务地址。查询 MUST NOT 通过改址或重定向把已保存的 Key 发送给其他服务。成功结果、失败反馈和日志均 MUST NOT 暴露临时或已保存的 Key、认证头或上游原始响应。此约束不改变原有测试与保存的凭据规则。

#### Scenario: Reuse the correct stored connection or supply a replacement
- **WHEN** 两条连接有同名模型，用户在第二条的原地址留空 Key 获取列表，再明确输入替换 Key 重查
- **THEN** 首次只使用第二条连接的已保存 Key，第二次只使用输入值；两次查询均不替换已保存凭据，不把已保存 Key 返回浏览器

#### Scenario: Reject a changed destination and prevent redirect forwarding
- **WHEN** 草稿指向另一服务地址且未填写新 Key，或上游要求重定向至其他地址
- **THEN** 改址留空时在请求上游前拒绝并提示提供 Key；重定向时不向目标转发认证请求，均允许回到手填

#### Scenario: Withhold reflected credentials
- **WHEN** 上游在错误、额外字段或候选 ID 中回显认证信息
- **THEN** 反馈与日志不泄漏凭据，带凭据的值不可作为候选返回；不把本次凭据用于过滤其他业务内容

### Requirement: Model list outcomes are bounded and independent of testing

列表查询 SHALL 区分成功空列表、认证或授权失败、列表接口不可用、连接失败与超时，按需取消并有界结束。失败后 MUST NOT 自动重试、切换协议、猜测其他服务地址或判定模型无法手填。

#### Scenario: Distinguish empty results from a failed list request
- **WHEN** 服务返回有效空列表、401/403、无此端点或不符合列表格式的响应
- **THEN** 仅有效空列表返回空结果，其他情况分别给出认证或权限问题、列表不可用等安全反馈，不报告测试连接成功或失败

#### Scenario: End pending requests
- **WHEN** 客户端取消、连接断开、所属服务关闭或查询超时
- **THEN** Server 中止或有界释放对应上游请求；仍在等待的客户端能看到超时反馈，未再次主动获取不会重发

### Requirement: Only unassigned saved model connections can be deleted

首页和项目内全局设置 SHALL 支持按连接唯一身份与用户确认的配置版本，原子删除本机当前用户模型库中的单条连接及其保存的 Key。服务端 SHALL 在提交时拒绝删除默认模型、任一角色显式指定的连接或最后一条连接。删除 MUST NOT 改动其他连接、分配、上下文设置、历史记录或供应商侧凭据，不得向客户端返回已保存 Key。

#### Scenario: Delete one of two connections with the same model ID
- **WHEN** 用户从首页删除一条未分配连接，另一条同名连接为默认模型
- **THEN** 无需启动项目；仅目标连接及其保存的 Key 从当前配置消失，其他连接仍可用，配置版本前进一次
- **AND** 从项目内重读和正常重启后结果一致，反向从项目内删除后首页重读也一致

#### Scenario: Protect assignments even for direct requests
- **WHEN** 用户直接请求删除默认模型、Main、TaskLead 或 Worker 单独指定的连接，或仅剩的连接
- **THEN** 服务端拒绝请求并说明原因，不自动清除分配、不替换连接、不清空模型库

#### Scenario: Reject outdated or failed changes
- **WHEN** 另一窗口已提交更改，或提交重复删除、目标不存在、输入无效或写入失败
- **THEN** 拒绝本次变更，保留最新已提交配置及其版本，不自动重试覆盖

### Requirement: Deletion preserves accepted calls and historical connection choices

删除连接 SHALL 保留使用该连接的在途调用及已接受的续接。任务和执行方案原有绑定 SHALL 继续按真实连接身份解析，MUST NOT 根据同名模型或新默认值自动改写。

#### Scenario: A selected connection is removed after public assignments change
- **WHEN** 用户调整全局分配后删除仍被任务或方案引用的连接
- **THEN** 已在执行的调用及已接受的续接仍用原连接，历史和用量可查
- **AND** 后续提案交接中使用失效连接时提示重选；已绑定任务需要该连接发起新调用时报告配置错误，不向其他模型发请求

### Requirement: Managed API keys support whole environment references

PiDone 托管连接 SHALL 在既有 API Key 字段接受普通密钥或完整的 `${VAR_NAME}`。按既有输入去除首尾空白后，引用名 MUST 匹配 `[A-Za-z_][A-Za-z0-9_]*`，不限制用途、前缀或后缀。保存引用时 SHALL 只校验语法并持久化引用本身，不要求变量已设置。普通密钥按原方式保存。非法引用或命令、表达式、嵌套和拼接输入 MUST NOT 被执行、求值、保存或作为普通密钥发送。

#### Scenario: Save and edit without resolving a variable
- **WHEN** 在服务环境尚未设置变量时保存 `${_gateway2}`，随后留空 Key 修改模型 ID
- **THEN** 两次提交都只保存同一引用；配置重读只返回凭据已保存状态；其他连接的普通密钥保持不变

#### Scenario: Reject unsupported syntax before use
- **WHEN** 保存、测试、查询列表或使用存量连接时遇到 `${}`、`${9X}`、`$NAME`、`${A:-B}`、`${${A}}`、`pre${A}`、`${A}${B}` 或命令形式
- **THEN** 拒绝该操作并提示输入问题，不执行命令、不发起上游请求、不覆盖旧配置

### Requirement: Resolve managed credentials once at the point of use

服务端 SHALL 对草稿和已保存连接统一处理测试、列表、Main、TaskLead、Worker、会话命名及其他托管模型调用。仅完整引用从服务进程环境取值，所得值仅作字面凭据，不允许下游再次解析。变量未设置、为空或仅空白时 SHALL 明确提示在启动 PiDone 的环境中设置变量，不发送该请求、不回退。凭据保护 SHALL 覆盖实际认证值，不得将解析值作为配置、诊断或凭据写入数据库。

#### Scenario: Use a custom name consistently
- **WHEN** 用户在草稿及保存后使用 `${gateway2}`，服务进程提供了该变量
- **THEN** 获取列表、测试与实际托管调用均按对应协议使用变量值认证，命名沿用所属请求的凭据，结果中看似引用或命令的字符不触发再次解释
- **AND** 留空复用凭据的列表查询仍拒绝更改服务地址，不通过重定向转发认证

#### Scenario: Isolate an unavailable reference
- **WHEN** 一条连接的变量缺失、为空或仅空白，另一条连接有效
- **THEN** 需要前者的操作在发请求前说明原因，已有配置仍可修改；后者可独立使用，包括显式替换无效旧凭据的有效草稿

#### Scenario: Protect the credential actually sent
- **WHEN** 上游在模型列表候选或错误中回显实际使用的密钥，包括调用进行中另行替换凭据的情况
- **THEN** 列表、错误反馈、公开事件和日志不泄露密钥，进行中的调用和排队续接不换凭据，下一次空闲新调用使用届时的有效配置
