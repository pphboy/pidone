import { setTimeout as delay } from "node:timers/promises";

export type ModelAvailability = "waiting" | "recovered";
export type ModelTransportProgress = "request" | "response_headers" | "wait_503";

/** Retry only confirmed HTTP 503 responses, before handing a response to the SDK. */
export function modelRetryFetch(onAvailability?: (state: ModelAvailability) => void, fetcher: typeof fetch = fetch, timeoutMs = 600_000,
  onProgress?: (state: ModelTransportProgress) => void): typeof fetch {
  return async (input, init) => {
    // Buffer the SDK's JSON payload once. Repeated Request.clone() tees a stream;
    // early server responses can cancel that stream and make later clones unusable.
    const request = new Request(input, init);
    const signal = request.signal;
    const body = request.body ? await request.arrayBuffer() : undefined;
    let attempt = 0;
    for (;;) {
      signal.throwIfAborted();
      onProgress?.("request");
      // The SDK's outer timer must not include outage waits. Apply its usual
      // request deadline independently to each network attempt instead.
      const timeout = new AbortController();
      const timer = setTimeout(() => timeout.abort(new DOMException("Request timed out", "TimeoutError")), timeoutMs);
      let response: Response;
      try {
        const attemptSignal = AbortSignal.any([signal, timeout.signal]);
        response = await fetcher(new Request(request.url, {
          method: request.method, headers: request.headers, body: body?.slice(0),
          redirect: request.redirect, signal: attemptSignal,
        }), { signal: attemptSignal });
      } finally {
        clearTimeout(timer);
      }
      if (signal.aborted) {
        void response.body?.cancel().catch(() => {});
        signal.throwIfAborted();
      }
      if (response.status !== 503) {
        if (response.ok) onProgress?.("response_headers");
        if (attempt && response.ok) onAvailability?.("recovered");
        return response;
      }
      if (!attempt) onAvailability?.("waiting");
      onProgress?.("wait_503");
      const retryAfter = response.headers.get("retry-after")?.trim();
      let minimum = 0;
      if (retryAfter) {
        if (/^\d+$/.test(retryAfter)) minimum = Number(retryAfter) * 1000;
        else if (/^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{2} (?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{4} \d{2}:\d{2}:\d{2} GMT$/.test(retryAfter)) {
          const timestamp = Date.parse(retryAfter);
          if (Number.isFinite(timestamp)) minimum = Math.max(0, timestamp - Date.now());
        }
      }
      // Do not hold the failed body/connection while waiting.
      void response.body?.cancel().catch(() => {});
      const backoff = Math.min(30_000, 1000 * 2 ** Math.min(attempt++, 5));
      let remaining = Math.max(backoff, Number.isFinite(minimum) ? minimum : 0);
      // Node timers have a 32-bit limit; chunk exceptionally long Retry-After values.
      while (remaining > 0) {
        const chunk = Math.min(remaining, 2_147_483_647);
        await delay(chunk, undefined, { signal });
        remaining -= chunk;
      }
    }
  };
}
