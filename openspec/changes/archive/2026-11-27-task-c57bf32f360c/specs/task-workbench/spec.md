## ADDED Requirements

### Requirement: Workbench displays the PiDone brand artwork

工作台顶栏 SHALL 在原品牌图标位置以 25×25 CSS px 显示完整 PiDone Logo，保留白色底片、其内部留白及蓝星和绿勾的原始相对位置。白底外的棋盘格 MUST NOT 显示，轻微阴影仅出现在底片外沿。浏览器标签页 SHALL 使用同源的本地小图。两处小图去重合计 MUST NOT 超过 4 KiB，工作台构建及首屏 MUST NOT 包含或请求 README 所用原尺寸图。

#### Scenario: Open the workbench on desktop and mobile
- **WHEN** 用户在桌面或 360 CSS px 宽度打开工作台
- **THEN** 原位展示 Logo 并保留 PiDone 字标、项目名称和设置入口的布局
- **AND** 浏览器可以加载同源的标签页图标，首屏不请求原尺寸图或外部品牌资源
