# Spec Delta

## ADDED Requirements

### Requirement: Prototype inputs are optional for every task

Task 的创建、目标更新、执行和交付 SHALL 允许省略原型。系统 MUST NOT 根据会话中存在原型而自动挂载、生成原型目录、请求预览资源、向执行上下文注入原型材料或要求补充原型检查。

#### Scenario: Complete an ordinary task after discussing an unrelated prototype

- **WHEN** 用户在试过两个原型的会话中要求修正无关的日志排序，确认的目标没有引用原型
- **THEN** Task 可以按原流程一直到交付，无额外确认、原型文件或原型验收步骤
- **AND** TaskLead 和 Worker 收到的任务材料中没有这两个原型

### Requirement: Confirmed prototype inputs resolve to task files

用户确认引用原型的新目标时，Runtime SHALL 将指定的方案目录交给该 Task，并在允许执行前使文件和引用同时可用。开工 SHALL 只消费目标卡列出的附件；已列附件缺失或不可读取时，保留目标卡并指明文件名、提示重新附上。此交接不要求恢复聊天中的历史评审版本。归属 Task 的路径 SHALL 为项目数据目录下的 `tasks/<task-id>/attachments/<slug>-v<N>/`。系统内部共享目录引用；默认共享上下文只含定位信息和简短说明，角色可按需读取实际文件。

#### Scenario: Confirm the chosen alternative once

- **WHEN** 默认方案为 avatar，用户指定第 3 版 log，确认列出 log 的目标
- **THEN** 新 Task 的附件索引和原会话中 log 的引用都能打开选定目录；未选方案仍可在讨论中试用
- **AND** 新加入的 Worker 只凭任务共享信息即可定位并读取 log 的样式或交互文件；恢复会话后仍指向该目录。公开的原型读取事件保留动作、路径与结果状态，省略文件正文

#### Scenario: Rejected or failed handoff preserves the previous owner

- **WHEN** 用户拒绝含原型的目标，或确认时发生引用失效、归属校验、文件挂载或保存失败
- **THEN** 原型不作为该目标的有效输入，系统不以缺少指定材料的目标启动团队；仍存在的草稿保持可读，已有 Task 保留之前生效的目标与材料
- **AND** 工作区准备或目标更新期间附件失效时，原卡在仍为该会话最新目标且任务版本匹配时可重新确认；已提出的后续目标优先。
- **AND** 同一有效确认重复提交或失败后重试，至多产生一份正式目录和一条该目标的材料引用

#### Scenario: Only an approved goal update adopts a new version

- **WHEN** 当前 Task 已采用 v3，而 Main 为下一次评审制作 v4
- **THEN** v3 仍能从原目标读取；预览 v4 本身不改变当前执行依据
- **AND** 经现有目标变更确认并成功生效后，后续执行获得 v4；变更失败时沿用 v3

## MODIFIED Requirements

### Requirement: Main owns reusable visual previews in its conversation

Runtime SHALL 允许 Main 在调用者自己的会话发布带标题的预览，承载一份或多份具备稳定标识的可独立运行的原型目录或图片方案。系统 SHALL 将同一预览的后续修订绑定到首次发布的消息，保留其位置、归属和历史回答。会话历史与独立窗口 SHALL 能读取当前已保存的内容。新原型的文件 SHALL 保存在磁盘，Card 仅持轻量引用；原有说明图和既有单文件预览仍可读取。读取和修订必须校验预览归属；参数无效时不得部分发布或覆盖上一份有效内容。

#### Scenario: Publish and revisit discussion material
- **WHEN** Main 在会话 A 发布说明图或两个可比较的原型，用户刷新或正常重启后重新打开 A
- **THEN** 原消息仍可定位同一预览并读取内容，其他会话的消息中没有这张卡片
- **AND** 发布不要求存在 Task、项目修改或运行中的项目预览服务

#### Scenario: Revise one artifact while preserving other messages
- **WHEN** 同一会话有多份预览，Main 针对用户反馈更新其中一份
- **THEN** 只有指定原消息的预览内容变化，用户回答与 Main 的后续文字仍按时间记录
- **AND** 修改没有新增一份原型，也没有重写已提交的选项与补充文字

#### Scenario: Reject invalid content or ownership
- **WHEN** 发布内容不受支持、方案标识重复，或通过会话 B 尝试读取或更新属于 A 的预览
- **THEN** Runtime 拒绝相应操作；读取不返回越权内容，失败的发布或更新不改变有效记录

#### Scenario: Keep a reviewable directory independent of the workbench

- **WHEN** Main 发布一个可交互的草稿并在同一轮继续调整样式
- **THEN** 同一草稿目录内的 index.html 可通过相对路径加载 style.css、必要的 app.js 和 assets/，独立打开可试用；讨论不创建 Task
- **AND** 首次进入正式评审或被目标卡引用的版本保留可复核内容；其后的修改，或用户明确要求大方向重构、留版对比时，使用同一 slug 的下一整数版本

### Requirement: Confirmed task goals retain their selected reference materials

Main SHALL 能为候选目标选择相关的已发送附件引用和用户指定的原型目录引用，并在确认摘要中显示材料名称。用户确认后，该 Task SHALL 保留这些引用，其 TaskLead 和 Workers SHALL 能通过任务共享信息按需读取材料，而无需复制 Main 的完整对话。Server MUST 验证引用来自当前 Main 已发送材料、该 Main 会话附件区内明确列入目标卡的可读原型目录，或来自目标 Task / 关联 Task 已有的材料。后续确认的目标变更 SHALL 保留未被明确替换的已有材料，并按既有暂停及更新边界加入或替换引用。

#### Scenario: Confirm a goal based on uploaded reference materials
- **WHEN** Main 根据已发送截图和文档提议目标，用户确认包含这些材料的摘要
- **THEN** 创建的 Task 关联相应材料，TaskLead 和被委派的 Worker 能按需读取
- **AND** 切换 Main 会话或重建任务执行上下文不会使这些已确认引用丢失

#### Scenario: Reject an unrelated or fabricated material reference
- **WHEN** 候选目标包含不存在的附件，或包含来自另一个未关联会话的附件引用
- **THEN** Server 拒绝该引用，不将其静默关联到 Task

#### Scenario: Update a goal without replacing its materials
- **WHEN** 用户确认执行中任务的新目标，且新摘要未明确替换已有材料
- **THEN** 原材料引用继续可用，新材料仅在所属目标变更完成既有更新流程后对后续执行生效
