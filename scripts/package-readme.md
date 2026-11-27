# PiDone

本包提供已构建的 PiDone、生产 Node 依赖和当前平台完整的 Dugite-native Git。请在与包名对应的 x64 操作系统上解包，安装 Node.js 24 及 OpenSpec CLI 2。先在目标 Git 仓库完成初始提交及 OpenSpec 初始化。

从解包后的 pidone 目录启动，默认地址为 http://127.0.0.1:4310。

```sh
node dist/server/cli.js serve --project "/path/to/project" --data-dir "/path/to/project-data"
```

Windows 路径也可直接用双引号传递。整个安装目录可以移动。Git 版本、平台依赖、源码和第三方分发材料见 [Git 分发说明](third-party/git/README.md)。
