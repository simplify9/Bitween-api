import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { TimeBars } from "../TimeBars";

describe("TimeBars", () => {
  // An svg takes the width of its viewBox unless told otherwise: 48 columns drew the line 48px wide.
  it("draws the comparison line across the whole chart", () => {
    const points = Array.from({ length: 48 }, (_, i) => ({ at: String(i), values: { done: 1 } }));
    const { container } = render(
      <TimeBars
        points={points}
        series={[{ key: "done", label: "Done", className: "bg-ok-600" }]}
        compare={{ label: "A week ago", values: points.map(() => 2) }}
        label={(at) => at}
        tick={(at) => at}
      />,
    );
    expect(container.querySelector("svg")!.style.width).toBe("calc(100% - 2.25rem)");
  });

  it("doesn't label two lines of an empty chart with the same number", () => {
    const { container } = render(
      <TimeBars points={[{ at: "1", values: {} }]} series={[{ key: "done", label: "Done", className: "bg-ok-600" }]} label={String} tick={String} />,
    );
    const marks = [...container.querySelectorAll("span.font-mono")].map((e) => e.textContent);
    expect(marks).toEqual(["2", "1"]);
  });

});
