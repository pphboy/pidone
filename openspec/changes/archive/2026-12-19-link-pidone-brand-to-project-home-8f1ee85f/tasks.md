# Tasks

## 1. 实现并验证顶栏返回路径

- [x] 1.1 在 `src/web/components/workspace-header.tsx` 按 A v1 接入指向 `/` 的单个品牌链接，复用现有全会话附件检查，保留原生另开和未保存保护。核对项目工作台与状态页可返回、首页品牌静态、斜杠和项目入口在链接外。
- [x] 1.2 在工作台样式和 `src/web/i18n/` 加入整块悬停、可见键盘焦点、双语提示和可访问名称；核对原 Logo、字标和周边控件无位移，运行 `pnpm exec vitest run tests/i18n.test.ts` 检查双语键。
- [x] 1.3 在 `tests/browser/branding.spec.ts`、`tests/browser/multi-project.spec.ts` 补足定向回归：中英文桌面与 360px 的布局、点击、触控、Tab/Enter、状态页、静态首页及相邻弹窗；覆盖后退和文字恢复、非当前会话未发附件取消与确认、修饰键和中键另开、未保存保护及无发送或后台启停副作用。核对用例实际断言地址、页面状态及原页保留结果。
- [x] 1.4 同步 `README.md`、`README.zh-CN.md` 的项目入口摘要和 `docs/usage.md`、`docs/usage.en.md` 的操作说明；核对双语页面、相关链接和实际入口一致，区分品牌返回、项目弹窗和附件离页规则。

## 2. 候选版本联查

- [x] 2.1 运行 `pnpm typecheck`、`pnpm build`，构建成功后执行 `pnpm test:e2e tests/browser/branding.spec.ts tests/browser/multi-project.spec.ts --workers=1`，核对隔离服务的定向回归结果和宽窄屏布局证据；运行 `git diff --check` 与本 change 的 OpenSpec 严格校验，确认无新增诊断和演示内容。
