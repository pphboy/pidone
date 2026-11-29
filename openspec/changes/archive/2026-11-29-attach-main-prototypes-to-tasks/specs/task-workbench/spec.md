# Spec Delta

## ADDED Requirements

### Requirement: Task attachments are the primary entry for adopted prototypes

工作台 SHALL 在有原型引用的目标卡中展示选定方案、版本及可试用入口。确认后以 Task 详情的附件区作为主入口，列出标题、目录路径、更新时间、预览及导出。讨论 Card SHALL 提供同一目录的轻量预览和前往已关联 Task 的入口。没有原型时，工作台 MUST NOT 增加原型占位区、必填项或跳过操作。

#### Scenario: Confirm a different alternative from the default

- **WHEN** 用户比较 A/B 后指定 B，Main 提出含 B 的目标
- **THEN** 用户能在目标确认卡打开 B 并一次确认执行；随后从 Task 详情或原 Card 的 B 入口可操作同一份文件，从 Card 可打开该 Task
- **AND** 只讨论或拒绝目标时仍可使用原 Card，且没有指向虚构 Task 的入口

#### Scenario: Ordinary task has no prototype controls

- **WHEN** 用户打开未引用原型的目标确认卡或 Task 详情
- **THEN** 正常目标和已有普通附件照常显示，页面没有空原型区、附加问题或执行前置动作
- **AND** 同一会话已展开时，视口外的历史原型卡只显示名称；进入可视区或主动预览才请求其资源

### Requirement: Preview, inspect and export a prototype directory

工作台 SHALL 从原型目录唯一入口 index.html 渲染效果，可切换查看实际文本文件的只读源码并手动刷新。导出 SHALL 按请求生成包含完整相对目录结构的 ZIP，传输后不常驻存储。目录或入口丢失时 SHALL 明示该附件不可用，并使预览与导出不可执行。

#### Scenario: Refresh and inspect the disk files

- **WHEN** 草稿的 style.css 已修改，用户刷新预览并切换至只读源码
- **THEN** 新样式生效，用户可查看对应 CSS 原文；选择 app.js 时只读显示代码。切回渲染后，脚本和相对路径图片仍工作

#### Scenario: Use the downloaded directory independently

- **WHEN** 用户导出带样式、交互与本地图片的原型，解压后在浏览器打开其中的 index.html
- **THEN** 无需 PiDone 服务即可试用核心交互并看到完整样式与图片；服务器没有为此次导出留下 ZIP 或预览源码副本

#### Scenario: A moved directory cannot be previewed or exported

- **WHEN** 原型目录或 index.html 已经移走，用户从 Task 或关联 Card 打开或刷新
- **THEN** 工作台显示引用路径及不可用提示，预览与导出均不可用；恢复到原路径后手动刷新可再次打开

## MODIFIED Requirements

### Requirement: Interactive preview content is isolated from the workbench

Chat 内嵌、独立窗口与 Task 附件预览 SHALL 对 Agent 生成的内容使用相同的权限边界。原型内的演示操作仅影响试用视图；生成内容 MUST NOT 取得工作台文档、浏览器存储、模型凭据或本地执行接口的权限。目录预览、源码和导出 MUST 限于该入口获准读取的原型目录。普通 Markdown 和用户上传的 HTML/SVG 附件保持既有显示或下载语义。

#### Scenario: Inspect generated content without granting workbench privileges
- **WHEN** 用户在任一入口操作带脚本的交互原型
- **THEN** 原型可以运行自身的演示交互，但不能读取宿主会话、替用户提交答案或触发工程操作
- **AND** 普通用户附件仍按既有策略处理，附件扩展名本身不能开启可执行预览

#### Scenario: Open an unavailable preview
- **WHEN** 独立窗口的地址指向不存在或不属于指定会话的预览
- **THEN** 窗口如实提示预览不可用，不展示其他会话的内容
