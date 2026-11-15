# Spec Delta

## MODIFIED Requirements

### Requirement: Roles inherit the global default unless explicitly overridden

启用全局配置后，Main、TaskLead 和 Worker SHALL 默认使用同一个默认模型；角色覆盖 SHALL 只影响被指定的角色，并允许使用不同接口和连接。所有 Worker SHALL 使用 Worker 角色的有效模型；Worker 的 Harness、Skills 与补充指令也由同一 Worker 角色配置决定，分工不另行选择预设或模型。改变默认模型 SHALL 影响继承它的角色，显式覆盖保持原选择。清除角色覆盖 SHALL 恢复继承。第一个模型 SHALL 在同一次保存中成为默认模型，不要求额外设置三个角色。

#### Scenario: Save the first model without assigning each role
- **WHEN** 用户首次保存一个模型
- **THEN** 默认模型和继承关系同时建立，三个角色均能使用它

#### Scenario: Override Worker on another interface
- **WHEN** 默认模型采用 Anthropic，而 Worker 显式指定一个 OpenAI 连接
- **THEN** Main 和 TaskLead 继续继承默认模型，所有新启动的 Worker 使用指定的 OpenAI 连接
- **AND** Worker 的 Harness 和补充资源按该角色当前配置加载

#### Scenario: Change the default and then restore inheritance
- **WHEN** Worker 已有覆盖，用户更换默认模型，随后将 Worker 改回使用默认模型
- **THEN** 更换默认时 Worker 保持覆盖，清除覆盖后 Worker 跟随当前默认模型
