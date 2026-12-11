# PiDone

![PiDone Logo](docs/assets/pidone-logo.jpg)

本机运行的 AI 任务开发工作台。通过 Main 对话理解和确认工程目标，由 TaskLead 组织 Workers 在独立工作区实现、验证、整合并交付可运行的成果。

## 启动

前置要求：

- Node.js 24，见 [.node-version](.node-version)。
- 从源码构建时使用 pnpm 10，版本由 [package.json](package.json) 锁定。
- Windows x64 或 Linux x64，用户自行安装 Git 2.43.0 或更新版本（Windows 使用 Git for Windows），并确保 Server 启动环境的 PATH 可找到 Git。PiDone 不再随包分发 Git；启动时检查 `git --version`，不满足要求会提示安装或升级并退出。
- PiDone 随包提供锁定版本的 OpenSpec CLI，供服务端和 Agent 使用。
- 目标项目为 Git 仓库根目录，已有初始提交和本地 `openspec/config.yaml` 配置。

使用发行包时，解压与本机平台对应的 PiDone 发行包，在解压后的 `pidone/` 中运行：

```sh
node dist/server/cli.js serve
```

从源码构建时，在 PiDone 仓库目录运行以下命令：

```sh
pnpm install
pnpm build
pnpm start
```

浏览器访问 `http://127.0.0.1:4310`。服务监听 `127.0.0.1`，仅接受已配置的本机 Host 与浏览器来源。

| 参数 | 用途 | 省略时的默认值 |
| --- | --- | --- |
| `--port <port>` | 本机端口 | `4310` |

启动不绑定项目。浏览器首页添加本机 Git 仓库根目录或打开已登记项目，可在不同 Tab 独立开发；每个项目数据由 PiDone 自动保存在 `~/.pidone/projects/<ProjectID>/`。开发启动与验证方法见 [开发指引](AGENTS.md)，Git 外部工具前提见 [系统 Git](docs/usage.md#系统-git)。

## 首次使用

1. 从项目控制面板添加或打开 Git 仓库。打开“设置 → 模型”，添加 Anthropic 或 OpenAI 兼容连接，填写接口类型、API 地址、API Key 和模型 ID。第一条连接同时成为默认模型，Main、TaskLead、Worker 默认继承，也可分别指定。已有明确配置且受支持的 Pi 模型，在尚未启用全局模型设置时继续可用。
2. 在 Main 对话提出工程需求。先审阅范围并点「按此范围拟提案」，再查看 OpenSpec 提案并点「创建任务」。已有项目的启动、停止或重启也可直接在 Main 对话提出。
3. 在看板和 Task 详情查看进度、团队与公开执行日志。正式交付完成后，从发起 Main 会话中的链接打开经过验证的运行成果。

模型缺配置时仍可查看历史；配置完成保留文字和待发送附件，由用户自行发送。连接测试只验证一次最小请求，详细操作与生效范围见 [使用指南](docs/usage.md)。

## 数据与当前范围

- **用户级配置**：模型库、默认模型及三个角色的模型覆盖保存在 `~/.pidone/model-settings.sqlite`，由同一机器、同一用户的项目共用。Key 由本地 Server 保存与使用，读取接口不返回已保存明文。
- **项目数据**：任务、会话、已接受附件、角色配置保存在自动分配的项目数据目录；Skills 库由同一系统用户的 PiDone 项目共享。确认创建 Task 时先在目标项目的 `.pidone/worktrees/<TaskID>` 建立独立工作区，再发布卡片。需求和检查项归 OpenSpec 工件，浏览器的 Chat 布局与任务提醒偏好独立保存。详细位置见 [数据与配置](docs/usage.md#数据与配置)。
- **附件范围**：支持 PNG、JPEG、WebP 图片和 UTF-8 文本 / 代码文件，图片还取决于模型能力；暂不支持 PDF、Office 或压缩包。[格式、大小与保存规则](docs/usage.md#chat-输入与参考材料)见使用指南。
- **运行恢复**：正常关闭服务会停止受管理的成果进程，代码与报告保留；当前不提供完整的 Server 崩溃自动续跑，重启时中断任务如实显示为待处理。

## 文档导航

| 要做的事 | 阅读入口 |
| --- | --- |
| 使用设置、任务、Chat、回收站、演进图与提醒 | [使用指南](docs/usage.md) |
| 修改 PiDone 源码，定位模块与选择检查 | [AGENTS 开发指引](AGENTS.md) |
| 维护角色方法、Harness package 与资源加载 | [Harness 维护指南](docs/harness.md) |
| 运行已有测试、真实模型验收或查看历史证据索引 | [验证指南](docs/validation.md) |
| 查阅模型与统一设置的历史验收结果 | [模型设置验收记录](docs/model-settings-validation.md) |
| 核对正式产品行为要求 | [OpenSpec 规格](openspec/specs/) |
