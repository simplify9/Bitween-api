import { describe, expect, it } from "vitest";
import { hourAgo } from "../dates";

/** A time known to the hour only reads as such: never "44m ago" for something that may be 9 minutes old. */
describe("hourAgo", () => {
  it("says this hour within the hour, and hours after it", () => {
    expect(hourAgo(new Date(Date.now() - 44 * 60_000).toISOString())).toBe("this hour");
    expect(hourAgo(new Date(Date.now() - 3 * 3_600_000).toISOString())).toBe("3h ago");
  });
});
