# Proposal

## Why

当前“任务提醒”只保存在页面内存中，刷新或重新打开工作台就会关闭，用户需要反复启用。用户要求保存通知配置，使同一浏览器、同一访问地址下的提醒选择能够延续。

## What Changes

- 将“任务提醒”的开启与关闭选择保存在浏览器 `localStorage`，刷新及重新打开同源工作台时恢复；没有有效记录时保持默认关闭。
- 明确替换现行“刷新后默认关闭”的行为约定；已有浏览器通知授权本身仍不代表用户开启了提醒。
- 分开处理偏好恢复与用户主动启用：恢复不申请通知权限、不播放试听，只按当前浏览器能力提醒；受限制的声音沿用“重新尝试”由用户启用。
- 保留完整 Main 消息的类型筛选、历史不补发、单页去重、通知定位及两种提醒方式独立可用的规则。
- 更新通知页范围说明、README 和对应浏览器验证；存储失败须说明无法记住选择，当前页面仍可操作。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `task-workbench`：保存并恢复浏览器范围的任务提醒开关，调整刷新后的提醒能力恢复和设置说明。

## Impact

- 前端主要涉及 `src/web/alert-runtime.ts`、`src/web/components/notification-settings.tsx`，沿用项目已有的 Zustand 与 `localStorage` 存储方式；`src/web/alerts.ts` 与 `src/web/api.ts` 的消息筛选和事件游标是必须保留的集成边界。
- 验证沿用 `tests/browser/workbench.spec.ts`、`tests/alerts.test.ts` 和现有 Playwright 浏览器能力替身；文档更新位于 `README.md`。
- 使用独立 `pidone-alerts` 记录，仅保存布尔偏好；权限、音频对象、消息、凭据和运行状态不写入该记录。
- 保存范围遵循浏览器源（协议、主机、端口），不增加服务端接口、数据库或依赖，不引入跨项目全局配置、跨标签同步或页面关闭后的后台通知。
