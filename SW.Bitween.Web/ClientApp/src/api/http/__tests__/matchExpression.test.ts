import { describe, expect, it } from "vitest";
import { matchSummary } from "../../../lib/match";
import { type RawMatchSpec, toMatchGroup, toRawMatchExpression } from "../matchExpression";

describe("exists / not_exists conditions", () => {
  const wire: RawMatchSpec = {
    type: "and",
    left: { type: "not_exists", path: "NOZZLEID" },
    right: { type: "exists", path: "VENDNAME" },
  };

  it("read as conditions with no values and go back out with a path alone", () => {
    const group = toMatchGroup(wire);

    expect(group).toEqual({
      op: "and",
      children: [
        { op: "notExists", path: "NOZZLEID", values: [] },
        { op: "exists", path: "VENDNAME", values: [] },
      ],
    });
    expect(toRawMatchExpression(group)).toEqual(wire);
  });

  it("drop values left over from an operator that had them", () => {
    expect(
      toRawMatchExpression({ op: "and", children: [{ op: "exists", path: "NOZZLEID", values: ["7"] }] }),
    ).toEqual({ type: "exists", path: "NOZZLEID" });
  });

  it("read in the summary as having a value or not", () => {
    expect(matchSummary(toMatchGroup(wire))).toBe("NOZZLEID has no value and VENDNAME has a value");
  });
});
