# 隐藏看板卡片上的 Task ID

## Why

截图中，Task ID 单独占据卡片标签与状态之间的一行，长 ID 在窄列还会换行。用户希望扫读标题后直接看到任务状态，仍能在需要时复制或核对完整 ID。

## What Changes

- 移除任务看板四列所有新旧卡片的 ID 行及其占位，不以缩写、尾码或其他字段替代。有标签时状态接在标签下，无标签时直接接在标题下。
- 保留右上角纯图标复制入口和原有反馈，仍可按 ID 搜索、在详情查看和复制完整值。搜索命中也不恢复卡片 ID 行。
- 保持标题、标签、耗时、执行日志、成员、进度和待审核摘要的原有展示及交互。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `task-workbench`: 更新看板紧凑卡片的排布要求及窄列场景，取消卡面展示任务标识值的要求，保留完整 ID 的查找和复制能力。

## Impact

涉及 `src/web/main.tsx` 的 `TaskCard`、`src/web/workspace.css`、看板相关浏览器用例和 `docs/usage.md`、`docs/usage.en.md`。不改变 ID 生成规则、已存记录、历史链接、任务演进或详情界面，无后端或依赖变更。
