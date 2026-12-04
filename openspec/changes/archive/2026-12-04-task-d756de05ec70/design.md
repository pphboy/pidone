## Decisions

导航和页内标题已经共用 `settings.messages.ts` 的 `diagnostics` 键，直接修改译文，不另设标题键。弹窗无障碍描述同步使用同一分类名称，页内用途说明保留。设置标识、分类顺序、图标、布局与交互代码均不改动。

## Verification

在现有 Playwright 覆盖中核对双语导航、同名标题、键盘访问、默认任务执行记录和服务日志切换；复用日志与 ZIP 下载测试，无需新夹具。
