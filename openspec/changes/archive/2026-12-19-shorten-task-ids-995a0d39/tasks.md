# Tasks

## 1. 缩短新标识，保留旧绑定

- [x] 1.1 调整 `src/shared/task-identity.ts` 与 `src/server/runtime.ts` 的新建校验、提示和尾码生成，分别识别 32/6 与原 48/8 格式。更新 `tests/harness-runtime.test.ts` 的随机源夹具和 `tests/delivery-restart-race.test.ts` 的新建断言；用 `pnpm exec vitest run tests/harness-runtime.test.ts tests/delivery-restart-race.test.ts` 验证 32/33 边界、6 位尾码、同名冲突不覆盖、旧长提案及早期独立标识确认不变。
- [x] 1.2 同步 Main 包内 `openspec-propose` 指引与 `scripts/verify-task-identifiers.ts`，更新中英文使用和 Harness 指南中的现行规则与示例，核对 README 入口及验证说明，保留历史证据。运行 `pnpm exec tsx scripts/verify-task-identifiers.ts`，单列隔离真实 Main 的短语、系统返回名和发布名核对结果。
- [x] 1.3 在现有 `tests/e2e-server.ts` 与 `tests/browser/task-identifiers.spec.ts` 的标识用例中补充 6 位样例，保留旧长 ID 和历史链接覆盖，不改生产 UI。执行 `pnpm typecheck`、`pnpm build`、`pnpm test:e2e tests/browser/task-identifiers.spec.ts`，核对看板与详情复制完整值、旧链接和 Change 阅读。
