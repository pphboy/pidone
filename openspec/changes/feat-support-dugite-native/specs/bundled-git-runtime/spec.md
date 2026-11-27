## Purpose

PiDone owns the Git executable, helpers and runtime resources used to manage local development tasks across its supported operating systems.

## ADDED Requirements

### Requirement: Target-specific offline distribution
PiDone SHALL ship the complete verified official Dugite-native release for its native Windows x64 or Linux x64 target. Preparation SHALL validate pinned release digests and preserve permissions, links and license materials. Runtime use MUST work offline after moving the installation and MUST fail clearly on unsupported or damaged installations.

#### Scenario: Offline relocation
- **WHEN** a supported installation moves to a path containing spaces and Chinese characters on a host without Git
- **THEN** its executable, helpers, templates and certificate configuration still resolve within the installed distribution

### Requirement: Native Git execution and shell environment
Server operations MUST use one absolute native Git entry point with argv, streaming, stdin, separate diagnostics, command-specific exit semantics, timeout and cancellation. Normal Agent shells and engineering subprocesses SHALL use the same runtime environment. Repository and user configuration SHALL retain their native semantics with documented external prerequisites.

#### Scenario: Competing Git on PATH
- **WHEN** a Task operation or a role's shell runs Git with another installation on the host PATH
- **THEN** the bundled executable and helpers operate on the requested worktree without modifying the host environment

### Requirement: Native task lifecycle and release evidence
PiDone SHALL preserve independent worktree indexes, shared objects, parallel branch work, conflict handling, guarded delivery and safe cleanup. Release evidence SHALL distinguish actual native operating system and controlled transport tests from static asset inspection, and record package sizes, runtime dependencies and source redistribution materials.

#### Scenario: Parallel task delivery
- **WHEN** multiple tasks edit and commit from their worktrees and one delivery conflicts
- **THEN** independent work, uncommitted data and delivery evidence remain available for resolution
