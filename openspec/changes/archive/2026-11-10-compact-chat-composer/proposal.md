# Proposal

## Why

现有 Chat 空输入区展开时约 144px，文字输入、工具栏和常驻说明分散，占用了对话阅读空间。用户已在可交互原型中选定 C「常驻 Thinking 分段档位」，并要求多行展开/收起按钮，需要将该方向落到真实 Chat 组件中。

## What Changes

- 采用 C 原型的紧凑两行输入结构：文字输入在上，附件入口、Main Thinking 分段档位及输入区展开、发送/停止操作在下；空态输入区以约 76px 为视觉目标。
- 将 Main 的原生下拉框改为常驻、单击选择的分段档位，显示当前模型支持的选项及服务端确认的选中值，继续使用所有 Main 共用的配置。
- 在发送按钮旁提供独立的多行展开/收起按钮；紧凑模式随输入增长至两行，展开后提供更大的编辑区域，收起保留完整文字和附件。
- 收拢 Chat 头部和输入区间距，移除正常状态下单独占行的说明；共享范围、快捷键及生效边界通过就近的按需说明提供，错误和能力限制继续如实展示。
- 保持现有 14px 正文/输入基线、附件流程、回车规则、会话草稿与停止生成/暂停任务语义；适配 360px 窄屏及现有桌面尺寸。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `task-workbench`: 增加紧凑输入区、常驻 Thinking 分段选择和可保留草稿的显式多行展开行为。

## Impact

- 实现主要涉及 `src/web/components/chat.tsx` 与 `src/web/styles.css`，复用现有 UI 基础控件、Main 设置查询/写入和按会话草稿。
- 调整 `tests/browser/z-chat.spec.ts` 的 Thinking 控件调用方式，补充尺寸、展开/收起、键盘及既有交互回归；同步 README 的操作说明。
- 以已实现但尚未归档的 `improve-chat-interactions` 为功能基线，本 change 的增量规格使用独立要求名称，不重复声明其消息、附件或 Runtime 规则。
- 设计来源保存在 `prototype/chat-thinking-compact` 分支，最终 C 版本提交 `8c2a1f4`。本次仅改变前端呈现与临时编辑视图，不新增服务端 API、数据库字段、模型能力或配置项。
