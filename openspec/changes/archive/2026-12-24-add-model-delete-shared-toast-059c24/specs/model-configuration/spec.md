# Spec Delta

## ADDED Requirements

### Requirement: Only unassigned saved model connections can be deleted

首页和项目内全局设置 SHALL 支持按连接唯一身份与用户确认的配置版本，原子删除本机当前用户模型库中的单条连接及其保存的 Key。服务端 SHALL 在提交时拒绝删除默认模型、任一角色显式指定的连接或最后一条连接。删除 MUST NOT 改动其他连接、分配、上下文设置、历史记录或供应商侧凭据，不得向客户端返回已保存 Key。

#### Scenario: Delete one of two connections with the same model ID
- **WHEN** 用户从首页删除一条未分配连接，另一条同名连接为默认模型
- **THEN** 无需启动项目；仅目标连接及其保存的 Key 从当前配置消失，其他连接仍可用，配置版本前进一次
- **AND** 从项目内重读和正常重启后结果一致，反向从项目内删除后首页重读也一致

#### Scenario: Protect assignments even for direct requests
- **WHEN** 用户直接请求删除默认模型、Main、TaskLead 或 Worker 单独指定的连接，或仅剩的连接
- **THEN** 服务端拒绝请求并说明原因，不自动清除分配、不替换连接、不清空模型库

#### Scenario: Reject outdated or failed changes
- **WHEN** 另一窗口已提交更改，或提交重复删除、目标不存在、输入无效或写入失败
- **THEN** 拒绝本次变更，保留最新已提交配置及其版本，不自动重试覆盖

### Requirement: Deletion preserves accepted calls and historical connection choices

删除连接 SHALL 保留使用该连接的在途调用及已接受的续接。任务和执行方案原有绑定 SHALL 继续按真实连接身份解析，MUST NOT 根据同名模型或新默认值自动改写。

#### Scenario: A selected connection is removed after public assignments change
- **WHEN** 用户调整全局分配后删除仍被任务或方案引用的连接
- **THEN** 已在执行的调用及已接受的续接仍用原连接，历史和用量可查
- **AND** 后续提案交接中使用失效连接时提示重选；已绑定任务需要该连接发起新调用时报告配置错误，不向其他模型发请求
