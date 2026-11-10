# Tasks

## 1. 完整 Chat 上的一体输入布局与窗口操作

- [x] 1.1 在现有 `Chat` 和样式中实现 A 的收起态输入行/工具行、完整圆角、当前会话入口和明确的“查看对话”，去掉独立标题行及回复预览，保留展开态完整头部与消息组件；以 1280×720 和 360×720 浏览器空态检查全部入口、14px 文字及不超过 84px 的输入区高度。
- [x] 1.2 为 composer 非交互留白增加直接聚焦，并将整块输入边框限定到 textarea 编辑焦点，保留各工具的键盘焦点、光标选择及 IME 行为；在 `tests/browser/z-chat.spec.ts` 增加文字区、padding、行间隙一次点击后输入及工具不闪框/不误展开的场景，确认查看对话、有效发送与多行展开各自改变正确的视图状态。
- [x] 1.3 复用既有拖动、顶部调高、最大化/还原与窗口状态，按实际布局修正视口边界及消息/附件/编辑区滚动预算；在同一浏览器测试文件覆盖收起与展开拖动、调高和最大化/还原，并验证三十行文字加五个长文件名附件时头部、发送和停止/暂停仍在视口内。
- [x] 1.4 更新 README 的输入、查看对话、拖动和两种展开方式说明；核对说明中的入口名称与实际控件一致，且明确整体对话展开与多行编辑互相独立。

## 2. Main 紧凑思考菜单

- [x] 2.1 用带可访问名称的原生菜单替换 `ThinkingSegments`，显示服务端确认的有效值并沿用可用档位、共享 query/mutation、保存中保护及真实限制/失败反馈；用浏览器确认选择只修改既有 Main 设置，不自动展开对话，Task 不展示此控件。
- [x] 2.2 将现有 Thinking 分段测试改成菜单断言，保留跨 Main/刷新共享、进行中修改、延迟保存、失败保留确认值及不可调整场景，覆盖七档窄屏和按需说明的键盘可访问性；运行这些针对性 Playwright 场景并确认没有新增设置写入路径。
- [x] 2.3 将 README 中“常驻分段”和独立说明图标文案改为紧凑菜单用法，保留所有 Main 共用及后续新调用生效说明；核对文档与正常、保存中和不可调整状态的实际行为一致。

## 3. 会话与当前身份的 Agent 头像

- [x] 3.1 实现供当前身份入口、展开头部和会话行复用的局部头像解析/呈现，Main 沿用稳定会话头像，Task 只从匹配任务、会话及 TaskLead 角色的记录选择运行中或最近身份，缺失时用中性占位；浏览器核对当前入口、列表和同一 TaskLead 日志使用一致的实际身份。
- [x] 3.2 使用现有受控测试服务和浏览器测试覆盖两个 Main、多个 TaskLead/Worker、运行及历史记录、缺失记录和实时补齐；验证 Worker、其他任务及不匹配会话不会被误选，切换后草稿仍归原会话，必要的测试数据扩展仅留在测试服务。
- [x] 3.3 在 README 的会话说明中简述头像对应关系和缺失身份占位，核对未向用户宣称不存在的 Worker 会话入口或新的 Main 执行身份接口。

## 4. 完整区域集成验收

- [x] 4.1 运行 `pnpm exec playwright test tests/browser/z-chat.spec.ts tests/browser/workbench.spec.ts`，复查目标/目标变更确认、交付卡及链接、已发送附件、类型标签、流式回复、读取/发送/保存失败、Main 停止与 Task 暂停回到发起会话；在桌面和窄屏保留现有测试输出中的完整窗口截图，确认消息、草稿、窗口操作和头像一起工作。
- [x] 4.2 运行 `pnpm typecheck` 与 `pnpm build`，检查正式浏览器使用真实服务端接口和既有状态持久化；审查源码/构建与差异，确认没有带入原型模拟传输、内存替换、场景栏、变体入口、预览服务或新增 API/依赖，并记录检查结果。

## 验证记录

- `pnpm exec playwright test tests/browser/z-chat.spec.ts tests/browser/workbench.spec.ts`：25 项完整工作台/聊天回归通过，涵盖真实受控服务上的消息路由、目标确认、交付、提醒、Main 停止、Task 暂停及聊天区域功能。
- 最终窗口边界和窄屏样式调整后，`pnpm exec playwright test tests/browser/z-chat.spec.ts -g 'collapsed input|window controls|Chat keeps' --output .pidone/refine-chat-layout`：7 项针对性复查通过，含回复中收起后的全部工具可见性。
- 新增读取失败重试场景：`pnpm exec playwright test tests/browser/z-chat.spec.ts -g 'read failure' --output .pidone/refine-chat-retry`，1 项通过；当前两份浏览器测试共 26 个场景均已验证。
- `pnpm typecheck`、`pnpm build`、`git diff --check` 均通过。正式 `src/web/api.ts`、状态持久化、API 和依赖配置未改动；源码检查没有带入原型模拟传输、场景栏、变体或内存存储替换。
- 已人工检查桌面/360px 窄屏的收起态、展开态、长文字加多附件、运行中及 Task 截图；完整回归截图在 `test-results/`，最终布局复查截图在 `.pidone/refine-chat-layout/`。原型仅作参考，正式构建沿用现有 API 与服务端实现。
