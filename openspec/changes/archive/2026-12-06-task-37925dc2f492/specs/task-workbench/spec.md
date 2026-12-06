## ADDED Requirements

### Requirement: Temporary upstream unavailability uses existing execution surfaces

按原型 A v1，工作台 SHALL 在 Main 和 TaskLead 原回复动态行及可展开日志展示模型接口等待和恢复，Worker 使用所属任务的公开执行日志；固定文案支持简中和英文，不弹窗、不逐次新增聊天消息，也不引入演示控件。

#### Scenario: Active reply waits and resumes
- **WHEN** Main 或 TaskLead 遇到上游 HTTP 503 后恢复
- **THEN** 同一可展开动态行先显示「模型接口暂不可用（503），等待自动重试」，再显示「模型接口已恢复，继续执行」，随后由原有执行动态更新

#### Scenario: Worker waits and resumes
- **WHEN** Worker 的模型请求因 HTTP 503 等待并恢复
- **THEN** 等待与恢复属于该 Worker，在对应任务既有执行日志中可见，不因 503 将任务标为失败
