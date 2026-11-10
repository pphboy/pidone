# task-workbench Spec Delta

## ADDED Requirements

### Requirement: Chat presents a compact integrated composer

Main 和 Task Chat SHALL 采用用户选定的 C 原型的紧凑结构，将文字输入与附件、输入区展开、发送及当前作用范围的停止操作组织为内聚组件。正常空态 SHALL 只占紧凑的输入行和工具行，正文及输入文字 MUST 保持现有 14px 阅读基线。正常可用时，共享范围和快捷键 SHALL 通过就近的按需说明与可访问描述提供，不再各自常驻占行；错误和能力限制 MUST 继续提供真实、可访问的反馈。窗口头部 SHALL 收拢间距并保留会话身份及既有窗口操作。

#### Scenario: Open an empty compact composer
- **WHEN** 用户在 1280×720 或 360×720 视口、100% 缩放和默认字体下，打开模型设置已加载且可调整、无附件、无错误、输入区未展开的空 Chat
- **THEN** 输入区以原型约 76px 为目标，高度不超过 84px，文字保持可读
- **AND** 附件、输入区展开及发送入口可见，键盘进入输入区时能识别焦点

#### Scenario: Keep actions usable with long content and running work
- **WHEN** 用户在长文字和多个附件存在时展开输入区，Main 正在回复或所选 Task 正在运行
- **THEN** 发送、多行展开/收起以及对应的停止生成或暂停任务操作仍可访问
- **AND** 长文件名、Thinking 档位和文字不会撑宽整个页面

### Requirement: Main thinking choices remain visible as segments

Main Chat SHALL 将当前模型支持的 ThinkingLevel 作为常驻分段选项呈现，用户单击或通过键盘选择一个档位即可提交既有共享设置。选中状态 MUST 与服务端确认的有效值一致，保存中 MUST 防止重复写入，失败时 MUST 保留此前确认值并说明原因。选项 SHALL 根据真实模型能力生成；较多选项在窄屏下仍需可访问，当前选中项可识别。共享范围及后续新调用生效边界 SHALL 可按需查看；Task Chat 不提供此 Main 设置。

#### Scenario: Choose and revisit a shared thinking level
- **WHEN** 用户在 Main A 选择一个有效分段档位，保存成功后切换到 Main B 或刷新页面
- **THEN** 当前有效档位保持选中，两个 Main 使用同一份已保存设置

#### Scenario: Preserve the confirmed selection when saving fails
- **WHEN** Thinking 设置保存请求尚未完成或最终失败
- **THEN** 保存中不能重复提交档位，失败后仍展示此前确认值与具体失败反馈
- **AND** 模型不可调整或能力读取失败时，不呈现虚假的可用档位

#### Scenario: Access thinking choices and their scope in a narrow viewport
- **WHEN** 模型提供的多个 Thinking 档位超出窄屏工具栏可用宽度，或用户需要了解设置作用范围
- **THEN** 用户仍能通过工具栏内的滚动及键盘访问有效档位，而无需横向滚动整页
- **AND** 能通过说明入口得知所有 Main 共用设置及后续新调用生效的边界

### Requirement: Chat multiline expansion preserves the draft

Main 和 Task Chat SHALL 在发送按钮旁提供独立的多行展开/收起按钮，并通过名称和展开状态明确当前动作。紧凑模式 SHALL 随内容增长至两行后内部滚动；展开后 SHALL 提供至少四行的编辑空间，长内容继续内部滚动。切换 MUST 保留完整文字、换行、附件及当前 Thinking 设置，并将焦点交回输入框；该操作只改变编辑视图，MUST NOT 发送消息、修改模型设置或改变窗口整体展开状态。现有 Enter、Shift + Enter、Ctrl/Cmd + Enter 及输入法组合保护 SHALL 继续有效。

#### Scenario: Expand and collapse a multiline draft
- **WHEN** 用户输入至少四行文字并添加附件，点击展开后再收起输入区
- **THEN** 展开时能同时查看至少四行，收起后仍保留全部文字与附件且能继续编辑
- **AND** 操作过程中没有消息或设置写请求，输入焦点返回文字区域

#### Scenario: Switch conversations after expanding an input area
- **WHEN** 用户展开会话 A 的输入区后切到会话 B，再返回 A
- **THEN** 各会话的文字和附件草稿分别保留，切换会话以紧凑编辑视图开始
- **AND** 输入区展开状态不作为持久设置保存，不改变共享 Thinking 配置

#### Scenario: Use the existing keyboard rules in either input mode
- **WHEN** 用户在紧凑或多行展开模式使用发送、换行快捷键，或使用 Enter 确认输入法候选词
- **THEN** 发送和换行分别遵循既有规则，输入法确认不会发送，单次发送动作不会因视图切换而重复提交
