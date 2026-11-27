## 1. Integration

- [x] 1.1 Inventory Git call paths, worktree ownership, SDK subprocesses, build and validation dependencies.
- [x] 1.2 Pin and verify the complete official assets, prepare either target securely with cache reuse, and inspect both distributions.
- [x] 1.3 Resolve and validate the relocatable runtime and isolate its child process environment.
- [x] 1.4 Route server Git and worktree transactions, validation scripts and fixtures through the native executor, preserving cancellation, output and exit semantics.
- [x] 1.5 Integrate SDK shells and child processes across Main, TaskLead and Worker; remove system Git discovery and installation guidance.
- [x] 1.6 Build target-specific release packages and automate native CI.

## 2. Release evidence

- [x] 2.1 Document the update procedure, compatibility, dynamic dependencies, notices and corresponding source distribution.
- [x] 2.2 Validate the extracted Linux x64 application, native worktrees, process/environment isolation, controlled transports and extensions; record sizes and evidence.
- [x] 2.3 Validate the extracted Windows x64 application, native worktrees, process/environment isolation, controlled transports and extensions; record sizes and evidence.

## 3. Verification fixes

- [x] 3.1 Detect changes to bundled helpers before dispatch in a running process and test a missing or replaced helper with an external alternative on PATH.
- [x] 3.2 Preserve user and repository http.sslCAInfo precedence over the relocatable Linux CA default and verify real HTTPS connections with private CA files.
