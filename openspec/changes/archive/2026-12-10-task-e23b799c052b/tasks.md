# Tasks

## 1. 下载接口

- [x] 1.1 在任务 ZIP 和服务日志导出路由使用同一 UTC 命名规则，保留原响应体、校验、日志 HEAD 预检与 GET 流式传输。扩充 `tests/task-export.test.ts`、`tests/logs.test.ts`：用受控时钟验证确切建议文件名及跨秒更新，保留选中任务、日志快照及现有错误回归。运行 `pnpm exec vitest run tests/task-export.test.ts tests/logs.test.ts`。

## 2. 浏览器下载

- [x] 2.1 任务 ZIP 的 Blob 下载采用响应头建议名，服务日志实际下载由原 GET 响应命名。更新 `docs/usage.md` 的示例与 UTC 说明；在现有 `task-export.spec.ts`、`logs-settings.spec.ts` 验证两个入口的浏览器建议名、任务 ZIP 解包结果、完整日志内容和失败反馈。运行 `pnpm typecheck`、`pnpm build`，再执行 `pnpm exec playwright test tests/browser/task-export.spec.ts tests/browser/logs-settings.spec.ts`。
