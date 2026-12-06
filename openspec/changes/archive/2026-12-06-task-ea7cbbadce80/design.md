# Design

## Context

`src/web/components/message-center.tsx` already combines snapshot `pendingIds` and the in-memory `acknowledged` set (hydrated by `src/web/message-read.ts`) for the bell and double check. Panel rows arrive separately via the existing message query; `item.pending` describes actionability, not readership. Main snapshots and message pages can update independently.

## Goals / Non-Goals

Use the existing unread predicate for both the bell and individual eligible rows. Match the selected B prototype within the existing panel, not its simulated workspace or controls. No change to API, storage keys or schema, actions, navigation, or query refresh behavior.

## Decisions

- Derive membership from the currently known snapshot pending IDs minus acknowledged IDs; use that same membership for the bell and for rows in the pending group. A rendered row must still represent a pending action to gain unread treatment. Do not derive unread from `item.pending` alone or from whichever pages happen to be loaded: that would confuse actionability with readership or make the panel disagree with the project-wide bell. Let independent queries converge through existing invalidation; do not add reconciliation requests. Continue using the existing mark-read handler to update state immediately, including its on-page fallback when a write fails.
- Keep the current row button, icon, title, metadata, time, dimensions and group placement. In `src/web/workspace.css`, use the existing gray-blue theme to render the B treatment (a light blue fill and short left stroke that occupies no layout space). Keep hover and focus distinct from resting unread styling and preserve text contrast. B was selected over A (blue title and small dot) for scanning whole rows. An acknowledged row uses the ordinary row treatment, not disabled styling.
- Use the existing i18n and visually hidden text patterns so a row exposes its read state independently from its `待处理` / `Pending` status; maintain the summary and source as part of the row's accessible text. Do not add read-state labels to history rows or configure live announcements.

## Risks / Trade-offs

- A still-clickable read row could look resolved if muted → keep its ordinary title, icon, status and navigation; remove only unread styling.
- Hover or keyboard focus might obscure the new signal → preserve the short stroke while the row is unread, and verify visible focus on both row types at desktop and 360px.
