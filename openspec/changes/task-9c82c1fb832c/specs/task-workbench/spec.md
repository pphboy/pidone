## MODIFIED Requirements

### Requirement: Project files expose bounded read-only text

项目文件 SHALL 按需浏览服务端绑定的项目仓库，不随会话或 Task 切换。服务端 SHALL 使用 Node 内建 `fs` 按需、有界列目录和读取普通文件，无原生读取组件。接口 SHALL 沿用本机 Host/Origin 校验与项目忽略规则，拒绝绝对路径、越界、链接逃逸和非普通文件，排除 Git 元数据、PiDone 数据目录、凭据存储及 Task worktree，不新增项目外入口。常规路径校验不保证其他本机进程在校验与打开之间替换目录时的隔离。预览 SHALL 使用只读 CodeMirror 6 显示有界 UTF-8 原文，支持选择、复制、键盘阅读，不解释或执行内容，不写回、不发送、不附加。加载、空、无权限、消失、超限和不支持格式 SHALL 就地反馈，不得错配前一次响应。

#### Scenario: Browse on desktop and narrow screens
- **WHEN** 首入文件视图，选目录和文件，或在窄屏从阅读返回
- **THEN** 不自动打开文件；宽屏目录和预览并排，窄屏通过有本地化可访问名称及悬停与键盘焦点提示的返回图标回到目录，并将焦点还给所选文件；不改变聊天收件人或草稿

#### Scenario: Deny file paths outside the safe project scope
- **WHEN** 请求越界、受保护数据、被忽略路径或非普通文件
- **THEN** 接口不返回内容，也不改变会话引用或附件权限
