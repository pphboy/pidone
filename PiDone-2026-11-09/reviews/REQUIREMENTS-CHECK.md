# Pi Agent Team v23 — 原有需求保留检查

| 历史需求 | v23 对应位置 | 自动化检查 |
|---|---|---|
| 单仓库、Task 优先、三列看板 | 顶栏和 Task Board | 通过 |
| Task 对应 Worktree | Task 详情和模拟启动事件 | 通过 |
| 可移动、上下拉伸、收起/展开 Chat | 顶部 move grip、resize grip、折叠按钮 | 通过 |
| Session、Markdown、附件、多行 | Chat 工具/输入区 | 通过 |
| 8-bit Worker 头像、+N | Task 卡片及 Worker 列表 | 通过 |
| 单行纵向活动日志 | Task 卡片 | 通过 |
| Leader → Task Agent、用户直接指挥 | Chat Session 与指令来源记录 | 通过 |
| Worker 数量动态调整、非固定三个 | Task Agent /resources、自动执行 | 通过 |
| Slash Commands | 输入 `/` | 通过 |
| Tree / Line | 顶部版本树、Task 详情 | 通过 |
| Merging、冲突、决策、恢复、Merged | Task 状态/详情、Leader Chat 决策卡 | 通过（模拟） |
| Explore 可选 | Leader Chat 提案路径、/explore | 新增，已测 |
| Chat 内点击确认即发送确认消息 | Chat 行动卡 | 新增，已测 |
| 确认之前不存在正式 Task | Task 看板 | 新增，已测 |
| 自动修复/验证/Spec/Merge/Done | 浏览器本地 Task 模拟器 | 新增，已测 |
| 真实 Agent 运行、持久化、并发与制品 | 需要 CoreFlow / Pi SDK / Git Runtime | **尚未实现** |

测试用例：`test_v23.py`、`test_regression_v23.py`、`test_conflict_v23.py`、`test_full_features_v23.py`。
