# Spec Delta

## MODIFIED Requirements

### Requirement: Interactive preview content is isolated from the workbench

Chat 内嵌、独立窗口与 Task 附件预览 SHALL 对 Agent 生成的内容使用相同的权限边界。原型内的演示操作仅影响试用视图；生成内容 MUST NOT 取得工作台文档、浏览器存储、模型凭据或本地执行接口的权限。目录预览、源码和导出 MUST 限于该入口获准读取的原型目录。普通 Markdown 和用户上传的 HTML/SVG 附件保持既有显示或下载语义。

工作台 SHALL 在本机直连及受保护的 HTTPS 入口支持沙箱 iframe 加载同一原型的目录子资源。对 `Origin: null` 的来源例外 MUST 限于通过现有 Host、原型引用归属和文件校验的 `GET`、`HEAD` 请求，且目标为该目录的 `style.css`、`app.js` 或获准的 `assets/` 文件。原型文档、源码、导出及其他工作台接口 MUST 继续接受既有访问校验。

#### Scenario: Inspect generated content without granting workbench privileges
- **WHEN** 用户在任一入口操作带脚本的交互原型
- **THEN** 原型可以运行自身的演示交互，但不能读取宿主会话、替用户提交答案或触发工程操作
- **AND** 普通用户附件仍按既有策略处理，附件扩展名本身不能开启可执行预览

#### Scenario: Open an unavailable preview
- **WHEN** 独立窗口的地址指向不存在或不属于指定会话的预览
- **THEN** 窗口如实提示预览不可用，不展示其他会话的内容

#### Scenario: Load a directory prototype inside an opaque sandbox
- **WHEN** 用户从合规 Host 打开有效的目录原型，沙箱 iframe 请求同一目录的合法样式、脚本和素材并携带 `Origin: null`
- **THEN** 浏览器可获得对应子资源，按原型样式渲染并运行目录内脚本
- **AND** 原型仍受现有沙箱和资源范围约束

#### Scenario: Scope resource admission to authorized preview reads
- **WHEN** 请求携带 `Origin: null` 且目标为原型文档、目录信息、只读源码、ZIP 或其他工作台接口，或请求使用未允许的 Host、方法、引用或文件路径
- **THEN** 工作台按现有 Host、来源、归属和文件规则拒绝该请求

### Requirement: Preview, inspect and export a prototype directory

工作台 SHALL 从原型目录唯一入口 index.html 渲染效果，可切换查看实际文本文件的只读源码并手动刷新。导出 SHALL 按请求生成包含完整相对目录结构的 ZIP，传输后不常驻存储。目录或入口丢失时 SHALL 明示该附件不可用，并使预览与导出不可执行。

Chat、独立窗口和 Task 附件中的目录原型 SHALL 在首屏完成初始化并显示原型内容后进入就绪。初始化期间 SHALL 显示加载提示。入口或必要本地资源加载失败、初始化报错或到时限仍未就绪时，预览 SHALL 明示失败并提供手动刷新。目录仍可读时 SHALL 提供只读源码和 ZIP。

#### Scenario: Refresh and inspect the disk files

- **WHEN** 草稿的 style.css 已修改，用户刷新预览并切换至只读源码
- **THEN** 新样式生效，用户可查看对应 CSS 原文；选择 app.js 时只读显示代码。切回渲染后，脚本和相对路径图片仍工作

#### Scenario: Use the downloaded directory independently

- **WHEN** 用户导出带样式、交互与本地图片的原型，解压后在浏览器打开其中的 index.html
- **THEN** 无需 PiDone 服务即可试用核心交互并看到完整样式与图片；服务器没有为此次导出留下 ZIP 或预览源码副本

#### Scenario: A moved directory cannot be previewed or exported

- **WHEN** 原型目录或 index.html 已经移走，用户从 Task 或关联 Card 打开或刷新
- **THEN** 工作台显示引用路径及不可用提示，预览与导出均不可用；恢复到原路径后手动刷新可再次打开

#### Scenario: Finish initialization in the active preview

- **WHEN** 用户在 Chat、独立窗口或 Task 附件打开含本地样式与图片的目录原型
- **THEN** 页面先显示加载提示，在当前方案有首屏内容后显示可试用的结果，有脚本的方案可执行演示交互
- **AND** 用户切换方案或刷新时，完成状态取自当前打开的预览

#### Scenario: Report and recover from a directory render failure

- **WHEN** 入口已返回 HTML，但样式或脚本请求失败、启动脚本抛错或首屏迟迟无内容
- **THEN** 用户看到渲染失败提示和手动刷新入口，文件仍可读取时可查看只读源码和导出 ZIP
- **AND** 恢复正常资源后，用户刷新即可重新渲染当前方案并试用其交互
