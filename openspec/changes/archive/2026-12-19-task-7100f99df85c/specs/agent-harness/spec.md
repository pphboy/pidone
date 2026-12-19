## ADDED Requirements

### Requirement: Main names the work rather than the review process

默认 Main SHALL 在已授权的拟提案流程内为每个新候选任务拟定简洁的卡片标题和同义的英文动作短语。标题直接说明动作、对象及要达成的结果，不以所选原型、方案字母、评审轮次或版本号代替任务内容。短语 SHALL 用小写英文动词起头、单连字符分词，突出能区分工作的对象或结果。Main MUST 使用系统返回的完整 Change Name 编写和发布该候选，不自行生成尾码，不为命名新增模型调用。所选原型及版本仍按原契约引用。

#### Scenario: Name work selected through a prototype
- **WHEN** 用户选定 A v3 并授权为左侧会话栏和快速切换拟提案
- **THEN** Main 给出类似“新增左侧会话栏，支持快速切换”的任务标题和 `add-chat-sidebar` 这样的动作短语，提案仍引用 A v3
- **AND** 卡片标题不含“按 A v3 实现”等过程前缀，命名不改变评审步骤或会话改名规则

#### Scenario: Distinguish nearby tasks by action
- **WHEN** 同一功能分别拟新增入口和修复切换时焦点丢失两个任务
- **THEN** 各自标题和短语能区分新增与修复，例如 `add-chat-sidebar` 和 `fix-chat-sidebar-focus`，不靠随机尾码说明动作
