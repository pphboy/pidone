## Context

CommandRunner executes engineering, monitor and evolution commands. Git fast-forward uses a binary path protocol and a long-lived update-ref transaction. Chat candidates and developer fixtures also launch Git. Pi's SDK owns shell and resource-loading subprocesses. The current build emits Vite, tsup and harness assets with external Node dependencies. There is no checked-in release workflow.

## Decisions

- Pin the upstream release tarballs and verify before extracting. Build native packages with the matching Node dependencies. Keep only the selected Git tree in each package.
- Resolve resources from the server module's installation root. Share explicit Git process setup across buffered, streamed and transactional users. Retain existing index/ref transactions, cancellation joins and business-level locks.
- Supply the bundled environment at the SDK and other subprocess boundaries. Preserve existing tool capabilities, hooks, filters, user/repository configuration and task-specific repository/index overrides.
- Test extracted packages in relocated directories and report the host and dependencies used. Use local remotes for controlled transport tests.

## Risks

Windows process lookup, path normalization, nested SDK calls, platform-specific helpers and native Node modules require native package tests. Git extensions can invoke programs outside the bundle. Source distribution must cover the pinned binaries and build patches.

## Audited entry points

| Existing path | Git usage and ownership |
| --- | --- |
| `src/server/engineering.ts` | CommandRunner and Engineering own project binding, task branch creation, registered worktree discovery/add/remove, private index staging, check commits, verification of ref ancestry, temporary detached integration worktrees, candidate merges and delivery. Runtime calls these methods at confirmation, verification, integration and recovery. |
| `src/server/git-fast-forward.ts` | Binary/NUL path lists, hash-object, alternate objects, read-tree, checkout-index, filters and the interactive update-ref transaction implement guarded publication. Descendant filter processes must stop before index locks are released. |
| `src/server/monitor.ts`, `src/server/evolution.ts` | Read-only diff, status, ref, history and ancestry through CommandRunner. Some commands use exit 1 as data. |
| `src/server/chat-candidates.ts` | ls-files with NUL-delimited names for chat references. |
| `src/server/agents.ts`, Harness packages and SDK | All three roles enter through AgentFactory. Pi 1.0.2's DefaultPackageManager invokes Git for Git-sourced packages (clone, checkout, fetch, clean, reset and revision queries). Resource loading, native command tools, session shell commands, extension pi.exec() and user code inherit the dedicated server process environment. |
| `src/server/preview.ts` and CommandRunner shell | Task check, build, preview, package scripts and the OpenSpec CLI can invoke Git transitively. |
| `scripts/prepare-demo.ts`, `verify-main-runtime.ts`, `verify-harness.ts` | Prepare projects and inspect tracked files, HEAD, working state and registered worktrees. Other verification scripts use these fixtures or launch an SDK/runtime directly. |
| `tests/helpers.ts` and consumers | Direct fixture callers are `tests/engineering.test.ts`, `runtime.test.ts`, `monitor-delivery.test.ts`, `evolution-fixture.ts`, `evolution.test.ts`, `agent-resources-api.test.ts`, `chat.test.ts`, `harness-runtime.test.ts` and `e2e-server.ts`. They share the same validation command adapter. |
| Build and dependencies | Vite, tsup, copy-harness and external production modules (including native SQLite). No prior installer, target archive, CI workflow, shell-script Git installer, alternate Git implementation or platform resolver. |

Task IDs already select `pidone/<lowercase id>` branches and per-project worktrees. Existing cleanup checks registration and local changes. Native checkouts retain independent HEAD/index with shared objects. Preserve existing behavior for legacy saved worktree locations. The runtime adds no public worktree maintenance API. The package acceptance controller separately attempts the bare command to prove that the intentionally empty or counterfeit host search path fails, then exercises the packaged entry points.
