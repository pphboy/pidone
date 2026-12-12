# Tasks

## 1. 绑定结果提交工具

- [x] 1.1 在结构化分工入口注册 submit_work_item_result，共用严格结果契约与执行内归属。扩展 tests/worker-dispatch.test.ts，验证非结构化单项、Main 和 TaskLead 无此工具，跨项目、目标、分工及额外字段均被拒绝。
- [x] 1.2 在完整助手消息处识别提交意图和工具组合，覆盖 SDK 执行前参数拒绝。以真实 SDK 受控响应验证空摘要、混排、同轮多个提交、截断及后续纠正，确认无效报告不能绕道正文结算。
- [x] 1.3 组合 Worker 的正常结束回调，保存受理候选且只生成一次报告。用 tests/agents.test.ts 验证有效工具结果之后没有额外模型请求，模型错误和 AbortError 不会被当作成功。
- [x] 1.4 更新 docs/harness.md 的工具参数、回执和旧版文本路径，按受控工具清单和 resultSchema 核对文档示例。

## 2. 统一结算与发布

- [x] 2.1 让调度器在清理和版本复核后从唯一结果发布终态、执行结果与共享摘要。增加持久化失败和重复通知测试，确认无部分成功、结果来源一致，状态和公开摘要遵守脱敏与长度边界。
- [x] 2.2 在 tests/worker-dispatch.test.ts 和 tests/runtime.test.ts 注入受理后撤销、暂停、服务关闭、目标失效及清理延迟。核对释放前后事件顺序、独立项继续、合法后继只开工一次、非法后继从未开工。
- [x] 2.3 为六个格式失败样本创建缩短的脱敏夹具，和现有 worker-review-replay.json 一起回放。验证旧包装仍通过，未知前缀、额外字段、重复正文及多对象仍失败，合法 failed 和 blocked 保留原因。
- [x] 2.4 在 docs/usage.md 说明会话结束、提交受理、分工完成和 Task 交付的区别。核对任务事件和 read_scope 中的状态、失败原因与文档相符。

## 3. 默认 Worker 行为与真实验收

- [x] 3.1 调整默认 Worker 包的交回和参数纠正方法，保留无工具的旧契约。运行 pnpm exec vitest run tests/harness.test.ts tests/harness-runtime.test.ts tests/agents.test.ts tests/worker-dispatch.test.ts tests/runtime.test.ts，验证默认包、旧包和自定义包路径。
- [x] 3.2 在 docs/validation.md 记录隔离验收步骤与指标分母。用新目录重复执行带依赖、失败及修正场景，核对每个分工 ID、候选受理、结算、后继开工和正式交付事件。
- [x] 3.3 运行 pnpm typecheck、pnpm test 和 pnpm build。以同一运行时和连接配对验证默认包行为，至少收集 21 个正常结束的候选结构化分工。报告格式失败率是否低于 5%、实际工具使用率和错误放行数，缺少样本时不得宣称达标。

## 4. 验证反馈

- [x] 4.1 C2 成功回执后封闭 Worker 外层续跑，在真实 SDK 扩展请求继续时验证无额外模型请求或写入，收尾失败时旧报告不能解锁后继。
- [x] 4.2 C2 复用最终参数校验拒绝残缺的 Responses 报告，保留原会话纠正路径。验证未纠正不能借正文解锁，合法报告仅结算一次。
