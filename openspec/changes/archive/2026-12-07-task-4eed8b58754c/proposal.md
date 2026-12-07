# Proposal

## Why

TaskLead 执行任务、处理 Task Chat 和已确认目标变更时没有独立的思考强度设置，当前通常按低档意图启动。用户希望在项目设置中统一管理 TaskLead 自身的档位，同时保留 Main 的聊天入口和 Worker 的按次委派选档。

## What Changes

- 按原型预览 `msg-6f52159c1313` 第 3 次修订，在「设置 → Agent → TaskLead」栏的「角色指令」下方增加「思考强度」。
- 本项目所有 TaskLead 共用一份持久偏好，默认「高」。托管 OpenAI / Anthropic 兼容连接提供七档，其他连接按实际能力提供；区分保存值、有效档位与不可用状态。
- TaskLead 从空闲开始新调用时采用最新偏好；进行中调用和它的已排队续接不改变。Task Chat 只在既有回复动态显示本轮实际档位。
- 不新增任务级覆盖、聊天选择器或命令，不改变 Main、Worker、模型分配或重试策略，不带入原型模拟控件。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `task-workbench`：Agent 设置中的 TaskLead 控件及保存反馈，Task Chat 的只读状态。
- `task-runtime`：TaskLead 偏好持久化、空闲生效、模型能力及协议接线；保留 Main 与 Worker 隔离。

## Impact

影响项目角色配置、Agent 设置 API 与 React 界面、TaskLead 执行和现有回复活动数据。复用 Pi SDK 与当前协议接入，无新增依赖。用受控浏览器和真实 SDK 发往本地端点的请求分别验证交互与协议，更新使用指南和双语文案。
