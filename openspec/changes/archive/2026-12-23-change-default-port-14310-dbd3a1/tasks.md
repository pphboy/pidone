# Tasks

## 1. 默认端口与发行入口

- [x] 1.1 将 `src/server/cli.ts` 的 `serve` 默认端口改为 `14310`，保留默认子命令和参数校验。运行 `pnpm build`，核对 `pnpm dev --help` 和 `pnpm start --help` 中的端口默认值。
- [x] 1.2 将 `scripts/verify-package.mjs` 的 npm 无参启动预期改为 `14310`，保留显式换端口后的项目重读检查。用本次本地候选包验证无参启动的输出、健康检查和网页资源，确认没有传入端口来替代默认值。
- [x] 1.3 更新 `README.md`、`README.zh-CN.md` 和 `scripts/package-readme.md` 中的产品地址。打开核对链接及示例，确认双语说明包含书签、代理、浏览器草稿及偏好影响和显式使用 `4310` 的方法；运行 `git diff --check`。

## 2. 启动行为回归

- [x] 2.1 用临时用户目录串行实测默认启动、`--port 4310` 与 `serve --port <其他空闲端口>`，核对输出和实际监听一致，同一隔离数据根换端口后项目 ID 不变；用受控占用检查绑定失败时非零退出、不自动切换。只清理测试进程，不动 4313 服务。
- [x] 2.2 运行 `pnpm exec vitest run tests/git-cli.test.ts tests/project-service.test.ts tests/app.test.ts`，核对 CLI、单实例保护及 Host/Origin 回归结果。
