# Workbench localization

## ADDED Requirements

### Requirement: Workbench language follows browser preferences or an explicit choice
The workbench SHALL offer Follow browser, 简体中文, and English in a Language category in the existing gear settings. It SHALL apply choices immediately and remember them in the current browser and origin when storage is available.

#### Scenario: Automatic language selection
- **WHEN** a user first opens the workbench, clears site data, or selects Follow browser
- **THEN** the first supported browser preference wins in order, with all Chinese variants mapped to Simplified Chinese, English variants mapped to English, and English used if neither matches

#### Scenario: Manual override
- **WHEN** a user selects a language using a pointer or keyboard on desktop or a narrow screen
- **THEN** the interface switches without refreshing, an explicit language overrides browser preferences after reload or reopening, and the two language names remain in their own languages

#### Scenario: Storage unavailable
- **WHEN** the browser prevents preference storage
- **THEN** the selection works on the current page without claiming it was saved

### Requirement: Workbench localizes product-owned presentation without changing content
The workbench SHALL render product-owned copy and accessible names in the active language, use locale-aware date, time, and number formats, and update the document language. Language changes SHALL preserve working state, execution, and source content.

#### Scenario: Localized workbench surfaces
- **WHEN** users view the board, detail, evolution, monitor, chat, product controls, settings, or browser notifications
- **THEN** fixed product labels, statuses, instructions, empty states, errors, and tooltips use the active language, while known operation errors preserve available raw diagnostics and do not guess translations of third-party feedback

#### Scenario: Switching during active work
- **WHEN** a user changes language while working
- **THEN** the current view and conversation, draft, pending attachments, unsaved form values, and background work survive; task names, tags, messages, Agent output, attachments and raw logs are unchanged
