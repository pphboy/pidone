# Spec Delta

## MODIFIED Requirements

### Requirement: The project control panel uses the selected unified B layout

未选项目时 SHALL 在 `/` 以紧凑分列表格展示全局项目控制面板；在项目工作台 SHALL 以左上角目录和项目名打开相同管理内容的原有居中 Dialog，弹窗不套用首页改版。两处列表展示实际登记项目、仓库路径、Runtime 状态、可用的执行中 Task 计数及必要准备／错误反馈，弹窗标明当前 Tab；支持按名称或路径搜索、添加、打开、在新 Tab 打开和项目级启停／移除。关闭窗口保留底下工作台，不增加常驻项目侧栏或改动原任务导航。

#### Scenario: Control projects before entering a workbench
- **WHEN** 用户访问新服务根地址
- **THEN** 项目首页显示真实登记集合；无项目时提示用「+」添加本地 Git 仓库，不渲染无归属的看板、会话或项目设置，不启动项目 Runtime
- **AND** 静态品牌、右上角全局设置和首次引导保持原有行为；列表读取中或失败时保留对应反馈和已有重试入口，不误报为空集合

#### Scenario: Scan the home card on desktop
- **WHEN** 在普通桌面视口以默认缩放和字号打开简中或英文首页，列表已加载
- **THEN** 顶栏标明「首页 / Home」。中间卡片头部以单行 48 CSS px 展示「项目 / Projects」、项目总数、运行项目统计、执行中任务统计、名称或路径搜索和纯加号入口；不重复显示控制面板大标题或介绍段落
- **AND** 卡片头部不含页面顶栏和列名区。下方依次对齐名称、仓库路径、状态、执行中的任务、操作五列，项目名与路径分列，路径和该项目的必要提示可换行；卡片下简述切换项目、刷新或关闭标签页不影响后台运行

#### Scenario: Distinguish running projects from active tasks and filter by path
- **WHEN** 同名项目位于不同仓库，运行中项目的执行中任务数为零或正数，另一项目无可用计数，用户按名称或路径搜索
- **THEN** 可按完整路径识别项目。状态用「运行中 / Running」等文字独立呈现；任务列分别显示 `0`、实际正数或不可用的 `—`，不以项目是否运行推断任务数量
- **AND** 搜索只过滤行，卡片头部按全部登记项目统计。无匹配时提示未找到匹配项目，可清空搜索恢复列表，不显示首次添加提示

#### Scenario: Operate the home list with a pointer, keyboard or touch
- **WHEN** 用户在首页使用鼠标、键盘或触屏查找并操作项目
- **THEN** 每行按顺序常驻在当前标签页打开、在新标签页打开、启动或停止项目、更多操作四个纯图标；添加和行操作不并排显示按钮文字，不依赖悬停才可使用
- **AND** 图标操作有简中和英文可访问名称、悬停及键盘聚焦时可见的提示、清晰焦点和互不遮挡的点击区域；「更多操作」可选择「从列表移除」，确认时明确保留仓库、工作区和历史数据
- **AND** 360px 宽时卡片头部分为标题与统计、搜索与添加两行，搜索与添加保留 36 CSS px 触控高度；行内重排名称、状态、完整路径、带含义的任务数和四项操作，不横向溢出、裁切提示或遮挡控件

#### Scenario: Manage another project from the existing project entry
- **WHEN** 用户在 A 的 Chat、看板或其他项目视图激活顶栏目录和项目名
- **THEN** 居中控制面板沿用原布局和标题，展示所有登记项目，标明 A 是本 Tab 的项目，可按完整路径区别同名项目
- **AND** 只浏览、搜索或关闭窗口不改变 A 的当前会话、草稿、原视图及后台执行；关闭恢复入口焦点

#### Scenario: Open, start, stop, and remove from the project list
- **WHEN** 用户在列表选择打开 B、在新 Tab 打开 B、单独启停 B 或从行内次级菜单移除 B
- **THEN** 打开当前 Tab 或新 Tab 的动作明确不同；仅启停和移除不隐式切换当前项目
- **AND** 活动执行停止和移除均有目标路径与实际影响确认，操作中保留真实状态，失败提供具体原因，不伪造成功或清空其他项目的状态
- **AND** 运行中的项目需先按原规则停止，停止不等于同意移除；取消确认不执行对应操作

#### Scenario: Observe lifecycle changes from another tab
- **WHEN** 控制面板或项目首页可见，另一个 Tab 启停、添加或移除项目
- **THEN** 列表及状态随实际登记与运行结果更新，不把历史 Task 记录或未启动 Runtime 冒充活动执行，也不为读取列表而初始化所有项目

#### Scenario: Use the compact panel on narrow screens and with a keyboard
- **WHEN** 用户在桌面或 360px 宽的视口打开项目窗口，使用键盘查找项目、操作及退出
- **THEN** 列表、长路径、目录选择与操作可阅读和访问，控件具备本地化名称、焦点与状态文字；窗口及页面不产生整页横向溢出
- **AND** 沿用工作台的统一主题、按钮、Dialog 顶栏、焦点恢复与双语文案，不出现原型方案切换或演示状态
