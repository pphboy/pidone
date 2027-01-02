# Spec Delta

## MODIFIED Requirements

### Requirement: Project dashboard provides a global settings entry
项目控制面板右上角 SHALL 常驻仅显示齿轮图标的全局设置按钮，提供本地化悬停提示、可访问名称和键盘操作。弹窗 SHALL 以「全局设置」为标题，提供模型、Skills、MCP、外观、通知、语言、服务日志和关于，不展示范围切换或任何项目级设置。全局设置的读写、下载与 MCP 测试 MUST NOT 要求登记、打开或启动项目，也不得因操作而启动项目 Runtime。

#### Scenario: Reach settings without opening any project
- **WHEN** 用户在空项目列表或已有项目的控制面板点击齿轮，或通过键盘激活它
- **THEN** 在当前页面打开全局设置的模型分类，按钮没有常显文字，桌面和窄屏均可使用
- **AND** 关闭后可继续使用项目管理，手动打开的弹窗将焦点还给触发入口或仍可用的齿轮

#### Scenario: Manage global settings before adding any project
- **WHEN** 项目列表为空，用户从全局设置管理 Skills、配置浏览器偏好或读取和下载可用的服务日志
- **THEN** 各操作按原业务校验工作，不创建默认项目、项目数据或 Runtime，不要求模型已经配置
- **AND** 浏览器提醒偏好可以设置和检查，但首页不接收或路由任何项目的任务提醒事件

#### Scenario: Test a global MCP server with no project
- **WHEN** 尚未登记项目或配置模型的用户在首页添加服务器，检查将运行的目标后确认测试
- **THEN** 可以独立完成保存、测试和查看工具；不创建或启动项目、不借用其他项目的工作目录、不分配角色
- **AND** 随后在项目内可读取同一份全局记录，该项目的角色权限仍需独立配置

#### Scenario: Choose an appearance before configuring a project
- **WHEN** 用户在尚无项目和模型的首页按原流程退出首次引导，从右上齿轮打开「全局设置 → 外观」并选定主题
- **THEN** 设置与首页同步改变明暗，无需配置模型或启动项目，关闭设置后继续停留在项目列表
- **AND** 本浏览器同源后续打开的项目使用相同的已保存模式，项目内更改后重新打开首页也读取该选择
