# Git Runtime 的构建与分发

PiDone 使用 Dugite-native v2.56.1（构建提交 `238326e93b097bb31e138a75dbec433d789ef7a2`）。Linux 的 Git 为 2.56.1，Windows 为 2.56.1.windows.1，两者都包含 LFS 3.8.1 和 GCM 2.9.1。归档 URL 与 SHA-256 在 `runtime/assets.json`，路径、文件摘要、权限与符号链接目标在 `runtime/manifests/`。[官方发布](https://github.com/desktop/dugite-native/releases/tag/v2.56.1)

## 准备与安装

```sh
pnpm install --frozen-lockfile
pnpm git:prepare linux-x64
pnpm git:prepare win32-x64
pnpm package
```

前两条准备命令按指定目标运行。Linux 目标需要支持 POSIX 符号链接和权限的文件系统。在原生目标上运行 `pnpm package`，以便安装与本机 Node 24 ABI 匹配的 SQLite 模块。发布包在 `release/`。打包时使用锁定的生产依赖和 hoisted 安装，逐平台放入一份完整的 Git。应用启动只读本地资源。下载缓存位于 `.cache/dugite/`，即使有缓存也会重新校验。校验失败可移走提示的受损缓存或运行目录并重跑准备命令。

用保留权限和符号链接的 tar 解包，在 `pidone/` 中运行 `node dist/server/cli.js serve --project <项目根目录>`。Windows 自带的 tar.exe 可以解开 Windows 包。宿主需要 Node 24 和可执行的 OpenSpec 2 CLI，开发项目和第三方工具有各自的依赖。

## 平台与组件

| 项目 | Linux x64 | Windows x64 |
| --- | --- | --- |
| 官方压缩包字节 | 67,476,577 | 47,024,188 |
| 常规文件内容字节 | 157,892,883 | 109,970,167 |
| Linux Btrfs 实测分配字节（包含目录） | 158,822,400 | 110,845,952 |
| 常规文件 / 符号链接 | 125 / 148 | 375 / 0 |
| Git | bin/git | cmd/git.exe |
| 命令、LFS | libexec/git-core | ucrt64/bin 与 ucrt64/libexec/git-core |
| GCM | libexec/git-core/git-credential-manager | ucrt64/bin/git-credential-manager.exe |
| SSH 与 Shell | 系统 OpenSSH、/bin/sh，SDK Bash 需 bash | usr/bin/ssh.exe 与 usr/bin/sh.exe（GNU Bash），另附 dash.exe |
| TLS | ssl/cacert.pem；网络 helper 使用系统 libcurl | 默认 Windows SChannel；OpenSSL 证书在 ucrt64/etc/ssl/certs |

Windows 发行支持基线为 Windows Server 2022 / Windows 11 x64。Linux 发行基线是 Ubuntu 22.04 x64 的 glibc 环境与 Node 24。架构相同的 musl 系统需要单独适配。上游 Git 文件中有 16 个独立 ELF，`readelf -WdV` 扫描到最高 GLIBC_2.34，解释器为 `/lib64/ld-linux-x86-64.so.2`。直接 NEEDED 项为 libc、libcurl.so.4、libdl、libexpat.so.1、libfontconfig.so.1、libgcc_s.so.1、libm、libpthread、librt、libstdc++.so.6、libz.so.1 和动态加载器。libcurl 的 TLS 后端及其传递依赖取决于所安装发行版。LFS 是静态 Go 程序。GCM 的图形提示、凭据存储（如 secret service / GPG）和特定身份提供商另需相应会话、服务或工具。Git 中使用 Perl 或 shell 的脚本及自定义 hooks、filters、SSH 命令需要其解释器和命令可用。不能从 `git --version` 推断这些条件。[上游构建脚本](https://github.com/desktop/dugite-native/tree/v2.56.1/script) · [Node 24 平台条件](https://github.com/nodejs/node/blob/v24.x/BUILDING.md#platform-list)

打包命令使用相同的 tar/gzip 设置另打一个仅含程序和生产依赖的基准包。两个压缩包字节数的差额包含 Git 目录与随附声明，详见每个平台 `release/pidone-*.json`。文件系统和压缩包的体积分别计量。

## 更新与对应源码

更新 `runtime/assets.json` 时选择正式 tag 并将两个压缩包 SHA-256 与官方 release 对照。从已验签摘要的原始 tar 重新生成两份目录清单，审核 helper、TLS、模板、shell 与许可证布局，以及 ELF 和 DLL 依赖。两种原生操作系统的最终归档需重新执行 CI 验收。旧发布的摘要、包和源码材料应按版本保留。

每个包保留上游文件内的所有 LICENSE、COPYING 和 NOTICE，包括 Windows 的 `usr/share/licenses`、`ucrt64/share/licenses`、`ucrt64/doc/git-credential-manager`，以及 Linux 的 `libexec/git-core/NOTICE`。`third-party/git/` 补充 Git GPLv2、Dugite-native、LFS、GCM 许可及 MinGit 上游包版本表。重新分发二进制时，须按各组件许可履行对应源码、构建脚本和补丁提供义务。Git GPLv2 §3 允许在提供二进制的同一位置提供对完整对应源码的等价访问。[Git 许可证](https://github.com/git/git/blob/v2.56.1/COPYING) · [Git for Windows 对应源码采集工具](https://github.com/git-for-windows/build-extra/blob/85f886165bf9c422ffed7aebcded27c0b7a55630/get-sources.sh)
