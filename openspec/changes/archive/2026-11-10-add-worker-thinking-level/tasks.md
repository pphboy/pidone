# Tasks

## 1. 执行数据与旧历史兼容

- [x] 1.1 在 `src/shared/contracts.ts` 定义 ThinkingLevel 值域并为 Execution 增加可空档位，在 `src/server/store.ts` 扩展建表及缺列时的兼容加列，调整现有执行记录构造处的空值；扩展 `tests/store.test.ts` 验证旧表打开、重复启动、原记录保留、新值持久化及重启后查询，完成后 `pnpm exec vitest run tests/store.test.ts` 通过。
- [x] 1.2 让档位随既有执行查询和 `putExecution()` 事件传递，复用 `src/web/api.ts` 的现有缓存合并；扩展 `tests/task-events.test.ts` 验证采用值随 SSE 保留、旧查询不覆盖较新执行、历史事件缺字段仍可读取，完成后 `pnpm exec vitest run tests/task-events.test.ts` 通过。

## 2. 每次 Worker 委派自动选档

- [x] 2.1 为 `delegate_worker` 增加必填档位校验，将参数经 Runtime 传到 Worker 的 ActorInput，更新 TaskLead 工具说明和提示词中的任务判断指导，并同步修改相关测试/脚本的委派调用；扩展 Runtime 测试，验证同 Task / 同 profile 的两次分工独立传递不同值，以及缺失或非法值不会创建 Worker，完成后 `pnpm exec vitest run tests/runtime.test.ts` 通过并保留已有暂停、串行写入和执行上限断言。
- [x] 2.2 在 `src/server/agents.ts` 将本次选档传给 SDK，创建完成后、执行任务前用 `session.thinkingLevel` 写入执行记录；扩展 `tests/agents.test.ts`，用真实 SDK 离线会话验证支持 `high`、不支持请求档位时的适配、无推理能力采用 `off`，并验证后续状态写入保留采用值及 Main / TaskLead 初始化行为不因 Worker 参数改变，完成后 `pnpm exec vitest run tests/agents.test.ts` 通过。
- [x] 2.3 在 README 说明 TaskLead 按每次 Worker 分工自动选档、模型能力可能影响采用值、无需逐次用户确认；核对说明与工具参数、提示词和已验证的 SDK 行为一致，不把建议档位写成强制任务类型规则。

## 3. Worker 档位展示

- [x] 3.1 在 `src/web/main.tsx` 的 Worker Team 模型信息旁及首页头像提示中展示同一执行记录的 `Thinking: <level>`，统一 `off` 与“未记录”的格式；扩展已有浏览器 fixture 和 `tests/browser/workbench.spec.ts`，验证不同档位、历史空值、完成后保留、首页无刷新出现及详情一致，保留头像数量和 Task 归属断言，完成后 `pnpm test:e2e` 通过，两个已有桌面尺寸下模型与档位信息可读。
- [x] 3.2 在 README 的 Worker 展示说明中写明档位位置、`off` 与“未记录”的区别及历史保留方式；按浏览器验收结果核对说明，确认用户展开 Worker Team 即能看到档位，不需新增设置或详情操作。

## 4. 集成检查与真实委派证据

- [x] 4.1 运行 `pnpm typecheck`、`pnpm test`、`pnpm build`，确认共享契约、数据兼容和委派参数变更没有破坏现有执行、权限及私有推理过滤；报告各命令的实际结果。
- [x] 4.2 在独立验证实例中，通过真实 TaskLead 对不同复杂度的分工进行委派，核对所选档位、SDK 采用值和 Worker 界面并保存可核对的公开证据；按模型真实能力测试，不将受控事件冒充自动判断，不改写能力声明以制造高档位结果。若现有接口仅支持 `off`，报告该路径的结果，并明确高档位真实服务调用尚未验证。

## 5. 首页单行实时日志

- [x] 5.1 基于既有 TaskView 和公开事件建立最小的预览与身份解析逻辑，按所属 Task、实际执行者和活动标识处理同动作输出增量、结束结果及可见性；复用现有头像身份，明确 Runtime 与未知执行者，扩展聚焦的前端测试验证连续输出、最终输出不重复、不同 Task 不串日志和隐藏内容不进入预览，完成后 `pnpm exec vitest run tests/task-events.test.ts` 通过。
- [x] 5.2 在 `TaskCard` 团队头像和进度之间加入单行日志，真实输出到达时更新当前内容，新动作向上滚入，无输出时静止，保留进入同一 Task 详情的入口及减少动态效果支持；扩展浏览器受控输出验证命令结束前两段输出已出现、连续快速事件跟随当前事实、执行者切换、无历史轮播、空状态和结束后保留，更新 README 的首页观察说明，完成后相关 `pnpm test:e2e` 场景通过。

## 6. 详情日志头像与逐条折叠

- [x] 6.1 为 TaskDetails 日志加入同一身份解析下的头像，保留默认展开的日志列表和简短动作、最新公开输出预览，把完整命令、长输出与执行元数据放入默认折叠的本条“执行详情”；扩展浏览器测试验证 Worker / TaskLead 身份对应、Runtime 与未知占位、工具结束前摘要更新、详情默认折叠且新输出不自动展开、用户主动展开的条目不因其他日志更新而重置，并在 README 说明两层展开行为，完成后相关 `pnpm test:e2e` 场景通过。

## 7. Worker Team 排版与空间

- [x] 7.1 调整 Worker Team 成员行，将头像、主要名称、次要模型和 ThinkingLevel、状态及复制 ID 分层排布，保留默认折叠、实际人数及成员历史，允许长文本换行并让团队独立滚动；更新浏览器测试和 README，验证 1440×1000 与 1280×720 下名称、模型、档位及复制操作可读可用，长团队不挤出日志，完成后相关 `pnpm test:e2e` 场景通过并检查实际截图。

## 8. 新增 UI 的集成与真实输出验收

- [x] 8.1 对新增 UI 完成 `pnpm typecheck`、`pnpm test`、`pnpm build`、`pnpm test:e2e` 和 OpenSpec 严格校验，确认实际生成节奏、逐条默认折叠、身份及现有档位展示行为一致，报告实际结果；原有第 4 组结果不作为本次新增行为已验证的依据。
- [x] 8.2 在独立实例通过真实 Agent 和实际工具执行产生两段先后输出，在工具结束前观察首页卡片与 TaskDetails 的对应更新，核对头像、名称、时间与真实事件，并保存可核对证据；检查无新输出时静止和最终结果如实展示，不以固定轮播、模拟事件或完整无关应用交付代替本项验收，不改动现有 Todo 演示数据。
