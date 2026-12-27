# Tasks

## 1. 原型独立窗口

- [x] 1.1 在项目 `/preview` 和 `visual-preview.tsx` 区分消息与任务两种来源。按消息修订和方案或任务实际引用核对精确版本，补充缺失、过期、归属不符和同名多版本检查，断言不会回退其他内容。
- [x] 1.2 复用 `PreviewFrame` 与现有目录或单文件沙箱，让 HTML 成功时只呈现单一运行画布。用 `z-chat.spec.ts` 覆盖无浮层、无管理工具、`opener` 为空、有效视图交接、草稿隔离和失败恢复；验证说明图原行为未变。
- [x] 1.3 更新 `docs/usage.md` 和 `docs/usage.en.md` 中的外窗说明，核对两语都区分图片与 HTML，不再指示从 HTML 外窗切换方案、读源码、跳任务或导出。

## 2. Chat 原位试用与居中放大

- [x] 2.1 按 v2 调整 Chat 卡头和 Dialog，复用同一在用画布及两处同目标链接。更新 `z-chat.spec.ts`，验证直开与弹窗另开、1040 × 720 上限、窄屏留边、多方案换行、单文件、按需加载和已关联任务入口。
- [x] 2.2 接通关闭、回焦及画布 Escape，核对方案、页面、未提交输入、消息位置、问题答案和待发内容在原卡保留。以独立及并排 Chat 用例检查没有自动作答、重复卡或新增任务，保留原位修订。
- [x] 2.3 同步中英文 Chat 提示、两语 README 与使用指南的 Chat 操作说明，核对链接和术语，运行 `pnpm exec vitest run tests/i18n.test.ts`。

## 3. 任务资料弹窗和紧凑工具栏

- [x] 3.1 在 `main.tsx` 任务阅读区将整台展开改为居中弹窗，保留同任务资料切换，处理临时层、焦点与逐层返回。扩展 `task-details-reader.spec.ts` 和 `change-reader-chapters.spec.ts`，核对 OpenSpec 无 ↗、真实只读来源、章节定位与文件续读，单次 Esc 不关闭父详情。
- [x] 3.2 给任务原型预览与只读源码接入原位及弹窗 ↗，按实际引用隔离试用位置。用 `prototype-reader-layout.spec.ts` 检查四条另开路径、外窗只运行所选原型、原页保留输入和所选 `style.css` 的 125% 与滚动位置，保留三种独立比例、刷新及真实 ZIP 导出。
- [x] 3.3 按截图与 v2 收紧任务资料工具栏、目录和章节行，复用现有主题及纯图标控件。用双语布局检查记录桌面 38 / 26 / 28 px 参照与实际尺寸、图标及比例中心线；验证并排、360/390px 下长标题、提示、键盘焦点、触控热区、正文大小和无页面横溢。
- [x] 3.4 同步任务资料双语文案、两语 README、使用和验证指南。按实际脚本核对命令与链接，更新 `prototype-reader-walkthrough.spec.ts` 的试用路径，确保隔离入口能到达任务、提案和消息卡，不引入演示控件。

## 4. 跨入口集成检查

- [x] 4.1 运行 `pnpm typecheck`、`pnpm exec vitest run tests/i18n.test.ts tests/prototype.test.ts tests/app.test.ts`、`pnpm build`、本 change 的 OpenSpec 严格校验和 `git diff --check`；记录实际结果，确认原型与来源校验未放宽。
- [x] 4.2 在构建后按双语验证指南运行本地定向 `pnpm test:e2e`，串联任务资料、章节、阅读器布局、Chat 预览与提案回归。核对提案放大、历史只读、团队与人工验收选择未变，普通附件正常、无原型不读件；确认旧全屏和 HTML 浮层断言已换成新行为而非跳过用例。
