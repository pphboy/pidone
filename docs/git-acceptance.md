# 历史：内置 Git 发行包验收

> 以下是 2026-11-27 旧版内置 Git 的验收条件和结果，非当前执行指南。旧命令与脚本可在记录所指的历史提交中核对；当前请使用 [原生应用发行检查](validation.md#原生应用发行检查)。

在原生 Linux x64 或 Windows x64 上安装项目指定的 Node.js 24、pnpm 和验收依赖。执行 `pnpm install --frozen-lockfile` 和 `pnpm package`，将本机目标的发行包解压到可写临时目录。Linux 使用 `release/pidone-*-linux-x64.tar.gz`，解压须保留权限和符号链接。Windows 使用 `release/pidone-*-win32-x64.zip`，可用 PowerShell 的 `Expand-Archive` 解压到中文路径。从检出目录运行以下命令，参数指向解压后包含 `dist/`、`node_modules/` 和 `runtime/` 的应用根目录。

```sh
node scripts/verify-git-package.mjs "<解压目录>/pidone"
```

默认将解压结果复制到含空格和中文的临时路径后测试。如果已经解压到这样的临时路径，可追加 `--in-place` 省去复制。完整性测试会临时移走运行目录、替换 Git 入口并在 finally 中恢复，请对专用验收副本使用该选项。两种模式都把仓库、用户配置、证书、凭据和测试数据放在临时目录，并在结束时删除。

| 检查 | 通过条件 |
| --- | --- |
| 环境与迁移 | 无 Git 的子进程搜索路径确实无法启动裸 `git`。加入假 Git 和失效的资源变量后，发行包执行器及普通 shell 仍报告安装目录内的 helper 路径。 |
| 原生操作与任务工作树 | 并行提交、独立 HEAD 和 index、共享对象库、merge 冲突与恢复、rebase、stash、dirty/locked remove、移动工作树 repair 和残留 prune 均返回预期结果。 |
| 执行器 | 17 MiB 随机数据通过 stdin 写入后能逐字节读回。原生非零退出码、AbortSignal 和 timeout 可区分。 |
| 扩展 | 本地 submodule、调用 Git 的真实 commit hook、LFS clean/smudge 内容回读和 GCM 临时明文凭据库 store/get/erase 成功。 |
| HTTPS | 默认信任配置拒绝临时未知证书。明确信任本次测试的 CA 后，clone、fetch、push 从回环仓库完成，并核实已推送分支的 SHA。Windows 使用发行包默认的 SChannel，并通过 `http.schannelUseSSLCAInfo` 指定本次测试的信任文件；Linux 分别验证独立 CA 目录、用户配置的 CA 文件，以及仓库 CA 文件覆盖无效用户配置。 |
| SSH | 使用新建的主机密钥、固定的 known_hosts 和临时公钥认证完成真正的 SSH clone、fetch、push。Linux 使用主机 OpenSSH 客户端，Windows 使用发行包的 `usr/bin/ssh.exe`。 |
| 应用与异常 | 从项目目录启动发行包 CLI 并经真实 HTTP 文件候选接口查询仓库。回环模型驱动 Main 执行 Bash 工具并核对 Git、helper 目录和项目分支；在同一会话中移走 Git 入口后，再次调用 Bash 会返回运行时错误。移走运行目录、移走 LFS helper、保留文件长度并改写可执行文件三个字节后，新进程均报告错误；Linux 另测入口丢失执行权限。已启动的执行器还会在 PATH 上有可用外部 LFS 时检查内置 LFS 被移走、原位改写和恢复三种结果。 |

传输端点只绑定 `127.0.0.1`。OpenSSL 命令行在测试控制端创建一天有效的临时证书，开发依赖 ssh2 在内存中提供临时 SSH 服务。测试 Git 进程仍使用发行包内的原生二进制。Linux CI 在私有 mount namespace 中屏蔽系统 Git 及其 helper 目录，在独立 network namespace 中仅启动 loopback。Windows CI 在专用托管测试机上临时隐藏已安装的 Git 目录，并对测试控制进程与发行包内的所有可执行文件设置非回环 IPv4 和 IPv6 目的地址的出站阻断规则，保留本机回环测试。程序退出后恢复 Git 安装并移除本次规则。SDK 模型请求由一次性回环服务响应，测试使用独立的用户目录。外部 Git 服务和系统证书库无需参与。

角色 shell 和 PiDone 工程交付的额外检查由 CI 从检出目录运行。角色测试使用真正的 SDK 工具和受控会话，发行包 HTTP 检查会加载该平台的 SQLite 原生绑定。两组检查的运行入口见 [历史 Git 验收工作流](https://github.com/pphboy/pi-done/blob/4b2e000a1e6e110653792070ac4bffa59c3caf1f/.github/workflows/bundled-git.yml)。

## 2026-11-27 两项核验修复复测

提交 `4b2e000a1e6e110653792070ac4bffa59c3caf1f` 在 Ubuntu 22.04 和 Windows Server 2022 的原生 x64 runner 上完成了打包和全部九组成品验收。两端的下载、SDK 和六项工程交付回归通过。本机 `pnpm typecheck` 通过，`pnpm test` 通过 39 个文件的 382 项测试。[双平台构建与工件](https://github.com/pphboy/pi-done/actions/runs/45933142950)

- 在同一进程中将可用 LFS 放入外部 PATH 后，移走包内 LFS 和保留长度原位改写 LFS 均触发运行时错误。恢复原文件后，Git LFS 再次成功执行。回归覆盖两种原生平台。
- Linux 回环 HTTPS 实测覆盖默认拒绝未知证书、用户 CA 文件建立信任、错误用户 CA 导致失败，以及仓库 CA 覆盖错误用户配置后恢复连接。迁移目录下的包内 CA 和官方系统配置均已核对。

| 修复后的成品 | 压缩字节 | 加入 Git 与声明的增量（字节） | 应用归档 SHA-256 |
| --- | ---: | ---: | --- |
| `pidone-0.1.0-win32-x64.zip` | 114,905,679 | 47,213,444 | `24a381df9069644d97e631560ae6319120dbfc2f4593e6e5fd1d0ca8e88d4b6b` |
| `pidone-0.1.0-linux-x64.tar.gz` | 117,043,393 | 67,399,675 | `bd51ed123206fd036b712dfe2dfb65799c5b4adba7df96cc08a3dbcb1c183a35` |

## 2026-11-27 双平台发行包实测

PiDone `0.1.0`，提交 `770d7b17014bc4a016346e4f90b1ac1d3e5a6d37`。两个 x64 原生 runner 均使用 Node.js 24.22.3。各自从最终归档解压，在含中文和空格的路径运行全部九组验收；原生 SDK、下载完整性与六项工程交付回归也均通过。[Windows Server 2022 日志](https://github.com/pphboy/pi-done/actions/runs/45929120667/job/140277370065) · [Ubuntu 22.04 日志](https://github.com/pphboy/pi-done/actions/runs/45929120667/job/140277370348)

| 实测值（字节） | Windows x64 | Linux x64 |
| --- | ---: | ---: |
| 官方 Runtime 下载 | 47,024,188 | 67,476,577 |
| 解包后常规文件总长 | 109,970,167 | 157,892,883 |
| 文件系统分配给常规文件的空间 | 110,616,016 | 158,216,192 |
| 同构建基准包 | 67,691,462 | 49,643,059 |
| 最终 PiDone 发行包 | 114,904,559 | 117,041,391 |
| 加入完整 Runtime 与声明后的包体积增量 | 47,213,097 | 67,398,332 |

下载 CI 归档后，逐项比对了 Linux 的 341 个目录项和 Windows 的 450 个目录项，包括文件摘要、目录类型、权限和链接目标。以下为应用归档的 SHA-256。

| 文件 | SHA-256 |
| --- | --- |
| `pidone-0.1.0-win32-x64.zip` | `b9c05351f54e6a7512c227125b8f61083524f6e920f3f04692db4b589e981fa4` |
| `pidone-0.1.0-linux-x64.tar.gz` | `d93a5cb849f67b1397efd2a216a78c67da52597467a78476e3186cead8f42513` |

Windows 报告 Git 2.56.1.windows.1，Linux 报告 Git 2.56.1。两者均验证了 Git LFS 3.8.1 的 clean/smudge 和 GCM 2.9.1 临时凭据读写。Windows 验收期间有 93 个程序路径被限制外网出站，Linux 仅启用回环接口且屏蔽宿主 Git。传输测试包含拒绝未知证书、使用本次 CA 建立 HTTPS 连接和固定 SSH 主机公钥。三个角色的真实 SDK 工具使用受控模型响应；本次测量涵盖工具调用、并行分支提交与合并。

发行包与对应源码分别作为同一次构建的可下载工件。Linux 的源码包包含 6 项锁定输入，Windows 包含 81 项。其他发行版、企业凭据后端以及项目自定义的外部程序应按其部署环境验证。[构建工件](https://github.com/pphboy/pi-done/actions/runs/45929120667) · [体积和依赖说明](git-distribution.md)
