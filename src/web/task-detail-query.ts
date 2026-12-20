import type { Query, QueryClient, QueryKey } from "@tanstack/react-query";
import type { TaskEvent } from "../shared/contracts";

export const taskDetailKey = (id?: string | null) => id === undefined ? ["task"] as const : ["task", id] as const;

// Only scheduling metadata for an existing project query. The timer is fixed
// from the first change, so sustained activity does not postpone reads forever.
const coalesceMs = 120;
type ReadState = {
  timer?: ReturnType<typeof setTimeout>;
  needed?: number;
  read?: { capture: (event: TaskEvent) => void };
};
const reads = new WeakMap<Query, ReadState>();

function queueRead(client: QueryClient, query: Query, state: ReadState, finishing = false) {
  if (!query.isActive()) {
    query.invalidate();
    return;
  }
  if ((!finishing && query.state.fetchStatus !== "idle") || state.timer !== undefined) return;
  state.timer = setTimeout(() => {
    state.timer = undefined;
    if (state.needed === undefined || client.getQueryCache().get(query.queryHash) !== query) return;
    if (!query.isActive()) {
      query.invalidate();
      return;
    }
    void client.invalidateQueries({ queryKey: query.queryKey, exact: true }, { cancelRefetch: false });
  }, coalesceMs);
}

/** Mark missing facts without creating a cache entry or superseding a read. */
export function scheduleEventRead(client: QueryClient, key: QueryKey, seq: number) {
  const query = client.getQueryCache().find({ queryKey: key });
  if (!query) return;
  const state = reads.get(query) ?? {};
  reads.set(query, state);
  state.needed = Math.max(state.needed ?? 0, seq);
  queueRead(client, query, state);
}

/** Capture authoritative facts received during a read, not a second data cache. */
export function captureReadEvent(client: QueryClient, key: QueryKey, event: TaskEvent) {
  const query = client.getQueryCache().find({ queryKey: key });
  if (query) reads.get(query)?.read?.capture(event);
}

export async function readWithEventChanges<T>(
  client: QueryClient, key: QueryKey, signal: AbortSignal, read: () => Promise<T>,
  coveredSeq: (response: T) => number | undefined, capture: (event: TaskEvent) => void,
): Promise<T> {
  const query = client.getQueryCache().find({ queryKey: key });
  if (!query) {
    signal.throwIfAborted();
    return read();
  }
  const state = reads.get(query) ?? {};
  reads.set(query, state);
  const current = { capture };
  state.read = current;
  if (state.timer !== undefined) clearTimeout(state.timer);
  state.timer = undefined;
  // Requests begun after a delivered event can already see the underlying
  // change. Only a change delivered during this read can require a tail read.
  state.needed = undefined;
  try {
    const response = await read();
    signal.throwIfAborted();
    const covered = coveredSeq(response);
    if (state.read === current && covered !== undefined && state.needed !== undefined && covered >= state.needed)
      state.needed = undefined;
    return response;
  } finally {
    if (state.read === current) {
      state.read = undefined;
      // Query commits the returned data after this function settles. Arm a
      // bounded tail for overlapping changes, then recheck demand at dispatch.
      if (!signal.aborted && state.needed !== undefined) queueRead(client, query, state, true);
    }
  }
}
