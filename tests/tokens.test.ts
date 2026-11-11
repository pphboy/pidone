import { describe, it, expect } from "vitest";
import { formatToken } from "../src/web/tokens.js";

describe("token display formatting", () => {
  it.each([
    [0, "0"],
    [999, "999"],
    [1000, "1K"],
    [45000, "45K"],
    [92000, "92K"],
    [200000, "200K"],
    [500000, "500K"],
    [999994, "999.99K"],
    [999995, "1M"],
    [1005000, "1.01M"],
    [1085000, "1.09M"],
    [1100000, "1.1M"],
    [1240000, "1.24M"],
    [1250000, "1.25M"],
    [2482000, "2.48M"],
    [1000000000, "1B"],
    [1234567890, "1.23B"],
    [999999999, "1B"],
  ])("formats %i as %s", (value, expected) => {
    expect(formatToken(value)).toBe(expected);
  });

  it("keeps signs and leaves unknown values to the caller", () => {
    expect(formatToken(-1000)).toBe("-1K");
    expect(formatToken(null)).toBeNull();
    expect(formatToken(undefined)).toBeNull();
  });
});
