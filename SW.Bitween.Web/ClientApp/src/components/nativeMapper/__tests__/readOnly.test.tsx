import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { renderApp } from "../../../__tests__/support/renderApp";
import { SAMPLE, SUBSCRIPTION_ID, expectPreview, fill, mapperBackend } from "./editorHarness";

const VIEWER = ["subscriptions.view"];
// Previewing can fill in global values, so the server previews only for a role that creates or edits.
const VIEWER_WHO_CREATES = ["subscriptions.view", "subscriptions.create"];

/** A role that sees subscriptions but can't change them: the same editor, read only. */
const RULES = JSON.stringify({
  version: 1,
  sourceFormat: "json",
  targetFormat: "json",
  fields: [{ target: ["customer"], from: { kind: "path", path: "order.customer" } }],
  lists: [],
});

describe("the mapping editor for a role that can't change it", { timeout: 20000 }, () => {
  it("shows the rules with nothing that changes or saves them, and previews for a role the server previews for", async () => {
    const backend = mapperBackend({
      mapperProperties: { MappingRules: RULES },
      preview: () => ({ outputDocument: '{\n  "customer": "Ali"\n}' }),
    });
    const { user } = renderApp(`/subscriptions/${SUBSCRIPTION_ID}/mapper`, {
      as: { permissions: VIEWER_WHO_CREATES },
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

  it("asks for no preview for a role that only views", async () => {
    const backend = mapperBackend({ mapperProperties: { MappingRules: RULES } });
    const { user } = renderApp(`/subscriptions/${SUBSCRIPTION_ID}/mapper`, { as: { permissions: VIEWER }, handlers: backend.handlers });

    expect(await screen.findByText("Read only", {}, { timeout: 5000 })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Hide the preview" })).not.toBeInTheDocument();
    await fill(user, screen.getByRole("textbox", { name: "Sample source document" }), JSON.stringify(SAMPLE));
    await new Promise((r) => setTimeout(r, 700));
    expect(backend.previews).toHaveLength(0);
  });

  it("doesn't open the older editor, which has no read-only mode", async () => {
    const backend = mapperBackend({ mapperProperties: { MappingRules: RULES } });
    renderApp(`/subscriptions/${SUBSCRIPTION_ID}/mapper?mapper=NativeJSONMapper`, { as: { permissions: VIEWER }, handlers: backend.handlers });
    expect(await screen.findByText(/older mapping editor/, {}, { timeout: 5000 })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Save" })).not.toBeInTheDocument();
  });
});
