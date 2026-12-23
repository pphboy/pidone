# project-skills Specification

## Purpose

将 Skill 作为同一系统用户的 PiDone 项目共享的完整目录资源，支持主说明、参考资料、子目录及其他文件的统一管理。导入保留原内容，角色通过选择引用这些资源，目录维护与 Agent 分工各有清楚归属，保存和删除结果在刷新及正常重启后仍然有效。

## Requirements

### Requirement: Skills are durable project directory resources

系统 SHALL 为同一机器同一系统用户维护一个独立于 Pi CLI 的 PiDone 全局 Skill 库。一个 Skill SHALL 包含根目录 SKILL.md 及其支持文件，保留内部相对路径与文件内容；references、scripts、assets 等子目录 SHALL 属于同一个 Skill。全局库 SHALL 独立于各角色的选择，创建或导入 MUST NOT 自动分配给任何角色。保存的目录、文件及使用关系 SHALL 在刷新和正常重启后恢复，不同数据目录的 PiDone 项目共享同一安装。全局库操作 SHALL 不依赖项目且不返回项目私有选择、指令或迁移警告。

#### Scenario: Reopen a complete Skill after restart
- **WHEN** 用户保存包含 SKILL.md、references/guide.md 和 assets 中原文件的 Skill，随后正常重启
- **THEN** 全局库恢复同一 Skill、内部层级和原文件，角色仍只引用此前明确选择的 Skills

#### Scenario: Add a resource before any Agent selects it
- **WHEN** 用户新建或导入一个有效 Skill
- **THEN** 该 Skill 进入全局库，三个角色原有选择均不改变

#### Scenario: Manage the library without a project
- **WHEN** 用户从首页列出、新建、导入、读取、编辑或删除全局 Skill 库中的资源
- **THEN** 不需登记或打开项目，仍按现有本机访问、路径、版本、活动引用与删除校验操作同一份安装库
- **AND** 操作不启动或迁移任何项目，之后从项目的全局设置可重读已提交结果，项目角色选择与指令仍按当前项目验证归属

### Requirement: Directory import preserves one selected Skill folder

用户 SHALL 能通过系统文件夹选择器选择一个 Skill 目录。系统 SHALL 读取该选择提供的完整文件集合，并在服务端校验后导入全局副本，无需用户手填服务器路径或重新填写已有主说明元数据。导入 SHALL 要求根目录存在可由原生 Skill 格式识别的 SKILL.md，保留参考文件、嵌套目录及二进制内容；导入及后续编辑、删除 MUST NOT 修改来源目录。无效目录、重名资源或超出有限传输范围的导入 SHALL 整体拒绝并提供原因，不覆盖既有资源或发布部分目录。

#### Scenario: Import a Skill and its references
- **WHEN** 用户选择包含 SKILL.md、references/nested/checklist.md 和二进制附件的目录
- **THEN** 全局副本保留这些文件的相对路径与内容，Skill 名称和描述按主说明解析，来源目录保持原样

#### Scenario: Reject an invalid or conflicting import
- **WHEN** 选择中缺少有效根 SKILL.md、与全局库中已有 Skill 同名，或请求超限
- **THEN** 本次导入不进入全局库，已有目录及角色选择保持此前确认值，并返回具体原因

### Requirement: Skill files support scoped creation and independent saves

系统 SHALL 支持在指定 Skill 根目录或已有子目录下创建 UTF-8 文件，并支持通过相对文件路径形成子目录。文本文件 SHALL 能逐文件查看、编辑和保存，二进制文件 SHALL 原样保留并以适合其类型的方式查看或标明类型。切换文件 MUST NOT 将一个文件的草稿写入另一文件；只有明确保存的内容才作为已保存结果。SKILL.md 的保存 SHALL 保持该 Skill 的有效身份与原生格式，拒绝使资源失效的修改；本次不通过正文保存隐式重命名整个 Skill。

#### Scenario: Create a reference in the chosen directory
- **WHEN** 用户在某 Skill 的 references 目录下新建 notes.md
- **THEN** 新文件位于该 Skill 的 references/notes.md，其他 Skill 的文件及角色选择不变

#### Scenario: Keep separate drafts and save one file
- **WHEN** 用户编辑两个参考文件并切换阅读，只保存其中一个
- **THEN** 各草稿仍属于原文件，已保存内容只更新对应文件，未保存草稿不被当作其他 Agent 可读取的新内容

#### Scenario: Reject invalid main-description edits
- **WHEN** SKILL.md 编辑将导致原生格式不可识别或改变该 Skill 的身份
- **THEN** 服务端拒绝保存并保留原有效文件，用户输入继续可编辑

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

资源读取和写入 SHALL 沿用工作台现有本地访问来源限制，验证自管资源属于 PiDone 全局库、外部资源属于该入口允许的发现范围（全局外部库的文件读取还须验证明确加载），角色配置属于当前项目。文件操作 SHALL 只接受有效资源标识和资源内相对路径；绝对路径、越界路径、重复路径以及通过符号链接逃逸的访问 MUST 被拒绝。外部资源每次读取主说明或附属文件前 SHALL 验证目录归属和真实路径仍在对应 Skill 内；资源管理 MUST NOT 对外部源新增、编辑或删除文件、目录或整个 Skill。导入的内容 SHALL 作为文件数据保存，管理操作 MUST NOT 执行其中的脚本、安装依赖或加载其为扩展。资源保存或删除的并发旧值冲突 SHALL 明确拒绝，保留已确认的新值与客户端草稿，不自动重放写入。

#### Scenario: Reject a path outside the Skill
- **WHEN** 请求引用未授权资源、绝对路径、上级目录或逃逸链接
- **THEN** 服务端拒绝读取或修改，不返回或改写允许范围外的内容

#### Scenario: Preserve a newer file after a stale save
- **WHEN** 文件已被另一次成功保存更新，用户随后提交基于旧内容的草稿
- **THEN** 旧保存被拒绝，较新文件保留，草稿和冲突原因可供用户核对

#### Scenario: Reject external mutations and changed links
- **WHEN** 客户端在全局或项目资源接口直接提交外部 ID 写入或删除，或发现后的主说明、支持文件被换成越出本 Skill 的链接
- **THEN** 服务端拒绝对应操作，不返回越界内容、修改源文件或误作用于同名自管项

### Requirement: Active use protects Skill directories from disruptive mutations

当已接受的 Agent 调用正在初始化、执行、使用工具或处理已排队续接，且其可用清单引用某 Skill 时，任何项目的资源管理操作 SHALL 在修改或删除该 Skill 的目录内容前拒绝该次操作并说明正在使用。该拒绝 MUST NOT 中断原调用、自动暂停 Task 或启动等待／重试任务；用户 SHALL 能在相关调用结束或主动停止后重新操作。仅修改角色选择或角色指令 SHALL 按空闲生效边界保存，不热切换进行中调用；此保护不构成对完整文件工具的安全隔离。

#### Scenario: Try to delete a Skill referenced by a running Worker
- **WHEN** 一个正在执行的 Worker 可用清单包含目标 Skill，另一项目的用户确认删除该 Skill
- **THEN** 删除被明确拒绝，目录和引用保持原状，原 Worker 按现有任务继续执行

#### Scenario: Modify after active use ends
- **WHEN** 引用该 Skill 的相关调用及续接均结束，用户重新保存或删除
- **THEN** 操作可以按正常校验执行，后续调用读取当前保存结果

### Requirement: Opened legacy projects retain installed Skills and assignments

系统 SHALL 只在打开旧项目时处理该项目的旧目录与角色选择，不扫描其他数据目录。全局库无同名项时 SHALL 安装旧目录并延续明确选择；同名内容相同（完整相对目录与文件字节） SHALL 复用同一安装。内容不同时 MUST NOT 覆盖全局项或把冲突选择绑定到它，SHALL 保留旧文件与旧选择信息并提供冲突提示。已迁移安装被删除后，旧目录 MUST NOT 在重启或重新导入时复活为旧分配。

#### Scenario: Upgrade with new, identical and conflicting content
- **WHEN** 一个有旧角色选择的项目首次打开，全局库已有同名相同与同名不同的安装
- **THEN** 相同项复用且选择延续，非同名旧安装及选择迁移，冲突旧文件和选择信息保留并提示且不加载同名不同内容

### Requirement: Discover existing external Skills in scoped roots

Daemon 启动 SHALL 发现用户级 `~/.claude/skills`、`~/.codex/skills`、`~/.agents/skills`、`~/.config/agents/skills`；设置对应覆盖时分别以 `CLAUDE_CONFIG_DIR/skills`、`CODEX_HOME/skills`、`XDG_CONFIG_HOME/agents/skills` 替代 Claude、Codex、Universal 默认路径，不改变 Shared。项目初始化 SHALL 仅追加当前项目根相对的 `.claude/skills`、`.codex/skills`、`.agents/skills`。手动刷新 SHALL 重扫当前入口可见范围。仅索引含有效根 `SKILL.md` 的 Skill 目录及名称、描述、路径、来源等元数据，不预载正文或支持文件、不复制、不自动加载到全局库、不自动分配。

#### Scenario: Discover before any project is open
- **WHEN** Windows、Linux 或 macOS 用户首次启动，设置了部分覆盖，尚无项目
- **THEN** 仅有效用户级入口产生全局外部候选，替代前的路径不额外扫描，缺失入口不阻断其他资源
- **AND** 首页无需项目即可发现和刷新候选，不启动项目或返回项目资料

#### Scenario: Keep project resources local
- **WHEN** 项目 A、B 均已打开，A 刷新其项目目录新加入的 Skill
- **THEN** A 看到该项目资源和全局库，首页与 B 均不能列出、预览或分配 A 的项目项，即使持有其 ID

### Requirement: Load discovered global Skills only by explicit user selection

同一系统用户的首次引导和全局设置 SHALL 读写同一份外部全局加载选择，按稳定 ID 保存，刷新和正常重启后保留。默认无外部全局加载选择。自动发现 SHALL 仅提供候选；明确提交并验证发现范围和身份后才引用原目录进入全局库。全局库 SHALL 包含 PiDone 自管项及明确加载的全局外部项；项目 SHALL 仅组合该库及本项目发现项，另可呈现该项目原有的不可用分配。未加载全局项不得通过直接角色写入或库详情接口绕过边界。加载 SHALL 不产生全局角色默认值或任何项目角色分配，且不得复制、写删源文件。

#### Scenario: Reopen the same global selection
- **WHEN** 用户在首次引导加载部分外部候选，重启并在 Settings 打开「管理全局加载」
- **THEN** 回读同一加载选择；未加载项可重新找到但不进入项目可分配库，且未新增任一角色选择

#### Scenario: Unload and later reload a selected Skill
- **WHEN** 用户从 Settings 保存取消加载，且多个项目原已分配该项
- **THEN** 该资源不再可新增分配，不写删原目录也不改写各项目选择；原引用仅在所属项目显示不可用并可解除
- **AND** 重新加载同一有效身份后仍保留的分配可恢复，另一同名目录不得继承旧引用；已解除的分配不恢复

#### Scenario: Protect previously saved loading choices
- **WHEN** 用户取消管理草稿，或提交已过期选择、跨作用域 ID 或刚失效的新增候选
- **THEN** 取消不写；无效或过期提交明确失败，不部分保存或覆盖较新的选择

### Requirement: External identity follows the allowed real directory

同一作用域内经符号链接、Windows Junction 等入口指向同一实际 Skill 目录的条目 SHALL 合并并保留全部来源。不同实际目录即使同名同内容也 SHALL 独立，包括与自管项同名的情况。身份 SHALL 在重扫、来源别名增减、内容更新和正常重启后保持稳定。系统 MUST NOT 因入口改指或出现另一同名目录而转移已有分配。

#### Scenario: Merge aliases but not names
- **WHEN** Claude 链接至 Shared 的同一 Skill，Codex 和 PiDone 另有同名目录
- **THEN** 发现视图中的 Claude 与 Shared 别名合并，和 Codex 保持独立；明确加载后与 PiDone 自管项仍是三个独立条目
- **AND** 移除 Claude 别名不移除仍由 Shared 发现的既有加载与角色选择

#### Scenario: Ignore unsafe and invalid entries
- **WHEN** 存在无效说明、无法访问的目录、循环或失效链接、指向允许范围外的链接或内部目录
- **THEN** 跳过异常项继续发现；不得跨作用域或跨项目追踪链接，不扫描 `.system`、`.git` 等内部目录、npm 缓存、node_modules 或整个用户主目录
- **AND** 不执行 npx、安装依赖、运行 Skill 脚本或额外加载插件、指令文件

### Requirement: Enable only one Skill per name for a project role

系统 SHALL 按当前项目、角色和稳定资源标识持久保存选择；同一角色同一原生名称至多启用一份。切换同名资源 SHALL 以明确确认的新旧对象为准，一次完成替换；未确认、版本冲突或目标不可用 MUST NOT 造成原选择丢失或部分替换。不同项目、不同角色可选择不同版本。失效或取消全局加载的已选外部项 SHALL 保留分配、标明不可用并允许解除，同一资源恢复有效且仍属于可用库后仍遵循现存选择。

#### Scenario: Change exactly one role
- **WHEN** Main 和 Worker 已选自管版本，用户仅为 Main 确认换用同名项目版本后重启
- **THEN** Main 只选项目版本，Worker 仍选自管版本，其他项目不变

#### Scenario: Refuse stale switches
- **WHEN** 确认切换前另一入口已改变该角色同名分配，或新目标失效
- **THEN** 服务端拒绝过期切换并反馈原因，保留最新已提交的选择，不按名称挑选替代项

#### Scenario: Preserve or remove a missing assignment
- **WHEN** 已分配外部项消失后刷新并重启，随后原资源恢复
- **THEN** 缺失时当前项目可看到原分配但不能新增启用，恢复后仍选中的角色可再次加载，期间已解除的角色不再启用

### Requirement: Task Skill selections use the current project library without changing assignments

用户 SHALL 能为本次 TaskLead 或 Worker 增减当前项目允许的全局库和本项目专属 Skills，即使相应项目角色原来未勾选。服务端 MUST 按实际稳定 ID、范围、来源有效性和同角色同原生名称至多一份的约束校验。共享方案只接受自管全局项及明确加载的全局外部项。任务选择、保存方案和创建任务均 MUST NOT 写入项目角色分配、全局加载或原始目录。

#### Scenario: Choose locally without changing settings
- **WHEN** 用户给本次 TaskLead 增选一个可用的本项目 Skill，给本次 Worker 增选一个尚未分配但已加载的全局 Skill，并移除一项默认分配
- **THEN** 只有本任务相应角色的清单变化，项目与全局设置保持原状；新的默认提案仍从项目分配开始

#### Scenario: Refuse a forged scope or a duplicate native name
- **WHEN** 直接请求把项目资源写入共享方案，把另一个项目或未全局加载的外部资源交给任务，或在同一角色选择两个原生名称相同的资源
- **THEN** 拒绝本次不合法保存或创建，不采信客户端声明的范围、名称或路径，不隐式替换或合并两个来源
- **AND** 方案与目标项目专属项重名时可看到冲突并手动保留其中一份；不同角色可各自选不同来源

### Requirement: A saved selection is not a permanent grant or a copy of Skill contents

每次接受新的空闲调用时 SHALL 用本任务选择在原归属范围内重新校验身份、可用性和当前内容，沿用已有调用期保护。项目角色分配变化不等于资源失效。已删除、取消全局加载或越界的资源 MUST NOT 继续进入新索引或按同名资源替补，实际问题须在该任务中向用户明确提示。普通按需清单保留其余有效项；显式引用或委派指定不可用项时拒绝该请求并指出该项。

#### Scenario: Change the assignment, then unload the resource
- **WHEN** Worker 所选 A 被从项目默认分配中取消，但仍在全局库；之后全局取消加载 A
- **THEN** 仅取消项目分配时该任务仍可用 A；取消全局加载后不切换进行中的调用或已接受续接，之后新调用提示 A 不可用并排除 A，不撤销任务已保存的选择
- **AND** 重新加载同一有效身份后下一次新调用可使用它，另一份同名资源不能恢复旧引用

#### Scenario: Update files between calls
- **WHEN** 任务暂停期间更新了已选 Skill 的说明，未改变其身份和归属，随后用户恢复任务
- **THEN** 后续调用使用当前有效内容，活跃使用保护及外部目录读取校验仍有效，任务未另存一份文件或长期占用资源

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
