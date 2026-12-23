## ADDED Requirements

### Requirement: Main Chat shows actionable Skill choices in context

Main Chat SHALL 在原会话展示 Skill 操作卡，区分仅本次使用、仅加载到全局库、仅为当前项目 Main 启用和加载并启用，只呈现合法选项。卡片正文 SHALL 说明实际名称、来源、作用范围、变更、生效时点及是否续接原工作。操作按钮使用纯图标，具有准确的可访问名称、悬停和键盘焦点提示、可见焦点及足够热区；选择标签和说明保持可读。无需打开设置或另建会话。

#### Scenario: Choose temporary use instead of a permanent change
- **WHEN** 用户想用一下可分配但未启用的资源
- **THEN** 能区分仅本次使用与为当前项目启用，也能取消；不预先勾选持久化操作，不要求重复确认同一决定

#### Scenario: Inspect scope before loading or switching
- **WHEN** 用户在原会话核对全局加载或 Main 同名换源
- **THEN** 全局加载注明共享范围及可能恢复原有引用，换源同时列明新旧来源与路径；组合操作同时说明加载和项目分配

#### Scenario: Operate in narrow and bilingual layouts
- **WHEN** 用户在简中或英文桌面、并排 Chat 或 360px 窄屏下，使用键盘或指针核对长路径并决定
- **THEN** 内容可读，操作可达，无页面横向溢出，不切换收件人，不丢失或自动发送输入草稿和附件

### Requirement: Main Skill cards display committed outcomes

工作台 SHALL 防止在途重复提交，按服务端结果在原会话显示取消、成功、冲突、部分成功或结果未知等适用反馈；状态不可确认时不得显示成功或自动重发。已完成或失效的卡片不得再次执行。设置与会话 SHALL 反映同一份已保存选择，不把保存完成表述为正在执行的调用已刷新。

#### Scenario: Confirm and verify in settings
- **WHEN** 用户在 Main 确认加载并启用成功后查看 Skills 清单及 Agent 分配
- **THEN** 两处均反映真实加载与项目 Main 选择，原会话可见分项结果，保存不创建任务

#### Scenario: Cancel or encounter stale data
- **WHEN** 用户取消卡片，或确认时已有其他入口改变相关配置
- **THEN** 原会话显示取消或提示重新核对，不误报成功，不覆盖新配置，也不要求为单纯配置再次发消息
