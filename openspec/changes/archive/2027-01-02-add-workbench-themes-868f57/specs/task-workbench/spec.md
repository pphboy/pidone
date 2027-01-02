# Spec Delta

## ADDED Requirements

### Requirement: Workbench theme follows the system or an explicit browser preference
工作台 SHALL 仅在「全局设置 → 外观 / Global settings → Appearance」提供主题选择。三个带预览图和文字标签的互斥单选项依次是「跟随系统、浅色、暗色 / Follow system, Light, Dark」。选择 SHALL 即时应用，标明当前生效的明暗及是否随系统变化。偏好按同一浏览器和来源（协议、主机、端口）保存，首页与所有项目共用，MUST NOT 写入项目或服务端配置。

#### Scenario: First use, upgrade or cleared preference
- **WHEN** 首次使用、升级后未选过主题，或清除网站数据后重新打开首页或直接打开项目
- **THEN** 默认选中跟随系统；系统偏好暗色时首屏即为暗色，否则为浅色，不先明显闪出相反主题
- **AND** 外观页说明浏览器内的共用范围；系统变更时，无需打开设置，当前界面随之更新，所选模式仍为跟随系统

#### Scenario: Choose and undo a fixed mode
- **WHEN** 用户在外观页点击或点按浅色或暗色的预览图或标签，或用 Tab 进入单选组并用方向键改选
- **THEN** 留在当前外观页，无需保存或二次确认；只有所选模式带单选标记，辅助技术可识别名称和选中状态，当前明暗说明与界面一致，即使此次仅模式变化也更新说明
- **AND** 固定模式下系统明暗变化不影响界面；重新选择跟随系统立即采用当时的系统偏好，后续变化自动生效

#### Scenario: Reopen at the same address
- **WHEN** 用户在首页或项目中选定主题且保存成功，随后刷新、重开或在同一浏览器同源打开另一项目或首页
- **THEN** 恢复上次所选模式，而非将跟随系统时的实际明暗当作固定值；固定模式即使与系统不同也从首屏生效，暗色无明显白闪
- **AND** 其他来源不借用此选择，更改语言与主题互不改写

#### Scenario: Storage is unavailable
- **WHEN** 无法读取主题偏好，或用户的选择不能保存到浏览器
- **THEN** 无法读取时按跟随系统开始，仍能在当前页即时切换；无法保存时外观页明确说明只在本页有效，不声称已记住
- **AND** 当前页关闭再打开设置仍反映本页选择；刷新只依据实际可读的偏好或默认规则

### Requirement: Theme changes preserve work and content
用户改选或系统触发的主题变化 SHALL 原位更新 PiDone 自有界面，不刷新或导航、不重置工作状态、不触发业务提交或中断执行。PiDone MUST NOT 通过反色、重绘或注入样式强制改变图片、截图、视频、嵌入原型等原件的颜色。

#### Scenario: Switch while working in split Chat
- **WHEN** 聊天中有未发送草稿和附件，旁边的看板已筛选并滚动，任务仍在执行，用户打开外观选择另一主题并关闭设置
- **THEN** 原会话、草稿、待发附件、并排布局、筛选与各自阅读位置保留；没有自动发送或切换任务，后续更新仍正常到达

#### Scenario: Switch while editing or reading
- **WHEN** 用户带着未保存的设置表单往返外观页，或系统在用户编辑记忆或阅读日志时切换明暗
- **THEN** 原有输入、选择、所在阅读位置和在途操作保持；系统变化不抢焦点或关闭弹窗，原有放弃、保存及关闭保护不变

#### Scenario: Distinguish host interface from original material
- **WHEN** 用户在任务验收、聊天或资料阅读区查看媒体、原型、代码或原始日志并改变主题
- **THEN** 宿主工具栏、说明、源码和日志阅读样式适配当前主题，原文与证据内容不改；媒体和沙箱画布保留自身呈现及交互，不因宿主切换而重新加载

## MODIFIED Requirements

### Requirement: Gear settings use responsive category navigation
项目弹窗 SHALL 以文字标明并支持切换「项目设置」与「全局设置」。项目范围只包含模型用量、Agent、回收站、导出任务；全局范围在两个入口中均为模型、Skills、MCP、外观、通知、语言、服务日志、关于。切换范围或分类不离开弹窗；长内容可滚动。导航与正文 SHALL 共用当前主题的弹窗底面，以留白分隔，不用独立整块灰底或贯穿竖线；只有当前分类常驻高亮，浅色为白底与浅灰蓝高亮，暗色为深色底与可辨的灰蓝高亮，范围选中态及各控件悬停和键盘焦点可辨。

#### Scenario: Desktop settings
- **WHEN** 用户在桌面以中文或英文打开或切换设置分类
- **THEN** 左侧导航图标等宽且不被挤压，完整标签单行显示，模型列表与分配区双栏对齐，模型配置作用范围可见

#### Scenario: Narrow settings
- **WHEN** 用户在 360px 窄屏打开设置并浏览分类
- **THEN** 分类维持单行横向滚动，键盘聚焦屏外分类时自动使其可见，模型列表与分配区上下排列，弹窗不超出视口且关闭与内容控件可达
- **AND** 范围切换可用键盘操作，方向键与 Home/End 可访问当前范围全部分类

#### Scenario: Switch categories while editing
- **WHEN** 用户带着未保存的表单或聊天草稿切换范围或分类，或在语言页更改语言
- **THEN** 切换不提交且未保存内容不丢失；关闭设置后焦点返回原入口或仍可用的齿轮

#### Scenario: Read the same global settings from each entry
- **WHEN** 用户从首页或项目成功保存共享配置，之后从另一入口打开相同分类并读取
- **THEN** 入口读取同一份已保存值，不创建或覆盖项目副本；浏览器偏好仍按浏览器和访问地址，服务日志仍按 PiDone 进程

#### Scenario: Reach About from either settings entry
- **WHEN** 用户从首页齿轮进入全局设置，或从项目齿轮进入后切到全局设置
- **THEN** 「关于 / About」是「服务日志 / Service logs」之后的最后一个全局分类，可用指针或键盘选中；360px 下正文不产生横向溢出
- **AND** 不新增其他入口；首页仍默认打开「模型」，项目齿轮仍默认打开「项目设置 → 模型用量」

#### Scenario: Read the selected export category
- **WHEN** 用户用键盘或指针在简中或英文的桌面、360px 或 390px 窄屏选择项目设置最后一项
- **THEN** 入口保留原图标和顺序，名称为「导出任务 / Export tasks」，完整文字单行位于选中底色内，不截断或盖住相邻内容

#### Scenario: Reach Appearance only from global settings
- **WHEN** 用户在简中或英文的桌面、360px 或 390px 窄屏从任一齿轮进入全局设置并选择「外观 / Appearance」
- **THEN** 在同一弹窗可操作全部三个预览选项，标签、选中标记、当前明暗和必要提示可读，无正文或页面横向溢出；关闭后回到可用入口
- **AND** 顶栏没有主题快捷入口，项目设置不增加外观分类，工作台没有模拟系统切换栏

### Requirement: Existing workbench surfaces share presentation conventions

首页、首次引导、项目状态、看板、聊天、任务详情与验收、运行数据、项目文件、记忆库及设置 SHALL 共用当前主题，使用一致的表面、边框、文字层级和焦点反馈。浅色沿用灰蓝主题和深灰主按钮；暗色采用炭灰工作区、稍亮的内容面和对比清楚的主按钮。执行状态 SHALL 保留绿色和可读状态文字。操作图标和头像 SHALL 保持源图形比例。设置和运行数据窗口 SHALL 在视口内居中，窄屏侧边留白一致。任务详情 SHALL 继续从右侧打开。

本规格中针对普通界面表面和交互反馈的白底、浅色、浅灰蓝等明度描述 SHALL 作为浅色基准；暗色下使用具有相同层次和含义的主题色。此约定不改变品牌图原色、内容原件或强制颜色模式下的系统反馈。

#### Scenario: Compare normal and narrow workbench surfaces
- **WHEN** 用户在桌面和 360px 窄屏打开看板、聊天、详情和设置
- **THEN** 相同用途的控件呈现一致的颜色、边框和焦点反馈，标题与所属内容左边缘对齐
- **AND** 看板、聊天和文件树中的图标以及 Agent 头像保持原始比例

#### Scenario: Open centered dialogs from their existing entries
- **WHEN** 用户依次打开设置或任务详情里的运行数据窗口
- **THEN** 窗口居中，标题与关闭入口紧凑且可见，窄屏两侧留白一致
- **AND** 长内容可在窗体内滚动，关闭后返回原操作上下文和可用焦点入口

#### Scenario: Inspect titles across dialogs and the task drawer
- **WHEN** 用户在桌面或窄屏打开设置、运行数据、任务详情、资源弹窗或图片预览
- **THEN** 顶栏统一为 36px 单行，浅色使用纯白背景、暗色与窗体深色底面一致，底部没有分隔线，标题和关闭入口分别在左右两端
- **AND** 长标题在单行省略并保留可访问全名，副标题或任务上下文在正文呈现，原有关闭方式和焦点契约继续适用

#### Scenario: Read and operate themed surfaces
- **WHEN** 用户分别在浅色与暗色下查看同一工作台、打开菜单和提示、使用键盘或指针移动到不同控件
- **THEN** 正文、辅助文字、表单、代码、日志与状态反馈在各自底面上清晰可读，选中、未读、悬停、按下、禁用与键盘焦点可区分；状态不只依赖颜色，标签保持相同身份映射
- **AND** 已有页面布局、浮层位置与操作保持，菜单、提示、对话框及遮罩与所在页面的主题协调，内容不因主题变化发生布局跳动

### Requirement: Settings use flat lists and shared controls
设置正文 SHALL 使用当前主题的平面列表、细分隔线及对齐的工作台控件，浅色为白底，暗色与弹窗底面一致，不使用卡片包裹普通配置分组；保留现有提示、错误及必要日志容器层级，样式不影响其他工作台界面。

#### Scenario: Inspect model and notification settings
- **WHEN** 用户查看模型列表、分配下拉、模型编辑表单、通知开关及能力状态
- **THEN** 列表和分组易于扫描，字段边缘对齐，按钮、输入、选中及焦点反馈与工作台语言一致，原有操作与状态文字完整保留

### Requirement: Task details reflow to available space

看板 SHALL 打开对应 Task 的共用详情。「任务 / 团队 / 验收」页签在通常详情布局中常驻，支持指针、方向键、Home 和 End。三个页签默认宽度 SHALL 为 520 CSS px，不超过视口，共用突出标题的紧凑头部和靠左的纯文字分段页签。打开目标全文、Change、原型或日志正文后，普通阅读抽屉可扩至 1120 CSS px，不超过视口；空间足够时来源与阅读区并排，空间不足时显示当前内容且能返回来源，文件目录按需打开。任务页并排阅读 SHALL 区分来源栏与当前资料，浅色采用浅灰来源栏和白底当前行，暗色采用深色来源栏和稍亮的当前行。普通资料阅读工具 SHALL 在空间足够时与页签同排，空间不足时独立成行。主动放大 Change 或原型阅读区时可临时覆盖普通详情。布局按实际可用空间适配，不按设备或缩放标签判断、不靠缩小字号。

#### Scenario: Switch ordinary tabs without moving the header
- **WHEN** 同一任务、内容和可用空间不变，用户在未展开阅读或对话的三个页签之间切换
- **THEN** 抽屉宽度、标题与右侧操作、页签位置及正文区域起点保持一致，验收不再单独加宽或隐藏阶段、暂停原因等任务信息
- **AND** 任务标题最突出，右侧可用的对话、移入回收站、关闭图标依次排列并对齐标题块中心；下方第一行是完整可选的 Task ID、复制入口及标签，第二行是状态、阶段、累计时长和运行详情；不展示独立 Change Name 行，不为缺失项留空栏，不以多余分隔线隔开各行
- **AND** 长标题、长 ID、多标签或窄屏允许自然换行，不截断标识或遮挡操作；暂停原因、回收站状态及操作反馈按实际情况保留
- **AND** 页签以靠左的紧凑分段组呈现，浅色为浅底组和白底当前项，暗色为深底组和稍亮的当前项，当前项强调文字，不再用横贯抽屉的长下划线；切换时选中态与键盘焦点分别可辨，团队及验收正文沿用原布局

#### Scenario: Open a task or change available space
- **WHEN** 用户新打开或切换 Task，或通过浏览器放大、调整窗口、并排 Chat 改变空间
- **THEN** 从待审核卡或审核提醒进入对应验收页，其他普通新开或切换默认进入任务页；仅尺寸变化不切换 Task、当前页签或所读内容，标题及退出入口仍可操作

#### Scenario: Read materials alongside the task overview
- **WHEN** 用户在空间足够的任务页打开原型、切换只读源码或改读 OpenSpec Change
- **THEN** 左侧为当前主题的任务概览，右侧为阅读区，两侧独立滚动；只有当前资料以整行底色突出，悬停或聚焦其他行不转移选中态
- **AND** 阅读工具位于页签右侧，与分段页签同排居中，不重复占行或遮挡正文；再次激活当前行可收起阅读并回焦
- **AND** 资料选择只影响对应的阅读目标，抽屉样式不改变原型画布、源码、内部文件目录或文档正文的样式与交互

#### Scenario: Read with limited space
- **WHEN** 简中或英文的任务资料阅读区放不下同排的页签与工具，或在 360 / 390 CSS px 窄屏查看资料
- **THEN** 工具栏在页签下方独立成行，单栏保留可见返回入口；操作不重叠、不撑宽页面，悬停与键盘提示、可见焦点及触控热区保留
- **AND** 预览与只读源码、局部缩放、放大还原、资料切换以及适用的另开和导出仍可用；放大后沿用原有独立工具栏，还原按当前空间布局

#### Scenario: Return to the execution log tab
- **WHEN** 用户从团队切到任务再返回，或反向切换后回任务页
- **THEN** 不重新打开详情；保留任务阅读选择和位置、团队成员条位置、筛选、单条阅读选择及阅读位置；首次进入团队仍一键显示最近日志
- **AND** 仅当前页签的展开状态影响宽度；返回已展开的阅读页仍按阅读布局显示

#### Scenario: Return one step from a reader
- **WHEN** 用户通过返回或 Escape 退出任务中的目标、Change、原型或日志正文
- **THEN** 返回来源时恢复默认宽度，保留原页签、相关文件选择及阅读位置，恢复触发入口焦点；临时目录打开时先返回正文，大屏先还原普通阅读
- **AND** 不关闭整个任务或切换对话

### Requirement: Run details align the shared dialog header with all three panels

「运行详情」SHALL 采用工作台通用 Dialog 的单行标题栏和纯图标关闭按钮。任务说明置于顶栏下；标题、说明、页签组和三个页签的主内容沿同一左边缘起排。各页 SHALL 使用一致的文字层级、间距和分隔线，区分分区标题、字段标签、值和说明。

#### Scenario: Compare the header and switch panels
- **WHEN** 用户从时长旁打开运行详情，在视口充足的桌面依次切换「Token 用量」「执行与交付」「使用的资料」并滚读正文
- **THEN** 弹窗保持 1000 × 486 CSS px，顶栏为 36px 单行、浅色白底或暗色窗体底面、无底线，左右内距各 12px；标题居左，右侧关闭按钮的尺寸、图标、悬停和键盘焦点反馈与通用 Dialog 一致，滚动时仍可用
- **AND** 切页后主内容起点不偏移；任务合计和逐成员用量仍在左右两侧直接对照，资料仍可按需读取和展开

#### Scenario: Read on a narrow viewport and return
- **WHEN** 用户在 360px 或 390px 宽的视口用简中或英文界面查看任一页签，使用键盘切页，再点关闭或按 Escape
- **THEN** 弹窗两侧各留至少 16px，标题、说明、页签组及正文的左内距均为 12px，页签可换行且可操作，页面、弹窗和正文无横向溢出
- **AND** 只关闭运行详情并回焦实际入口，原详情的阅读位置、成员列表位置、日志筛选与展开状态保留
