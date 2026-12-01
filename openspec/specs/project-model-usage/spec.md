# project-model-usage Specification

## Purpose
让用户在现有模型设置中比较当前项目各模型的已记录 Token 和缓存效率，并在原位核对消耗来自哪些任务和 Main 对话，而不影响全局模型配置。

## Requirements

### Requirement: Usage stays within the existing settings dialog
系统 SHALL 在七个现有设置分类的「模型」中提供「配置 / 用量」，每次打开默认配置，明确区分本机共享配置和当前项目用量。两侧读取失败 MUST NOT 阻断另一侧；配置、测试和保存沿用原行为。

#### Scenario: Navigate without losing dialog state
- **WHEN** 用户填写配置草稿和临时 Key，切换用量、展开模型、滚动并暂离模型分类
- **THEN** 返回时保留草稿、Key、测试状态、展开项和滚动位置
- **AND** 导航不保存、不测试、不调用模型，关闭沿用取消草稿和焦点返回语义

### Requirement: Usage is loaded on demand and expanded in place
用量 SHALL 在进入时按需读取，区分加载、无记录、读取失败和手动重新读取。成功时 SHALL 展示项目已记录总 Token 和按总 Token 降序的模型及命中率，标记仅历史记录。模型行 SHALL 可通过键盘和指针切换展开，至多一项；Task 按总 Token 降序，Main 单独列出，两者明细展示总 Token、缓存读写及命中率。

#### Scenario: Compare consumption on a narrow screen
- **WHEN** 用户在桌面或 360px 窗口激活另一个模型行
- **THEN** 原行收起，新行在原处展开，不跳页、不撑宽并保留可见焦点和可读明细

#### Scenario: Recover from a read failure
- **WHEN** 用量请求失败而用户手动重新读取并成功
- **THEN** 从错误转到实际结果，不将错误展示成零或无记录

### Requirement: Records follow the actual project and model connection
系统 SHALL 仅保存和统计当前项目 Main、TaskLead、Worker 的正式可归属用量。身份以调用实际模型和连接为准，同名不同连接可区分，历史不随配置改写。重复通知、重建、暂停继续和正常重启 MUST NOT 重复计量；已回传的失败或停止调用用量 SHALL 保留，设置测试 MUST NOT 计入。

#### Scenario: Connection changes between calls
- **WHEN** 空闲 Agent 换用同名的另一连接继续对话
- **THEN** 旧用量保留原归属，新用量归于新连接，另一项目读取不到这些记录

#### Scenario: Task lifecycle
- **WHEN** Task 移入回收站后被彻底删除
- **THEN** 回收站期间保留用量，彻底删除后移除，不从聊天恢复

### Requirement: Totals represent recorded consumption rather than billing
统计 SHALL 复用可靠归属的历史快照，不与同一来源新记录叠加；缺失或无法归属是覆盖缺口，MUST NOT 补扫旧会话或猜测。全部输入＝未缓存输入＋缓存读＋缓存写，总 Token＝全部输入＋输出；命中率＝合计缓存读÷合计全部输入。输入为零时命中率不可计算，实际零计数显示为零。界面 SHALL 说明仅已记录用量，非供应商账单。

#### Scenario: Compare normalized provider usage
- **WHEN** 有 OpenAI 已扣缓存的输入和 Anthropic 分列缓存的正式回传
- **THEN** 按归一化计数聚合，不重复扣除缓存或增加推理，不平均百分比

### Requirement: The project usage query is read-only and sanitized
查询 SHALL 沿用本地服务访问限制，只返回所需的脱敏身份、Task 和统计。MUST NOT 暴露凭据、原始会话或私有推理，不创建执行、不修改模型配置或调用供应商。

#### Scenario: Inspect historical usage without working configuration
- **WHEN** 全局模型配置不存在或读取失败而本项目有已记录用量
- **THEN** 仍可读取统计，单任务监视器照常使用原来的数据和界面
