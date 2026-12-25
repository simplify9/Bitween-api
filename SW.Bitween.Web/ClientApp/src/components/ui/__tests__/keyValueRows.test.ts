import { expect, test } from "vitest";
import { rowsProblem } from "../keyValueRows";

test("two rows with one name, in any case, can't be saved: one of the values would be lost", () => {
  expect(rowsProblem([{ key: "Host", value: "a" }, { key: "host ", value: "b" }])).toBe(
    "host is there twice. Rename or remove one.",
  );
});

test("a value with no name can't be saved, an empty row can", () => {
  expect(rowsProblem([{ key: " ", value: "a" }])).toBe("A value has no name. Name it or remove the row.");
  expect(rowsProblem([{ key: "", value: "" }, { key: "Host", value: "a" }])).toBeUndefined();
});
