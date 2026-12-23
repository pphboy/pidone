# Proposal

## Why

PiDone 默认使用的 4310/TCP 已登记给其他服务。改用 14310 可避开这项已知分配，但不能保证所有机器上都空闲。

## What Changes

- **BREAKING**：不指定端口时，npm、源码与构建版统一改用 `http://127.0.0.1:14310`，更新端口帮助、启动说明及发行验证的预期地址。
- 保留 `--port` 和 `serve --port`，包括显式使用旧端口 `4310`。不自动换端口，不额外监听旧地址。
- 提醒用户更新指向旧地址的书签与代理；服务端数据位置不变，浏览器本地草稿和偏好不会跨端口自动转移。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `npm-distribution`：修改 PiDone starts through npx 的默认监听地址，明确两种指定端口的写法。

## Impact

涉及 `src/server/cli.ts`、`scripts/verify-package.mjs`、双语 README 和 `scripts/package-readme.md`。不改变 API、依赖、数据目录、单实例限制或 Host/Origin 校验，不修改独立测试端口和历史记录。不部署、不发布 npm 包、不重启现有 4313 实例。
