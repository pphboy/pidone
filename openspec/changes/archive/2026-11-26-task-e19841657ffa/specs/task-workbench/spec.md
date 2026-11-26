## ADDED Requirements

### Requirement: Resource settings distinguish scope from migration warnings

Skills 与 Agent 设置 SHALL 使用相同的页头排版，标题居左、数量或项目指令入口居右，范围说明另起一行与标题对齐，分隔线位于整块页头下方。迁移警告 SHALL 与日常说明分开呈现，保留原对象、路径和警告含义。

#### Scenario: Read the resource scope in either language
- **WHEN** 用户在桌面或 360px 窄屏查看任一页（中文或英文）
- **THEN** 页头说明自然换行，无截断或横向溢出，数量清晰可见且项目指令入口可用
- **AND** Skills 说明同一系统账号的 PiDone 项目共享库、文件新增和编辑影响使用该 Skill 的项目、新建或导入不自动分配；Agent 说明 Skills 选择与角色指令仅在当前项目生效且按角色配置

#### Scenario: Read a migration warning with a long path
- **WHEN** 旧项目产生迁移警告
- **THEN** 两页都单独显示完整警告，长路径可以换行，目录、角色内容和原有操作仍可达
