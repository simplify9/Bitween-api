import { describe, expect, it } from "vitest";
import { isNewResponseSubscriptionId, newResponseSubscriptionId } from "../model";

describe("newResponseSubscriptionId", () => {
  it("gives each new response subscription its own id, whatever hop it sits on", () => {
    const first = newResponseSubscriptionId([9, 20, -1]);
    const second = newResponseSubscriptionId([9, 20, -1, first]);
    expect(isNewResponseSubscriptionId(first)).toBe(true);
    expect(isNewResponseSubscriptionId(second)).toBe(true);
    expect(second).not.toBe(first);
    // Below the one stand-in a route's own new subscription uses, never on it.
    expect(newResponseSubscriptionId([])).toBe(-10);
  });
});
