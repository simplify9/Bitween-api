import { describe, expect, it } from "vitest";
import { allFieldMappings, usedSourcePaths } from "../mappingTreeUtils";

const fields = [
  { id: "a", target: "id", source: "order.id" },
  { id: "b", target: "lines[*].sku", source: "" },
  { id: "c", target: "lines[*].qty", source: "" },
];
const list = {
  id: "l",
  source: "order.lines",
  target: "lines",
  alias: "line",
  mappings: [{ id: "m", target: "sku", source: "sku" }],
};

describe("fields of a list mapping", () => {
  it("reports the one the list leaves out, and counts the ones it writes", () => {
    const all = allFieldMappings(fields, [list]);
    expect(all.map((m) => [m.target, m.source])).toEqual([
      ["id", "order.id"],
      ["lines[*].sku", "sku"],
      ["lines[*].qty", ""],
    ]);
  });

  it("leaves a list of fixed items to itself", () => {
    const fixed = { ...list, mappings: [], fixedItems: [{ sku: "A" }] };
    expect(allFieldMappings(fields, [fixed]).map((m) => m.target)).toEqual(["id"]);
  });

  it("marks what the list reads as used in the source", () => {
    expect(usedSourcePaths([fields[0]], [list], false)).toContain("order.lines[*].sku");
  });
});
