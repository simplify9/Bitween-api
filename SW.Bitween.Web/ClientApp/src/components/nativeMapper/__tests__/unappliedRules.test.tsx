import { screen, within } from "@testing-library/react";
import { expect, it } from "vitest";
import { addFixedRule, mapperBackend, openWithSample } from "./editorHarness";

it("asks before saving rules the preview could not apply", { timeout: 20000 }, async () => {
  const backend = mapperBackend({ preview: () => ({ ruleErrors: [{ target: "(no target)", reason: "rule has no target" }] }) });
  const { user } = await openWithSample(backend);
  await addFixedRule(user, "a", "1");
  await screen.findAllByText(/rule has no target/, {}, { timeout: 5000 });

  await user.click(screen.getByRole("button", { name: "Save" }));

  const dialog = await screen.findByRole("dialog", { name: "Save rules that can't be applied?" });
  expect(backend.saves).toHaveLength(0);
  await user.click(within(dialog).getByRole("button", { name: "Save anyway" }));
  await expect.poll(() => backend.saves.length).toBe(1);
});
