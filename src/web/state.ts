import { create } from "zustand";
import { persist } from "zustand/middleware";
interface UIState {
  sessionId: string | null;
  drafts: Record<string, string>;
  expanded: boolean;
  height: number;
  offset: { x: number; y: number };
  showSessions: boolean;
  selectedTask: string | null;
  tree: boolean;
  streams: Record<string, string>;
  set(patch: Partial<UIState>): void;
  draft(id: string, value: string): void;
  delta(id: string, value: string): void;
  clearStream(id: string): void;
}
export const useUI = create<UIState>()(
  persist(
    (set) => ({
      sessionId: null,
      drafts: {},
      expanded: false,
      height: 420,
      offset: { x: 0, y: 0 },
      showSessions: false,
      selectedTask: null,
      tree: false,
      streams: {},
      set: (patch) => set(patch),
      draft: (id, value) =>
        set((state) => ({ drafts: { ...state.drafts, [id]: value } })),
      delta: (id, value) =>
        set((state) => ({
          streams: {
            ...state.streams,
            [id]: (state.streams[id] ?? "") + value,
          },
        })),
      clearStream: (id) =>
        set((state) => {
          const streams = { ...state.streams };
          delete streams[id];
          return { streams };
        }),
    }),
    {
      name: "pidone-ui",
      partialize: (state) => ({
        sessionId: state.sessionId,
        drafts: state.drafts,
        expanded: state.expanded,
        height: state.height,
        offset: state.offset,
      }),
    },
  ),
);
