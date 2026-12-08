import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { addPathRule, expectSent, fill, mapperBackend, openDetail, openWithSample } from "./editorHarness";

/**
 * A rule written only when a field says so, and a transform whose other value is read rather than
 * typed - what a template's {{ if }} and {{ a * b }} become. What the engine does with them is
 * DocumentMapperTests and TransformsTests; this is that the panel sends what it shows.
 */

const last = <T,>(items: T[]) => items[items.length - 1];

describe("conditions and second values", { timeout: 20000 }, () => {
  it("writes a field only when a condition holds, and something else otherwise", async () => {
    const backend = mapperBackend();
    const { user } = await openWithSample(backend);

    await addPathRule(user, "customer", "order.customer");
    await openDetail(user, "customer");
    await user.click(screen.getByRole("checkbox", { name: "Only write it when a field says so" }));
    await fill(user, screen.getByRole("textbox", { name: "Condition field" }), "order.net");
    await user.selectOptions(screen.getByRole("combobox", { name: "Condition comparison" }), "greaterThan");
    await fill(user, screen.getByRole("textbox", { name: "Condition value" }), "50");

    await expectSent(backend, {
      fields: [{ target: ["customer"], when: { field: "order.net", operator: "greaterThan", value: "50" } }],
    });
    expect(backend.lastPreview()!.rules.fields[0].otherwise).toBeUndefined();
    expect(screen.getByText("if")).toHaveAttribute("title", expect.stringContaining("order.net > 50"));

    await user.click(within(screen.getByRole("radiogroup", { name: "What is written otherwise" })).getByRole("radio", { name: "Fixed" }));
    await fill(user, last(screen.getAllByRole("textbox", { name: "Fixed value" })), "nobody");
    await expectSent(backend, { fields: [{ otherwise: { kind: "fixed", value: "nobody" } }] });

    // Asking whether it has a value compares with nothing, so the box for one goes.
    await user.selectOptions(screen.getByRole("combobox", { name: "Condition comparison" }), "isNotEmpty");
    expect(screen.queryByRole("textbox", { name: "Condition value" })).not.toBeInTheDocument();
    await waitFor(() => expect(backend.lastPreview()!.rules.fields[0].when).toEqual({ field: "order.net", operator: "isNotEmpty" }));

    await user.click(screen.getByRole("checkbox", { name: "Only write it when a field says so" }));
    await waitFor(() => expect(backend.lastPreview()!.rules.fields[0].when).toBeUndefined());
    expect(backend.lastPreview()!.rules.fields[0].otherwise).toBeUndefined();
  });

  it("multiplies by a typed number, or by another field", async () => {
    const backend = mapperBackend();
    const { user } = await openWithSample(backend);

    await addPathRule(user, "total", "order.net");
    await openDetail(user, "total");
    await user.selectOptions(screen.getByRole("combobox", { name: "Transform" }), "multiply");
    const by = () => screen.getByRole("radiogroup", { name: "Multiply - By" });

    await fill(user, last(screen.getAllByRole("textbox", { name: "Fixed value" })), "1.16");
    await expectSent(backend, { fields: [{ transform: { fn: "multiply", by: 1.16 } }] });

    await user.click(within(by()).getByRole("radio", { name: "Source" }));
    await fill(user, last(screen.getAllByRole("combobox", { name: "Source field" })), "order.net");
    await expectSent(backend, {
      fields: [{ transform: { fn: "multiply", byFrom: { kind: "path", path: "order.net" } } }],
    });
    // One or the other: the engine refuses both.
    expect(backend.lastPreview()!.rules.fields[0].transform).not.toHaveProperty("by");
  });

  it("joins another field with a separator", async () => {
    const backend = mapperBackend();
    const { user } = await openWithSample(backend);

    await addPathRule(user, "name", "order.customer");
    await openDetail(user, "name");
    await user.selectOptions(screen.getByRole("combobox", { name: "Transform" }), "concat");
    await user.click(within(screen.getByRole("radiogroup", { name: "Append text or a field - Append" })).getByRole("radio", { name: "Source" }));
    await fill(user, last(screen.getAllByRole("combobox", { name: "Source field" })), "order.net");
    await fill(user, screen.getByRole("textbox", { name: "Append text or a field - Separator" }), " ");

    await expectSent(backend, {
      fields: [{ transform: { fn: "concat", withFrom: { kind: "path", path: "order.net" }, separator: " " } }],
    });
  });
});
