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

模型连接 SHALL 由接口类型、API 地址、API Key 和模型 ID 定义，允许添加及编辑多个连接。接口类型 SHALL 仅为 Anthropic 或 OpenAI，支持兼容这些接口的第三方 HTTP(S) 地址；模型 ID SHALL 可直接填写。新建连接 SHALL 提供非空 Key，编辑未填写新 Key 时保留原值。应用管理的模型 SHALL 按用户约定声明支持现有图片等多模态输入及 Thinking，不提供高级能力开关。相同模型 ID 指向不同连接时 SHALL 能被分别选用。调用失败 SHALL 如实反馈，MUST NOT 静默换用其他模型或宣称已验证未实际测试的能力。

#### Scenario: Add a third-party connection
- **WHEN** 用户为第三方兼容服务填写受支持的接口类型、有效 API 地址、凭据和模型 ID
- **THEN** 系统能保存并选用该连接，不要求模型先出现在远端目录或用户配置能力开关

#### Scenario: Keep connections with the same model ID distinct
- **WHEN** 两个已保存连接使用相同模型 ID，但服务地址不同
- **THEN** 选择其中一个时，调用使用该连接对应的信息，不覆盖另一个连接

#### Scenario: Reject unsupported configuration
- **WHEN** 请求使用其他接口类型、无效 API 地址、空模型 ID 或新建连接未提供 Key
- **THEN** 服务端拒绝保存或测试，并说明具体输入问题

### Requirement: Roles inherit the global default unless explicitly overridden

启用全局配置后，Main、TaskLead 和 Worker SHALL 默认使用同一个默认模型；角色覆盖 SHALL 只影响被指定的角色，并允许使用不同接口和连接。所有 Worker SHALL 使用 Worker 角色的有效模型；Worker 的 Harness、Skills 与补充指令也由同一 Worker 角色配置决定，分工不另行选择预设或模型。改变默认模型 SHALL 影响继承它的角色，显式覆盖保持原选择。清除角色覆盖 SHALL 恢复继承。第一个模型 SHALL 在同一次保存中成为默认模型，不要求额外设置三个角色。

#### Scenario: Save the first model without assigning each role
- **WHEN** 用户首次保存一个模型
- **THEN** 默认模型和继承关系同时建立，三个角色均能使用它

#### Scenario: Override Worker on another interface
- **WHEN** 默认模型采用 Anthropic，而 Worker 显式指定一个 OpenAI 连接
- **THEN** Main 和 TaskLead 继续继承默认模型，所有新启动的 Worker 使用指定的 OpenAI 连接
- **AND** Worker 的 Harness 和补充资源按该角色当前配置加载

#### Scenario: Change the default and then restore inheritance
- **WHEN** Worker 已有覆盖，用户更换默认模型，随后将 Worker 改回使用默认模型
- **THEN** 更换默认时 Worker 保持覆盖，清除覆盖后 Worker 跟随当前默认模型

### Requirement: Existing supported configuration remains usable before global setup

尚未保存 PiDone 全局默认模型时，系统 SHALL 保留既有角色及 Pi 配置中受支持接口的解析，并如实区分既有配置和全局配置来源，不要求已经可用的用户重新配置才能继续使用。原配置文件 MUST NOT 被自动改写。全局配置一旦启用 SHALL 成为三个角色的模型来源；无效全局配置 MUST NOT 静默回退到旧配置或任意其他模型。缺少明确模型配置时 MUST NOT 仅因存在模型目录而任意选择一个模型。

#### Scenario: Continue using an existing supported model
- **WHEN** 尚无全局默认模型，但既有配置能解析出明确的、使用受支持接口且具有本地可用认证配置的模型
- **THEN** 原有调用继续可用，界面如实标明既有配置来源，不显示虚假的未配置阻断

#### Scenario: Make global selection authoritative
- **WHEN** 用户保存全局默认模型，而项目数据目录仍含旧角色或 Worker profile 模型字段
- **THEN** 后续新调用按全局默认和角色覆盖选择模型，旧文件保持原文

#### Scenario: Report unusable configuration instead of guessing
- **WHEN** 全局配置不可读取或引用无效，或既有模型使用不支持的接口
- **THEN** 系统提供具体配置错误及设置入口，不换用目录中其他模型继续执行

### Requirement: Stored credentials remain server-owned

已保存的模型凭据 SHALL 只保存在本地服务端的用户配置中，受到本机文件访问权限约束。配置读取、消息、事件和日志 MUST NOT 返回或记录凭据明文；浏览器 SHALL 只临时保存用户正在输入的 Key，不写入浏览器持久存储。编辑已保存模型时 SHALL 以已保存状态代替明文，不填写新 Key 表示保留原 Key。测试或调用中的失败反馈 SHALL 脱敏，不回显凭据。

#### Scenario: Edit without reading back the stored key
- **WHEN** 用户打开已保存模型并只修改模型 ID 或地址，未填写新 Key
- **THEN** 浏览器只得到 Key 已保存的状态，保存及测试在服务端使用该记录原有 Key

#### Scenario: Replace a key and receive an error
- **WHEN** 用户提交新 Key 测试或保存，服务端或上游返回失败
- **THEN** 反馈及公共日志不包含新旧 Key，失败保存不破坏原有凭据

### Requirement: New idle calls use current configuration without switching running calls

新建 Agent 及已有 Main、TaskLead、Worker 从空闲状态开始的新调用 SHALL 使用当时最新的有效模型配置，无需重启 Server 或新建 UI 会话。进行中调用及其已排队续接 SHALL 使用原模型完成或被用户停止。模型变更 MUST NOT 改变 Task、Scope、会话身份或丢弃已有上下文，也不批量改写历史事件及已结束 Worker 记录中的模型信息。界面和执行事件 SHALL 如实区分配置已保存与当前调用实际采用的模型；图片校验 SHALL 使用实际将接收该消息的模型。

#### Scenario: Update while Main is responding
- **WHEN** Main A 正在回复且已有续接，用户修改默认模型，同时空闲 Main B 开始新调用
- **THEN** A 及其已排队续接继续使用原模型，B 使用新模型
- **AND** A 完成或停止后，下一次从空闲开始的调用使用届时配置

#### Scenario: Reuse an idle TaskLead after another project updates settings
- **WHEN** 项目 A 的 TaskLead 已空闲，项目 B 修改其有效模型，随后用户继续 A 中同一 Task 对话
- **THEN** 该 TaskLead 的新调用使用更新后的模型，原 Task、Scope、会话与历史保持不变

#### Scenario: Create a Worker after updating its role
- **WHEN** Worker 角色模型已更新，TaskLead 后续委派新 Worker
- **THEN** 新 Worker 使用更新后的模型和当次选择的实际 Thinking 档位，先前 Worker 的记录不被回填

### Requirement: Connection tests use the current draft without saving it

用户 SHALL 能独立测试添加或编辑表单中的当前接口、地址、Key 和模型 ID。测试 SHALL 由本地服务端发起一次最小模型请求；只有实际获得有效模型响应才报告成功。测试 MUST NOT 保存草稿、改变默认或角色分配、创建 Agent/会话/Task，或执行工程工具。输入无效时 SHALL 在发起上游请求前拒绝。认证失败、模型不可用、连接失败及超时 SHALL 给出真实且脱敏的反馈；测试期限为 30 秒，关闭或取消测试时释放相应请求。失败后的再次测试 SHALL 由用户明确触发，不自动重试或切换接口。测试成功 SHALL 只表示该次输入能完成最小请求，不表示所有多模态、Thinking 或工具行为已经验证。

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

### Requirement: Managed OpenCode Go requests share a connection policy

PiDone 托管的 OpenCode Go 连接在测试与 Agent 调用中 SHALL 使用一致的建连策略，给可用但响应较慢的网络地址留出完成建连的机会。该策略 SHALL 遵守服务进程显式配置的 HTTP(S) 代理和 `NO_PROXY`，代理失败 MUST NOT 改为直连。其他模型连接的传输策略保持不变。

#### Scenario: Connect on a slower but usable address
- **WHEN** 测试或 Agent 调用同一 OpenCode Go 连接，第一个可用地址在原短窗口之后、改进后的建连窗口内完成连接
- **THEN** 修正后的路径允许该地址建立连接，无需重发模型请求，也不改变进程内其他连接的地址族策略

#### Scenario: Follow proxy configuration without bypass
- **WHEN** 支持的代理环境变量为 OpenCode Go 指定代理，且目标未被 `NO_PROXY` 排除
- **THEN** 测试与 Agent 调用均使用代理，代理失败时不直连
- **AND** 同一目标命中 `NO_PROXY` 排除规则时按直连策略处理
