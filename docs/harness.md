# Harness packages

[English](harness.en.md) · [返回 README](../README.zh-CN.md) · [使用指南](usage.md) · [验证指南](validation.md)

本指南维护 Harness 的配置、资源加载、生效和迁移。用户操作见[项目 Skills 与 Agent 设置](usage.md#项目-skills-与-agent-设置)。角色的实际方法以 [Main、TaskLead、Worker 包](../src/harness/)的 `instructions.md` 为准；工具参数、状态和交付约束以 [Runtime](../src/server/runtime.ts)、[共享契约](../src/shared/)和 [agent-harness 规格](../openspec/specs/agent-harness/spec.md)为准，不以本指南概述取代。

各项目有独立的 Main / Task Layer、SDK 会话、角色配置和工作区；全局模型、全局 Skills 和 Global 记忆为系统用户共享资源，不跨项目复用 Actor 或项目资料。所有角色保留 Pi 原生文件和命令工具，Task 协作工具在此基础上追加。

## 自动加载与按需记忆

SDK 工作请求的 `context` 阶段临时加入适用记忆，不写入 SDK 历史；新会话、续接、压缩后继续等会重新选择，失败不沿用旧正文。传输重试沿用本次输入，独立摘要、压缩、连接测试和预热不额外加载。每次先选 Project 再选同角色组 Global；完整 Preference 预算 3,000 估算 token，其余索引预算 1,000，合计含格式等不超过 4,000。索引不足可搜索；明确要求和已确认边界优先于记忆，项目偏好优先于全局。

`search_memory`、`read_memory` 按角色组读取，只有 Main 可显式跨组搜索并通过 `propose_memory` 提案；用户在当前 Main 会话确认后才写入。自动资料发送证据和主动读取证据保存于接收项目，旧记忆和快照在升级后保留。发送前核对上下文材料的来源标记和完整正文，并清除临时标记；用户自行粘贴的相同正文不计为自动发送。具体规则见 [memory context](../src/server/memory-context.ts)、[证据历史](../src/server/memory-history.ts)及 [agent-harness 记忆章节](../openspec/specs/agent-harness/spec.md#requirement-default-roles-use-available-memory-as-reference-material)。记忆服务的角色约束不是原生工具沙箱。

## Main 的运行与实施边界

默认 Main 的项目启动、停止、重启及查询方法在 [Main 指令](../src/harness/main/instructions.md)维护；明确运行指令不等于授权修改项目或正式交付。用户操作见[使用指南](usage.md)，行为与验收边界见 [agent-harness 规格](../openspec/specs/agent-harness/spec.md)和[验证指南](validation.md)。

## 默认包和配置

默认包位于 `src/harness/main/`、`src/harness/task-lead/` 和 `src/harness/worker/`，各含 `package.json`、extension `index.ts` 和 `instructions.md`。`roles.<role>.harness` 可选 Pi 本地路径、npm 或 Git 主包，未配置采用对应默认包；同项目所有 Worker 共用 Worker 主包和补充指令，同一任务共用该任务适用的 Worker 模型和 Skills。`packages` 是补充资源来源，不自动扩大角色 Skill 清单。旧 `skillPaths` 和包声明保留原文本，但不绕过项目选择。模型的全局默认与角色覆盖见[模型设置](usage.md#模型设置)。

项目数据目录 `config.json` 示例：

```json
{
  "roles": {
    "main": { "harness": "./harnesses/main", "packages": [], "thinkingLevel": "low" },
    "taskLead": { "packages": [] },
    "worker": { "packages": [] }
  }
}
```

以 `.` 开头的主包及补充包 `source`（如 `./harnesses/main`）相对于 `config.json` 所在目录解析，不是项目根；其他来源交给 Pi 包管理器。`packages` 的每项可为来源字符串，或 `{ "source": "...", "extensions": [], "skills": [], "prompts": [] }` 对象，后三个数组可省略；它们提供补充资源，但 Skills 仍须明确分配。Main 的 `thinkingLevel` 默认 `low`，TaskLead 默认 `high`，均保存在项目 `config.json`；每次 Worker 委派均须指定强度，不作为 Worker 角色配置持久化。实际模型可能限制可用强度。显式主包替换默认主包；正常用户和项目 extensions、提示模板及项目指令仍加载。旧 provider/model 在未启用全局模型设置时仍按兼容规则使用，不自动改写。旧 `limits` 可读取但不再触发自动暂停；用户仍可停止执行或暂停 Task。关于后台停滞、工具参数与恢复规则，查阅 [Runtime](../src/server/runtime.ts) 和 [agent-harness 规格](../openspec/specs/agent-harness/spec.md)。

命令工具、SDK Git 加载和扩展子进程继承服务的系统 Git 环境；宿主 Git 优先于 SDK 工具目录，内置 OpenSpec 使用当前 Server 的 Node 和随包入口。服务清除继承的 `BASH_ENV` 和导出的 `git()` 函数；Windows 使用 Pi 原生 Git for Windows Bash 查找，显式 Pi `shellPath` 和命令前缀仍可配置。前提见[系统 Git](usage.md#系统-git)。

## 项目 Skill 资源

操作步骤见[项目 Skills 与 Agent 设置](usage.md#项目-skills-与-agent-设置)。项目根 `AGENTS.md` 是通用指引，应用保存的角色 `AGENTS.md` 只补充该角色，不替代主包。资源布局：

```text
~/.pidone/agent-resources/
  skills/S-<id>/resource.json
  skills/S-<id>/content/<native-skill-name>/SKILL.md
  .staging/  .removed/  external-selection.json
<dataDir>/agent-resources/
  skill-selections.json
  instructions/<role>/AGENTS.md
```

自管库和已加载的全局外部目录由同一系统用户的项目共享；项目外部目录只属于绑定项目。`resource.json` 保存稳定 ID、原生名称、导入目录名和元数据版本，名称与描述以主说明为准。原生目录及其相对引用保留，不复制到每个 Task。全局加载和项目角色选择独立，没有全局角色默认值。

Daemon 从 `os.homedir()` 发现 `.claude/skills`、`.codex/skills`、`.agents/skills`、`.config/agents/skills`。`CLAUDE_CONFIG_DIR`、`CODEX_HOME`、`XDG_CONFIG_HOME` 分别替代对应默认基目录，Shared 的 `.agents` 不受覆盖。项目发现仅使用绑定根下 `.claude/skills`、`.codex/skills`、`.agents/skills`；可手动刷新相应范围。只发现有效 `SKILL.md` 并读取元数据，不预载正文或支持文件。合法根内链接按真实路径去重并保留来源；越界、循环、失效及内部、依赖、缓存目录跳过。发现不执行脚本、不安装依赖，也不扫描整个主目录。

外部身份由作用域、项目归属和真实目录决定，管理只读且读取时重验路径。`external-selection.json` 保存确认加载的全局外部项，不复制内容；取消加载保留不可用角色引用，重新加载同一身份才恢复，不按同名替换。项目发现项不需全局加载，但仍须在当前项目明确分配角色；全局外部项须先加载再分配。资源 API 路径校验不限制原生文件或命令工具，也不能阻止其他进程修改源文件。

新建生成最小有效主说明；导入先写 `.staging`，校验路径、根 `SKILL.md`、原生解析、名称和大小限制，再 rename 发布，不覆盖已有资源。内容按原字节保留，文本可编辑，二进制标明类型。文件 API 只接受资源 ID 与相对路径，拒绝越界、冲突及符号链接逃逸；保存与删除校验已读版本。主说明不能单独删除或隐式改名。删除先将目录原子移入 `.removed`，旧选择不再能加载该资源；移出后清理失败仍报告删除已生效。临时目录不属于可用库，也没有回收站或后台恢复器。

每个角色选择自管、已加载的全局外部或当前项目发现项；同角色同名只启用一份，换源需确认并原子替换。创建、导入、发现和加载均不自动分配。SDK `includeDefaults: false`，只索引有效明确选择，系统提示含名称、描述和路径；Agent 按任务读取主说明，再按需读取支持文件。显式委派 `skillIds` 时，Runtime 按快照校验并将各不同 ID 的主说明和目录传入首轮；失效或不可读即报错，不按同名替换。Chat 中显式 `$` 引用也按 ID 校验；失效只报错，不按同名补选。带正文的委派若模型调用失败，向 TaskLead 和公开日志报告失败摘要，而不换源重试。省略或空数组仍按需读取。默认 Main 包内的 `openspec-explore`、`openspec-propose` 是按阶段读取的流程资源，独立于项目 Skill 索引，不需分配。

Main 专用的 `search_skills` 按需比较本轮 SDK 清单与最新保存状态，可重扫受支持的来源；不会返回 Skill 正文或改变配置。`propose_skill_action` 仅在实际接收用户输入后创建原会话确认卡；普通回复和问题答案不能代批。决定一次性消费，需重新校验来源、版本和合法动作。同名换源只原子替换本项目 Main 分配；仅加载在全局增添目标，可能恢复原有引用，不新增分配；组合确认分别报告全局加载和本项目启用的实际提交结果，不因后一步失败撤销前一步。默认方法见 [Main 包](../src/harness/main/instructions.md#在-main-会话中使用-skill)，操作见[使用指南](usage.md#项目-skills-与-agent-设置)。

纯配置不请求模型。仅本次使用或确认启用后使用时，原会话在已受理输入处理完后的可用空闲调用中继续一次，使用原 SDK 用户输入及核对后的指定主说明与目录。临时项不加入常驻索引或 `$` 候选；主说明只投影到这一续接的模型调用，不写入 SDK 历史正文。失效不按同名补选；续接失败与配置结果分开，停止或重启不重放。仅显式调用项仍要求用户明确指定使用。

审核后的新任务在确认创建时将 TaskLead 和 Worker 的实际模型身份与 Skill ID 清单一并写入项目数据库。即使未调整，也保存当次默认值；空清单不是继承。Main 和无记录的旧任务继续使用原设置。个人方案可跨项目应用，但任务不跟踪来源方案；修改公共设置、方案、项目角色分配或确认目标变更均不重选团队。任务不复制密钥、指令或 Skill 文件；Harness、角色补充指令及原有思考强度设置不属于团队选择。

新空闲调用校验选中的连接及当前资源。连接失效时不切换模型；不可用 Skills 不进入新索引，并在 Task 日志中提示角色和资源，显式传入无效 ID 时拒绝该请求。Task Chat `$` 候选使用 TaskLead 清单；`task_start`、TaskLead 的 `read_scope` 和实际委派使用 Worker 清单。选中或出现在索引中不计为已使用，未显式传入时仍按需读取。

下一次空闲调用比较资源 key；已在初始化、执行、工具处理或排队续接的调用保留已接受配置。自管项被活动调用引用时，资源管理 API 拒绝内容修改或删除；仅改选择或指令不触发保护。外部源可能被其他进程改动，已接受调用不热切换选择，但按需读取不保证字节冻结。角色指令在正常项目／用户上下文之后追加，不逐轮累加；空内容表示无补充。

规格边界：[Delete a shared Skill 场景](../openspec/specs/project-skills/spec.md#scenario-delete-a-shared-skill)称从选择中移除；[实现](../src/server/agent-resources.ts)将自管目录移出后使其不可加载和不可在库及角色列表中显示，但不主动清除各项目保存的选择 ID。外部不可用项则可在列表显示为不可用；不要将两者混同。重新导入自管项不会恢复旧 ID 的选择。本文如实记录差异，未修改规格或代码。

## 编写一个主 Harness

主包须声明至少一个启用的 extension。可直接参考 [Main 清单](../src/harness/main/package.json)、[extension 样例](../src/harness/main/index.ts)及[认知正文](../src/harness/main/instructions.md)：`package.json` 在 `pi.extensions` 中声明 `index.ts`，extension 初始化时读取非空 `instructions.md`，在 `before_agent_start` 设置 `event.systemPromptOptions.sections.pidone_harness`。固定 section 保留基础系统指令和其他资源，避免逐轮重复追加。`pi.prompts` 是按需命令模板，不会自动应用默认认知；其他 extensions、prompts 可由原生 `pi` 清单提供。默认 Main 还在自己的 extension 中提供两个阶段资源的实际路径。

## 修改、生效和恢复

修改本地包后须重新创建或加载 Agent；正在执行的调用和工厂缓存的 Actor 不热切换。先结束或中止当前调用，再重新装载；重启工作台重建后续 Actor，保留会话记录，不保证中断 Task 自动续跑。默认包修改后运行 `pnpm build`，完整资源复制到 `dist/harness/`；开发启动使用 `src/harness/`，部署须携带构建目录。默认来源相对于应用模块定位；外部 npm/Git 包沿用 Pi 安装机制。加载检查及真实模型验收分别见[验证指南](validation.md)。

## Runtime 输入事实

Runtime 提供事实而非另一份角色 Prompt。`task_created`、`task_start`、`task_continue`、`worker_assignment`、`task_paused`、`task_failed`、`task_delivered`、`lead_request`、`goal_update`、`goal_update_failed`、`question_answer` 的字段和工具契约以 [Runtime](../src/server/runtime.ts)、[共享类型](../src/shared/)及[规格](../openspec/specs/agent-harness/spec.md)为准。`read_scope` 支持概览及按 Worker / check ID 读取详情；截断、目标版本和实际代码版本须结合现场核对。Worker 不读取其他成员私有会话。

### 实施策略与开工

默认方法以 [TaskLead 指令](../src/harness/task-lead/instructions.md)为准；策略、首动作和目标版本的校验由 Runtime 实施。旧任务和自定义包的兼容规则见[规格](../openspec/specs/agent-harness/spec.md)。

### Multi 的委派与续接

`delegate_worker` 的分工可声明依赖、责任路径、验收条件和预期产物；结构化 Worker 使用 `submit_work_item_result` 单独提交状态和非空摘要。公开摘要不是候选版本或交付通过的证明。接口、结算和恢复以 [Runtime](../src/server/runtime.ts)和[规格](../openspec/specs/agent-harness/spec.md)为准，角色操作方法以对应包为准。

## 交付方法与验收

角色协作与取证方法维护在 [TaskLead 指令](../src/harness/task-lead/instructions.md)；状态前提、版本、证据和授权校验由代码及[正式规格](../openspec/specs/agent-harness/spec.md)约束。候选检查不能代替合入后的独立复验；验证入口见[验证指南](validation.md)。

### 来源、候选与提交

`prepare_delivery` 准备隔离候选，`submit_delivery` 提交受管证据；`run_delivery` 可连续执行适用步骤。具体参数与前置条件以实现和规格为准。

### 审核中的原会话

人工授权来自有效验收页，不由聊天代替；待审请求绑定原 TaskLead、交付版本与用户请求。详细状态和操作见[使用指南](usage.md)及规格。

### 应用、复验与退出

受管路径在同步后独立复验并收尾；需核实实际版本和最新必需结果。失败或停止按实际状态处理，不以旧证据代替当前检查。

## Main 会话预览

默认 Main 的原型方法见 [Main 指令](../src/harness/main/instructions.md)，预览归属和输入校验由服务端执行。HTML 可用 `window.piPreview.view` 和 `window.piPreview.setView(...)` 管理局部视图；沙箱阻止原生表单提交，交互应使用按钮及 Enter 处理并保留输入法组合行为。采用方案后按共享材料中的实际路径读取，原型不是交付证据。

## 结构化提问

默认 Main 的[范围卡写法](../src/harness/main/skills/openspec-explore/SKILL.md#撰写范围卡)维护在包内 Explore Skill：先给明确主题和简短结论，复杂需求按需分节，简单需求不套模板。这是作者指引，不是新增的工具校验。只有对当前范围卡的显式确认才授权拟提案，创建 Task 仍需单独确认提案。

Main 和 TaskLead 的 `ask_user` 是会话绑定问题，Worker 不注册此工具；回答不是实施授权。参数、回答校验和等待状态以[共享契约](../src/shared/)及[规格](../openspec/specs/agent-harness/spec.md)为准。默认 Main 在探索及提案阶段分别读取包内 `openspec-explore`、`openspec-propose`，通过受管范围与计划入口交接；普通回答不会自动创建 Task 或变更目标。准备新计划时 Main 提供简短的英文 `actionSlug` 表达动作与对象：首段仅含小写字母，至少还有一个小写字母或数字词段，单连字符分隔，总长最多 32 个 ASCII 字符（含连字符）。超限会在创建草稿目录前报错，不会截断。系统追加 6 位小写十六进制随机尾码；确认后的 Task ID 在完整 Change Name 前加 `T-`。历史提案沿用原身份规则，包括原最多 48 字符的短语加 8 位尾码，以及更早的独立 ID。

## 旧内联 prompt 迁移

旧配置缺少 `harness` 时使用默认包；空 `roles.<role>.prompt` 视作无内容，非空字段阻止对应角色调用并指出配置位置，原文件不重写。将内容迁入自有包的认知正文或补充 package extension，配置主包后清空旧字段；其他角色无需删除。验证加载后再清理备份。旧项目自管 Skill 仅在打开该项目时迁移：同名同内容复用全局资源，同名不同内容保留旧文件和选择并提示冲突，不扫描其他项目。
