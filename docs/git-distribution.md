# 历史：内置 Git Runtime 的构建与分发

> 本页保留 2026-11-27 内置 Git 发行版的原始构建、平台与对应源码说明，仅适用于历史版本（如提交 `4b2e000a1e6e110653792070ac4bffa59c3caf1f`）。下述内置 Git 文件和命令已退出当前分发流程；旧版本的发行材料及源码义务不受影响。当前使用与验证见 [系统 Git](usage.md#系统-git) 和 [原生应用发行检查](validation.md#原生应用发行检查)。

PiDone 使用 Dugite-native v2.56.1（构建提交 `238326e93b097bb31e138a75dbec433d789ef7a2`）。Linux 的 Git 为 2.56.1，Windows 为 2.56.1.windows.1，两者都包含 LFS 3.8.1 和 GCM 2.9.1。归档 URL 与 SHA-256 在 `runtime/assets.json`，路径、文件摘要、权限与符号链接目标在 `runtime/manifests/`。[官方发布](https://github.com/desktop/dugite-native/releases/tag/v2.56.1)

## 准备与安装

原生发行归档使用 Python 3 标准库 tarfile/zipfile，在构建机提供 python3（Windows 为 python.exe）。已安装的 PiDone 使用 Node 运行。

```sh
pnpm install --frozen-lockfile
pnpm git:prepare linux-x64
pnpm git:prepare win32-x64
pnpm package
pnpm package:git-sources
```

两条 git:prepare准备命令按指定目标运行。Linux 目标需要支持 POSIX 符号链接和权限的文件系统。在原生目标上运行 `pnpm package`，以便安装与本机 Node 24 ABI 匹配的 SQLite 模块。发布包在 `release/`。打包时使用锁定的生产依赖和 hoisted 安装，逐平台放入一份完整的 Git。启动时从安装目录读取并校验 Git。下载缓存位于 `.cache/dugite/`，即使有缓存也会重新校验。校验失败可移走提示的受损缓存或运行目录并重跑准备命令。

任意构建机均可通过 `pnpm git:prepare <target> --archive-only` 仅准备、校验并返回发行包缓存路径。Windows 上准备 Linux 目标时，脚本返回经过校验且保留 POSIX 元数据的 Linux 压缩包，可将它移入 Linux 原生打包机的缓存。

Linux 用保留权限和符号链接的 tar 解开 .tar.gz 包，Windows 用资源管理器或 PowerShell `Expand-Archive` 解开 .zip 包，在 `pidone/` 中运行 `node dist/server/cli.js serve`，然后从浏览器项目控制面板添加或打开仓库。Windows 应用包只含普通文件与目录。宿主需要 Node 24（OpenSpec CLI 随包提供），开发项目和第三方工具有各自的依赖。

每次 PiDone 启动 Git、创建工程子进程或分派 Agent 工具前，都会检查已验证目录项的文件标识、时间戳、类型、权限和大小。发现变化后，重新对照锁定清单校验内容。若内置 helper 缺失或已被替换，该次调用会报错；恢复原文件后可重试。

Linux 在用户缓存 `$XDG_CACHE_HOME/pidone/git/`（默认 `~/.cache/pidone/git/`）生成 Git 系统配置。它先设置指向当前安装位置的 CA 文件，再包含官方的 `etc/gitconfig`。Git 按原生优先级读取用户、仓库及命令配置。不同安装位置使用独立的缓存文件，安装目录可只读。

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

Windows 发行的环境下限为 Windows Server 2022 / Windows 11 x64，CI 原生验证机型为 Server 2022。Windows GCM 的 exe.config 声明 .NET Framework 4.7.2。Linux 发行基线是 Ubuntu 22.04 x64 的 glibc 环境与 Node 24。架构相同的 musl 系统需要单独适配。上游 Git 文件中有 16 个独立 ELF，`readelf -WdV` 扫描到最高 GLIBC_2.34，解释器为 `/lib64/ld-linux-x86-64.so.2`。直接 NEEDED 项为 libc、libcurl.so.4、libdl、libexpat.so.1、libfontconfig.so.1、libgcc_s.so.1、libm、libpthread、librt、libstdc++.so.6、libz.so.1 和动态加载器。libcurl 的 TLS 后端及其传递依赖取决于所安装发行版。LFS 是静态 Go 程序。GCM 的图形提示、凭据存储（如 secret service / GPG）和特定身份提供商另需相应会话、服务或工具。Git 中使用 Perl 或 shell 的脚本及自定义 hooks、filters、SSH 命令需要其解释器和命令可用。不能从 `git --version` 推断这些条件。[上游构建脚本](https://github.com/desktop/dugite-native/tree/v2.56.1/script) · [Node 24 平台条件](https://github.com/nodejs/node/blob/v24.x/BUILDING.md#platform-list)

打包命令使用目标平台相同的归档和压缩设置另打一个仅含程序和生产依赖的基准包。两个压缩包字节数的差额包含 Git 目录与随附声明，详见每个平台 `release/pidone-*.json`。`gitFileBytes` 累加原生构建机上已解包的每个常规文件的长度，`gitAllocatedFileBytes` 累加这些文件的数据分配量（Linux 的 st_blocks × 512；NTFS 的 FileStandardInfo.AllocationSize）。这两个数字排除目录项和符号链接元数据。簇大小、压缩和文件系统会影响分配量。

## 更新与对应源码

更新 `runtime/assets.json` 时选择正式 tag 并将两个压缩包 SHA-256 与官方 release 对照。用 `scripts/update-git-inventory.py` 从经过 SHA-256 校验的原始 tar 重新生成两份目录清单，审核 helper、TLS、模板、shell 与许可证布局，以及 ELF 和 DLL 依赖。两种原生操作系统的最终归档需重新执行 CI 验收。旧发布的摘要、包和源码材料应按版本保留。

每个包保留上游文件内的所有 LICENSE、COPYING 和 NOTICE，包括 Windows 的 `usr/share/licenses`、`ucrt64/share/licenses`、`ucrt64/doc/git-credential-manager`，以及 Linux 的 `libexec/git-core/NOTICE`。`third-party/git/` 补充 Git GPLv2、Dugite-native、LFS、GCM 许可及 MinGit 上游包版本表。重新分发二进制时，须按各组件许可履行对应源码、构建脚本和补丁提供义务。Git GPLv2 §3 允许在提供二进制的同一位置提供对完整对应源码的等价访问。[Git 许可证](https://github.com/git/git/blob/v2.56.1/COPYING) · [Git for Windows 对应源码采集工具](https://github.com/git-for-windows/build-extra/blob/85f886165bf9c422ffed7aebcded27c0b7a55630/get-sources.sh)


`pnpm package:git-sources [linux-x64|win32-x64]` 将锁定的源码下载至构建缓存，校验每个摘要，生成单独的 `release/git-sources-v2.56.1-<target>.tar`。CI 将二进制和对应源码作为同次 run 的两个下载项；对外发行时请在同一下载位置保存二者。二进制内的 `sources.json` 同时列出上游 URL、目标、文件名与校验值。源码包包括 Dugite 构建配方、Git 及 Git for Windows 的具体修订、GCM、LFS 及其 Go vendor 树。Windows 包附 MinGit 打包配方，以及与上游包版本表和实际运行文件对应的 Git for Windows 和 MSYS2 源码归档（包括 GNU Bash、MSYS runtime 与构建补丁）。Git 的系统链路库由操作系统提供。Linux 118 张 CA 的 DER 内容均能在锁定的 Mozilla certdata 源码中找到，其 MPL 2.0 许可随包提供，Go、GCM 和 LFS 随附许可与归属信息保存在第三方目录中。完整包内的应用 npm 模块同时保留各自的许可证。

发布升级审核时，逐项比对归档、原生依赖与对应源码。Windows 的上游 MinGit 版本表省略了一些随包的 MSYS 命令，例如 sh.exe；本版本用完整发行版的同时期版本表补充 Bash、dash、sed、rebase、zlib 和 util-linux。docx2txt.exe 所用的 Rust crates 依照其 Cargo.lock 逐项校验收录，归属声明随二进制分发。NuGet 和 Go 依赖的授权条款分别随其上游来源适用，打包验证不替代发行方的许可证审查。
