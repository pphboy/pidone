# 独立参考的真实拓扑输入（尚无同拓扑视觉参考）

`selected-topology.json` 从冻结的 `tests/fixtures/evolution-tree/history-820a580.json` 和 `tests/fixtures/evolution-tree/create-active.mjs` 生成，不引用产品布局。重现：

```sh
TMPDIR="$PWD/.tmp-evidence/tmp" node scripts/evolution-tree-reference-topology.mjs openspec/changes/task-5e75fefe2b47/evidence
```

先创建 TMPDIR。脚本确认每个选定任务更新可追溯到其基点、已汇更新可追溯到汇入点，并检查两条历史跨轨边及执行任务的共同基点。`nodes`、`edges` 只记录选定区段实际存在的 Git 父子边；`boundaryParents` 明示区段外父节点，不能补画成虚构连接。历史选定三任务及其主线区段共 16 节点、20 条内部边；其中 `293e425` 的两个父节点和 `ffee97e` 的任务侧父节点 `c2f0310` 位于选区外，若视觉参考需要画这些连接，应先扩充选区，不能假定边不存在。执行夹具完整选区 12 节点、12 条边，没有选区外父节点。

历史：`T-b98123f177bd` 的分出 `293e425`、跨轨 `ffee97e → 6358b16` 和 `75c0fc6 → a3cbbe3`、汇回 `39d052b` 均保留；最新两任务共同分出 `39d052b`，先汇 `e2c02fd`，后汇 `820a580`。执行：`T-active-drag` 和 `T-active-browser` 共用真实基点；`T-active-done` 已汇，`T-active-unlinked` 没有基点与更新，不应绘制连线。完整 ID、标题、状态与逐边关系见 JSON。受控夹具无真实公开日志，不应在参考图中伪造。

**限制：这只是验证后的数据和关系清单，不是渲染图，不能替代原型参考或同拓扑视觉验收。** 已发布 revision 2 原型保持不变，原有四组比较图和 `README.md` 未覆盖。仍需独立实现参考渲染、验证图中每条选定边、在同普通窗口采集四组并排与坐标缩放，不能将原有示意原型列冒充同拓扑参考。
