import { afterEach, describe, expect, it, vi } from "vitest";
import type { TaskElapsed } from "../src/shared/contracts";
import { translate } from "../src/web/i18n";
import { elapsedMessages } from "../src/web/i18n/elapsed.messages";
import {
  createTaskElapsedClock,
  elapsedClock,
  elapsedDuration,
  elapsedSeconds,
  isTaskElapsedRunning,
  readTaskElapsed,
} from "../src/web/task-elapsed";

const recorded = (accumulatedMs: number, runningSince: string | null = null): TaskElapsed => ({
  state: "recorded",
  revision: 1,
  accumulatedMs,
  runningSince,
});
const startedAt = "2026-01-01T00:00:00.000Z";
const startedAtMs = Date.parse(startedAt);

describe("task elapsed presentation", () => {
  afterEach(() => vi.useRealTimers());

  it("floors to whole seconds and preserves a recorded zero", () => {
    expect(elapsedSeconds(1_999)).toBe(1);
    expect(elapsedClock(0)).toBe("00:00:00");
    const reading = readTaskElapsed(recorded(0), startedAtMs + 60_000);
    expect(reading).toMatchObject({ state: "recorded", milliseconds: 0, seconds: 0, running: false });
    expect(elapsedDuration(0, "zh-CN")).toBe("0秒");
    expect(elapsedDuration(0, "en")).toBe("0 sec");
  });

  it("formats beyond 24 hours without wrapping", () => {
    const milliseconds = ((26 * 3600) + (3 * 60) + 4) * 1000;
    expect(elapsedClock(milliseconds)).toBe("26:03:04");
    expect(elapsedDuration(milliseconds, "zh-CN")).toBe("26小时 3分 4秒");
    expect(elapsedDuration(milliseconds, "en")).toBe("26 hr 3 min 4 sec");
  });

  it("projects the running anchor and freezes once it is cleared", () => {
    const running = readTaskElapsed(recorded(5_000, startedAt), startedAtMs + 2_000);
    expect(running).toMatchObject({ state: "recorded", milliseconds: 7_000, seconds: 7, running: true });
    expect(isTaskElapsedRunning(recorded(5_000, startedAt))).toBe(true);
    const settled = readTaskElapsed(recorded(7_000), startedAtMs + 60_000);
    expect(settled).toMatchObject({ state: "recorded", milliseconds: 7_000, seconds: 7, running: false });
    expect(isTaskElapsedRunning(recorded(7_000))).toBe(false);
  });

  it("ignores an invalid anchor instead of counting from it", () => {
    expect(readTaskElapsed(recorded(5_000, "not-a-time"), startedAtMs + 60_000))
      .toMatchObject({ state: "recorded", milliseconds: 5_000, running: false });
    expect(isTaskElapsedRunning(recorded(5_000, "not-a-time"))).toBe(false);
  });

  it("keeps not-started and unrecorded tasks distinct from zero", () => {
    expect(readTaskElapsed(undefined, startedAtMs)).toMatchObject({ state: "not-recorded", milliseconds: null, seconds: null });
    expect(readTaskElapsed({ state: "not-started", revision: 3 }, startedAtMs))
      .toMatchObject({ state: "not-started", milliseconds: null, seconds: null, running: false });
  });

  it("freezes on disconnect and advances again on reconnect", () => {
    vi.useFakeTimers();
    let now = 10_000;
    const clock = createTaskElapsedClock(() => now);
    const seen: number[] = [];
    const unsubscribe = clock.subscribe(() => seen.push(clock.getNow()));
    expect(clock.getNow()).toBe(10_000);

    now = 11_000;
    vi.advanceTimersByTime(1_000);
    expect(clock.getNow()).toBe(11_000);
    expect(seen.at(-1)).toBe(11_000);

    clock.setConnected(false);
    now = 21_000;
    vi.advanceTimersByTime(10_000);
    expect(clock.getNow()).toBe(11_000);
    expect(seen.at(-1)).toBe(11_000);

    clock.setConnected(true);
    expect(clock.getNow()).toBe(21_000);
    now = 22_000;
    vi.advanceTimersByTime(1_000);
    expect(clock.getNow()).toBe(22_000);
    unsubscribe();
  });

  it("keeps the bilingual label and pause wording", () => {
    expect(translate("zh-CN", elapsedMessages, "label")).toBe("累计执行时长");
    expect(translate("zh-CN", elapsedMessages, "pauseNote")).toBe("暂停不计");
    expect(translate("en", elapsedMessages, "label")).toBe("Cumulative run time");
    expect(translate("en", elapsedMessages, "pauseNote")).toBe("Pauses excluded");
  });
});
