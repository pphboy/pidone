# 产品交互规范：基于 v31 确认的界面

> 核心：用户仅看到 Chat 和 Task 在工作。其他底层工程概念放进实施层，不塞进产品。

## 1. 单项目 / 单行 Header

- 当前只处理**一个已打开的项目/仓库**；默认用户不需要知道 Project 切换、Git 配置、Agent 控制台。
- Header 保持**一行**，提供 Tasks、全局搜索和任务演进树入口。
- 不放「新建 Task」按钮——新 Task 通过 Leader Chat 创建。
- 不放重复的「全部 / 运行中 / Merging / 待开始 / 已完成」Tab；看板三列即是总览。

## 2. Task 看板

- 固定三列：**待开始 / 运行中 / 已完成**。卡片不可拖动排序，整个看板可以横向平移。
- Task 是一个 Agent Team 的执行单元，一个 Task 在底层绑定一个独立 Worktree。
- 主看板 Task 卡片**没有大 Task 头像**，优先突出标题、可复制 Task ID、当前状态与动态 Worker 小头像。
- 最多三个 Worker 小型 8-bit 像素头像，其余 `+N`；Task Lead/Worker 可使用对应 8-bit 头像，Tree 中的 Task Card 可以有小头像增加辨识度。
- 卡片仅一条**28px 左右**的纵向滚动活动预览，展示 `CMD / THINK(公开处理摘要) / MSG / TEST / SYS`；没有 `LIVE`、没有左右/前后按钮，也不显示私有推理内容。
- 公开卡片不显示 Git Branch/Worktree/main 的技术术语，底层仍持久化关系。

## 3. 悬浮 Chat / Command Deck

- 默认收起，仅有**Agent 最新消息气泡 + 一个 Chat 输入**；默认一行，文本变长才自动扩展。
- 聊天窗口**可移动、可上下拉伸、可折叠/展开**；移动控件与高度调整手柄需分离，避免误操作。
- 展开后为轻量完整聊天窗口，不抢占看板注意力，Session 列表按需显示。
- Chat 支持独立 Session、多行输入、Markdown 消息与预览、附件拖放、`@T-xxx`、`@W-xxx`、Slash Commands。
- 操作按钮**全部纯图标**（hover 显示工具提示），不要在同一个操作按钮里混排 Icon + 文本。
- Chat 创建与确认任务使用**原生消息交互**。Explore 可选：清楚就直接提案/确认，不清楚就对话澄清。点击「确认并执行」等价于发送一条确认消息。
- 全局 Leader 发起授权相关消息，用户直接以文字回复，不提供决策面板或人工流程按钮。

## 4. 独立的任务演进树

- 不在 Task Details 中展示任务演进树；树是顶部单独入口。
- 视觉为当前版本/共同起点延伸多个 Task 分叉，分叉末端挂有**Task Card（小像素头像）**。
- 可以横向拖动整个树，点击卡片打开任务详情。
- 取消 `Line` 模式，**只保留 Tree**。不在普通界面使用 Branch、Worktree、main、Merge 的术语；用户只看任务关系、进行中/整合中/已完成。
- 技术视图可以在必要时单独读取原始 Git DAG；Tree 不能把普通日志事件误画成 Commit。

## 5. Task Details（v31 最终确认）

仅有三块，不重复用户已在看板看到的信息：

1. **任务头**：标题、可复制 ID、完成状态、当前进度。
2. **进度 / Todos**：默认**展开**；Todos 显示完成、执行中、待执行，由 Task Agent 自主维护；进度与 Todos 的真实状态保持一致。
3. **Worker Team**：默认**折叠**；可展开查看动态成员、角色、ID、模型/当前活动等。
4. **Worker 执行日志**：默认**展开**；按 Task/Worker 汇总，滚动查看具体 CMD、THINK 摘要、MSG、TEST、系统事件。

不要在详情里加重复的指挥链、架构、交付流程说明、任务演进、独立的「直接指挥」页脚或提示卡。真正的指挥发生在悬浮 Chat 的 Session 中。

## 6. 相关原型

- `references/Pi-Agent-Team-Task-Details-v31.html`：v31 当前最完整交互稿。
- `references/v31-task-details.png`：默认展开 Todos / 日志的截图。
- `references/Pi-Agent-Team-Task-Evolution-v27.html` 与 `references/v27-task-evolution-tree.png`：用户友好的 Tree 演进图。

> HTML 的日志、Worker、Merge、Todo 等均为模拟，用于视觉与交互验收。
