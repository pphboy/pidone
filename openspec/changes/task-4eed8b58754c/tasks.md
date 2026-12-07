# Tasks

## 1. 项目偏好与设置接口

- [ ] 1.1 在现有项目配置中保存独立 `roles.taskLead.thinkingLevel`（缺省 `high`），沿用受校验的原子写入。用配置测试验证旧配置默认、重启读回、项目隔离、Main 与 TaskLead 的并发保存互不覆盖及写入失败后旧值仍在。
- [ ] 1.2 增加 TaskLead 设置读写接口，按实际 TaskLead 模型返回保存值、可选档位和有效档位或不可用状态。只为托管 Main/TaskLead 复用七档模型副本和预算适配。用 API / 模型测试验证任一类托管连接的七档合法选择、非法或不支持值拒绝、模型受限及恢复后偏好未被覆盖、无模型可维护角色资源，以及 Main 接口和 Worker 模型行为不变。

## 2. 运行时生效与协议

- [ ] 2.1 在 TaskLead 共用 actor 的空闲调用入口采用最新确认的偏好；保持正在执行、已排队续接、取消和目标更新边界。用运行时用例覆盖任务执行、同一 actor 多次 Task Chat、忙碌续接和已确认目标更新，并断言公开回复动态来自本轮 SDK 有效档位；验证设置保存不触发调用或更改 Main、Worker。
- [ ] 2.2 扩展现有真实 SDK 协议夹具：对本地受控 OpenAI Chat Completions、Responses 和 Anthropic 端点核对 TaskLead 请求参数及成功响应；覆盖托管 `xhigh` / `max`、Anthropic adaptive / budget 及预算裁剪，验证拒绝时没有换档、换协议或换模型补发。复跑 Main、Worker 的相关模型和运行时回归；报告真实 SDK 受控证据与真实上游验收的区别。

## 3. 工作台设置与使用说明

- [ ] 3.1 在「设置 → Agent → TaskLead」的「角色指令」下实现思考强度字段，接入服务端确认状态、能力和保存反馈；沿用回复活动的只读 Thinking。构建后用定向 Playwright 验证桌面及 360px 下的顺序、键盘七档、保存/刷新、受限与不可用、保存失败不覆盖，以及 Task Chat 不新增控件、本轮保留旧值而空闲后新回复显示新值。检查 Main 入口与角色资源操作不变。
- [ ] 3.2 补齐简中/英文固定文案及 `docs/usage.md` 中的设置入口、作用范围、生效边界、能力差异。运行 `pnpm exec vitest run tests/i18n.test.ts`，核对文档与产品行为一致。

## 4. 整体验证

- [ ] 4.1 对待交付版本运行 `pnpm typecheck`、`pnpm build`、关联 Vitest/Playwright 以及 `openspec validate <change> --type change --strict --no-interactive`，记录实际结果及未覆盖的上游行为。验证一个可交互工作台入口能按原型顺序查看并修改档位，且不修改其他角色。

## Workflow follow-up

- 按项目交付流程归档并核对合并后的正式规格与使用指南。
