# Tasks

## 1. Language infrastructure and settings

- [x] 1.1 Implement the shared provider, typed bilingual resource entrance, locale detection, persistence and document language; verify with unit coverage of matching, write failure and catalog parity.
- [x] 1.2 Add the language category and localize settings surfaces (models, agents, skills, notification preferences, trash); verify real controls, keyboard and narrow-screen behavior, persistence, storage fallback and unsaved form retention in Playwright. Document preferences in `docs/usage.md` and bilingual contribution rules in `AGENTS.md`.

## 2. Localized workbench presentation

- [x] 2.1 Localize board, task detail, evolution, monitor, tags, shared UI, execution log chrome and numeric/date formatting; verify both locales and raw content with existing and targeted tests.
- [x] 2.2 Localize chat, editor, question/control cards, preview and notification titles; verify current session, draft and pending attachments survive a switch and messages remain original.
- [x] 2.3 Present known operation failures and fixed runtime facts in the active language with original diagnostics; verify known mappings, unknown pass-through and product/raw content boundaries with focused tests.

## 3. Integrated verification

- [x] 3.1 Audit touched screens for uncovered product-owned text and regressions; verify strict OpenSpec validation, typecheck, unit tests, build and browser suites.

## Workflow follow-up

- Archive and integrate the verified change, recheck the integrated version, and verify the managed preview in the browser.
