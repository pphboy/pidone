## ADDED Requirements

### Requirement: Agent settings expose the shared TaskLead thinking preference

TaskLead 栏的「思考强度」SHALL 提供键盘可操作的选择控件，使用与 Main 对应的双语档位名称。界面 SHALL 说明所有本项目 TaskLead 共用设置，仅从空闲开始的新调用采用修改。控件 SHALL 使用服务端确认的设置和当前 TaskLead 模型的能力；保存失败 MUST 保留此前确认值并说明失败，不显示成功。Task Chat MUST NOT 提供此选择器或设置命令。

#### Scenario: Select a level in the existing settings dialog
- **WHEN** 用户在桌面或 360px 窄屏打开「设置 → Agent → TaskLead」并操作「角色指令」下方的思考强度控件
- **THEN** 控件显示当前确认的状态；支持七档时，用户可用键盘或指针在可用视口中选择任一档，保存成功后显示新的确认值
- **AND** Main 的入口保持不变，界面不包含原型演示控件

#### Scenario: The saved preference cannot be used as-is
- **WHEN** 当前模型不支持已保存档位、仅支持关闭，或没有可用模型
- **THEN** 界面说明已保存偏好与当前能够采用的档位或不可用状态，不冒充保存值已生效，也不提供不支持的选择
- **AND** Skills 与角色指令仍能独立使用

#### Scenario: Saving is rejected
- **WHEN** 服务端拒绝保存或持久化失败
- **THEN** 控件保留上次确认的状态并显示失败反馈

## MODIFIED Requirements

### Requirement: Project Skills and Agent settings have independent ownership

设置 SHALL 分别提供 Skills 与 Agent 两个分类，不因模型未配置而阻止查看或维护资源。Skills 页 SHALL 管理同一系统用户共享的 PiDone 全局目录库并说明范围；Agent 页 SHALL 保留用户确认的 C 布局，平行呈现 Main、TaskLead、Worker，分别配置所选 Skills 与“角色指令”，AGENTS.md 作为辅助文件名。仅 TaskLead 栏 SHALL 在「角色指令」下方提供项目级「思考强度」。所有 Worker SHALL 共用 Worker 一列。正式界面 MUST NOT 包含 Package 管理、Worker 预设、方案切换、演示数据或原型调试控件。

#### Scenario: Manage a Skill without selecting a role
- **WHEN** 用户直接进入设置的 Skills 分类
- **THEN** 可以新建、导入及管理全局 Skill 目录，无需先选择 Agent，操作不自动分配角色

#### Scenario: Inspect the three role configurations
- **WHEN** 用户进入 Agent 分类
- **THEN** 能看到三套独立的 Skills 选择与角色指令入口，Worker 选择适用于同项目所有 Worker，项目通用指令可就近查看
- **AND** TaskLead 栏从上到下依次为 Skills、角色指令、思考强度

### Requirement: Chat displays actual per-reply execution activity

Main 与 TaskLead Chat SHALL 在回复署名之后、正文之前用一行展示本轮已确认的实际 Thinking 档位及最新公开执行动态，不重复显示处理占位。动态 MUST 按会话和回复归属，由实际公开事件推进；没有事件 MUST NOT 轮播，未知档位或进度 MUST NOT 猜测。服务端 MUST NOT 向 Chat 发送私有推理、凭据或未经批准的原始参数和输出。

#### Scenario: An event arrives during a reply
- **WHEN** 当前回复收到新的公开执行动态
- **THEN** 该回复的单行动动态向上切换到新内容，其他回复不受影响，流式正文继续显示
- **AND** 无新动态时内容保持不变，减少动态效果偏好下不使用滚动过渡

#### Scenario: Read the activity log and revisit it after the reply
- **WHEN** 用户用键盘或指针激活状态行
- **THEN** 同一回复内展开或收起可滚动的本轮日志，键盘焦点可见，上翻时新日志不强拉到底
- **AND** 回复结束自动收成一行且可重新展开，停止或失败如实标识且无进行中动画

#### Scenario: Use either existing Chat layout
- **WHEN** 用户在桌面或窄屏使用独立或并排 Chat
- **THEN** 状态行及原有输入、正文、历史和停止或暂停操作仍可用，既有无动态数据的历史保持可读

#### Scenario: Task Chat reports the adopted level independently of settings changes
- **WHEN** 一轮 TaskLead 回复采用的档位与之后保存的偏好不同，或模型能力使该轮采用了不同于已保存偏好的档位
- **THEN** 该回复中只读的 `Thinking` 信息显示该轮采用的档位，包括 `off`，不随当前设置重写，不把未记录的旧回复猜测成默认档位
- **AND** 后续从空闲开始的回复各自显示其实际采用的档位
