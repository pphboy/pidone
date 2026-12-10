# Design

## Context

`src/server/routes.ts` 的任务 ZIP 导出与 `src/server/app.ts` 的服务日志导出当前各返回固定 `Content-Disposition`。任务 ZIP 前端下载的是 Blob URL，不会继承响应头；日志前端以 HEAD 检查状态，再通过原 URL 下载。磁盘上的 `pidone.log` 是日志采集与轮转文件，不是下载命名的来源。

## Goals / Non-Goals

- 为两个路由使用同一个 UTC 时间格式，下载名从实际导出响应传给浏览器。
- 不改导出请求次数、日志流式与快照生命周期、现有失败反馈、磁盘文件、界面或其他下载。

## Decisions

- 在服务端以每次导出请求开始时间生成 ASCII 时间后缀。用一个小型公共函数供两个路由复用，通过现有 `Content-Disposition` 提供带引号的 `filename`；比浏览器另用本地时钟命名更一致，也覆盖直接调用接口。无需新的参数、响应头或依赖。
- 任务 ZIP 的 `src/web/components/export-settings.tsx` 从同源成功响应中读取受控的建议文件名，再给现有 Blob 下载使用，不在客户端重算时间。只需识别本系统输出的文件名形式，不引入通用下载协议解析器。
- 服务日志的 `src/web/components/logs-settings.tsx` 保留 HEAD 的可用性和采集状态检查；实际下载继续交给浏览器，由 GET 的响应头命名。移除客户端硬编码固定名，不以 HEAD 的文件名替代 GET 的文件名，也不将完整日志装入 JS 内存。

## Risks / Trade-offs

- HEAD 与 GET 可能跨秒，实际下载以 GET 为准；同秒同类导出可能重名，浏览器沿用原处理，不持久化计数或增加时间精度。
- 直接使用接口的调用方会收到新的建议名称，扩展名、媒体类型、数据、权限及错误契约保持不变。无数据迁移。
