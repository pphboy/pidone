# Spec Delta

## ADDED Requirements

### Requirement: Task reminder preference persists within the browser origin

工作台 SHALL 在浏览器本地保存用户明确选择的“任务提醒”开启或关闭状态。在浏览器存储可用时，刷新、关闭后重新打开同源工作台 SHALL 恢复最后一次成功保存的选择。范围 SHALL 是同一浏览器配置和同一源（协议、主机、端口），设置页 SHALL 说明选择由此浏览器和访问地址记住，清除网站数据后恢复默认关闭；MUST NOT 将其描述为所有项目、浏览器或设备共用的服务端配置。没有有效选择记录时 SHALL 默认关闭，即使浏览器已经授权系统通知也不能据此推断用户开启了提醒。

提醒偏好记录 SHALL 仅保存开启或关闭选择及必要的格式元数据；MUST NOT 保存通知权限、声音可用性、准备状态、音频对象、消息正文、去重记录或凭据。运行能力 SHALL 依据本次页面的浏览器状态判断。

存储不可读取或记录无效时，工作台 SHALL 以默认关闭继续运行；存储访问失败 SHALL 在通知设置中提供简短、可访问的说明。保存失败时 SHALL 保留用户对当前页面开关的操作效果，并说明此次选择未能记住、刷新可能恢复此前选择，MUST NOT 声称已经保存。存储问题 MUST NOT 阻断聊天或任务，MUST NOT 自动重试或转存到服务端。

#### Scenario: Remember an enabled preference across refresh and reopen
- **WHEN** 用户开启任务提醒，浏览器保存成功，随后刷新或在同一浏览器重新打开同源工作台
- **THEN** 开关恢复为开启，不要求用户再次切换开关
- **AND** 新消息的实际提醒方式按本次页面能力判断，读取历史不会补发提醒

#### Scenario: Remember a disabled preference despite existing permission
- **WHEN** 用户关闭任务提醒并保存成功，随后在通知权限已授权的浏览器中刷新或重新打开同源工作台
- **THEN** 开关保持关闭，后续消息不产生系统通知或提示音

#### Scenario: Start without a valid saved choice
- **WHEN** 浏览器没有提醒偏好记录、用户清除了网站数据，或已有记录无法解析为有效的开启或关闭选择
- **THEN** 页面正常打开，开关默认关闭，不申请权限或播放声音

#### Scenario: Another browser or origin has an independent preference
- **WHEN** 用户在一个浏览器和源下保存开启，随后使用没有该记录的另一浏览器配置或另一主机名、端口访问工作台
- **THEN** 新访问范围仍默认关闭，不从此前地址或服务端复制该选择

#### Scenario: A preference read fails
- **WHEN** 浏览器拒绝读取提醒偏好
- **THEN** 页面以提醒关闭继续运行，通知设置说明无法读取保存的选择，聊天和任务仍正常可用

#### Scenario: A preference write fails
- **WHEN** 用户切换任务提醒，但浏览器拒绝保存此次选择
- **THEN** 当前页面按用户本次选择开启或关闭，设置中说明选择未保存且刷新可能恢复此前选择
- **AND** 不自动重试或发送服务端配置请求，任务与消息继续正常工作

## MODIFIED Requirements

### Requirement: Browser alert controls reflect notification and sound capability

工作台 SHALL 将提醒控制放在统一设置的通知分类内，以一个“任务提醒”开关控制系统通知和提示音，分别显示两种只读能力，不增加逐方式开关。展开、切换分类、收起或查看设置 MUST NOT 改变提醒开关、申请系统权限或播放声音，也不保存或测试模型。页面初次打开或刷新后 SHALL 按浏览器保存的选择恢复开关，没有有效选择时默认关闭；浏览器授权与提醒开关 SHALL 分别表达。用户明确开启或点击“重新尝试”时，SHALL 申请所需通知权限并启用声音、播放一次短试听。准备期间 SHALL 显示等待反馈并防止重复启用，关闭再打开设置不得重复申请。

恢复已开启的选择时，系统 SHALL 读取当前通知权限并独立检查本页声音能力，MUST NOT 申请通知权限或播放试听。已授权的通知 SHALL 能对之后新到达的符合类型消息生效。浏览器允许本页声音时 SHALL 静默恢复声音能力；浏览器要求用户激活时 SHALL 保留开启选择并说明声音需要用户启用，复用已有“重新尝试”入口，不等待用户激活而持续显示准备中，也不把声音显示为可用。浏览器未授权、拒绝或不支持通知时 SHALL 如实显示，恢复偏好本身 MUST NOT 绕过权限限制。

关闭状态 SHALL 说明开启的后果，不把尚未启用显示为失败。开启后整体状态 SHALL 依据实际能力显示“已开启”“仅系统通知”“仅提示音”或“暂不可用”，各方式分别说明授权/可用性。任一能力被拒绝、不支持或执行失败时，另一项可用能力 SHALL 继续按规则工作，聊天和 Task 执行 MUST 正常继续。失败说明 SHALL 放在对应方式旁，拒绝通知时指引浏览器网站权限；可重试的失败或等待用户激活的声音 SHALL 提供明确用户触发的重新尝试，复用启用动作，不自动重试或绕过拒绝权限，也不为不支持的方式提供无效重试。关闭提醒 SHALL 停止此后消息的通知与提示音，不撤销历史消息或暂停任务。范围 SHALL 说明选择在当前浏览器和访问地址下保存，实际提醒仅在工作台页面保持打开时工作；通知即时生效，无模型保存依赖。

#### Scenario: The user enables alerts for the first time
- **WHEN** 用户从设置进入通知并开启任务提醒，允许通知且浏览器允许声音播放
- **THEN** 界面等待后显示两种方式可用并播放一次试听，此前页面加载和查看设置未弹出权限请求

#### Scenario: Notification permission is denied
- **WHEN** 用户拒绝系统通知权限，但声音已成功启用
- **THEN** 整体显示“仅提示音”，系统通知说明未授权并指引网站权限，新符合类型消息仍播放提示音，正文保留在会话

#### Scenario: Sound is unavailable while notifications are allowed
- **WHEN** 通知已授权但声音被阻止、不受支持或无法播放
- **THEN** 整体显示“仅系统通知”，声音状态及原因如实显示，新符合类型消息仍显示系统通知

#### Scenario: The user disables alerts and later refreshes
- **WHEN** 用户关闭提醒并成功保存，继续接收消息并刷新页面
- **THEN** 消息和任务继续更新，不播放提示音或显示新通知；刷新后仍保持关闭，不因已有通知授权自动启用

#### Scenario: Inspect reminder details without enabling them
- **WHEN** 没有已保存的开启选择，用户只打开设置、切换模型与通知并关闭，没有开启任务提醒
- **THEN** 提醒仍关闭，无权限请求、试听、模型写入或测试，关闭后焦点返回设置入口

#### Scenario: Retry unavailable channels explicitly
- **WHEN** 开启后存在可重试的能力失败或声音等待用户激活，用户点击“重新尝试”
- **THEN** 显示等待并防止并行重试，按当前浏览器权限重新准备能力及试听，反馈真实可用方式；失败或拒绝不显示为已完全开启

#### Scenario: Model settings cannot be read
- **WHEN** 模型配置查询失败，用户切换通知分类
- **THEN** 用户仍可查看、开启和关闭提醒并保存其浏览器偏好，通知不依赖模型查询或保存成功

#### Scenario: Restore allowed channels without a permission prompt or preview
- **WHEN** 已保存开启选择，用户重新打开页面，当前通知已授权且浏览器允许本页声音
- **THEN** 开关保持开启，两种能力可用，不申请权限、不播放试听或历史提醒
- **AND** 之后新到达的完整 Main `attention` 或 `completion` 消息仍按原规则提醒

#### Scenario: Restore while audio requires a user gesture
- **WHEN** 已保存开启选择，通知已授权，但重新加载后浏览器要求用户操作才能启用声音
- **THEN** 开关保持开启，整体显示“仅系统通知”，声音说明需要用户启用并提供“重新尝试”，不持续等待或自动试听
- **AND** 后续新符合类型消息可显示系统通知，点击“重新尝试”并成功启用声音后，两种方式都可工作

#### Scenario: Restore after notification permission changes
- **WHEN** 已保存开启选择，但重新打开页面时浏览器通知权限为未决定或已拒绝
- **THEN** 开关仍保持开启，通知能力依据本次权限显示；页面加载、查看设置或收到消息都不自动申请权限
- **AND** 可用的声音仍按原规则工作；需要申请权限时由用户明确触发“重新尝试”，已拒绝的权限仍指引浏览器设置
