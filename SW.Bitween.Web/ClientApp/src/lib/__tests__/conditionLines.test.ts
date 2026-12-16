import { describe, expect, it } from "vitest";
import { conditionLines } from "../match";

describe("conditionLines", () => {
  it("puts each clause on its own line and says whether all or any must hold", () => {
    expect(
      conditionLines({
        op: "or",
        children: [
          { path: "$.status", op: "oneOf", values: ["DELIVERED"] },
          { op: "and", children: [{ path: "$.awb", op: "exists", values: [] }, { path: "$.cod", op: "notExists", values: [] }] },
        ],
      }),
    ).toEqual({ joiner: "any of", lines: ["status is DELIVERED", "(awb has a value and cod has no value)"] });
  });

  it("reads through a group that holds only one group, and has no lines for an empty filter", () => {
    const inner = { op: "and" as const, children: [{ path: "$.a", op: "oneOf" as const, values: ["1"] }, { path: "$.b", op: "oneOf" as const, values: ["2"] }] };
    expect(conditionLines({ op: "or", children: [inner] })).toEqual({ joiner: "all of", lines: ["a is 1", "b is 2"] });
    expect(conditionLines(null)).toEqual({ joiner: null, lines: [] });
  });
});
