# Spec Delta

## ADDED Requirements

### Requirement: Main owns reusable visual previews in its conversation

Runtime SHALL 允许 Main 在调用者自己的会话发布带标题的预览，承载一份或多份具备稳定标识的自包含 HTML 或图片方案。系统 SHALL 将同一预览的后续修订绑定到首次发布的消息，保留其位置、归属和历史回答。会话历史与独立窗口 SHALL 能读取当前已保存的内容。读取和修订必须校验预览归属；参数无效时不得部分发布或覆盖上一份有效内容。

#### Scenario: Publish and revisit discussion material
- **WHEN** Main 在会话 A 发布说明图或两个可比较的原型，用户刷新或正常重启后重新打开 A
- **THEN** 原消息仍可定位同一预览并读取内容，其他会话的消息中没有这张卡片
- **AND** 发布不要求存在 Task、项目修改或运行中的项目预览服务

#### Scenario: Revise one artifact while preserving other messages
- **WHEN** 同一会话有多份预览，Main 针对用户反馈更新其中一份
- **THEN** 只有指定原消息的预览内容变化，用户回答与 Main 的后续文字仍按时间记录
- **AND** 修改没有新增一份原型，也没有重写已提交的选项与补充文字

#### Scenario: Reject invalid content or ownership
- **WHEN** 发布内容不受支持、方案标识重复，或通过会话 B 尝试读取或更新属于 A 的预览
- **THEN** Runtime 拒绝相应操作；读取不返回越权内容，失败的发布或更新不改变有效记录

### Requirement: Preview decisions use the existing question and answer lifecycle

与预览关联的方案问题 SHALL 绑定同一 Main 会话中的具体预览及其可选方案，沿用现有问题有效性、显式提交、去重与回答路由。浏览预览和试用其内部操作不得形成答案。已失效的关联问题 MUST NOT 接受针对旧选项的提交，普通方案意见 MUST NOT 触发 Task 执行授权。

#### Scenario: Accept one answer and continue the same Main conversation
- **WHEN** 用户向有效的方案问题提交一个选项与补充意见，或仅提交文字
- **THEN** 原会话收到一条与该问题关联的可读回答，Main 可以据此定位对应预览并继续讨论
- **AND** 重复提交不会再记录一条答案，即使文字含执行确认短语也不会据此启动任务

#### Scenario: An old question no longer describes the offered choices
- **WHEN** 未回答的问题关联的方案集合发生实质变化，或同会话已发布新的待回答问题
- **THEN** 原问题保留为历史，对其提交过期答案会被拒绝
