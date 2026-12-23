# Spec Delta

## ADDED Requirements

### Requirement: Model library deletion is confirmed beside its row

首页及项目内的全局模型库 SHALL 在已保存连接的铅笔旁提供垃圾桶，按 B v4 在按钮旁打开紧凑浮层。新增操作 SHALL 使用与现有设置一致的纯图标，具备简中和英文可访问名称、悬停和键盘提示、可见焦点及独立点击热区。浮层不得推移列表或撑宽页面。

#### Scenario: Inspect and cancel a deletion
- **WHEN** 用户用鼠标、触屏或键盘打开未分配连接的删除浮层
- **THEN** 能核对模型名、完整 API 地址、所有项目将移除这条连接及其本地 Key、绑定的任务和方案将无法继续用它发起调用；窄屏或边缘位置仍可阅读和操作
- **AND** ×、外部点击或 Escape 取消确认，不提交、不关闭设置；键盘取消后回焦触发按钮

#### Scenario: Resolve an assignment before trying again
- **WHEN** 连接是默认模型或被角色单独指定
- **THEN** 浮层指出实际占用项，不提供确认删除，箭头定位到相关分配；仅剩一条时引导先添加替代模型
- **AND** 添加替代或调整分配均不会自动删除，用户必须在所有占用解除后重新发起并确认

#### Scenario: Commit once and handle failure locally
- **WHEN** 用户点击 ✓ 确认删除未分配连接
- **THEN** 同一提交在途不重复发送；成功后关闭浮层，列表与分配候选更新，焦点有可用落点
- **AND** 失败在相关位置说明原因；配置冲突时要求重读核对，不静默重提、不把未确认的结果显示为成功

### Requirement: Settings success messages share a nonblocking toast

模型连接保存、删除、默认及角色分配变更的成功提示 SHALL 与 Skills 和 Agent 既有临时提示共用同一种底部居中悬浮 Toast，支持简中和英文，作为状态可被辅助技术感知，约 3.2 秒自动消失。提示 MUST NOT 抢焦点、阻挡操作、增加底栏、在标题旁插入状态或改变内容布局。

#### Scenario: Observe a successful deletion
- **WHEN** 服务端确认删除成功
- **THEN** 仅显示一次「模型已删除」或对应英文提示；提示出现和消失时，列表删除本身以外的窗口、标题、加号与分配区布局保持稳定

#### Scenario: Reuse feedback without changing existing flows
- **WHEN** 模型连接保存或分配变更成功，或用户触发 Skills、Agent 原有临时提示
- **THEN** 统一展示与消失，保留各操作的消息语义和既有返回路径，首次保存仍按原入口关闭或返回
- **AND** 取消、测试连接、写入失败或冲突不触发相应写入成功提示，原表单验证和错误反馈仍可见
