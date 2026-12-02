## Why

当前 Chat 顶栏弱化了会话名，常驻操作文字在并排窄栏占去标题空间。采用已确认的 A v3，让用户先识别会话，再确认收件人与回复状态，并提高列表扫描效率。

## What Changes

- Main / Task 共享两行身份区：会话名在先，收件人、Task 短 ID 和适用回复状态在后。
- 顶栏与会话列表相关操作仅显示图标，保留中英文可访问名称、提示与键盘操作；Split 进入和退出可区分。
- 会话列表名称与更新时间同行，长标题单行省略但仍可查全名。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `task-workbench`：Chat 顶栏、会话列表及 Split 操作的呈现。

## Impact

仅 Chat 前端、相关规格、使用说明及浏览器回归；不改阅读列、应用导航、服务端、Split 状态规则或会话业务。
