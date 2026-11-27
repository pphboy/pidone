## MODIFIED Requirements

### Requirement: The Skill explorer keeps file actions in their owning directory

Skills 页 SHALL 以目录树和当前文件内容呈现资源，将根 SKILL.md 标为主说明、目录在各语言下显示真实名称。Skill 和子目录行 SHALL 支持点击与键盘展开、收起；展开指示与子项可见性一致。折叠 MUST NOT 切换文件或丢弃草稿；独立的新增和删除入口不得触发展开状态变化。新增文件入口 SHALL 位于对应 Skill 或子目录旁，并在该位置就地输入名称；子目录入口 SHALL 自动确定目标目录。新建和导入整个 Skill SHALL 位于全局库层级，导入 SHALL 直接打开系统文件夹选择器。编辑和新增文件前 SHALL 清楚说明改动会影响共享安装的项目。内容区 SHALL 聚焦文件查看、编辑和保存，来源、使用者等次要信息按需查看，不再在右上角提供脱离目录的新增文件动作。

#### Scenario: Add a reference from its folder
- **WHEN** 用户在参考资料目录旁点击新增并输入 notes.md
- **THEN** 文件在该目录下创建，输入在目录内完成，随后可以继续编辑同一新文件

#### Scenario: Import through folder selection
- **WHEN** 用户从全局库点击导入目录并在系统选择器中选定一个有效 Skill 文件夹
- **THEN** 完整目录进入全局库并可展开，不要求手填服务器路径，也不要求逐文件导入

#### Scenario: Switch file drafts without mixing them
- **WHEN** 用户修改两个文件，在文件和设置分类之间切换
- **THEN** 草稿属于各自原文件，修改状态可辨认，保存只更新对应文件；失败保留输入并提供真实反馈

#### Scenario: Collapse a directory while editing
- **WHEN** 用户编辑子目录中的文件，再用指针或键盘收起并重新打开该目录
- **THEN** 子项按展开状态隐藏、恢复，原文件和未保存内容不变。

### Requirement: Resource deletion is contextual and explicit

全局 Skill、支持文件和子目录 SHALL 在对象旁的操作菜单提供删除，主说明不提供单独删除。菜单 SHALL 对齐行尾触发项并随滚动定位，底部空间不足时可以向上展开，不受文件树或设置弹窗裁切。确认框 SHALL 说明具体对象、永久删除的全局范围、当前项目中选择该 Skill 的角色（如有），以及目标内已有的未保存修改；整项删除 SHALL 说明导入来源保留。用户取消或 Escape SHALL 保持原数据，确认后以服务端最终事实更新，失败及结果未知不得当作完整成功或自动重发。

删除当前文件后 SHALL 回到仍存在的主说明，删除当前 Skill 后 SHALL 选中相邻项；删空后 SHALL 保留新建与导入入口。删除整项导致 Agent 原有预览失效时 SHALL 返回可用选择或概览，不显示另一项的内容冒充原目标。操作结束或取消后 SHALL 恢复合理键盘焦点。

#### Scenario: Review affected roles before deleting a shared Skill
- **WHEN** TaskLead 和 Worker 正在选择同一 Skill，用户触发删除整项
- **THEN** 确认框明确列出这两个角色；取消不改变数据，成功后从库和两者选择中同时移除

#### Scenario: Remove the final Skill and continue managing the library
- **WHEN** 最后一个全局 Skill 被成功删除
- **THEN** 页面呈现真实空态，新建与导入仍可操作，Agent 选择页也能处理空库

#### Scenario: Open a menu near the bottom
- **WHEN** 用户在桌面或 360px 视口打开底部空间不足的行尾菜单
- **THEN** 菜单对齐其触发项，在可用空间展开且未被裁切。
