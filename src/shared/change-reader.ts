/** A read-only view of one registered OpenSpec change source. */
export type ChangeDirectory = {
  source: "worktree" | "archive" | "proposal";
  version: string;
  files: { path: string }[];
  trackedPath: string | null;
  limited: boolean;
  legacy?: boolean;
};

/** A single file from a Change source. Protected or unsupported content stays unavailable. */
export type ChangeFile = { path: string } & (
  | { kind: "markdown" | "text"; content: string }
  | { kind: "image"; mimeType: string; base64: string }
  | {
      kind: "unavailable";
      reason: "unsupported" | "too-large" | "unreadable";
    }
);

/**
 * Shared limits for directory enumeration and body reads. Proposal snapshots
 * use the same values so published previews and task reads stay comparable.
 */
export const changeReaderLimits = {
  maxEntries: 1000,
  maxDepth: 32,
  maxTextBytes: 1024 * 1024,
  maxImageBytes: 5 * 1024 * 1024,
} as const;

/** Reusable publication budget for proposal snapshots (TODO 1.2). */
export const changeSnapshotLimits = {
  maxEntries: changeReaderLimits.maxEntries,
  maxBytes: 16 * 1024 * 1024,
} as const;

export interface ChangeReadLimits {
  maxEntries: number;
  maxDepth: number;
  maxTextBytes: number;
  maxImageBytes: number;
}
