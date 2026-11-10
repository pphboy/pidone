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
    observer.setOptions(evolutionQueryOptions(false));
    refreshEvolution(query, { ...event, kind: "delivery", data: { result: {} } });
    expect(fetcher).toHaveBeenCalledTimes(2);
  } finally { stop(); query.clear(); fetcher.mockRestore(); }
});
