## MODIFIED Requirements

### Requirement: Skills are durable project directory resources

系统 SHALL 为同一机器同一系统用户维护一个独立于 Pi CLI 的 PiDone 全局 Skill 库。一个 Skill SHALL 包含根目录 SKILL.md 及其支持文件，保留内部相对路径与文件内容；references、scripts、assets 等子目录 SHALL 属于同一个 Skill。全局库 SHALL 独立于各角色的选择，创建或导入 MUST NOT 自动分配给任何角色。保存的目录、文件及使用关系 SHALL 在刷新和正常重启后恢复，不同数据目录的 PiDone 项目共享同一安装。

#### Scenario: Reopen a complete Skill after restart
- **WHEN** 用户保存包含 SKILL.md、references/guide.md 和 assets 中原文件的 Skill，随后正常重启
- **THEN** 全局库恢复同一 Skill、内部层级和原文件，角色仍只引用此前明确选择的 Skills

#### Scenario: Add a resource before any Agent selects it
- **WHEN** 用户新建或导入一个有效 Skill
- **THEN** 该 Skill 进入全局库，三个角色原有选择均不改变

### Requirement: Directory import preserves one selected Skill folder

用户 SHALL 能通过系统文件夹选择器选择一个 Skill 目录。系统 SHALL 读取该选择提供的完整文件集合，并在服务端校验后导入全局副本，无需用户手填服务器路径或重新填写已有主说明元数据。导入 SHALL 要求根目录存在可由原生 Skill 格式识别的 SKILL.md，保留参考文件、嵌套目录及二进制内容；导入及后续编辑、删除 MUST NOT 修改来源目录。无效目录、重名资源或超出有限传输范围的导入 SHALL 整体拒绝并提供原因，不覆盖既有资源或发布部分目录。

#### Scenario: Import a Skill and its references
- **WHEN** 用户选择包含 SKILL.md、references/nested/checklist.md 和二进制附件的目录
- **THEN** 全局副本保留这些文件的相对路径与内容，Skill 名称和描述按主说明解析，来源目录保持原样

#### Scenario: Reject an invalid or conflicting import
- **WHEN** 选择中缺少有效根 SKILL.md、与全局库中已有 Skill 同名，或请求超限
- **THEN** 本次导入不进入全局库，已有目录及角色选择保持此前确认值，并返回具体原因

### Requirement: Deletion preserves resource and role-reference integrity

删除单个支持文件或子目录 SHALL 只移除指定范围，不删除 Skill 本身或清除角色对该 Skill 的选择；根 SKILL.md MUST NOT 被单独删除。确认删除整个 Skill 后 SHALL 同时从全局库移除该项，并使各项目所有角色的该项引用失效；重新导入 MUST NOT 恢复旧选择，主说明及全部支持文件随整项删除。删除前 SHALL 提供具体目标与影响，取消 MUST 保留原资源和引用。该操作 SHALL 为全局副本的永久删除，不进入任务回收站，也不删除外部导入来源。失败或结果未知 MUST NOT 被显示为已经完整删除，不允许产生指向已消失目录的角色引用。

#### Scenario: Delete one reference while retaining its Skill
- **WHEN** 用户确认删除某 Skill 的 references/notes.md 或 references 子目录
- **THEN** 指定范围从全局副本移除，根 SKILL.md、其他内容及对该 Skill 的角色引用保留

#### Scenario: Delete a shared Skill
- **WHEN** Main 和 Worker 均选择了某 Skill，用户核对影响后确认删除整项
- **THEN** 该 Skill 从全局库及两者的选择中移除，来源目录和其他 Skills 保持原样，刷新后不重新出现

#### Scenario: Cancel deletion or target the main description alone
- **WHEN** 用户取消删除，或请求单独删除根 SKILL.md
- **THEN** 资源与角色引用保持原状；主说明只能随整个 Skill 一起删除

### Requirement: Resource operations are confined to managed project paths

资源读取和写入 SHALL 沿用工作台现有本地访问来源限制，并验证 Skill 属于 PiDone 全局库、角色配置属于当前项目。文件操作 SHALL 只接受有效资源标识和资源内相对路径；绝对路径、越界路径、重复路径以及通过符号链接逃逸受管理目录的访问 MUST 被拒绝。导入的内容 SHALL 作为文件数据保存，管理操作 MUST NOT 执行其中的脚本、安装依赖或加载其为扩展。资源保存或删除的并发旧值冲突 SHALL 明确拒绝，保留已确认的新值与客户端草稿，不自动重放写入。

#### Scenario: Reject a path outside the Skill
- **WHEN** 请求引用非受管资源、绝对路径、上级目录或逃逸链接
- **THEN** 服务端拒绝读取或修改，不返回或改写受管理范围外的内容

#### Scenario: Preserve a newer file after a stale save
- **WHEN** 文件已被另一次成功保存更新，用户随后提交基于旧内容的草稿
- **THEN** 旧保存被拒绝，较新文件保留，草稿和冲突原因可供用户核对

### Requirement: Active use protects Skill directories from disruptive mutations

当已接受的 Agent 调用正在初始化、执行、使用工具或处理已排队续接，且其可用清单引用某 Skill 时，任何项目的资源管理操作 SHALL 在修改或删除该 Skill 的目录内容前拒绝该次操作并说明正在使用。该拒绝 MUST NOT 中断原调用、自动暂停 Task 或启动等待／重试任务；用户 SHALL 能在相关调用结束或主动停止后重新操作。仅修改角色选择或角色指令 SHALL 按空闲生效边界保存，不热切换进行中调用；此保护不构成对完整文件工具的安全隔离。

#### Scenario: Try to delete a Skill referenced by a running Worker
- **WHEN** 一个正在执行的 Worker 可用清单包含目标 Skill，另一项目的用户确认删除该 Skill
- **THEN** 删除被明确拒绝，目录和引用保持原状，原 Worker 按现有任务继续执行

#### Scenario: Modify after active use ends
- **WHEN** 引用该 Skill 的相关调用及续接均结束，用户重新保存或删除
- **THEN** 操作可以按正常校验执行，后续调用读取当前保存结果

## ADDED Requirements

### Requirement: Opened legacy projects retain installed Skills and assignments

系统 SHALL 只在打开旧项目时处理该项目的旧目录与角色选择，不扫描其他数据目录。全局库无同名项时 SHALL 安装旧目录并延续明确选择；同名内容相同（完整相对目录与文件字节） SHALL 复用同一安装。内容不同时 MUST NOT 覆盖全局项或把冲突选择绑定到它，SHALL 保留旧文件与旧选择信息并提供冲突提示。已迁移安装被删除后，旧目录 MUST NOT 在重启或重新导入时复活为旧分配。

#### Scenario: Upgrade with new, identical and conflicting content
- **WHEN** 一个有旧角色选择的项目首次打开，全局库已有同名相同与同名不同的安装
- **THEN** 相同项复用且选择延续，非同名旧安装及选择迁移，冲突旧文件和选择信息保留并提示且不加载同名不同内容
