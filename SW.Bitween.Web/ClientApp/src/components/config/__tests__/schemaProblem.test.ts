import { describe, expect, it } from "vitest";
import { schemaProblem } from "../informationTypeDraft";

const of = (validationSchema: string) => schemaProblem({ format: "Json", validationSchema });

describe("a schema with a type JSON Schema doesn't have", () => {
  it("is named, however deep", () => {
    expect(of('{"type":"nope"}')).toContain("'nope' is not a type");
    expect(of('{"properties":{"a":{"items":{"type":["string","text"]}}}}')).toContain("'text'");
  });

  it("is not what a property called type, a good schema or broken JSON are", () => {
    expect(of('{"type":"object","properties":{"type":{"type":"string"}},"required":["type"]}')).toBeNull();
    expect(of('{"enum":[{"type":"nope"}]}')).toBeNull();
    expect(of("{")).toBeNull();
    expect(of("")).toBeNull();
  });
});
