## ADDED Requirements

### Requirement: Gear settings use responsive category navigation
齿轮设置 SHALL 保留六个分类，切换分类时标题、关闭按钮及导航位置保持稳定，长内容可滚动。

#### Scenario: Desktop settings
- **WHEN** 用户在桌面以中文或英文打开或切换设置分类
- **THEN** 左侧导航图标等宽且不被挤压，完整标签单行显示，模型列表与分配区双栏对齐，模型配置作用范围可见

#### Scenario: Narrow settings
- **WHEN** 用户在 360px 窄屏打开设置并浏览分类
- **THEN** 分类维持单行横向滚动，键盘聚焦屏外分类时自动使其可见，模型列表与分配区上下排列，弹窗不超出视口且关闭与内容控件可达

## MODIFIED Requirements

### Requirement: Workbench language follows browser preferences or an explicit choice
The workbench SHALL offer Follow browser, 简体中文, and English in a single labeled native select in the Language category in the existing gear settings. It SHALL apply choices immediately without a save action and remember them in the current browser and origin when storage is available.

#### Scenario: Automatic language selection
- **WHEN** a user first opens the workbench, clears site data, or selects Follow browser
- **THEN** the first supported browser preference wins in order, with all Chinese variants mapped to Simplified Chinese, English variants mapped to English, and English used if neither matches

#### Scenario: Manual override
- **WHEN** a user selects a language using a pointer or keyboard on desktop or a narrow screen
- **THEN** the interface switches without refreshing and stays on the Language category, an explicit language overrides browser preferences after reload or reopening, and the two language names remain in their own languages

#### Scenario: Storage unavailable
- **WHEN** the browser prevents preference storage
- **THEN** the selection works on the current page and displays the existing storage warning without claiming it was saved
