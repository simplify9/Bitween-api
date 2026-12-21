import { expect, type Page } from "@playwright/test";
import { pickOption } from "./helpers";
import { SEED } from "./seed-data";

/**
 * A scheduled job as a person makes one now: on its canvas before it exists - a name, the seeded
 * information type, an HTTP source - then, once Create has made it, a route running a new subscription with an HTTP delivery. The
 * job is made off; `turnOn` switches it on. `source` and `delivery` fill each adapter's fields.
 */
export async function createJobWithRoute(
  page: Page,
  name: string,
  { source, delivery }: { source: (page: Page) => Promise<void>; delivery: (page: Page) => Promise<void> },
) {
  await page.goto("scheduled-jobs/new");
  await page.fill("#nj-name", name);
  await pickOption(page, "Information type", new RegExp(SEED.informationType));
  await pickOption(page, "receiver adapter", "NativeHttpReceiver");
  await source(page);
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await page.waitForURL(/\/scheduled-jobs\/\d+$/, { timeout: 15000 });

  await page.getByRole("button", { name: "Add route" }).first().click();
  await page.getByRole("button", { name: "New subscription" }).first().click();
  await page.getByPlaceholder("e.g. Coral orders to SAP").fill(`${name} route`);
  await page.getByRole("button", { name: /^Delivery/ }).filter({ hasText: "Needed" }).first().click();
  await pickOption(page, "handler adapter", "NativeHttpHandler");
  await delivery(page);
  await page.getByRole("button", { name: "Create route" }).click();
  await page.waitForURL(/\/scheduled-jobs\/\d+\?.*route=\d+/, { timeout: 15000 });
}

/** On, from the job's run-state switch, confirmed. */
export async function turnOn(page: Page) {
  const state = page.getByRole("radiogroup", { name: "Running state" });
  await state.getByRole("radio", { name: "Running" }).click();
  await page.getByRole("dialog", { name: /^Turn .* on\?$/ }).getByRole("button", { name: "Turn on" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(state.getByRole("radio", { name: "Running" })).toBeChecked();
}
