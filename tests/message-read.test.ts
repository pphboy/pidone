import { afterEach, describe, expect, it, vi } from "vitest";
import { acknowledgePending, messageReadKey, readAcknowledged } from "../src/web/message-read";

afterEach(() => vi.unstubAllGlobals());

const project = "P-000000000001";
const MESSAGE_READ_KEY = messageReadKey(project);

describe("message acknowledgements", () => {
  it("restores IDs and only adds the known pending snapshot", () => {
    const data = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => data.set(key, value) });
    expect(readAcknowledged(project).size).toBe(0);
    const result = acknowledgePending(readAcknowledged(project), ["a", "b"], project);
    expect(result.saved).toBe(true);
    expect(readAcknowledged(project)).toEqual(new Set(["a", "b"]));
    expect(readAcknowledged(project).has("later")).toBe(false);
    acknowledgePending(result.ids, ["later"], project);
    expect(readAcknowledged(project)).toEqual(new Set(["a", "b", "later"]));
    expect(readAcknowledged("P-000000000002").size).toBe(0);
    data.set(MESSAGE_READ_KEY, '{bad');
    expect(readAcknowledged(project).size).toBe(0);
    data.set(MESSAGE_READ_KEY, '["a", 1]');
    expect(readAcknowledged(project).size).toBe(0);
  });

  it("keeps the current page acknowledgement when storage fails", () => {
    vi.stubGlobal("localStorage", { getItem: () => { throw Error(); }, setItem: () => { throw Error(); } });
    const result = acknowledgePending(readAcknowledged(project), ["a"], project);
    expect(result.saved).toBe(false);
    expect(result.ids.has("a")).toBe(true);
  });
});
