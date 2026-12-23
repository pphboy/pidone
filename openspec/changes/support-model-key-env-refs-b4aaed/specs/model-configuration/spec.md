# Spec Delta

## ADDED Requirements

### Requirement: Managed API keys support whole environment references

PiDone 托管连接 SHALL 在既有 API Key 字段接受普通密钥或完整的 `${VAR_NAME}`。按既有输入去除首尾空白后，引用名 MUST 匹配 `[A-Za-z_][A-Za-z0-9_]*`，不限制用途、前缀或后缀。保存引用时 SHALL 只校验语法并持久化引用本身，不要求变量已设置。普通密钥按原方式保存。非法引用或命令、表达式、嵌套和拼接输入 MUST NOT 被执行、求值、保存或作为普通密钥发送。

#### Scenario: Save and edit without resolving a variable
- **WHEN** 在服务环境尚未设置变量时保存 `${_gateway2}`，随后留空 Key 修改模型 ID
- **THEN** 两次提交都只保存同一引用；配置重读只返回凭据已保存状态；其他连接的普通密钥保持不变

#### Scenario: Reject unsupported syntax before use
- **WHEN** 保存、测试、查询列表或使用存量连接时遇到 `${}`、`${9X}`、`$NAME`、`${A:-B}`、`${${A}}`、`pre${A}`、`${A}${B}` 或命令形式
- **THEN** 拒绝该操作并提示输入问题，不执行命令、不发起上游请求、不覆盖旧配置

### Requirement: Resolve managed credentials once at the point of use

服务端 SHALL 对草稿和已保存连接统一处理测试、列表、Main、TaskLead、Worker、会话命名及其他托管模型调用。仅完整引用从服务进程环境取值，所得值仅作字面凭据，不允许下游再次解析。变量未设置、为空或仅空白时 SHALL 明确提示在启动 PiDone 的环境中设置变量，不发送该请求、不回退。凭据保护 SHALL 覆盖实际认证值，不得将解析值作为配置、诊断或凭据写入数据库。

#### Scenario: Use a custom name consistently
- **WHEN** 用户在草稿及保存后使用 `${gateway2}`，服务进程提供了该变量
- **THEN** 获取列表、测试与实际托管调用均按对应协议使用变量值认证，命名沿用所属请求的凭据，结果中看似引用或命令的字符不触发再次解释
- **AND** 留空复用凭据的列表查询仍拒绝更改服务地址，不通过重定向转发认证

#### Scenario: Isolate an unavailable reference
- **WHEN** 一条连接的变量缺失、为空或仅空白，另一条连接有效
- **THEN** 需要前者的操作在发请求前说明原因，已有配置仍可修改；后者可独立使用，包括显式替换无效旧凭据的有效草稿

#### Scenario: Protect the credential actually sent
- **WHEN** 上游在模型列表候选或错误中回显实际使用的密钥，包括调用进行中另行替换凭据的情况
- **THEN** 列表、错误反馈、公开事件和日志不泄露密钥，进行中的调用和排队续接不换凭据，下一次空闲新调用使用届时的有效配置
