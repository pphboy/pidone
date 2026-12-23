# Spec Delta

## ADDED Requirements

### Requirement: The existing API Key field explains environment references

首次引导、首页和项目内全局模型设置 SHALL 在原 API Key 密码框附近提供简短的完整引用示例，不增加凭据选择步骤。界面 SHALL 以简中和英文区分引用格式错误与服务进程变量缺失或为空，保留可修改的草稿。浏览器 MUST NOT 持久化输入或读回已保存的凭据。

#### Scenario: Enter a reference and reopen the connection
- **WHEN** 用户按示例输入 `${OPENAI_API_KEY}`，保存并从另一个入口编辑该连接
- **THEN** 原密码框只提示已保存和留空保留，不回填引用或实际值；留空仍可测试、在原地址获取列表和保存

#### Scenario: Recover from a missing variable
- **WHEN** 用户获取列表或测试连接时，服务进程没有可用的变量值
- **THEN** 表单提示应在启动 PiDone 的环境中设置非空变量，不误报上游认证失败；保留输入，可改填普通密钥后手动重试

### Requirement: Task record export protects values from saved environment references

任务执行记录 ZIP SHALL 在现有导出开始时的只读快照中，对已保存的引用及其当时可用的实际凭据应用既有脱敏规则，不包含未保存草稿，不扩大到日常业务正文过滤。

#### Scenario: Redact a referenced key without first contacting the provider
- **WHEN** 服务重启后尚未发起模型请求，导出记录或材料中含有已保存引用对应的当前密钥
- **THEN** 导出副本的记录、材料、名称和缺项说明不暴露该值，不修改原件、不触发上游请求，也不回写解析值
