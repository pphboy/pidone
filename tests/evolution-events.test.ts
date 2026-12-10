import { expect, it, vi } from "vitest";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { evolutionQueryOptions, refreshEvolution } from "../src/web/api.js";
import type { TaskEvent } from "../src/shared/contracts.js";

it("loads only when enabled, refreshes task facts, and ignores streamed tool activity", async () => {
  const query = new QueryClient();
  const fetcher = vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
    new Response(JSON.stringify({ projectTipId: null, updates: [], tasks: [] })),
  );
  const observer = new QueryObserver(query, evolutionQueryOptions(false));
  const stop = observer.subscribe(() => {});
  const event: TaskEvent = {
    seq: 1, taskId: "T-query", sessionId: null, actorId: null, role: null, model: null,
    kind: "task", summary: "状态变化", createdAt: new Date().toISOString(), data: { task: { id: "T-query" } },
  };
  try {
    expect(fetcher).not.toHaveBeenCalled();
    observer.setOptions(evolutionQueryOptions(true));
    await vi.waitFor(() => expect(observer.getCurrentResult().isSuccess).toBe(true));
    expect(fetcher).toHaveBeenCalledTimes(1);
    refreshEvolution(query, event);
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(observer.getCurrentResult().isFetching).toBe(false));
    refreshEvolution(query, { ...event, kind: "tool", data: { phase: "update", output: "stream" } });
    expect(fetcher).toHaveBeenCalledTimes(2);
    // A timing-only task patch must not reload history or re-layout the view.
    refreshEvolution(query, { ...event, data: { task: { id: "T-query", elapsed: { state: "recorded", revision: 2, accumulatedMs: 1_000, runningSince: null } } } });
    expect(fetcher).toHaveBeenCalledTimes(2);
    // A lifecycle patch that also carries timing still refreshes as before.
    refreshEvolution(query, { ...event, data: { task: { id: "T-query", status: "paused", elapsed: { state: "recorded", revision: 3, accumulatedMs: 2_000, runningSince: null } } } });
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(3));
    await vi.waitFor(() => expect(observer.getCurrentResult().isFetching).toBe(false));
    observer.setOptions(evolutionQueryOptions(false));
    refreshEvolution(query, { ...event, kind: "delivery", data: { result: {} } });
    expect(fetcher).toHaveBeenCalledTimes(3);
  } finally { stop(); query.clear(); fetcher.mockRestore(); }
});
