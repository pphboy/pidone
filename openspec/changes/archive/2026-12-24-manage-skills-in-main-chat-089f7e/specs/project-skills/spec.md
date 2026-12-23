## ADDED Requirements

### Requirement: Main can inspect real Skill status on demand

Main 的管理查询 SHALL 默认针对当前角色，可按名称、描述或来源路径匹配本项目 Main 已保存分配、本轮受理状态、全局库、本项目发现项和全局外部候选。按需刷新仅重扫已支持的目录。结果 SHALL 按稳定身份区分来源、范围、有效性、加载、分配和自动或仅显式调用状态，限制返回量并说明截断，不返回正文、其他项目私有资源或角色指令。查询和重扫 MUST NOT 修改加载或分配。

#### Scenario: Compare saved and running state
- **WHEN** 当前调用已经受理，用户从设置更改 Main 分配后查询
- **THEN** 可分辨本轮受理清单和最新分配的差别，待下次生效、仅显式调用与资源失效不混为未安装

#### Scenario: Find a newly installed external Skill
- **WHEN** 用户刚安装全局外部资源并请求重扫，另有本项目同名项
- **THEN** 结果区分两者，清楚标记尚未加载的全局候选；扫描不完整时如实说明，不把失败当成无匹配

### Requirement: Main Skill actions require a bound user decision

服务端 SHALL 将待操作项绑定原项目和 Main 会话、实际资源身份与来源、操作及续接意图、相关选择版本和同名替换双方。仅原会话有效卡的用户决定可执行一次；提议本身不得写配置或传入未分配项正文。执行前 SHALL 复核归属、可用性、版本、路径和操作资格。仅本次使用与直接启用只适用于当前项目可分配项；全局加载只适用于本机已发现的有效全局外部项。调用期间保留资源使用保护。

#### Scenario: Reject invalid decisions and invalid scope
- **WHEN** 用户拒绝，或提交已处理、已过期、其他会话或项目的操作，或确认前相关选择已变化、目标消失或链接越界
- **THEN** 该决定不写配置、不触发使用或换源，反馈取消或具体失败；曾成功的操作不会重复执行

#### Scenario: Prevent a discovery shortcut
- **WHEN** 请求仅本次使用或直接启用未加载的全局外部项，或将项目专属项加载到全局
- **THEN** 操作被拒绝，不传入正文，不以其他同名项补选

#### Scenario: Replace one Main source
- **WHEN** 确认用指定来源替换本项目 Main 已启用的同名资源
- **THEN** 校验新旧双方后一次完成角色换源；冲突或未确认时保留原选择，其他角色、项目分配和任务团队选择均不改写

### Requirement: Global loading and Main assignment report independent outcomes

仅加载 SHALL 在现有全局外部选择上增添目标，不新增项目角色分配；仅启用 SHALL 只写当前项目 Main 选择。组合操作 SHALL 一次确认两个明确动作，先校验两项前提，再依次加载和启用，不能覆盖较新选择。按实际提交分别反馈，失败或未知不得宣称全部成功，不自动重试写入或撤销已提交的共享加载。

#### Scenario: Persist the requested changes only
- **WHEN** 用户仅加载、仅启用或确认加载并启用后刷新并正常重启
- **THEN** 全局库和角色选择仅包含相应变化，原有其他加载项保持，重新加载同一身份可恢复旧引用，不建立全局角色默认值

#### Scenario: Assignment fails after global load
- **WHEN** 组合操作中加载已提交而项目保存失败
- **THEN** 分别显示全局已加载和 Main 未启用，保留已提交加载，不自动续接原工作或重复写入
