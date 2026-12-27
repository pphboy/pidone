# Spec Delta

## MODIFIED Requirements

### Requirement: Chat previews can be tried before answering

Main Chat SHALL 保留既有说明图和新窗口入口。HTML 原型卡 SHALL 保留可操作画布；顶部仅提供标题、多方案时的文字切换以及右侧依次排列的「在新窗口打开」「放大预览」纯图标。同排放不下时只让方案切换另起一行，长标题让位于操作，控件不覆盖画布。放大 SHALL 打开同会话居中留边的 Dialog，最大 1040 × 720 CSS px，顶部将放大换成关闭，保留另开入口；不叠加任务资料工具栏。目录与历史单文件原型继续可用；加载、不可用和渲染失败 SHALL 有就近反馈及既有可用的刷新恢复。下方的关联问题 SHALL 复用已有内嵌提问交互，允许单选附文字或纯文字、显式确认后提交。回答后同一预览只出现一次，修订在原位置显示。

#### Scenario: Move from a real user request to trying a prototype
- **WHEN** 用户发送需求，Main 发布带两个方案的原型并发出关联问题
- **THEN** 用户可在独立或并排 Chat 中直接操作原型，例如打开日志、返回列表和切换 A/B
- **AND** 切换或试用不会预选问题答案、发送消息或代替下方的确认发送

#### Scenario: Select something other than the visible variant
- **WHEN** 用户正在试 B，在问题卡中却选 A，并补充“默认展示日志”后确认发送
- **THEN** Chat 显示一次用户提交的 A 与补充意见，原问题收为已回答，Main 的文字反馈可读
- **AND** 若 Main 修订，原卡显示采用 A 的新内容；若只需确认选择，也不会在回复下复制一份原型

#### Scenario: Enlarge an interactive preview without leaving Chat
- **WHEN** 用户在独立或并排 Chat 中进入原型子页面、填写未提交内容并放大
- **THEN** 居中弹窗按工作台可用空间留边，不限于 Chat 列宽且不占满工作台；延续当前方案、页面及输入；图标有简中及英文可访问名称、悬停与键盘焦点提示、可见焦点和足够热区
- **AND** Dialog 中切换的方案保留到 Chat；Esc 或关闭按钮回到原消息并回焦放大入口，保留原有消息及问题草稿和待发附件
- **AND** 从卡头或 Dialog 打开的真实新窗口保留该预览版本、当前方案及原型声明的有效视图标识，不交接未提交输入或聊天草稿

#### Scenario: Inspect the active directory variant only when expanded
- **WHEN** 用户放大正在试用的目录原型，切换到另一方案，或放大历史单文件原型
- **THEN** 卡片和弹窗正常试用时不显示文件目录、源码、比例、刷新、导出或「更多」工具栏，单方案不显示切换控件；原卡仍能前往当前方案实际关联的任务
- **AND** 试用、切换方案和另开不修改文件，不虚构单文件的目录能力；说明图沿用原行为

### Requirement: A detached preview gives the full viewport to the artifact

Chat HTML 原型卡、任务详情的原型预览及只读源码 SHALL 均可直接从当前阅读区或其放大弹窗头部在真实浏览器新窗口或标签页打开当前原型。独立窗口 SHALL 仅运行当前项目、来源、版本和方案的原型，画布占满可视区；MUST NOT 展示工作台、其他预览、方案菜单、说明浮层、回到对话或任务入口、文件树、源码及管理工具。仅交接原型声明的合法短视图标识，不能复制输入、聊天或问题草稿；两窗独立操作。说明图保留原入口、等比完整显示及可收起的浮动工具。

#### Scenario: Open the selected view and return to the conversation
- **WHEN** 用户在 Chat 的 B 方案打开某任务的日志后，从卡头直接另开，或先放大再从 Dialog 点击「在新窗口打开」
- **THEN** 两条路径均只在外窗运行 B 的同一任务及日志视图，不要求先放大或先关闭弹窗；外窗无 PiDone 操作浮层，不能反向控制原窗口
- **AND** 外窗里的修改不回写；关闭外窗后原卡或原弹窗仍在原状态，用户可在原 Chat 延续回答草稿并通过原问题提交一次选择

#### Scenario: Run the current task prototype while inspecting it
- **WHEN** 用户从任务资料的渲染效果或只读源码分别直接另开，或先放大再另开
- **THEN** 四条路径均运行该任务当前引用版本的原型而非源码；有有效声明时交接对应试用位置，没有时从该原型入口开始，不套用其他原型的视图
- **AND** 外窗与原页操作互不影响；原页不切模式、不换文件、不重置滚动、比例或画布输入，也不关闭原弹窗

#### Scenario: Refuse a mismatched prototype rather than substituting another
- **WHEN** 外窗请求的预览已修订且原版本不可用、方案不存在、任务未引用指定版本、来源不符或文件已移走
- **THEN** 就近明示不可用，不展示其他项目、会话、任务、默认方案或最新版本的替代内容；原页仍可返回或继续操作

#### Scenario: Toggle PiDone controls over a prototype or picture
- **WHEN** 用户在桌面或窄屏打开原型或说明图，尝试用键盘查看预览工具并按 Esc
- **THEN** 原型窗口只有运行画布，没有可展开的 PiDone 工具；说明图始终等比完整显示，默认展开的浮动菜单可手动收起和用键盘展开，控件及说明不占用页头、侧栏或页脚空间，既有切换和对话入口可用
- **AND** 收起后有可聚焦的浮动入口，Esc 收起后焦点回到该入口。之后重新打开说明图窗口时菜单仍默认展开

### Requirement: Expand and restore materials in the same workbench

任务详情的 OpenSpec Change、原型及其只读源码 SHALL 可从普通阅读一键放大到工作台内居中留边的 Dialog，关闭后回到当前空间适用的普通阅读；OpenSpec 不提供运行原型的外窗入口。Chat「查看提案」中的相同资料 SHALL 保留原来一键放大到整个工作台及还原的行为。放大时 SHALL 只提供同一任务或同一提案实际具有的资料选择；选择新资料不退出放大，还原仍读当前项。工具栏以单行为主，窄屏优先保留打开及退出操作，次要操作按需查看。操作 SHALL 使用纯图标、简中及英文可访问名称、悬停与键盘焦点提示、可见焦点和足够热区；资料、章节、文件、方案、页签和比例值仍用可读文字表示。

#### Scenario: Move between a prototype and a change while expanded
- **WHEN** 用户从某任务或某提案的原型放大，切换到该来源的 OpenSpec 并选中一个文件，再还原
- **THEN** 任务弹窗居中留边，提案放大仍使用整个工作台；均不受原抽屉、普通提案弹窗或并排 Chat 列宽限制，还原后对应文件及段落仍在，来源选中项随之更新
- **AND** 有多个原型时能辨认并选择实际引用；没有原型或没有 Change 时不提供相应空入口，也不改读其他任务、归档或提案中的同名资料

#### Scenario: Unwind a temporary layer before leaving the reader
- **WHEN** 用户在放大的阅读区内展开菜单或临时文件目录，随后逐次按 Escape
- **THEN** 首次只关闭最上层菜单或临时目录并回焦；无临时层时下一次还原普通阅读并回焦当前放大入口，再按来源原有层次返回，不一次关闭父详情或切换会话
- **AND** 在原型画布内触发退出也不跳层；还原后保留原来源位置、提案团队和人工验收选择，不发起作答、发送、创建或变更请求

#### Scenario: Read a compact toolbar and navigate files without shrinking content
- **WHEN** 用户在桌面、并排或 360 / 390 CSS px 窄屏查看长标题的任务原型或 OpenSpec，并打开文件目录或章节菜单
- **THEN** 任务原型左侧切换预览和源码，右侧依次提供比例、刷新、更多、另开、放大或关闭；在源码模式，另开操作明确指向运行原型。图标和比例垂直居中，操作不重叠、不撑宽页面
- **AND** 桌面单行工具栏、普通文件行、章节行分别以 38、26、28 CSS px 为紧凑参照；长内容或触控需要时可适配，正文不因此缩小，目录选择、来源版本与只读状态可辨，章节能定位当前文件的标题

### Requirement: Scale reading content independently from screen space

工作台 SHALL 在任务、提案阅读区对原型渲染、只读源码、OpenSpec 内容分别提供 75%–150% 的局部缩放和一键恢复 100%。默认 100%，区域放大不替用户改变比例，缩放不改变外层工作台、工具栏或目录的大小。对同一在用原型，放大、还原、改变比例 MUST NOT 重置当前页面和未提交输入。Chat 消息卡及其预览弹窗不提供任务阅读比例工具。

#### Scenario: Choose a scale without changing the surrounding workspace
- **WHEN** 用户在资料原型中进入子页面并输入未提交文字，放大、调整到 125% 后还原，再恢复 100%
- **THEN** 页面和输入仍在，渲染区按比例显示，缩放后的控制点仍可准确操作；还原区域不等于恢复 100%
- **AND** 放大源码或 Spec 不影响另两种内容的比例，达到上下限不能继续越界，不自动缩小内容来迁就窄屏

#### Scenario: Enlarge the file being read rather than the running page
- **WHEN** 用户在任务详情以 125% 阅读 `style.css` 的中段，放大并关闭阅读弹窗
- **THEN** 放大和还原后仍显示同一版本的只读 `style.css`、125% 和原阅读位置，预览画布的页面、输入和独立比例仍保留
