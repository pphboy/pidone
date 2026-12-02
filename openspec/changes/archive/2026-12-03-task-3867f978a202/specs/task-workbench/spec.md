## MODIFIED Requirements

### Requirement: The Skill explorer keeps file actions in their owning directory

Skills 页 SHALL 以目录树和当前文件内容呈现资源，将根 SKILL.md 标为主说明、目录在各语言下显示真实名称。Skill 和子目录行 SHALL 支持点击与键盘展开、收起；展开指示与子项可见性一致。初次打开 Skills 时所有 Skill 与子目录 SHALL 默认收起，且不自动打开文件；用户可分别展开各级目录并主动打开所需文件。折叠 MUST NOT 切换文件或丢弃草稿；独立的新增和删除入口不得触发展开状态变化。新增文件入口 SHALL 位于对应 Skill 或子目录旁，并在该位置就地输入名称；子目录入口 SHALL 自动确定目标目录。新建和导入整个 Skill SHALL 位于全局库层级，导入 SHALL 直接打开系统文件夹选择器。编辑和新增文件前 SHALL 清楚说明改动会影响共享安装的项目。内容区 SHALL 聚焦文件查看、编辑和保存，来源、使用者等次要信息按需查看，不再在右上角提供脱离目录的新增文件动作。

#### Scenario: Add a reference from its folder
- **WHEN** 用户在参考资料目录旁点击新增并输入 notes.md
- **THEN** 文件在该目录下创建，输入在目录内完成，随后可以继续编辑同一新文件

#### Scenario: Import through folder selection
- **WHEN** 用户从全局库点击导入目录并在系统选择器中选定一个有效 Skill 文件夹
- **THEN** 完整目录进入全局库并可展开，不要求手填服务器路径，也不要求逐文件导入；页面就地确认成功，新条目保持收起，不弹出窗口、不自动分配角色，并保留原展开状态、当前文件及编辑草稿

#### Scenario: Import fails
- **WHEN** 导入被拒绝
- **THEN** Skills 页就地显示原因，不提示成功或新增条目

#### Scenario: Switch file drafts without mixing them
- **WHEN** 用户修改两个文件，在文件和设置分类之间切换
- **THEN** 草稿属于各自原文件，修改状态可辨认，保存只更新对应文件；失败保留输入并提供真实反馈

#### Scenario: Collapse a directory while editing
- **WHEN** 用户编辑子目录中的文件，再用指针或键盘收起并重新打开该目录
- **THEN** 子项按展开状态隐藏、恢复，原文件和未保存内容不变。

### Requirement: Agent Skill selection reuses the project library

角色 Skills 选择 SHALL 只提供全局库中已安装的 Skill 的选择与按需只读查看，引用整个 Skill 目录，不在 Agent 页创建、导入、编辑或删除全局资源。选择窗口 SHALL 默认只显示选择列表，用户主动触发后在原窗口显示主说明与支持文件，不叠加预览窗口。宽屏列表与阅读区并排，窄屏在原窗口内切换；返回 SHALL 保留搜索、滚动位置和暂存勾选，并恢复触发入口焦点。窄屏阅读时 Esc SHALL 先返回列表，关闭选择窗口仍恢复原入口焦点。取消选择 SHALL 只解除该角色引用。角色指令 SHALL 可单独编辑、保存或清空，保存后仍属于该角色。普通资源维护 MUST NOT 创建 Task、触发模型调用或自动发送用户草稿。

#### Scenario: Unselect for Worker while retaining the resource
- **WHEN** 用户取消 Worker 对某个共享 Skill 的选择
- **THEN** 项目目录及其他角色的选择保留，后续 Worker 可用清单更新，系统不删除支持文件或发起任务

#### Scenario: Edit Main supplementary instructions
- **WHEN** 用户保存 Main 的角色指令
- **THEN** 后台保存其 AGENTS.md，TaskLead 与 Worker 的内容不变；保存失败时原文和编辑输入保留

#### Scenario: Inspect a Skill without changing selection
- **WHEN** 用户在桌面或 360px 窄屏打开技能文件，再返回列表
- **THEN** 只读内容在同一窗口显示，返回保持搜索、位置与勾选并回焦；读取失败时仍可返回，查看不改变角色分配
