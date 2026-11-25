## MODIFIED Requirements

### Requirement: Project Skills and Agent settings have independent ownership

设置 SHALL 分别提供 Skills 与 Agent 两个分类，不因模型未配置而阻止查看或维护资源。Skills 页 SHALL 管理同一系统用户共享的 PiDone 全局目录库并说明范围；Agent 页 SHALL 采用用户确认的 C 布局，平行呈现 Main、TaskLead、Worker，配置内容仅为所选 Skills 与“角色指令”，AGENTS.md 作为辅助文件名。所有 Worker SHALL 共用 Worker 一列。正式界面 MUST NOT 包含 Package 管理、Worker 预设、方案切换、演示数据或原型调试控件。

#### Scenario: Manage a Skill without selecting a role
- **WHEN** 用户直接进入设置的 Skills 分类
- **THEN** 可以新建、导入及管理全局 Skill 目录，无需先选择 Agent，操作不自动分配角色

#### Scenario: Inspect the three role configurations
- **WHEN** 用户进入 Agent 分类
- **THEN** 能看到三套独立的 Skills 选择与角色指令入口，Worker 选择适用于同项目所有 Worker，项目通用指令可就近查看

### Requirement: The Skill explorer keeps file actions in their owning directory

Skills 页 SHALL 以目录树和当前文件内容呈现资源，将根 SKILL.md 标为主说明、references 标为参考资料，同时保留实际路径可识别性。新增文件入口 SHALL 位于对应 Skill 或子目录旁，并在该位置就地输入名称；子目录入口 SHALL 自动确定目标目录。新建和导入整个 Skill SHALL 位于全局库层级，导入 SHALL 直接打开系统文件夹选择器。编辑和新增文件前 SHALL 清楚说明改动会影响共享安装的项目。内容区 SHALL 聚焦文件查看、编辑和保存，来源、使用者等次要信息按需查看，不再在右上角提供脱离目录的新增文件动作。

#### Scenario: Add a reference from its folder
- **WHEN** 用户在参考资料目录旁点击新增并输入 notes.md
- **THEN** 文件在该目录下创建，输入在目录内完成，随后可以继续编辑同一新文件

#### Scenario: Import through folder selection
- **WHEN** 用户从全局库点击导入目录并在系统选择器中选定一个有效 Skill 文件夹
- **THEN** 完整目录进入全局库并可展开，不要求手填服务器路径，也不要求逐文件导入

#### Scenario: Switch file drafts without mixing them
- **WHEN** 用户修改两个文件，在文件和设置分类之间切换
- **THEN** 草稿属于各自原文件，修改状态可辨认，保存只更新对应文件；失败保留输入并提供真实反馈

### Requirement: Agent Skill selection reuses the project library

角色 Skills 选择 SHALL 只提供全局库中已安装的 Skill 的选择与预览，引用整个 Skill 目录，不在 Agent 页创建、导入、编辑或删除全局资源。取消选择 SHALL 只解除该角色引用。角色指令 SHALL 可单独编辑、保存或清空，保存后仍属于该角色。普通资源维护 MUST NOT 创建 Task、触发模型调用或自动发送用户草稿。

#### Scenario: Unselect for Worker while retaining the resource
- **WHEN** 用户取消 Worker 对某个共享 Skill 的选择
- **THEN** 项目目录及其他角色的选择保留，后续 Worker 可用清单更新，系统不删除支持文件或发起任务

#### Scenario: Edit Main supplementary instructions
- **WHEN** 用户保存 Main 的角色指令
- **THEN** 后台保存其 AGENTS.md，TaskLead 与 Worker 的内容不变；保存失败时原文和编辑输入保留

### Requirement: Resource deletion is contextual and explicit

全局 Skill、支持文件和子目录 SHALL 在对象旁的操作菜单提供删除，主说明不提供单独删除。确认框 SHALL 说明具体对象、永久删除的全局范围、当前项目中选择该 Skill 的角色（如有），以及目标内已有的未保存修改；整项删除 SHALL 说明导入来源保留。用户取消或 Escape SHALL 保持原数据，确认后以服务端最终事实更新，失败及结果未知不得当作完整成功或自动重发。

删除当前文件后 SHALL 回到仍存在的主说明，删除当前 Skill 后 SHALL 选中相邻项；删空后 SHALL 保留新建与导入入口。删除整项导致 Agent 原有预览失效时 SHALL 返回可用选择或概览，不显示另一项的内容冒充原目标。操作结束或取消后 SHALL 恢复合理键盘焦点。

#### Scenario: Review affected roles before deleting a shared Skill
- **WHEN** TaskLead 和 Worker 正在选择同一 Skill，用户触发删除整项
- **THEN** 确认框明确列出这两个角色；取消不改变数据，成功后从库和两者选择中同时移除

#### Scenario: Remove the final Skill and continue managing the library
- **WHEN** 最后一个全局 Skill 被成功删除
- **THEN** 页面呈现真实空态，新建与导入仍可操作，Agent 选择页也能处理空库
