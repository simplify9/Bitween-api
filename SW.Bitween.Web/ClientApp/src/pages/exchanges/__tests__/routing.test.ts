import { describe, expect, it } from "vitest";
import type { ExchangeRow } from "../../../api";
import { routeName } from "../routing";

describe("what a delivery is called", () => {
  it("says a subscription is deleted rather than showing its number alone", () => {
    expect(routeName({ subscriptionId: 171, subscriptionName: null } as ExchangeRow)).toBe("Deleted subscription #171");
  });
});
