# Spec Delta

## ADDED Requirements

### Requirement: Default Main loads bundled OpenSpec Skills by stage

默认 Main Harness SHALL 随应用提供 `openspec-explore` 和 `openspec-propose`。默认 Main 在进入新变更的 Explore 时 SHALL 加载 `openspec-explore` 正文，在获得当前范围的拟提案授权并进入 Propose 时 SHALL 加载 `openspec-propose` 正文。两者属于默认 Main 的流程资源，用户无需手动调用、导入或在项目中选择。角色的项目 Skill 清单仍按各自的项目选择产生。

#### Scenario: Start Explore from an ordinary change request
- **WHEN** 用户在默认 Main 的 Chat 提出新变更，且 Main 的项目 Skill 选择为空
- **THEN** Main 加载随包的 `openspec-explore` 并依据项目 OpenSpec 现状开展探索，整理范围供用户审阅

#### Scenario: Start Propose after scope approval
- **WHEN** 用户对当前范围卡点击「按此范围拟提案」
- **THEN** Main 加载随包的 `openspec-propose`，在该会话的候选规划区使用同一个 change 按项目 schema 写工件、校验并发布提案
- **AND** 用户在提案评审后点击「创建任务」才交接已审版本并启动实施

#### Scenario: Handle routine messages without starting a planning stage
- **WHEN** 默认 Main 处理普通事实查询、现有服务操作或与新变更无关的任务通知
- **THEN** Main 按相应的既有流程处理，仅实际进入 Explore 或 Propose 时加载对应的流程资源

#### Scenario: Keep custom Harness and project Skill selection independent
- **WHEN** 用户选择了自定义 Main Harness，或在项目的全局库选择中维护同名 Skill
- **THEN** 自定义 Harness 的默认行为由其自身决定，默认 Main 的阶段加载使用随该包提供的正文，项目选择的 Skill 仍按原有规则发现和显式调用
