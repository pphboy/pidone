# Tasks

## 1. Durable memory and human API

- [ ] 1.1 Implement scoped SQLite memory, FTS5 and literal fallback, immutable ownership and version-aware CRUD; test restart, project/global and role boundaries and short terms in title/body.
- [ ] 1.2 Expose validated human API and dedicated persistence operations for proposals and Task snapshots; test stale writes, snapshot immutability and API input boundaries.

## 2. Runtime and conversation

- [ ] 2.1 Register role-bound SDK search/read/propose tools and document their use in role Harness and docs/harness.md; controlled SDK tests verify native tools remain and only successful Task-family reads record history.
- [ ] 2.2 Bind Main proposal display and explicit decision to the current conversation; test accept, reject, expire, replay, conflict and wrong session, including that no subsequent model write is needed.

## 3. Workbench

- [ ] 3.1 Add bilingual rail/library, immediate editor, immutable scope, guards and persistent filters; verify desktop and narrow layout and editing flows via browser tests, and document operation in docs/usage.md.
- [ ] 3.2 Add Task read-only snapshots and return to the current entry when available; verify browser behavior without rewriting history.

## 4. Integration

- [ ] 4.1 Run typecheck, build, bilingual resources, scoped backend/SDK and desktop/narrow browser tests; identify controlled versus real-model evidence.

## Workflow follow-up

- Integrate and archive, re-run checks on integrated code, publish managed preview and verify it before delivery.
