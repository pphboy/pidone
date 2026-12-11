# Tasks

## 1. 统一新建 Main 图标按钮的视觉样式

- [x] 1.1 移除 `src/web/styles.css` 中新建 Main 的两条专属色彩规则，保留现有组件、SquarePen、尺寸、焦点提示和创建逻辑。在 `tests/browser/chat-new-main.spec.ts` 内复用现有夹具比较同组按钮的默认/悬停计算样式、鼠标移出后的复原及容器对齐；覆盖桌面独立、320px 并排与 360px 独立，并保存实际页面截图供核对。
- [x] 1.2 在 `docs/usage.md` 的 Chat 顶栏段落简要同步与同组按钮一致的默认表现；核对未改变快捷键和创建说明，不新增固定界面文案。
- [x] 1.3 执行 `pnpm typecheck`、`pnpm build` 和 `pnpm exec playwright test tests/browser/chat-new-main.spec.ts`；核对新增样式断言及既有创建、键盘焦点与提示、快捷键、在途禁用和防重回归，记录运行结果和截图证据。

## Workflow follow-up

- 按项目交付流程校验并归档 change，核对正式 `task-workbench` 仅更新对应的 Chat 顶栏要求。
