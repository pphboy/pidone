# Main 会话输入与回复归属

## ADDED Requirements

### Requirement: Main reads ready user follow-ups together

在同一 Main 会话中，系统 SHALL 独立接受并保存每条普通用户消息。Main 处理当前调用期间，每到可取入用户补充的边界，SHALL 将届时已就绪的全部补充按接受顺序各投递一次，作为同一次后续模型请求的独立输入。消息的图片、文件和 Skill 引用 MUST 保留原消息归属。运行操作沿用当前调用的模型和资源设置，以及用户的停止语义。

#### Scenario: Two additions arrive during work on A

- **WHEN** Main 正为 A 使用工具，用户连续发送 B 和 C，两条都在工具结束后的输入边界前就绪
- **THEN** 紧接的模型请求携带 A 的对话上下文，并依次包含 B、C 各一次，Main 可基于三条要求给出一份综合答复
- **AND** 若 B 含图片、C 含文件引用，两份材料分别随 B 和 C 进入该请求

#### Scenario: An addition misses the current boundary

- **WHEN** Main 已取入 B 并开始生成，之后才收到 C
- **THEN** 本次生成使用截至 B 的输入，C 在下一次可取入时进入后续请求，已经产生的输出和进行中的工具调用继续其既有生命周期

#### Scenario: Identical text represents two accepted inputs

- **WHEN** 同一会话在一次取输入前接受两条正文相同的补充
- **THEN** 模型请求含两个按接受顺序排列的输入，两条历史消息各自保留其身份和附件

#### Scenario: The active request finishes during input preparation

- **WHEN** B 已接受，准备其输入期间 A 自然结束，会话已经空闲
- **THEN** B 就绪后启动一次新的生成并关联 B，无需用户另发消息

#### Scenario: A user stops and then sends a new message

- **WHEN** 停止 A 时普通补充 B、C 已接受且尚未取入，随后用户在同一次服务运行期间向该 Main 会话发送 D
- **THEN** 停止后 B、C 保留在历史中并暂缓投递，直至主动发送普通输入 D；同一次请求按 B、C、D 的接受顺序各取入一次，回复关联 D

#### Scenario: Structured decisions and runtime notifications retain their delivery rules

- **WHEN** 在 Main 普通聊天补充之外，系统收到结构化问题的回答、目标确认或后台任务通知
- **THEN** 回答按原问题投递，确认沿用目标校验与授权流程，后台通知按原调度投递；这些输入均不会被当作普通聊天补充再次发送

### Requirement: Each Main chat reply identifies the input it used

系统 SHALL 为响应普通 Main Chat 输入的每段公开助手文本提供稳定的消息身份，并关联到生成该段时实际取入的最后一条同会话普通用户消息。实时文本、完成后的消息与重新读取的历史 SHALL 表达相同归属。系统 MUST 区分已接受与已取入的消息。

#### Scenario: The preceding reply finishes after two newer messages were accepted

- **WHEN** 仅取入 A 的模型请求在 B、C 已保存后才输出首段文字或结束，下一次请求才取入 B 和 C
- **THEN** 前一段回复从首次输出到保存都关联 A，后一段回复关联 C，两段各有自己的身份
- **AND** 同一执行中后续工具调用产生的公开助手文本，在未取入新普通输入且仍处理同一用户请求时沿用该归属
