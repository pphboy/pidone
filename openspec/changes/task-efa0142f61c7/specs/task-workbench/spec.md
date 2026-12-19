# Spec Delta

## MODIFIED Requirements

### Requirement: Chat session picker copies the session ID from each row

Chat 会话列表的 Main 和 Task 每行 SHALL 提供独立的纯图标复制按钮，支持鼠标、触屏和键盘，提供本地化可访问名称和可见键盘焦点。桌面当前会话行的操作常驻，其他行在该行悬停或键盘聚焦时显示；触屏常驻。复制 SHALL 仅写入该行完整 `S-…`，不切换会话、不关闭列表，不改变分类、搜索、滚动位置或草稿。列表上方 MUST NOT 显示复制相关提示；成功 SHALL 仅在对应行短暂显示勾并非视觉播报；失败 SHALL 在列表下方提供本地化提示，并允许用同一按钮重试。

#### Scenario: Reveal only the hovered or keyboard-focused action
- **GIVEN** 设备支持鼠标悬停，列表未显示复制成功反馈，当前行的复制图标常驻
- **WHEN** 用户悬停或用键盘聚焦一个非当前会话行
- **THEN** 该行显示纯图标复制按钮，键盘焦点可见；其他未悬停且未聚焦的非当前行不显示操作
- **AND** 该行失去悬停和焦点后隐藏操作，保留行尾槽位，当前行保持可见

#### Scenario: Keep the action directly available on touch
- **WHEN** 用户在无悬停能力的触屏设备浏览会话列表
- **THEN** 行尾复制图标常驻，一次点按即可发起复制，无需先打开会话或唤出菜单

#### Scenario: Copy the exact ID of a Main or Task conversation
- **WHEN** 用户对当前或未选中的 Main 或 Task 行使用复制按钮，且剪贴板写入成功
- **THEN** 剪贴板内容恰为该行完整的会话 ID，不含任务 ID、名称或链接
- **AND** 对应行短暂显示勾并播报成功，原对话、草稿、分类、搜索和滚动位置不变，列表保持打开

#### Scenario: Retry when clipboard writing fails
- **WHEN** 用户激活复制按钮，但剪贴板不可用或写入被拒绝
- **THEN** 列表下方提示复制失败并可重试，不显示成功勾，也不切换会话或关闭列表
- **AND** 用户可用同一按钮再次尝试复制

#### Scenario: Keep the compact row usable
- **WHEN** 用户在桌面或窄栏浏览含长标题的会话列表，行尾操作显示或收起
- **THEN** 复制、铅笔及适用的自动命名使用固定对齐的行尾槽位，图标、热区和基线一致；时间、当前勾和回复标记不挤动操作，标题仍单行省略且全名可查
- **AND** 列表上方不显示复制提示，无横向溢出，行的打开区域沿用既有行为

### Requirement: Rename a conversation inline in the session picker

新旧 Main、Task 会话行 SHALL 在复制旁提供独立铅笔按钮，沿用会话行操作的显隐规则。操作 SHALL 有中英文提示、可访问名称及可见焦点。编辑时头像保持原位，预填完整标题的输入框原位接替标题、时间与操作区域，保存与取消并入输入末端；正常切换不移动相邻行。Enter／✓ 保存，Escape／× 取消；组字期间不得误提交。改名 MUST NOT 选择行、关闭列表、清空查询、丢失草稿和待发附件或干扰回复。顶栏不提供改名入口。

#### Scenario: Rename a historical Task while talking to Main
- **WHEN** Main 正在回复，用户按任务 ID 找到一条历史 Task 会话，点铅笔改名并保存
- **THEN** 列表保持打开，查询、分类、当前 Main 和回复均不变，原行显示新名，仍可直接复制相同的会话 ID
- **AND** 打开该 Task 后顶栏显示新名和原任务短 ID，看板标题不变

#### Scenario: Cancel an edit by keyboard
- **WHEN** 用户从键盘进入编辑并修改文字，随后按 Escape
- **THEN** 只取消本次编辑，不保存、不退出列表，焦点返回该行发起按钮；该按钮已不在筛选结果时回到搜索。非编辑时 Escape 仍可关闭列表

#### Scenario: Correct invalid input or handle a failed save
- **WHEN** 名称去除首尾空白后为空、超过 100 字符或保存请求失败
- **THEN** 不将无效或未保存的名称显示为已保存，提示原因并保留编辑内容供修正或取消

#### Scenario: Operate on a long name in narrow Chat
- **WHEN** 使用 320px 宽并排 Chat 或 360px 窄屏查看长会话名并进入或退出正常编辑
- **THEN** 浏览时名称单行省略、完整名称可查，时间与操作可用；编辑时输入、保存和取消互不遮挡，头像位置及相邻行几何不变，页面无横向溢出

## ADDED Requirements

### Requirement: Preview an on-demand Main session name before saving

当前项目中首条普通用户消息有可用正文的 Main 会话行 SHALL 提供「自动命名」纯图标；没有可用正文时说明不可用，Task 不提供该操作。一次操作请求一个候选，在行内反馈生成中并防止重复请求。有效候选 SHALL 填入同一行内编辑框供修改；只在用户确认后保存。取消或生成失败 MUST NOT 改名；失败 SHALL 就地提示并可手动重试。迟到结果 MUST NOT 抢占其他行、已有编辑或已离开的列表。

#### Scenario: Try a new name for a manually named Main conversation
- **WHEN** 用户在历史 Main 行点「自动命名」，收到候选，编辑后点 ✓ 或按 Enter
- **THEN** 确认前原名保持已保存，确认后列表、顶栏和搜索使用最终输入，刷新仍保留，当前会话、查询和排序不变
- **AND** 用 × 或 Escape 取消候选则保留已保存名称并回到发起按钮（已不在结果时回到搜索）

#### Scenario: Preserve context when generation is unavailable or arrives late
- **WHEN** 生成失败，或结果在用户进入另一行的编辑、切换列表上下文或关闭列表之后返回
- **THEN** 不改任何已保存名称、不替换现有输入、不切换会话或抢焦点；仍在原行上下文的生成失败显示反馈并允许再次操作
