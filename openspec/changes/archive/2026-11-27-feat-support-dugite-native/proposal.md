## Why

PiDone resolves Git from the host today. The program that creates a Task worktree, the helpers that deliver its commits, and the tools used by its Agents can therefore come from different installations.

## What Changes

- Ship the complete official Dugite-native distribution for Linux x64 and Windows x64 in target-specific PiDone packages.
- Resolve Git relative to PiDone, route engineering operations through one native execution entry point, and supply the same environment to SDK shells and child processes.
- Verify native worktree and delivery behavior, packaged offline operations, extension dependencies, integrity and relocation on the target operating systems.

## Capabilities

### New Capabilities

- `bundled-git-runtime` covers Git provenance, process environment, target distribution and acceptance.

### Modified Capabilities

None.

## Impact

Server process execution, validation fixtures, SDK integration, build and release scripts, installation requirements and third-party source distribution.
