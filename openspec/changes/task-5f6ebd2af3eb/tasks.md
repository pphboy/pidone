# Tasks

## 1. 待确认提案的正文

- [ ] 1.1 在 `src/web/i18n/chat.messages.ts` 增加待确认提案正文的中英文资源，说明预览提案后确认创建任务、确认即自动安排执行；验证：`pnpm exec vitest run tests/i18n.test.ts` 通过，中英资源键一一对应。
- [ ] 1.2 在 `src/web/components/chat.tsx` 的 `proposal.review` 分支按既有 `pending` 渲染上述正文，待确认时可见、其余情况不渲染，且不读取消息存储正文；验证：`pnpm typecheck` 通过，`tests/browser/z-chat.spec.ts` 的 `fixture:scoped-proposal` 流程里「按此范围拟提案」之后能看到该正文（该夹具消息的记录文案仍是「OpenSpec 提案已就绪。」，同时覆盖升级前旧消息的表现）。
- [ ] 1.3 扩展 `tests/browser/z-chat.spec.ts` 同一用例：点「创建并执行」创建成功后该正文不再显示、卡片显示「仅供回看」；验证：`pnpm exec playwright test tests/browser/z-chat.spec.ts -g "reviews scope and the actual change artifacts"` 通过。
- [ ] 1.4 覆盖拒绝路径：该用例里发送「讨论确认流程」得到待确认提案（受控夹具走 review 提案），再发送「暂不创建」后原消息不再显示要求确认的正文，卡片变为只读；验证：`pnpm exec playwright test tests/browser/z-chat.spec.ts -g "a rejected goal confirmation stays dialogue and invalidates the old card"` 通过，并确认卡片的「仅供回看」与正文缺失同时成立。

## 2. 双语与窄屏

- [ ] 2.1 扩展 `proposal reading and return ${language} ${width}px` 用例，断言待确认正文在简体中文与英文下都出现且语义对应；验证：`pnpm exec playwright test tests/browser/z-chat.spec.ts -g "proposal reading and return"` 的四种组合全部通过。
- [ ] 2.2 同一用例在 360px 下断言正文换行后页面不横向溢出、消息与卡片排版不重叠；验证：上述 360px 组合通过，并保留既有 `document.documentElement.scrollWidth` 断言。

## 3. Harness 措辞与文档

- [ ] 3.1 校正 `src/harness/main/instructions.md` 与 `src/harness/main/skills/openspec-propose/SKILL.md` 中对提案交接按钮的指代，使其与实际按钮「创建并执行」一致，不保留指向「创建任务」按钮的说法；验证：`grep -rn "创建任务\|创建并执行" src/harness` 逐条核对只描述真实入口，`pnpm build` 成功将 Harness 资源复制到 `dist/harness/`。
- [ ] 3.2 在 `docs/usage.md` 的提案评审段落补充：提案发布后聊天里会显示待确认正文，确认后该正文不再显示；验证：核对文档描述与第 1、2 组完成后的实际浏览器行为一致，路径与既有链接有效。

## 4. 集成验证

- [ ] 4.1 在整合版本运行 `pnpm typecheck`、`pnpm build`、`pnpm exec vitest run tests/i18n.test.ts`；验证：三条命令均以退出码 0 结束。
- [ ] 4.2 运行受影响的浏览器回归：`pnpm exec playwright test tests/browser/z-chat.spec.ts tests/browser/workbench.spec.ts tests/browser/model-settings.spec.ts`，确认新增正文没有改变卡片操作、焦点恢复与创建流程；验证：所有与本次改动相关的用例通过，失败项需给出与改动的因果关系。
- [ ] 4.3 在构建后的工作台实际走一遍 `fixture:scoped-proposal` → 「按此范围拟提案」→ 读正文 → 「创建并执行」；验证：所见的待确认正文、创建过程中「正在准备任务…」和创建后的「仅供回看」与规格一致，并记录实际观察结果。
