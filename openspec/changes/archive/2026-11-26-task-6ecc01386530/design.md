# Design

## Context

The React workbench and standalone preview are mounted from `src/web/main.tsx`; the gear already opens a responsive settings dialog. Fixed presentation is currently distributed between React, client helpers and runtime facts. See the proposal and delta for behavior.

## Goals / Non-Goals

Keep language in the presentation layer, with stable component identity and no server user preference, content rewriting, data migration or settings redesign.

## Decisions

- Use a root React provider over both entry branches. Store only `auto`, `zh-CN`, or `en` in localStorage; resolve ordered navigator preferences by primary language; use safe reads/writes and report session-only changes if persistence fails. Update `document.documentElement.lang`. Do not key or remount providers, forms or editors by locale.
- Reuse settings navigation and responsive tokens. A native radio group gives keyboard semantics and language-name discoverability; only show storage feedback when relevant. Keep existing palette, type hierarchy and layout; check long English copy wraps.
- `src/web/i18n` uses typed, feature-owned dictionaries with colocated Chinese and English catalogs. `useI18n()` exposes `locale`, `t(catalog,key,params?)` and preference controls; pure helpers receive a locale/translator where needed. A shared constructor `defineMessages(zh,en)` checks keys; runtime tests check parity. Use full phrases with named interpolations and existing UI typography, not a DOM translation pass. Use Intl with active locale; retain required exact token counts and documented compact units.
- Translate at render time by stable status/action/error codes and exact allowlisted product templates for legacy fixed facts where codes do not exist. Raw failures and external content remain available as received; do not match arbitrary prose by substring or translate log bodies. Re-render stored UI notices as descriptors, not captured localized strings where practical.
- Verify both locales in the existing browser harness; use isolated browser state, real controls and stable selectors. Keep prior Chinese acceptance tests deterministic by explicitly establishing their locale.

## Risks / Trade-offs

- Changing keys or component identity can lose interaction state → test current draft, pending attachments and settings values across language changes.
- User text may resemble a status → only localize designated product-owned fields, preserve raw diagnostics, and favor discriminants where available.
- Hard-coded copy or unlocalized accessible names can escape visual review → audit by screen, include browser assertions and maintain dual-catalog checks.

## Migration Plan

Ship the Web bundle without data or server-config migration. The new origin-local preference is optional; an older bundle ignores it.
