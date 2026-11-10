# Pi Agent Team v20 — 历史需求与交互原型一致性审查

审查基线：用户在 2026-10-25 至 2026-11-01 的产品要求，以及本轮 v20 HTML 源码和 PRODUCT-SPEC-v20.md。

审查对象：`Pi-Agent-Team-Version-Tree-v20.html` / `pi-agent-team-v20/index.html`（215,299 字节）。

## 结论

v20 的观察与指挥界面已经建立了所需的骨架，但**还不适合将其认定为冻结后的完整产品交互契约**。最重要的缺口在 Explore 边界、证据驱动验收、无人值守自主收敛、多 Task 协同、可恢复执行、真正的软件交付。

注意：这里评价的是**原型对目标行为的表现完整性**，不是要求 HTML 已连接 Pi SDK、Git 或测试环境。凡真实执行能力未接入的地方，原型应该至少清楚模拟它的状态与可视交互，不要把用户指令变成无证据的“成功”。

## 需求矩阵

| 分类 | 初始 / 最近确认的要求 | v20 实际表现 | 判断 | 应如何修正 |
|---|---|---|---|---|
| 工作边界 | 仅当前打开的一个仓库，不做多项目切换 | 顶栏是 Tasks，内部复用 `scope=project` 作为 Leader 会话；无 Project 切换器 | 对齐 | 在工程中将仓库绑定于打开窗口，不把多项目管理塞进主 UI |
| 界面简洁性 | Chat 指挥 + Task 看板为主；其他折叠 | 三列看板、可移动/伸缩 Chat、Session、Task 详情 | 对齐 | 保留布局；开发调试按钮只放演示模式 |
| 外观约束 | 浅灰白、8-bit Worker 小头像、Task 无头像、纯图标工具、紧凑纵向事件流 | 已体现 | 对齐 | 不进行整体重构 |
| Task / Worktree | 一个 Task 一个 Worktree | 路径字符串和状态被展示，真实创建未接入 | 原型对齐、工程待做 | Worktree 状态独立于任务表面状态 |
| Explore 边界 | Leader 在全局 Chat 完成探索、确认目标/范围/验收，再创建 Task | 发送“新建 Task”立即实例化 `Explore` Task，并填通用 criteria | **不吻合 P0** | Chat 内保存 Explore Draft；确认契约才物化 Task（带 ID）和创建 Worktree |
| 需求契约 | 具备可编辑的 Spec、验收条件和变更历史 | 新 Task 使用占位通用 criteria，包含“确认目标范围”等文本；含“确认”关键词即进入 Coding | **不吻合 P0** | 在 Chat 内展示契约卡；支持修改、版本、确认。确认需绑定契约版本和批准记录 |
| 指挥模型 | 你 ↔ Leader ↔ Task Agent ↔ Worker；你能直接指挥 Task；入口纯文本 | Leader 转发、Task Session 直达、指令链已有演示 | 基本对齐 | Leader 主动调度/汇报和 Task Agent 接收新指令后的重新规划还需演示 |
| Worker 管理 | 不设静态人数上限，Task Agent 以任务与资源自主调配 | 新 Task 初始 0 Worker；确认后用关键词规则从 4 种角色中选人，/resources 补缺；可生成/回收 | **部分对齐 P1** | 展示调度决策、动态任务切片/并发冲突与容量证据；不是固定角色关键词匹配 |
| 核心生命周期 | Propose → Apply → Verify → Update → Finalize | 目前有 Coding、Verifying、Merging、Done 等视觉状态，缺分阶段验收、Update/Retry 的可观察闭环 | **不吻合 P0** | 把阶段留在 Task 内折叠，给每一步证据、失败、重试、版本关联，不在看板另开列 |
| 自治性 | 需求一次确认后，无人值守运行直到产物或必须介入的阻塞 | running 的演示事件循环输出，不会因为任务完成而自行进入 verify/merge；需 `/merge` 或按钮 | **不吻合 P0** | 演示任务自动到 Verify → 修复 → Update → Finalize → Merge → Done，不依赖用户继续发命令 |
| 验证门禁 | 没有可引用的测试/Review 证据不能进入 Merge | `/verify` 直接写入成功；`/merge` 在缺证据时自动把 tests/review/spec 置 true | **不吻合 P0** | 验证失败时保留 Failed 和证据，并触发 Task Agent 自动修复；未达标时禁止 Merge |
| 合并序列 | Finalize 固定 Sync → Archive → Commit → Merge → Completed；Merge 后验收 | 有模拟的验证、排队、冲突、Merged 和 SHA；未独立显示 Sync/Archive/Commit/后置验证证据链 | **不吻合 P0** | 在 Task 详情的 Line / Tree 中出现对应事件及引用；Merge 不应直接代替交付 |
| 异常恢复 | 自动识别、定位、修复、重试、回滚；歧义/风险才请求人类 | 已展示 Merge conflict / Needs decision、决策后重启合并；无常规自愈、崩溃恢复、回滚演示 | **部分对齐 P0** | 增加失败自动恢复和异常升级的两条对照路径，展示重试次数、回滚、决策何时触发 |
| Version Tree / Line | 可看到任务历史、Git 分支与合并关系、事件演变 | Tree 是按 Task 生成的简化支线示意；Line 来源 Task 日志，非 Git DAG | 基础对齐、语义需补 P1 | 拆分 Commit DAG 与 Event Timeline；节点关联 ID、时间、差异、证据，明确区分事件与 Git 提交 |
| Slash Commands | `/` 呼出菜单，根据 Leader/Task 上下文执行 | `/help /tasks /status /history /tree /line /workers /resources /plan /verify /merge /retry /logs` 已可交互 | 基本对齐 | 后续统一权限、任务目标、可恢复执行与错误反馈；禁止命令绕过验证门禁 |
| Session / Chat | 多 Session、Markdown、多行、附件、ID 引用 | 有可交互实现；附件只保留名称/预览，模型不可读取文件 | 原型对齐、工程待做 | 工程实现真实附件传递、Session 与 Task 的命令因果关联 |
| 并行协同 | Task 独占 Worktree，Task Agent 管理 Worker 并发，跨 Task 合并互相影响 | 可同时显示多个 Task，合并冲突演示；缺跨 Task 依赖/优先级/串行 Merge 规则 | **部分对齐 P1** | 增加依赖示例、Merge Queue、共享主分支更新后的验证/rebase 策略 |
| Evidence-first / Prototype-first | 先看证据和交互原型，再实施/验收 | v20 自身是交互 HTML；但 Task Agent 没有“产出原型→用户确认或自动验收→继续实施”的流转示例 | **不吻合 P1** | 对 UI 类型 Task 在 Chat 中插入可预览成果、批准/修改记录；基础设施 Task 按证据和 Spec 验收 |
| 交付产物 | 软件可安装、普通用户可直接使用；用户不需自己管理工程细节 | Done 主要展示模拟 Merge SHA、测试记录、Spec；没有可安装构建产物、安装/运行验收 | **不吻合 P0** | 成功交付卡至少展示安装包/运行入口、版本、验收、变更摘要、下一轮入口 |
| 工程底座 | Pi SDK + 自有 CoreFlow；区分 DecisionModel/ExecutionModel，持久 Task Store、Git、OpenSpec | v20 HTML 是模拟，未接入 Runtime | **工程待做** | 属于真实系统实施验收，不应被原型的假日志判定完成 |

## 经过浏览器操作确认的三项事实

使用 headless Chromium，在 v20 HTML 中执行：

1. 在 Leader Session 发送 `新建 Task：实现一个表格筛选组件`，立即出现 `T-122`，`stage=Explore`，`contractStatus=draft`，`workers=0`，验收标准仅为三项通用占位内容。
2. 发送 `@T-122 确认需求并开始`，直接变成 `status=running`、`stage=Coding`、`contractStatus=confirmed`，生成 `Coding` + `Testing` Worker。并未在 UI 中确认真实可编辑的验收契约内容。
3. 未先运行有结果的测试，直接发送 `/merge @T-122`，结果 `status=merging`，`merge.checks={tests:true,review:true,spec:true}`。这说明原型存在 **未经验证便被标记为已验证** 的路径；真实系统禁止这种状态跳变。

测试过程中无前端运行异常，但这些是产品语义问题，而不是 JavaScript 语法问题。

## 原型冻结前的 P0 验收

- [ ] Leader 可以把非结构化需求变成 Explore Draft。**Task ID 只在确认合约后出现**，并创建一个 Worktree。
- [ ] Chat 内可见并可修订目标、范围、非目标、验收标准；确认记录绑定合约版本；不能因为包含“确认”两个字就假定已审核。
- [ ] 需求确认后 Task Agent 自动在自己的 Worktree 运行；自主组建、分配/回收 Worker，Worker 数不固定。
- [ ] Task 的正常闭环可在无人追加 `/verify`、`/merge` 的情况下自动推进到经过验证的可交付状态。
- [ ] 一个示例故意让测试失败，展示 Task Agent 自己修复、重试、检查和最终通过，不假设测试成功。
- [ ] 另一个示例 Merge 冲突能自动解决，不能解决的合规/语义冲突才在 Chat 请求人类决策，并在恢复后继续原 Task。
- [ ] 在 Task 的 Line / Tree 中体现 Sync → Archive → Commit → Merge → post-merge Verify；每一节点可打开证据或变更摘要。
- [ ] Done 不能仅看见百分比与 Merge SHA：必须展示交付产物及使用/安装验收入口。Leader 将最终交付总结发给用户。

## P1（可在实现过程继续收敛）

- Worker 动态调度的更真实理由：需求切片、模型能力、CPU/RAM/额度/预算/并发约束。
- 同一仓库的多 Task 依赖、Merge Queue、集成失败之后的退回与重试。
- 不把历史事件画成伪 Git commit；全局图与单 Task 图都能追到差异与真正的 commit refs。
- 崩溃恢复/幂等/离线中断后的状态对比；附件真正进入执行上下文。
- `Prototype-first` UI 任务的可交互原型验收入口，以及 `Evidence-first` Infra 任务的证据验收。

## 保持不动的已确认视觉和交互

单仓库；三列 Task 看板；底部可移动、可拉高/缩低的轻量悬浮 Chat；默认极简、多行时自动增长；Session 按需展开；灰白色 Linear 风格；8-bit Worker 小头像与 +N 折叠；Task 无大头像；纯图标控制；一行纵向 Worker 活动流；Task 与 Worker ID 可复制、可搜索；Task 内折叠复杂执行过程；Tree/Line 可选且非主屏常驻。

## 推荐的 v21 原型实施顺序

1. 在原 Chat 中加入 Explore Contract Card 和从 Draft 到 Task 的物化动作。
2. 用单个 Task 演示自动执行、自动失败修复、验证门禁与交付。
3. 用另一个 Task 演示冲突自动修复与必须决策两条 Merge 路径。
4. 给历史图增加真正的提交 / 事件两类节点和源证据链接。
5. 最后补资源调度、跨 Task 依赖与可安装产物展示；完成后复核功能和当前 UI 的兼容性。
