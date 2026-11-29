import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { renderApp } from "../../../__tests__/support/renderApp";
import { SAMPLE, SUBSCRIPTION_ID, expectPreview, fill, mapperBackend } from "./editorHarness";

/** A role that sees subscriptions but can't change them: the same editor, read only. */
const RULES = JSON.stringify({
  version: 1,
  sourceFormat: "json",
  targetFormat: "json",
  fields: [{ target: ["customer"], from: { kind: "path", path: "order.customer" } }],
  lists: [],
});

describe("the mapping editor for a role that can't change it", { timeout: 20000 }, () => {
  it("shows the rules with nothing that changes or saves them, and still previews a pasted document", async () => {
    const backend = mapperBackend({
      mapperProperties: { MappingRules: RULES },
      preview: () => ({ outputDocument: '{\n  "customer": "Ali"\n}' }),
    });
    const { user } = renderApp(`/subscriptions/${SUBSCRIPTION_ID}/mapper`, {
      as: { permissions: ["subscriptions.view"] },
      handlers: backend.handlers,
    });

    expect(await screen.findByText("Read only", {}, { timeout: 5000 })).toBeVisible();
    expect(screen.getByRole("textbox", { name: "Output field name" })).toBeDisabled();
    expect(screen.getByRole("combobox", { name: "Source field" })).toBeDisabled();
    for (const name of ["Save", "Add a field", "Clear all the rules", "Undo"])
      expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();

    await fill(user, screen.getByRole("textbox", { name: "Sample source document" }), JSON.stringify(SAMPLE));
    await expectPreview('"customer": "Ali"');

    // The keyboard can't save either.
    await user.keyboard("{Control>}s{/Control}");
    expect(backend.saves).toHaveLength(0);
  });
});
