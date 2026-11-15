# Spec Delta

## MODIFIED Requirements

### Requirement: Model settings use the selected refined B1 dialog

统一设置 SHALL 采用已确认的 T2 居中弹窗：桌面约 876px 宽且受可用视口限制，模型/通知/回收站保留约 500px 高度，Skills/Agent 使用同一约 560px 的资源内容高度。左侧约 114px，依次提供模型/Skills/Agent/通知/回收站五个分类，右侧模型页保留 B1 内容，约 300px 模型库及添加/编辑区域旁统一呈现默认、Main、TaskLead、Worker 四行分配。分类 SHALL 仅显示图标、名称与选中高亮，MUST NOT 显示“编辑中”“未配置”等状态标签。模型共享范围 SHALL 在模型页说明，MUST NOT 把当前页面通知描述为全局配置；回收站 SHALL 明确只属于当前项目。

连接详情 SHALL 集中在模型库，分配区不重复地址和模型编辑入口；显式覆盖角色 SHALL 显示“单独指定”，恢复继承后移除此标记。添加/编辑 SHALL 只提供接口类型、API 地址、API Key、模型 ID 及测试、保存、适用的取消操作，不显示高级选项或能力开关；编辑期间保存模型 SHALL 是唯一主操作，右侧完成操作隐藏。切换包括 Skills/Agent 在内的分类 SHALL 保留未保存模型表单、临时 Key 和测试状态。通知页 SHALL 仅呈现通知相关内容，用户通过“模型”分类返回原表单。关闭设置丢弃未保存模型草稿。保存任何模型成功后 SHALL 返回模型库并留在设置，允许继续配置通知；不自动发送消息。非编辑状态 SHALL 支持完成并关闭，角色选择提交后以服务端确认结果为准。

窄屏 SHALL 将五个分类改为可访问的横向导航、模型内容改为可滚动单列，长名称和地址不侵入相邻区域或撑宽页面；分类方向键与 Home/End SHALL 能访问全部五个分类，表单标签、测试反馈及 Escape 关闭 SHALL 可访问，关闭后焦点返回可用入口。原型的方案切换工具、示例数据及模拟测试 MUST NOT 成为正式界面内容。

#### Scenario: Configure one default model first
- **WHEN** 用户首次打开设置并保存默认模型
- **THEN** 只需填写一份四字段模型信息，三个角色自动继承，无需逐角色操作
- **AND** 保存前右侧没有与保存竞争的完成主按钮
- **AND** 保存后仍在设置中，用户可继续配置通知或主动关闭

#### Scenario: Identify and remove a Worker override
- **WHEN** 用户为 Worker 单独选择模型，随后恢复使用默认模型
- **THEN** Worker 行先显示所选模型及单独指定标记，恢复后显示使用默认模型并移除标记
- **AND** Main 和 TaskLead 的设置不因该操作改变

#### Scenario: Keep add and edit actions distinct
- **WHEN** 用户打开添加或编辑表单，进行测试后选择取消或保存
- **THEN** 测试不自动保存，取消不保存草稿，保存成功后模型库才更新；未保存值不能显示为已保存配置

#### Scenario: Use long connection details on narrow and desktop screens
- **WHEN** 用户在 1280×720 桌面或 360×720 窄屏使用包含长名称、长地址的设置
- **THEN** 模型库、四行分配、测试和保存均可访问，内容在所属区域换行或截断，页面不横向溢出

#### Scenario: Keep a model draft while checking notifications
- **WHEN** 用户已输入未保存的模型信息，切换通知、操作提醒，再通过“模型”分类返回
- **THEN** 通知页没有模型草稿状态或返回表单按钮，原四字段、临时 Key 和模型测试状态在返回后保留
- **AND** 未保存草稿未进入模型库，导航始终只有图标、当前五个分类名称及选中高亮

#### Scenario: Visit the recycle bin without losing a model draft
- **WHEN** 用户编辑模型时切换回收站，查看任务后返回模型
- **THEN** 原模型表单、临时 Key 和测试状态保留，回收站不要求先配置或保存模型

## ADDED Requirements

### Requirement: Project Skills and Agent settings have independent ownership

设置 SHALL 分别提供 Skills 与 Agent 两个项目级分类，不因模型未配置而阻止查看或维护资源。Skills 页 SHALL 管理项目目录库；Agent 页 SHALL 采用用户确认的 C 布局，平行呈现 Main、TaskLead、Worker，配置内容仅为所选 Skills 与“角色指令”，AGENTS.md 作为辅助文件名。所有 Worker SHALL 共用 Worker 一列。正式界面 MUST NOT 包含 Package 管理、Worker 预设、方案切换、演示数据或原型调试控件。

#### Scenario: Manage a Skill without selecting a role
- **WHEN** 用户直接进入设置的 Skills 分类
- **THEN** 可以新建、导入及管理项目 Skill 目录，无需先选择 Agent，操作不自动分配角色

#### Scenario: Inspect the three role configurations
- **WHEN** 用户进入 Agent 分类
- **THEN** 能看到三套独立的 Skills 选择与角色指令入口，Worker 选择适用于同项目所有 Worker，项目通用指令可就近查看

### Requirement: The Skill explorer keeps file actions in their owning directory

Skills 页 SHALL 以目录树和当前文件内容呈现资源，将根 SKILL.md 标为主说明、references 标为参考资料，同时保留实际路径可识别性。新增文件入口 SHALL 位于对应 Skill 或子目录旁，并在该位置就地输入名称；子目录入口 SHALL 自动确定目标目录。新建和导入整个 Skill SHALL 位于项目库层级，导入 SHALL 直接打开系统文件夹选择器。内容区 SHALL 聚焦文件查看、编辑和保存，来源、使用者等次要信息按需查看，不再在右上角提供脱离目录的新增文件动作。

#### Scenario: Add a reference from its folder
- **WHEN** 用户在参考资料目录旁点击新增并输入 notes.md
- **THEN** 文件在该目录下创建，输入在目录内完成，随后可以继续编辑同一新文件

#### Scenario: Import through folder selection
- **WHEN** 用户从项目库点击导入目录并在系统选择器中选定一个有效 Skill 文件夹
- **THEN** 完整目录进入项目库并可展开，不要求手填服务器路径，也不要求逐文件导入

#### Scenario: Switch file drafts without mixing them
- **WHEN** 用户修改两个文件，在文件和设置分类之间切换
- **THEN** 草稿属于各自原文件，修改状态可辨认，保存只更新对应文件；失败保留输入并提供真实反馈

### Requirement: Agent Skill selection reuses the project library

角色 Skills 选择 SHALL 只提供已有项目 Skill 的选择与预览，引用整个 Skill 目录，不在 Agent 页创建、导入、编辑或删除项目资源。取消选择 SHALL 只解除该角色引用。角色指令 SHALL 可单独编辑、保存或清空，保存后仍属于该角色。普通资源维护 MUST NOT 创建 Task、触发模型调用或自动发送用户草稿。

#### Scenario: Unselect for Worker while retaining the resource
- **WHEN** 用户取消 Worker 对某个共享 Skill 的选择
- **THEN** 项目目录及其他角色的选择保留，后续 Worker 可用清单更新，系统不删除支持文件或发起任务

#### Scenario: Edit Main supplementary instructions
- **WHEN** 用户保存 Main 的角色指令
- **THEN** 后台保存其 AGENTS.md，TaskLead 与 Worker 的内容不变；保存失败时原文和编辑输入保留

### Requirement: Resource deletion is contextual and explicit

项目 Skill、支持文件和子目录 SHALL 在对象旁的操作菜单提供删除，主说明不提供单独删除。确认框 SHALL 说明具体对象、永久删除的项目范围、实际使用该 Skill 的角色，以及目标内已有的未保存修改；整项删除 SHALL 说明导入来源保留。用户取消或 Escape SHALL 保持原数据，确认后以服务端最终事实更新，失败及结果未知不得当作完整成功或自动重发。

删除当前文件后 SHALL 回到仍存在的主说明，删除当前 Skill 后 SHALL 选中相邻项；删空后 SHALL 保留新建与导入入口。删除整项导致 Agent 原有预览失效时 SHALL 返回可用选择或概览，不显示另一项的内容冒充原目标。操作结束或取消后 SHALL 恢复合理键盘焦点。

#### Scenario: Review affected roles before deleting a shared Skill
- **WHEN** TaskLead 和 Worker 正在选择同一 Skill，用户触发删除整项
- **THEN** 确认框明确列出这两个角色；取消不改变数据，成功后从库和两者选择中同时移除

#### Scenario: Remove the final Skill and continue managing the library
- **WHEN** 最后一个项目 Skill 被成功删除
- **THEN** 页面呈现真实空态，新建与导入仍可操作，Agent 选择页也能处理空库

### Requirement: Resource views remain accessible on narrow screens

Skills 和 Agent 设置 SHALL 具有明确控件名称、可见键盘焦点及可访问的菜单、确认与返回操作。在 360px 视口中，Skills SHALL 先呈现目录，打开文件后使用可阅读的完整内容宽度，返回时定位原目录；三角色概览 SHALL 在自身区域保持可访问，不能撑宽整页。新增后 SHALL 可以继续编辑，删除后不可将焦点留在已移除节点。

#### Scenario: Create and return on a narrow viewport
- **WHEN** 用户在 360px 视口从 Skill 目录新增参考文件并保存，再返回目录
- **THEN** 内容区保持完整可用宽度，返回后原 Skill 可见且焦点合理，页面没有横向溢出

#### Scenario: Use a deletion menu with the keyboard
- **WHEN** 用户用键盘打开对象操作菜单并按 Escape，或打开删除确认后取消
- **THEN** 只关闭当前交互层并回到原入口，设置继续打开，资源和引用保持原值
