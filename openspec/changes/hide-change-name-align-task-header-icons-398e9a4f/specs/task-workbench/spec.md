# Spec Delta

## MODIFIED Requirements

### Requirement: Inspect and separately copy real task identifiers

新旧任务详情标题下的标识区 SHALL 只列出任务实际保存的完整 Task ID 和对应纯图标复制操作，MUST NOT 提供独立的 Change Name 标签、值、复制入口或占位。看板卡片保留一键复制完整 Task ID 的纯图标操作。每次复制 SHALL 仅写入所选任务的原始 Task ID，按实际结果向用户反馈成功或失败；操作支持中英文可访问名称、悬停和键盘焦点提示、可见焦点与触屏热区。复制 MUST NOT 触发卡片打开、页签切换、会话切换或其他导航。

#### Scenario: Copy from a card and a detail header
- **WHEN** 用户从卡片复制 ID，再打开详情，以键盘或触屏复制 Task ID
- **THEN** 卡片和详情复制读回的均为 `T-fix-chat-sidebar-focus-ce581404`，无标签、空白或路径，成功提示对应刚操作的入口
- **AND** 详情在桌面和 360px 窄屏均可读到完整 ID，长值可换行；标识区只有 Task ID 一项，原有标题操作、页签、资料及 Change 阅读仍可达

#### Scenario: Compare an older pair of unrelated values
- **WHEN** 用户通过历史链接查看旧任务 `T-b0590b18eeed`，其实际变更名是 `task-15a54db68325`
- **THEN** 标识区仅显示并可复制 `T-b0590b18eeed`，旧卡片复制结果也仍是完整 Task ID
- **AND** 不改写或推算原变更名，用户仍可从「资料 → OpenSpec Change」阅读该任务的原变更

#### Scenario: Clipboard access fails
- **WHEN** 剪贴板不可用或写入被拒绝
- **THEN** 用户得到对应操作的可感知失败提示，不误报成功，原值仍可查看，焦点和当前上下文不被切走

### Requirement: Task detail actions belong to the selected task

Task 详情 SHALL 在标题右侧提供进入现有 TaskLead Chat 的入口；仅在有已确认原型时在任务页提供其名称、版本以及原有预览和导出。三个页签及任务级运行详情入口使用纯文字，验收内对话不关闭任务详情；详情操作采用纯文字或纯图标，不在同一按钮混搭（Worker 成员主体、原型与 OpenSpec Change 资料整行入口、原型阅读工具栏的模式切换除外），保留中英双语、可访问名称、图标悬停和焦点提示、可见焦点及足够热区。原运行详情 Dialog 保留任务级控件与内容，包括「使用的资料」中的记忆来源、索引、采集状态与 Skills，允许 Worker 主体作为独立的执行阅读入口，漏斗按钮与主体分开。

任务目标 SHALL 在摘要下方提供「查看全文」文字入口。任务资料 SHALL 以左侧类型图标、对齐的名称和右侧统一箭头构成整行按钮。团队日志 SHALL 保留整行阅读入口，将箭头置于时间旁，并在阅读区头部紧凑排列返回、标题与前后导航，保留当前筛选上下文。

标题右侧的对话、移入回收站、关闭 SHALL 按 A v1 使用等距、等大、同热区的纯图标，与整个标题块垂直居中，常态同色且透明无框。长标题 SHALL 只在左列换行。

#### Scenario: Align the title actions across shared detail views
- **WHEN** 用户从看板或任务演进打开任务详情，在简中或英文的桌面与 360px 窄屏下查看短标题或多行标题
- **THEN** 可用操作依次为对话、移入回收站、关闭，三者中心在同一水平线上并与标题块纵向中心对齐；标题完整可读，不流入按钮下方，按钮不换行、不挤压，页面不横溢
- **AND** 悬停或键盘聚焦时有相应提示，键盘焦点可见，仅移入回收站操作在这两种状态下用警示色区分，移出并失焦后恢复常态
- **AND** 验收页仍不显示顶部对话入口；已删除任务不显示移入回收站入口，对话入口如显示则禁用；管理操作在途时仍防止重复提交

#### Scenario: Inspect or act on the selected task
- **WHEN** 用户检查 Task、预览其附件、进入对话、打开运行详情或关闭详情
- **THEN** 入口始终使用当前 Task，不复制会话消息；没有原型时不显示空原型区
- **AND** 保留已删除任务限制、任务管理行为以及关闭回到发起控件的行为

#### Scenario: Open and return from either material
- **WHEN** 用户点击原型或 Change 行的图标、文字、行内空白或箭头，或聚焦后按 Enter 或空格
- **THEN** 对应资料在同一任务内打开，两类行的悬停、聚焦、选中反馈一致，只有当前资料标为选中；宽屏来源与阅读区并排，可直接切换
- **AND** 窄屏只显示当前阅读层；返回或 Escape 逐层退出，目录打开时先返回正文，退出阅读时恢复资料滚动位置及触发行焦点

#### Scenario: Read the full goal and a filtered record
- **WHEN** 用户从摘要下方查看全文并返回，或在团队筛选成员后打开某条日志并切换相邻记录
- **THEN** 目标全文沿用原阅读区并可回到文字入口，原标题旁不再有重复的眼睛按钮；日志导航限于当前筛选，返回保留筛选和阅读位置
- **AND** 中英文桌面与 360px、390px 窄屏下，长标题不遮挡入口，操作不重叠或撑宽页面

#### Scenario: Inspect task memory independently of Skills
- **WHEN** 用户通过团队页唯一的任务级运行详情入口打开「使用的资料」
- **THEN** 本 Task 的自动加载正文和主动读取快照标出来源，索引单列且无法展开为当时正文，已有快照仍可阅读
- **AND** 记忆与 Skills 分别处理加载和失败，可单独重试，不在打开运行详情前预取，不因刷新重置展开或日志阅读位置
