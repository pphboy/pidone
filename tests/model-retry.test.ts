import { describe, expect, it, vi } from "vitest";
import { modelRetryFetch } from "../src/server/model-retry.js";

describe("model request retry transport", () => {
  it("retries only the failed request serially and reports one wait and recovery", async () => {
    vi.useFakeTimers();
    try {
      const events: string[] = [];
      const requests: Request[] = [];
      const fetcher: typeof fetch = async (input) => {
        requests.push(input as Request);
        return requests.length <= 4 ? new Response("unavailable", { status: 503 }) : new Response("ok");
      };
      const request = modelRetryFetch(state => events.push(state), fetcher)("http://localhost/model", { method: "POST", body: "context" });
      for (const ms of [1000, 2000, 4000, 8000]) await vi.advanceTimersByTimeAsync(ms);
      expect((await request).status).toBe(200);
      expect(requests).toHaveLength(5);
      expect(new Set(requests).size).toBe(5);
      expect(events).toEqual(["waiting", "recovered"]);
    } finally { vi.useRealTimers(); }
  });

  it("honors Retry-After and aborts a wait without another request", async () => {
    vi.useFakeTimers();
    try {
      const controller = new AbortController();
      const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 503, headers: { "retry-after": "60" } }));
      const request = modelRetryFetch(undefined, fetcher)("http://localhost", { signal: controller.signal });
      const rejected = expect(request).rejects.toMatchObject({ name: "AbortError" });
      await vi.advanceTimersByTimeAsync(59_999);
      expect(fetcher).toHaveBeenCalledTimes(1);
      controller.abort();
      await rejected;
      await vi.runAllTimersAsync();
      expect(fetcher).toHaveBeenCalledTimes(1);
    } finally { vi.useRealTimers(); }
  });

  it("limits each in-flight attempt without counting outage waits", async () => {
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockImplementationOnce(async (_input, init) => new Promise((_resolve, reject) => {
        init!.signal!.addEventListener("abort", () => reject(init!.signal!.reason));
      }));
    const request = modelRetryFetch(undefined, fetcher, 50)("http://localhost");
    await expect(request).rejects.toMatchObject({ name: "TimeoutError" });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("passes non-503 through without retries even if text says 503", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response("503", { status: 400 }));
    const events = vi.fn();
    const response = await modelRetryFetch(events, fetcher)("http://localhost");
    expect(response.status).toBe(400);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(events).not.toHaveBeenCalled();
  });
});
