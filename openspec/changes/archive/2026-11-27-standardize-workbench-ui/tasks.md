# Tasks

从当前分支已预览的实际工作台出发。对照增量规格复用已实现改动，补齐差异后再勾选。

## 1. 工作台样式与控件

- [x] 1.1 核对 `src/web/theme.css` 和现有组件对灰蓝主题、深灰按钮、绿色执行状态及焦点的映射。收敛本轮涉及的重复声明，保留仍有调用的样式。构建后用看板、浮动及左嵌聊天、任务详情的原入口对照同样例与状态，并运行相关工作台浏览器用例。
- [x] 1.2 核对模型分配、接口类型、语言和日志筛选都复用原生 Select，样式增强的菜单统一使用等比例的 Lucide 箭头和选中勾。用 `settings-layout`、`model-settings`、`language-settings`、`settings-language` 和相关日志用例检查长名称、字段及菜单文字对齐、可访问名称、方向键即时切换、两级 Escape 和关闭后焦点。验证系统菜单回退可完成选择，并在使用指南中写清关闭顺序。
- [x] 1.3 应用已确认的 36px 单行、纯白、无底部分隔线的共用顶栏。覆盖设置、演进、运行数据、任务详情、设置内弹窗及图片预览。核对窄屏留白、长标题和正文滚动。复核运行数据快速按 Escape 只关闭内层、设置子弹窗返回各自入口，以及任务详情和运行数据标题与正文左缘对齐。在使用指南中同步。
- [x] 1.4 统一看板三列状态、任务详情与运行数据的折叠标记、逐条日志箭头、Todo 状态、Skills 关闭按钮及占位头像的 Lucide 图标。用 `resource-scope-layout` 验证文件树 SVG 与 Agent 头像比例，并在桌面和 360px 检查看板、聊天和设置，确认同组文字对齐、图标无挤压及页面无横向溢出。

## 2. 开发 Skill

- [x] 2.1 在 `ai-workspace-ui` 公共规范和 React 适配说明中补齐共享弹窗顶栏规则。保留现有 Select、标题去重、留白、对齐和图标规则，核对开发指引链接。
- [x] 2.2 从仓库运行 `python3 .agents/skills/ai-workspace-ui/scripts/audit.py . --scope src/web --token-file src/web/theme.css`，核对报告能识别本项目界面技术栈、共享组件来源和样式候选。在本轮范围内核对发现并记录实际结果。

## 3. 集成验收

- [x] 3.1 运行 `pnpm typecheck`、`pnpm build` 和 `pnpm exec vitest run tests/i18n.test.ts`，用同一组样例在桌面和 360px 检查中英文界面。走通从看板到任务详情及运行数据、从聊天到设置和语言切换的往返流程，核对草稿、焦点、滚动与真实状态。记录执行的命令及结果。

## 验收记录

- `pnpm typecheck`、`pnpm build` 与 `pnpm exec vitest run tests/i18n.test.ts` 均通过，i18n 共 5 项。
- `pnpm exec playwright test` 通过 48 项定向用例。工作台 6 项，聊天 9 项，语言、模型、设置布局、资源、运行数据和演进 33 项。覆盖下拉对齐、两级 Escape、关窗焦点、图标比例和窗体留白。
- 在 1280px 和 360px 用同一组示例任务比较原样式与当前实现，覆盖简中与英文。核对浮动及左嵌聊天的草稿、任务详情、嵌套运行数据和语言切换。另在 390px 与 701px 检查窗体居中、设置文字起点和图标比例。
- Firefox 146.0.1 通过键盘切换接口类型和语言，确认两处使用浏览器原生 Select 回退路径。
- 只读审计识别到 React、TypeScript、Tailwind CSS、Lucide React 和共享组件入口 `src/web/components/ui.tsx`。既有 CSS 报告 324 行颜色候选和 936 行尺寸候选。与 HEAD 对比，本轮涉及的既有 UI 文件中各硬编码色值的出现次数均未增加。新增主题入口是项目令牌定义。
- 复核发现展开列表沿用浏览器的单行选项样式。为展开选项启用换行后，长模型名在 1280px 和 360px 均可完整阅读，菜单保持与触发器对齐。新增回归断言在修复前复现裁切。`pnpm exec playwright test tests/browser/{settings-layout,model-settings,language-settings,settings-language,evolution}.spec.ts` 共 23 项通过，构建、类型检查和 Firefox 原生选择复测通过。
- TODO Demo 复核后，将八组标记统一为 Lucide 图标。实际工作台在 1707px（1.5 倍像素密度）和 360px 验证了看板状态、折叠标记、Todo、Select 箭头与选中勾，菜单所有选项文字起点一致。设置布局回归同时检查 Select 图标的宽高和 SVG 来源。Firefox 146 的原生 Select 选择复测通过。
- `pnpm build`、`pnpm typecheck` 和 `pnpm exec vitest run tests/i18n.test.ts` 通过。Playwright 的设置、任务演进、监视、资源、工作台和聊天共 48 个定向用例通过。实时日志用例在清除 `NO_COLOR` 与 `FORCE_COLOR` 的冲突后通过。演进图复用了明确的顶栏焦点入口，该套 7 项复测通过，360px 嵌套详情返回另连续通过 6 次。
- 应用已确认的弹窗原型后，构建、类型检查、5 项 i18n 测试和 Skill 校验均通过。Playwright 共 58 项通过，覆盖设置与资源 27 项、任务详情与运行数据及演进 20 项、聊天与相关工作台交互 11 项。在 TODO Demo 记录的工作台中以 1280px 和 360px 打开设置、任务详情、运行数据及演进，测得各顶栏均为 36px、纯白、无底边框，关闭图标为 15 × 15px，并核对 Escape 的关闭顺序和焦点返回。
- 修复核验发现的三项问题后，`pnpm build`、`pnpm typecheck` 和 5 项 i18n 检查通过。Playwright 共 49 项定向回归通过，另通过 10 次快速 Escape 与对齐复测和 5 次延迟保存时的 Skills 焦点复测。使用 TODO Demo 记录在 Chromium 和 Firefox 分别以 1280px 和 360px 核对关闭顺序、设置子弹窗焦点返回，以及任务详情和运行数据的标题与正文左缘对齐。两处偏差均为 0px。
