# Design

## Context

`src/server/model-runtime.ts` 已识别 `opencode.ai` 的 Go 路径并委托原生 Provider；保留它设置的认证与会话路由头。`model-test.ts` 直接调用 `completeSimple`；`agents.ts` 在 `streamFunction` 已有包装，将真正收到的 HTTP 503 交给 `modelRetryFetch` 处理。Anthropic SDK 会把 fetch 的 `UND_ERR_CONNECT_TIMEOUT` 包装为 `Request timed out.`，而 Pi 模型结果只带消息；等到拿到结果再匹配字符串无法区分建连失败、上游响应和流中的错误。

## Goals / Non-Goals

- 在现有模型请求边界共享一套仅用于托管 OpenCode Go 的网络策略和测试阶段的结构化错误信息。
- 不改 Pi CLI、SDK 内部文件、全局 fetch/dispatcher、角色指令或模型数据格式；不以增加外层等待时间或重发来掩盖建连失败。

## Decisions

1. **在真实 fetch 注入点选择传输。** 复用已有托管 Go 连接识别，选择基于服务进程代理环境的独立 dispatcher；测试直接用该 fetch，正式角色路径把它交给既有 `modelRetryFetch` 作为每次实际网络调用。不以覆盖 `streamSimple` 中的 fetch 绕开 503 层，不改变旧 Pi 配置或其它模型连接。保留 SDK 设置的请求方法、正文、认证和会话头、重定向及取消信号。用兼容目标 Node 24 的同一 Undici 实现提供 fetch 与 dispatcher，避免跨版本混用；如需直接依赖，沿用已锁定且验证兼容的 Undici 版本，不从 Pi 私有路径导入。
2. **给直连地址足够的尝试窗口，代理规则照常生效。** 使用 Undici 的 `EnvHttpProxyAgent` 处理 `HTTP_PROXY` / `HTTPS_PROXY`（含小写）与 `NO_PROXY`，不自行解析或临时改写环境；显式代理优先，命中排除时才按该目标的直连路径建连。直连采用有界地址族自动选择，先以 Pi CLI 已使用的 2 秒地址尝试窗口为候选，经受控测试核实，而非把已验证的 IPv4 绕行推广为进程默认。直连建连上限为 10 秒，独立于测试请求的 30 秒期限。走代理时，由代理解析目标；本地到代理的连接、CONNECT 响应和隧道内 TLS 握手均有各自的上限。保留请求取消，不因代理错误转为直连。候选 fetch 与 dispatcher 在 Node 24.2 的无凭据探测中，显式代理和直连均收到 HTTP 400；它只表明两条路径可到达，不能代替模型复测。连接池按服务实例复用并随服务关闭释放，不为每次测试或配置修订新建池。
3. **按失败阶段而非文字做反馈。** 在测试单次 fetch 边界记录允许列表内的结构化建连错误（含 `UND_ERR_CONNECT_TIMEOUT`；考虑嵌套 `cause` 和聚合连接错误），并保留是否已获得 `Response`，转抛原错误，让 SDK 正常收尾。只有明确建连失败且未收到模型响应时返回专用 502 错误码；本地期限/取消仍走现有独立分支。收到 HTTP 响应后按状态和原流程处理，流中错误、未知错误与来自第三方的超时文本不推断为建连故障。复用 `presentError` 与错误文案资源；诊断只选用安全枚举或脱敏后的现有内容，不展示代理 URL、认证头、原始错误对象或凭据。

## Risks / Trade-offs

- 地址尝试窗口加宽可能延迟尝试下一地址；用双栈受控测试验证慢地址、失败后的有界切换及取消，不承诺 IPv6 故障或任意公网线路的可用性。
- 网络间歇故障可能在新旧版本对照时不复现；分别报告受控复现和真实请求成功/失败，不凭少量成功声称故障已从公网消失。

## Migration Plan

无配置迁移。隔离验证并整合源码后随正常发布生效，保留既有日常服务与模型库。回退代码版本即可恢复原网络行为。
