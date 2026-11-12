# Spec Delta

## MODIFIED Requirements

### Requirement: Confirmed goals create stable tasks

系统 MUST 在 Main 理解并与用户明确确认项目变更的执行目标后创建正式 Task。默认 Main SHALL 调查、澄清影响结果的需求并整理目标及验收条件，将新增功能、修改源码、修复功能及其他需要实施和交付的项目变更交给 Task 团队；讨论、确认事实和认可方案 MUST NOT 自动视为开始实施。明确执行确认 SHALL 对应当前目标。Task SHALL 具有稳定身份并唯一对应一个 Scope；切换会话、替换模型或重建上下文 MUST NOT 改变 Task 身份。确认范围内的实现、测试和修复 SHALL 由 TaskLead 组织 Workers 自动推进，无需逐步骤审批。

Main 的需求调查、事实查询及返回已有服务入口 SHALL 不创建实施任务。用户明确要求运行既有项目，或启动、停止、重启指定项目服务时，默认 Main SHALL 直接执行并检查实际结果；这条明确指令 SHALL 作为该次运行操作的授权，不再要求目标确认。必要准备 SHALL 可以按项目已有脚本、依赖声明和锁文件完成安装或构建，运行产生的日志、进程信息、依赖安装目录和构建产物不构成新的项目变更需求。Main MUST NOT 为此创建正式 Task、change、worktree 或实施 Workers，也不得将角色分工描述为缺少命令工具权限。

Main SHALL 根据用户要求区分启动与重启：普通启动可以复用已核对的运行服务，明确重启则 SHALL 操作已识别的目标服务并验证重新运行的结果，不能仅返回旧入口。停止或重启前 SHALL 核对进程与目标项目的关联，MUST NOT 仅因端口相同而停止无关进程。用户要求保持服务运行时，服务 SHALL 在本次正常回复结束后仍可访问，Main SHALL 能继续处理后续消息。

运行操作 SHALL 保持源码、依赖声明、锁文件、项目配置和规格工件不变。失败时 SHALL 如实报告原因；若继续需要修改这些项目内容，Main SHALL 明确所需修复目标并等待既有 Task 执行确认，MUST NOT 默默扩大为项目修复或自动创建任务。临时运行 MUST NOT 自动恢复已暂停 Task、重开已完成 Task，或改写原目标、版本和验收证据。Task 正式交付中的启动与行为验收 SHALL 继续由团队按原流程完成，临时运行不替代正式交付检查。

#### Scenario: Discussion alone does not start work
- **WHEN** 用户仍与 Main 讨论需求、文档或方案，尚未明确确认实施
- **THEN** Main 可以调查现状并保存讨论和候选目标，项目实施不开始，不创建正式 Task 或启动实施 Workers

#### Scenario: Confirmed work continues after the browser disconnects
- **WHEN** 用户确认持续交付目标后关闭 Web UI，而 Server 仍在运行
- **THEN** Task 继续执行并记录真实状态；重新连接后用户能读取同一 Task 的进展

#### Scenario: A direct instruction needs no formal delivery task
- **WHEN** 用户明确要求“把当前项目运行起来”，项目已有可用的启动方式
- **THEN** Main 直接执行或核对并复用已有服务，验证入口后返回真实结果，不要求确认目标，不创建 Task 或实施工作区
- **AND** 若本次启动了用户要求保持运行的服务，正常回复结束后入口仍可访问

#### Scenario: Acknowledging understanding does not authorize execution
- **WHEN** 用户确认 Main 对需求理解正确，但未确认开始实施当前候选项目变更目标
- **THEN** 对话继续保持需求沟通，不把一句普通确认直接转换为创建 Task

#### Scenario: Query a running application
- **WHEN** 用户询问已有成果的当前状态或入口
- **THEN** Main 查询当前事实并返回真实结果，查询本身不创建 Task 或修改项目

#### Scenario: A confirmed project change uses the delivery team
- **WHEN** 用户提出新增功能或修改代码的需求，Main 已对齐目标且用户明确确认实施
- **THEN** 系统创建 Task 交给 TaskLead 组织 Workers，Main 不直接修改项目完成需求
- **AND** 对已确认的同一目标不重复索取普通工程操作许可

#### Scenario: Prepare an existing project without changing its definition
- **WHEN** 用户明确要求启动现有项目，启动需要按现有锁文件安装依赖或按已有脚本构建
- **THEN** Main 直接完成必要准备并尝试启动，不因此创建 Task，也不修改源码、依赖声明、锁文件或项目配置

#### Scenario: Restart an explicitly identified project service
- **WHEN** 用户明确要求停止并重新启动已有项目服务
- **THEN** Main 核对并停止该目标服务，再执行启动和可访问性检查，返回实际结果，不以“已经运行”代替重启，也不停止无关服务

#### Scenario: A runtime failure requires a project fix
- **WHEN** 启动失败，继续需要修改源码、依赖声明、锁文件或项目配置
- **THEN** Main 报告具体阻塞，明确修复目标供用户确认，不直接修改项目，也不把原来的启动指令当作修复 Task 的执行确认

#### Scenario: Run existing code without resuming a historical task
- **WHEN** 项目已有暂停或完成的 Task，用户在 Main 中明确要求启动当前项目或重新运行已有成果
- **THEN** Main 直接处理该次运行操作，原 Task 保持原状态、目标和交付依据，不创建关联实施任务或恢复旧团队执行
