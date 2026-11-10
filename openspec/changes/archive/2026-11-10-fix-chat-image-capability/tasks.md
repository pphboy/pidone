# Tasks

## 1. 修正接入模型及补齐回归

- [x] 1.1 将 `scripts/cc-profile.ts` 中已确认模型的输入能力改为支持文字和图片，扩展 `tests/thinking-protocols.test.ts` 的现有接入模型用例；验证解析后的模型具有图片能力，原有 Thinking、上下文长度和凭据脱敏断言仍通过。
- [x] 1.2 复用本机 HTTP fixture，以临时 `cc_opdsf` 配置及真实 `ccProfile` / `AgentFactory` / `Runtime` 发送有效 PNG 和文字；断言消息被接受、实际协议请求包含对应图片内容与 MIME、成功回复属于原会话，执行 `pnpm exec vitest run tests/thinking-protocols.test.ts` 验证新回归及既有 Thinking / OpenCode 路由用例通过。
- [x] 1.3 更新 `README.md` 的示例接入说明，写明当前模型的图片能力声明、沿用的图片限制及重新启动示例服务后生效；核对说明与实际启动入口和配置一致，不要求用户修改正常 Pi 模型配置。

## 2. 验证现有链路及真实图片理解

- [x] 2.1 执行 `pnpm exec vitest run tests/chat.test.ts tests/agents.test.ts tests/attachments.test.ts`、`pnpm typecheck` 和 `pnpm build`；确认纯文本模型拒绝、图片附件归属、Task 路由与生成期间的图片续接等既有用例继续通过，类型检查及构建成功。
- [x] 2.2 使用更新后的 `scripts/serve-cc.ts`、独立验证项目及数据目录，对当前接入服务完成一次参考图验收：提示与文件名不透露待识别信息，确认图片消息被接受、模型正确回答图中可核对的信息、原会话可回看附件；记录公开回复及验收结论，若真实服务失败则记录具体阻碍并保持此项未完成，不把本机 fixture 的成功当作看图验收结果。

## 验证记录

- 2026-11-10：`tests/thinking-protocols.test.ts` 7 项测试通过，`tests/chat.test.ts`、`tests/agents.test.ts`、`tests/attachments.test.ts` 共 23 项测试通过；`pnpm typecheck`、`pnpm build` 通过。
- 使用当前 `opencode-go/deepseek-v4.1-flash` 接入及更新后的 `scripts/serve-cc.ts`，在独立项目、数据目录和端口 4311 验收。图片消息返回 202；模型公开回复正确读出 **RIVER 7284**，并依次识别 **红色圆形、蓝色正方形、绿色三角形**。文件名为 `reference.png`，提示没有透露答案。
- 附件读取结果与原 PNG 字节一致；浏览器能显示原图片及回复，刷新后仍可回看。独立验收实例完成后关闭，原运行实例未重启。
- 本机验收材料保留在忽略目录 `.pidone/image-validation/`：`reference.png`、`live-result.json` 和 `chat-result.png`。未记录凭据、私有推理或完整图片请求。
- 随后按用户要求在 4310 使用本次代码启动 TODO Demo 工作台，保留既有 15 个会话和 5 个 Task；当前模型声明包含 `text`、`image`，最新 TODO 预览恢复运行，浏览器验证新增、完成和删除均通过。
