## MODIFIED Requirements

### Requirement: Gear settings use responsive category navigation
齿轮设置 SHALL 保留模型、Skills、Agent、通知、回收站、日志和语言七个分类及现有入口；切换分类时标题、关闭按钮及导航位置保持稳定，长内容可滚动。导航与正文 SHALL 共用弹窗白底，以留白分隔，不用整块灰底或贯穿竖线；只有当前分类常驻浅灰蓝高亮，悬停和键盘焦点可辨。

#### Scenario: Desktop settings
- **WHEN** 用户在桌面以中文或英文打开或切换设置分类
- **THEN** 左侧导航图标等宽且不被挤压，完整标签单行显示，模型列表与分配区双栏对齐，模型配置作用范围可见

#### Scenario: Narrow settings
- **WHEN** 用户在 360px 窄屏打开设置并浏览分类
- **THEN** 分类维持单行横向滚动，键盘聚焦屏外分类时自动使其可见，模型列表与分配区上下排列，弹窗不超出视口且关闭与内容控件可达

#### Scenario: Switch categories while editing
- **WHEN** 用户带着未保存的表单或聊天草稿切换分类，或在语言页更改语言
- **THEN** 未保存内容不丢失；关闭设置后焦点返回原入口

### Requirement: Workbench language follows browser preferences or an explicit choice
The workbench SHALL offer Follow browser, 简体中文, and English in a single labeled native select in the existing gear settings. The navigation and heading SHALL show only 语言 in Chinese or Language in English; Follow browser SHALL also use only the active language. It SHALL apply choices immediately without a save action and remember them in the current browser and origin when storage is available.

#### Scenario: Automatic language selection
- **WHEN** a user first opens the workbench, clears site data, or selects Follow browser
- **THEN** the first supported browser preference wins in order, with all Chinese variants mapped to Simplified Chinese, English variants mapped to English, and English used if neither matches

#### Scenario: Manual override
- **WHEN** a user selects a language using a pointer or keyboard on desktop or a narrow screen
- **THEN** the interface switches without refreshing and stays on the Language category, an explicit language overrides browser preferences after reload or reopening, and the two language names remain in their own languages

#### Scenario: Storage unavailable
- **WHEN** the browser prevents preference storage
- **THEN** the selection works on the current page and displays the existing storage warning without claiming it was saved

## ADDED Requirements

### Requirement: Settings use flat lists and shared controls
设置正文 SHALL 使用白底平面列表、细分隔线及对齐的工作台控件，不使用浅色卡片包裹普通配置分组；保留现有提示、错误及必要日志容器层级，样式不影响其他工作台界面。

#### Scenario: Inspect model and notification settings
- **WHEN** 用户查看模型列表、分配下拉、模型编辑表单、通知开关及能力状态
- **THEN** 列表和分组易于扫描，字段边缘对齐，按钮、输入、选中及焦点反馈与工作台语言一致，原有操作与状态文字完整保留
