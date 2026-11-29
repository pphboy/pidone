# 可复现并行执行 Git 夹具

运行 `node tests/fixtures/evolution-tree/create-active.mjs <空目录>`，得到 `active.json` 和 `repo/`。Git 对象由固定作者、提交日期、树及父节点生成，重新生成的 JSON 和 SHA 一致。`refs/fixture/*` 保留任务 tip。所有任务和提交均为受控数据，不含 SDK 输出。

| 原型标牌 | 状态 | Git 关系 |
| --- | --- | --- |
| 统一接口异常提示 | completed | 从根分出，先汇入项目 |
| 优化聊天栏拖动 | running | 从 shared base 分出，未汇 |
| 补齐浏览器回归 | running | 从同一个 shared base 分出，未汇 |
| 优化 Worker 日志 | running | 从较早项目点分出，未汇 |
| 整理模型配置说明 | paused | 从更早项目点分出，未汇 |
| 修复交付回执 | failed | 从更早项目点分出，未汇 |
| 准备发布验证 | running | 未接入，无轨道 |

其中 `failed` 是原型 issue 状态在现有 Task 状态中的映射；原型示意公开日志不作为真实输出注入。`active.json` 的任务条目仅包含布局所需字段，不是可直接灌入生产 Store 的完整 Task。`scripts/evolution-tree-preview.mjs` 在只读 HTTP 层补全字段，旧版与新版使用同一 JSON；该受控夹具不证明真实 SDK 输出。
