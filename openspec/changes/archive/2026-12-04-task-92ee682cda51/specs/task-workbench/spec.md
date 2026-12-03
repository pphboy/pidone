## MODIFIED Requirements

### Requirement: Chat previews can be tried before answering

Main Chat SHALL 保留既有说明图和新窗口入口。HTML 原型卡 SHALL 保留可操作画布；顶部仅提供标题、多方案时的文字切换和纯图标放大按钮。同排放不下时只让方案切换另起一行，控件不覆盖画布。目录与历史单文件原型继续可用；加载、不可用和渲染失败 SHALL 有就近反馈及既有可用的刷新恢复。下方的关联问题 SHALL 复用已有内嵌提问交互，允许单选附文字或纯文字、显式确认后提交。回答后同一预览只出现一次，修订在原位置显示。

#### Scenario: Move from a real user request to trying a prototype
- **WHEN** 用户发送需求，Main 发布带两个方案的原型并发出关联问题
- **THEN** 用户可在独立或并排 Chat 中直接操作原型，例如打开日志、返回列表和切换 A/B
- **AND** 切换或试用不会预选问题答案、发送消息或代替下方的确认发送

#### Scenario: Select something other than the visible variant
- **WHEN** 用户正在试 B，在问题卡中却选 A，并补充“默认展示日志”后确认发送
- **THEN** Chat 显示一次用户提交的 A 与补充意见，原问题收为已回答，Main 的文字反馈可读
- **AND** 若 Main 修订，原卡显示采用 A 的新内容；若只需确认选择，也不会在回复下复制一份原型

#### Scenario: Enlarge an interactive preview without leaving Chat
- **WHEN** 用户放大正在试用的 HTML 原型
- **THEN** 同会话打开具有标题和键盘操作的 Dialog，继承当前方案和桥接声明的视图；三个图标动作（放大、新窗口、关闭）有可访问名称和悬停及焦点提示
- **AND** Dialog 中切换的方案保留到 Chat；Esc 可关闭并回焦到触发器，保留聊天位置和原有消息及问题草稿

### Requirement: A detached preview gives the full viewport to the artifact

HTML 原型仅从 Dialog 提供真实新窗口入口，说明图沿用其原入口。从 Chat 打开独立窗口时，工作台 SHALL 呈现正在查看的同一预览、当前方案及可交接的试用视图。原型 SHALL 使用整个浏览器可视区，图片 SHALL 等比完整显示。所有 PiDone 控件 SHALL 浮在内容之上，每次打开窗口时预览菜单默认展开，支持切换、手动收起、键盘重新展开及 Esc 收起。原窗口的会话、问题与答案草稿继续可用。

#### Scenario: Open the selected view and return to the conversation
- **WHEN** 用户在 Chat 的 B 方案打开某任务的日志，再放大并从 Dialog 点击「新窗口打开」
- **THEN** 独立窗口打开 B 的同一任务及日志视图；首次展开的悬浮菜单提供方案切换、当前方案说明和对话入口
- **AND** 用户关闭预览后可在原 Chat 延续试用前的回答草稿，通过原问题提交一次选择

#### Scenario: Toggle PiDone controls over a prototype or picture
- **WHEN** 用户在桌面或窄屏中打开原型或图片，先收起菜单，再用键盘展开，最后按 Esc
- **THEN** 内容可视区域始终占满窗口；控件及说明不占用页头、侧栏或页脚空间，图片完整且保持比例
- **AND** 收起后有可聚焦的浮动入口，Esc 收起后焦点回到该入口。之后重新打开一个预览窗口时菜单仍默认展开

### Requirement: Interactive preview content is isolated from the workbench

Chat 内嵌、会话 Dialog、独立窗口与 Task 附件预览 SHALL 对 Agent 生成的内容使用相同的权限边界。原型内的演示操作仅影响试用视图；生成内容 MUST NOT 取得工作台文档、浏览器存储、模型凭据或本地执行接口的权限。目录预览、源码和导出 MUST 限于该入口获准读取的原型目录。普通 Markdown 和用户上传的 HTML/SVG 附件保持既有显示或下载语义。

#### Scenario: Inspect generated content without granting workbench privileges
- **WHEN** 用户在任一入口操作带脚本的交互原型
- **THEN** 原型可以运行自身的演示交互，但不能读取宿主会话、替用户提交答案或触发工程操作
- **AND** 普通用户附件仍按既有策略处理，附件扩展名本身不能开启可执行预览

#### Scenario: Open an unavailable preview
- **WHEN** 独立窗口的地址指向不存在或不属于指定会话的预览
- **THEN** 窗口如实提示预览不可用，不展示其他会话的内容
