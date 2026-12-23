# Tasks

## 1. 保护共享模型连接

- [x] 1.1 在共享契约、模型路由和配置事务中按连接 ID 与版本实现删除，保留输入、来源及凭据保护。扩展并运行 `pnpm exec vitest run tests/model-settings.test.ts tests/model-api.test.ts`，断言同名只删指定条目、无 Key 回传、默认/三角色/最后一条均拒删、过期和重复请求或写失败不改变最新配置，以及双入口重读与隔离存储重开一致。
- [x] 1.2 用 `tests/model-runtime.test.ts`、`tests/execution-presets.test.ts`、`tests/model-usage.test.ts` 的适用用例及必要补测检查删除后在途与已接受续接不切换、原绑定失效不回退、历史用量保留。同步 `docs/usage.md` 和 `docs/usage.en.md` 的跨项目影响及绑定边界，核对两语一致。

## 2. 共用设置 Toast

- [x] 2.1 从 Skills 和 Agent 的现有提示提取共用 UI、样式、可访问状态及约 3.2 秒的计时清理，移除重复实现。构建后运行 `tests/browser/agent-resources.spec.ts`、`tests/browser/skills-unified-list.spec.ts` 适用回归，验证原提示语义和消失行为不变。
- [x] 2.2 模型保存和调整分配接入同一组件，补齐双语资源及双语使用指南中的提示说明。运行 `pnpm exec vitest run tests/i18n.test.ts`，构建后用设置相关 Playwright 检查仅成功写入提示、无专属提示样式、保留测试与失败反馈及首次保存返回路径。

## 3. 模型库行尾删除

- [x] 3.1 按 B v4 实现双入口纯图标、浮层与占用引导，补齐双语提示、可访问名称和操作说明。扩展模型设置浏览器用例并在构建后核对同名不同地址、长内容、取消和键盘回焦、分配定位与最后一条引导，确认调整后不自动删除。
- [x] 3.2 接入确认提交、在途防重、列表与候选更新、共用删除成功 Toast 和就近失败处理。构建后运行 `tests/browser/model-settings.spec.ts` 和 `tests/browser/global-model-settings.spec.ts` 相关场景，覆盖重复点击、并发过期、失败重读、跨入口删除和再打开，取消与失败无成功提示。
- [x] 3.3 在隔离数据上执行 `pnpm typecheck`、`pnpm exec vitest run tests/i18n.test.ts`、`pnpm build` 和涉及模型、设置布局、Skills、Agent 的定向 Playwright 回归，核对简中/英文桌面和窄屏、键盘与触控，记录 Toast 出现及消失时控件位置、焦点与截图。核对中英文文档链接、`git diff --check` 和本 change 严格校验。
