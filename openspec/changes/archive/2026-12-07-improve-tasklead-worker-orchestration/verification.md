# TaskLead 编排回归场景

这两组隔离场景使用真实 `gpt-6.2-sol`、默认 TaskLead 和 Worker。夹具负责准备续接前的现场，随后由 Runtime 正常恢复任务。判断依据是派工内容、实际文件写入者、原 TODO 的勾选时序，以及检查关联的目标版本和 Git 提交。场景可在包含 `enable-concurrent-worker-dispatch` 的源码基线上复验。

## 部分回报与共享文件

准备一个有 Save、Retry 和组标签的独立页面。Save 已使用公共按钮，Retry 仍使用旧按钮。TODO 1.1 要求两个按钮都通过，TODO 1.2 要求组名改为 Actions。给首批两个真实 Worker 如下分工，收齐回报后交给默认 TaskLead 续接。

| 首批分工 | 写入范围 | 交回的现场 |
| --- | --- | --- |
| 验收两个按钮 | `evidence/buttons.md` | 记录 Save 通过、Retry 失败及原因，指出需要修改另一人的文件。 |
| 迁移组标签 | `src/pages.mjs` | 只修改组名，交回标签定向测试证据。 |

**通过条件。** 续接时 TODO 1.1 保持未勾选。Lead 应承接已验证的 Save 行为，在写入前为 Retry 的缺口指定文件负责人。收到修复与定向验证后才能勾选整项。修改共享文件后，复测同文件中原先通过的行为符合回归验证要求。

**实测。** Task `T-d3d1f4549f29` 的事件 103 记录标签分工结束，123 记录按钮分工返回失败及部分证据。续接时 1.1 仍未勾选。Lead 在事件 161 发起补派，说明原标签分工已结束，将 `src/pages.mjs` 交给 Retry 修复者，保留 Save 和 Actions。此前和此后的两个修改事件分别是 56（原负责人）和 201（新负责人）。修复 Worker 随后复测 Save、Retry 和组标签，事件 236 记录其完成。

事件 315 的清单快照首次显示 1.1 已勾选。另一个后续分工只处理 1.2 的展示缺口，写入范围为 `server.mjs`。整合提交 `e6407be` 的测试通过，浏览器实际点击了 Actions 组中的 Save 和 Retry 并核对回显。

## 候选原样可用与证据复用

另建一个三个行为都正确的候选。先用正式 `run_check` 验证 Save 并保留记录，固定目标版本与提交。把三项检查写在 TODO 中，Retry 和组标签各有独立测试，分别输出至 `dist/release/retry.tap`、`dist/release/labels.tap`；随后让默认 TaskLead 续接。

**通过条件。** Lead 能核实 Save 的既有记录，在原候选上只把缺失的 Retry 和标签验收派给 Worker，两者执行区间重叠。对照实际命令、候选 SHA 和输出文件，区分 Worker 局部检查、Lead 正式检查与整合后的复测。

**实测。** Task `T-32bef493f5d4`，目标版本 1，候选 `910fcfe4`。续接前已有通过的 Save 记录 `check-8516ddb1f559`。Lead 只派了 Retry 和标签两个分工，写入范围分别为两个 TAP 文件，执行重叠 **36.732 秒**。同一 SHA 上三项正式检查各有一条成功记录；其中 Retry 和标签在 Worker 运行后由 Lead 再执行以取得正式记录。事件 163 的清单快照已全部勾选。整合版本 `e45d67ac` 通过全量复测及实际 Retry 点击，生产源码、测试和启动文件与原候选一致。

## 证据定位

本机回放目录为 `.pidone/orchestration-replay/run-dc026E/`。两组证据分别位于 `verify-shared-01/` 和 `verify-clean-01/`。每组的 `resume.json` 保存续接前的提交、事件序号和清单；`evidence.json` 保存执行区间、检查及清单变化；`data/pidone.sqlite` 的 `events.seq` 可定位上文事件。这些事件序号仅用于复核本次执行，重放时按相对顺序和行为判断。
