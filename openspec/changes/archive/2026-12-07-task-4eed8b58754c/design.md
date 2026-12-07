# Design

## Context

`src/server/config.ts` 已保存 `roles.main.thinkingLevel`，但 TaskLead 当前从 `AgentFactory` 的非 Main 默认分支拿到 `low`。普通 TaskLead 和目标更新 TaskLead 均由 `AgentFactory.createActor` 创建；`Actor.run` 只为 Main 在空闲时更新档位，忙碌 Task Chat 通过 SDK `steer` 续接。回复动态已从 SDK Session 读取实际档位，不需要另建 Chat 状态。

## Goals / Non-Goals

- 项目配置是偏好的唯一来源；最终档位由实际模型能力和 SDK 决定。设置状态与公开回复事实独立。
- 不加新的 Provider 类型、模型路由、每任务存储、回复事件流或 Harness Prompt；不重做 Main 菜单和 Worker 机制。

## Decisions

1. **在现有项目配置里增加一个字段。** 在 `roles.taskLead.thinkingLevel` 加 schema 默认 `high`。复用 Main 的项目设置校验和原子写入方式，限定更新目标为对应角色的字段；使用同一写入边界避免两角色在同一服务并发保存时互相覆盖。沿用现有 Host/Origin、凭据保护和输入校验。通过专用 TaskLead 读写设置接口提供确认偏好、可选档位和有效档位或不可用状态，复用相同能力计算；保留现有 `/api/main/settings` 契约。相比保存到浏览器或开新表，这能让无浏览器参与的任务执行直接读取同一份配置。
2. **沿用模型解析和采样边界。** 为托管 TaskLead 模型复用 Main 的七档模型副本和 Anthropic 传输适配，不修改共享注册模型，使 Worker 和旧 Pi 连接继续按各自路径处理；设置能力与实际执行都基于 TaskLead 解析出的模型。TaskLead 创建时带入项目偏好，每次真正从空闲开跑时用 Pi `session.setThinkingLevel(level, { persist: false })` 采用当时确认的偏好，保留 SDK 能力裁剪；该选档与启动使用同一调用边界。异步读取或并发消息不能把同一活动调用误判成多个空闲入口，忙碌续接维持现有 `steer` 或 SDK 队列且不重新设档。复用这一入口覆盖任务执行、Task Chat、目标更新，而不是在各业务路径重复实现或写角色提示。继续以本轮 SDK 的有效档位填充既有回复动态。
3. **在现有 Agent 栏内扩展一个字段。** 按采用的原型放到 TaskLead「角色指令」下，复用工作台设置控件、主题和现有双语档位标签。单独读取和保存，查能力失败不挡住 Skills / 指令；模型配置变动后更新有效档位。保存前及失败后仍以已确认状态为准，不另存浏览器偏好。Task Chat 使用既有 `ReplyActivityLine`，不增加选择器、命令和历史回填。
4. **分别验证运行路径和协议。** 复用受控 SDK 测试跑三条 TaskLead 路径及忙碌续接；复用 `tests/thinking-protocols.test.ts` 的本地端点，以真实 SDK 检查实际模型参数与响应。PiDone 现有托管 OpenAI 路由用 Chat Completions，OpenAI Responses 用现有 Pi 连接路径验证，不新增协议选择。用受控浏览器证实位置、交互和本轮显示，不将夹具结果描述为真实供应商行为。

## Risks / Trade-offs

- [设置保存后正在运行的回复显示新档位] → 从 SDK 采样当次有效值，保留原回复归属与已排队续接；测试保存前后真实请求和动态是否一致。
- [上游不支持某档或预算不足] → 继续遵循现有 SDK 映射、Anthropic 模型与上下文预算限制；不把预算适配标作原生 effort，不对拒绝的档位自动换档重发。503 既有同请求等待、取消和恢复规则保持不变。
- [模型未配置或保存失败] → 设置中如实呈现不可用或失败，保留确认的偏好及角色资源入口，不阻塞资源维护。

## Migration Plan

旧项目缺少字段时解析为 `high`，无需迁移脚本或先重写文件；保存只更新 TaskLead 偏好并保留其他字段。不改写历史会话或 Worker 记录。回退旧版应用时恢复旧的 TaskLead 档位行为；无需回滚数据表或迁移历史。
