# Proposal

## Why

用户已确认当前接入模型支持 Image，但 `scripts/cc-profile.ts` 将其注册为 `input: ["text"]`，导致 Chat 在模型调用前以 `IMAGES_UNSUPPORTED` 拒绝图片。已有图片上传、展示、存储和 SDK 传递链路可复用，需要修正接入模型的能力声明并验证实际看图效果。

## What Changes

- 将当前已确认支持图片的 `cc_opdsf` 接入模型正确声明为支持文字和图片，使 Main / Task Chat 能接受有效图片消息。
- 明确已确认支持图片的接入模型不能因应用内错误的能力声明被当作纯文本模型；保留其他模型的实际能力校验。
- 增加经过真实 SDK 和本机 HTTP 端点的回归验证，检查模型请求包含图片内容；对当前接入服务进行一次有界的图片理解验收。
- 补充现有 README 的示例接入说明，包括能力声明及重启后生效方式。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `task-runtime`：细化 `Chat materials reach the actual conversation agent`，明确已确认支持图片的接入模型的能力识别与真实图片请求行为，并保留原有消息归属、续接和纯文本模型拒绝规则。

## Impact

- 实现主要涉及 `scripts/cc-profile.ts`；继续使用 `scripts/serve-cc.ts`、`AgentFactory` 和 `Runtime.send` 的既有模型解析及图片输入通道。
- 验证复用 `tests/thinking-protocols.test.ts` 的 SDK / HTTP 测试方式及既有 Chat、Agent 图片测试；文档更新位于 `README.md`。
- 沿用现有 PNG、JPEG、WebP 类型、附件大小限制、消息 API 和存储结构，无新增依赖。
