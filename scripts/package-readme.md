# PiDone

本包提供已构建的 PiDone、生产 Node 依赖和 OpenSpec CLI。请在与包名对应的 x64 操作系统上解包，使用 Node.js 24，并自行安装 Git 2.43.0 或更新版本（Windows 使用 Git for Windows），确保启动环境的 PATH 包含 Git。CLI 启动 Server 前检查 Git 是否可用及版本是否满足要求。

从解包后的 `pidone` 目录启动，默认地址为 [http://127.0.0.1:14310](http://127.0.0.1:14310)。

```sh
node dist/server/cli.js serve
```

如果之前使用 `http://127.0.0.1:4310`，请更新书签和指向旧地址的代理配置。换端口不会移动或更改服务端数据，但浏览器本地的草稿和偏好不会自动转移到新来源。切换前请保存未发送的草稿。若要继续使用旧来源，确认端口空闲后运行 `node dist/server/cli.js serve --port 4310`。

从浏览器首页选择本机 Git 仓库；项目数据由 PiDone 自动管理。缺少初始提交或 OpenSpec 配置时仍可登记并打开，正式创建 Task 前需具备可用 Git 分支、初始提交及已提交的本地 OpenSpec 配置。尚未配置 OpenSpec 的项目可在安装目录运行 `node node_modules/@fission-ai/openspec/bin/openspec.js init "<目标项目路径>" --tools none`，核对并提交生成的项目配置后再打开。

整个安装目录可以移动。Git 的配置、证书、凭据和 LFS 等项目所需外部工具由宿主环境提供。
