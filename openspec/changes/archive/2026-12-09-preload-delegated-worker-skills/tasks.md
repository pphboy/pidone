# Tasks

## 1. Worker 候选与首轮委派

- [x] 1.1 在 TaskLead 的 `read_scope` 返回 Worker 的有效 Skill 元数据，并给 `delegate_worker` 增加可选的 `skillIds`。用 `tests/runtime.test.ts` 验证 Worker 专有候选可见、TaskLead 专有项不出现、空清单可用及原三参数委派仍然有效。
- [x] 1.2 让 Chat 引用与委派共用按角色安装 ID 解析和读取主说明的逻辑。委派在同一 Worker 资源租约内去重、完整读取并校验，再创建 Worker。用 `tests/chat.test.ts` 回归用户引用位置与身份校验，用委派用例验证失效 ID、部分材料不可读时整组拒绝、没有 Worker 执行记录，且失败后资源保护正常解除。
- [x] 1.3 将已解析材料加入 Worker 首轮分工消息，单独构建公开分工摘要。通过真实 SDK 与受控模型从委派入口捕获首个请求，断言各指定正文和目录出现、重复 ID 只送一次、未指定正文和支持文件未被带入；核对并行分工的材料各自独立，且公开摘要和委派日志不含测试正文。
- [x] 1.4 更新 `src/harness/task-lead/instructions.md` 和 `docs/harness.md`，把候选来源、可选字段、首轮材料及拒绝边界写到现有委派说明中。核对文档示例与工具 schema 一致，运行 `pnpm exec vitest run tests/harness.test.ts tests/agents.test.ts tests/runtime.test.ts tests/chat.test.ts tests/agent-resources-runtime.test.ts`。

## 2. 委派来源与运行详情

- [x] 2.1 扩展输入跟踪与使用记录的来源类型，在 SDK 接受该 Worker 的分工消息后保存 `delegation`。用 `tests/skill-usage.test.ts` 验证重复事件去重、不同成员归属、接受前取消零记录、接受后模型报错仍有记录，以及原 `prompt` 和 `read` 语义。
- [x] 2.2 在运行详情的现有来源映射补齐“TaskLead 委派传入”的中英文文案及说明，同步 `docs/usage.md`。运行 `pnpm exec vitest run tests/skill-usage.test.ts tests/i18n.test.ts`；构建后用 `tests/browser/monitor.spec.ts` 的 Skill 证据用例确认刷新后仍显示正确来源与接收成员，原来源仍可区分。

## 3. 集成验收

- [x] 3.1 运行 `pnpm typecheck`、`pnpm build` 及 `PIDONE_TEST_HARNESS_ROOT="$PWD/dist/harness" pnpm exec vitest run tests/harness.test.ts`，确认共享类型、监视器和分发的角色包使用同一版契约。
- [x] 3.2 按 `docs/validation.md` 的隔离项目与真实模型接入方式，为 Worker 选择与分工明确匹配的 Skill，让 TaskLead 从候选作一次真实委派。核对实际工具参数、该 Worker 的首轮分工输入和运行详情来源，记录任务与 Worker 标识和验收结论；与受控请求测试分列证据。
- [x] 3.3 修复带 Skill 正文的 Worker 委派在模型失败时的错误转发。用受控 SDK 测试验证上游回显的正文未进入 TaskLead 工具结果及公开日志，同时核对 Worker 失败状态和已接受输入的委派传入记录。
