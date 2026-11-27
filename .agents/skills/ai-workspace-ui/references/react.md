# React / TypeScript 适配

从 package.json、构建插件、CSS 入口和实际 import 确认 React、Tailwind 主版本、Lucide 和公共控件。shadcn/ui 通常是仓库自有代码，检查 components.json、别名和源码。缺少 CLI 配置时仍应识别本地封装。

**PiDone 的参考路径**

- `src/web/main.tsx` 挂载项目顶栏、看板、聊天、详情和演进图。沿 `selectedTask`、`sessionId` 分别追踪阅读对象与消息目的地。保留发起 Main、TaskLead、草稿、任务暂停和正式交付的各自语义。
- `src/web/components/ui.tsx` 提供 Button、Sheet、原生 Select 和项目头像。Button 使用 Radix Slot 与 CVA，Sheet 使用 Radix Dialog。优先扩展现有变体，保留 asChild、键盘操作和关闭后焦点恢复。功能组件在自己的目录组合公共控件。图标复用 Lucide React，窄屏文件树与 Agent 头像都按相同比例缩放。
- `src/web/styles.css` 是 Tailwind 4 入口，导入 `src/web/theme.css` 的视觉令牌。PiDone 沿用自己的灰蓝配色、深灰主按钮和绿色执行状态，按公共语义映射。`workspace.css` 和功能 CSS 的普通组件与 portal 浮层共用这些变量。`src/web/tokens.ts` 格式化模型 Token 计数。
- PiDone 表单字段共用 32px 最小高度和 10px 文字内边距。设置、任务演进与运行数据窗口共用 16px 的窄屏留白。设置窗体参考尺寸为 768×488px，任务详情仍从右侧打开。
- 弹窗及右侧任务详情共用 `src/web/components/ui.tsx` 的 `DialogHeader` 和 `DialogCloseButton`。顶栏 36px、纯白、无底部分隔线。右上关闭按钮沿用 Radix Close 或原生关闭处理，标题空间不足时提供全名，任务上下文和说明放在正文。
- 模型、接口类型、语言与日志筛选共用 Select。支持自定义原生菜单时使用 `appearance: base-select` 和 `::picker(select)`，其他浏览器使用系统菜单。语言标题通过 `aria-labelledby` 为控件命名，方向键可以在收起时直接应用选择。打开菜单时 Esc 先由浏览器收起列表。
- 产品固定文案走 `defineMessages` 与 `useI18n`，同步简中和英文；保留外部内容原文。

**接线示例。** 将共享 CSS 属性导入已有样式入口，Tailwind 4 可用如下别名连接工具类。在已有 shadcn 主题中让现有 background、foreground、primary、border 和 ring 映射到相同角色；保留其已有颜色值格式契约（某些主题使用 HSL 分量）。

```css
@theme inline {
  --color-workspace: var(--aw-canvas);
  --color-workspace-text: var(--aw-ink);
  --color-workspace-focus: var(--aw-focus);
}
```

选中项、加载/禁用与焦点由同一个公共组件表达。不要在每个 JSX 调用处拼接十余个颜色工具类。已有 TanStack Query、Zustand、实时通道和会话身份在迁移存续期间继续供新组件使用，避免为新布局创建第二份业务状态。

验证生产改动时检查当前 package manager 与仓库指引。在 PiDone，按改动运行 typecheck、相关 Vitest、build 后运行适用的 Playwright 用例。文案涉及 `tests/i18n.test.ts`；看板与 TaskLead 的衔接可在 `tests/browser/workbench.spec.ts` 和会话相关用例中核对。
