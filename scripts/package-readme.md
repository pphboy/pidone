# PiDone

本包提供已构建的 PiDone、生产 Node 依赖和 OpenSpec CLI。请在与包名对应的 x64 操作系统上解包，使用 Node.js 24，并自行安装 Git 2.43.0 或更新版本（Windows 使用 Git for Windows），确保启动环境的 PATH 包含 Git。CLI 启动 Server 前检查 Git 是否可用及版本是否满足要求。选择已有 Git 仓库；正式建立 Task 前需完成初始提交及 OpenSpec 初始化。

从解包后的 pidone 目录启动，默认地址为 http://127.0.0.1:4310。

```sh
node dist/server/cli.js serve
```

从浏览器首页选择本机 Git 仓库；项目数据由 PiDone 自动管理。整个安装目录可以移动。Git 的配置、证书、凭据和 LFS 等项目所需外部工具由宿主环境提供。
