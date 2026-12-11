# PiDone

本包提供已构建的 PiDone、生产 Node 依赖、OpenSpec CLI 和当前平台完整的 Dugite-native Git。请在与包名对应的 x64 操作系统上解包并使用 Node.js 24。选择已有 Git 仓库；正式建立 Task 前需完成初始提交及 OpenSpec 初始化。

从解包后的 pidone 目录启动，默认地址为 http://127.0.0.1:4310。

```sh
node dist/server/cli.js serve
```

从浏览器首页选择本机 Git 仓库；项目数据由 PiDone 自动管理。整个安装目录可以移动。Git 版本、平台依赖、源码和第三方分发材料见 [Git 分发说明](third-party/git/README.md)。
