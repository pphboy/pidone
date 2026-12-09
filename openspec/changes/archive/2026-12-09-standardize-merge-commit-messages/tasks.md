# Tasks

## 1. 正式整合

- [x] 1.1 给 `integrate` 增加必填 `message` 和格式校验，将消息传至新候选的原生 Git merge。更新现有调用夹具，在 `tests/runtime.test.ts` 验证缺失或格式错误时预览停止及工程整合均未启动，修正输入后可以继续。
- [x] 1.2 用同一规则校验实际写入 Git 的新候选消息。在 `tests/engineering.test.ts` 读取目标分支的实际消息和双父关系，覆盖多行正文、破坏性变更 footer、开启 merge shortlog 的仓库、hook 改写成无效消息以及发布后同步中断的原 SHA 续接。
- [x] 1.3 修复核验发现的消息改写。分别在启用 `commit.cleanup=strip` 和非 UTF-8 提交编码的仓库执行正式整合，读回目标分支的提交消息，确认标题、正文和 footer 保留，仓库 Git 配置文件与整合前一致。

## 2. TaskLead 与文档

- [x] 2.1 更新默认 TaskLead 的交付指令，使其根据已验证成果选择 type、scope 和简短祈使句，并填写 `integrate.message`。更新 `docs/usage.md` 的交付说明及 `docs/harness.md` 的调用方式，核对默认指令、工具参数说明和自定义 Harness 示例一致。

## 3. 验证交付

- [x] 3.1 运行 `pnpm typecheck` 和 `pnpm exec vitest run tests/runtime.test.ts tests/engineering.test.ts tests/harness.test.ts`。按验证指南在隔离项目完成一次真实模型交付，从实际合并 SHA 读取消息并核对 type 和 subject 是否描述任务成果，分别报告受控测试与真实模型证据。
