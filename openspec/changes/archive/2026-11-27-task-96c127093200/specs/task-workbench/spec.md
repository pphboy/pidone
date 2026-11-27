## MODIFIED Requirements

### Requirement: Gear settings use responsive category navigation
齿轮设置 SHALL 保留原有分类并增加日志分类，切换分类时标题、关闭按钮及导航位置保持稳定，长内容可滚动。

#### Scenario: Desktop settings
- **WHEN** 用户在桌面以中文或英文打开或切换设置分类
- **THEN** 左侧导航图标等宽且不被挤压，完整标签单行显示，模型列表与分配区双栏对齐，模型配置作用范围可见

#### Scenario: Narrow settings
- **WHEN** 用户在 360px 窄屏打开设置并浏览分类
- **THEN** 分类维持单行横向滚动，键盘聚焦屏外分类时自动使其可见，模型列表与分配区上下排列，弹窗不超出视口且关闭与内容控件可达

## ADDED Requirements

### Requirement: Settings display a bounded service log tail
日志分类 SHALL 仅在进入或手动刷新时读取有上限的尾部，必要时跨轮转文件，用单个可滚动、可选择的纯文本区域按原顺序保留换行与缩进。界面 SHALL 用中英文固定文案区分尾部查看与完整导出。

#### Scenario: Inspect recent output
- **WHEN** 用户打开日志或手动刷新
- **THEN** 视图定位底部，用户可向上翻阅已加载内容；离开该分类后不发起查询，不轮询或订阅

### Requirement: Service log export streams the saved project snapshot
导出 SHALL 将导出开始时仍保留的全部已保存日志按从旧到新流式传输为单个 `.log` 文件，不在服务端或浏览器 JS 内存载入全文。读取、导出失败和空日志不得显示为成功。接口 SHALL 沿用 Host/Origin 校验，只访问当前项目数据目录内应用拥有的固定日志文件，不接受客户端路径。

#### Scenario: Export a log larger than the tail
- **WHEN** 用户导出有更早内容的日志且导出期间产生新写入或轮转
- **THEN** 成功下载包含快照内尾部之前的旧记录，不漏段、不重复，不包含快照开始前已淘汰的历史或边界后的内容

### Requirement: Service output collection is bounded and preserves diagnostics
服务 SHALL 保留原终端输出，异步收集 PiDone 进程 stdout/stderr，不另行采集聊天、Task 执行记录、子进程原始输出或浏览器异常。收集不得因慢盘或失败阻塞核心业务或无界积压，不得暗示捕获无遗漏。应用 SHALL 保留既有凭据保护。

#### Scenario: The log sink becomes slow or unavailable
- **WHEN** 日志磁盘写入变慢或失败
- **THEN** 服务继续处理正常业务并保留既有终端输出，查看与导出不承诺包含未保存的输出

### Requirement: Service logs rotate within a fixed retention window
服务日志 SHALL 每份至多 10 MiB，达到上限自动轮转，最多保留当前及 4 份历史，超限只淘汰最旧份，不新增配置。使用指南 SHALL 说明保留上限、尾部与全文导出范围。

#### Scenario: Rotate and restart
- **WHEN** 输出超过单份上限、产生多轮轮转并正常重启
- **THEN** 按从旧到新的顺序继续保留及追加，不超过文件大小和数量上限，不补录启用前的终端历史，也不为尾部视图裁剪磁盘文件

#### Scenario: Read a tail across rotated files
- **WHEN** 当前文件不足以覆盖尾部读取范围且仍有历史文件
- **THEN** 尾部跨文件连续显示，且读取总量仍有上限
