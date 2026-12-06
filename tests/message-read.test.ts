import { afterEach, describe, expect, it, vi } from "vitest";
import { acknowledgePending, MESSAGE_READ_KEY, readAcknowledged } from "../src/web/message-read";

afterEach(() => vi.unstubAllGlobals());

describe("message acknowledgements", () => {
  it("restores IDs and only adds the known pending snapshot", () => {
    const data = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => data.set(key, value) });
    expect(readAcknowledged().size).toBe(0);
    const result = acknowledgePending(readAcknowledged(), ["a", "b"]);
    expect(result.saved).toBe(true);
    expect(readAcknowledged()).toEqual(new Set(["a", "b"]));
    expect(readAcknowledged().has("later")).toBe(false);
    acknowledgePending(result.ids, ["later"]);
    expect(readAcknowledged()).toEqual(new Set(["a", "b", "later"]));
    data.set(MESSAGE_READ_KEY, '{bad');
    expect(readAcknowledged().size).toBe(0);
    data.set(MESSAGE_READ_KEY, '["a", 1]');
    expect(readAcknowledged().size).toBe(0);
  });

  it("keeps the current page acknowledgement when storage fails", () => {
    vi.stubGlobal("localStorage", { getItem: () => { throw Error(); }, setItem: () => { throw Error(); } });
    const result = acknowledgePending(readAcknowledged(), ["a"]);
    expect(result.saved).toBe(false);
    expect(result.ids.has("a")).toBe(true);
  });
});
