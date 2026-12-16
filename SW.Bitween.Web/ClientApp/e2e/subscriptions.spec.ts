import { test, expect } from "@playwright/test";
import { pickOption, signInAsAdmin, moreAction } from "./helpers";
import { SEED } from "./seed-data";

/**
 * What the pickers and stage cards call the two HTTP adapters once one is chosen. Each adapter's
 * manifest (SW.Bitween.NativeAdapters/HttpReceiver/adapter.json and its siblings) gives it a display name, and that is what is
 * shown; the id with "Native" stripped is only the fallback for an adapter that has none.
 */
const RECEIVER_LABEL = "HTTP poll";
const HANDLER_LABEL = "HTTP request";

test.beforeEach(async ({ page }) => {
  await signInAsAdmin(page);
});

test("scheduled job create, adapters, on/off, receive now, list, delete", async ({ page }) => {
  const name = `Playwright Job ${Date.now()}`;

  await page.goto("scheduled-jobs/new");
  await page.fill("#nj-name", name);

  // The information type is a searchable picker, and the stages below it are cards that open
  // in place - there is no wizard to "Continue" through any more.
  await pickOption(page, "Information type", new RegExp(SEED.informationType));
  await expect(page.getByRole("combobox", { name: "Information type" })).toHaveValue(new RegExp(SEED.informationType));

  // Source - open by default. Receiver adapter plus its one required prop.
  await pickOption(page, "receiver adapter", "NativeHttpReceiver");
  await expect(page.getByRole("combobox", { name: "receiver adapter" })).toHaveValue(RECEIVER_LABEL);
  await page.locator("#prop-Url").fill("https://example.com/feed");
  await expect(page.locator("#prop-Url")).toHaveValue("https://example.com/feed");

  // Collapse Source before opening Delivery: only one stage is open at a time, which is what
  // keeps #prop-Url unambiguous below.
  await page.getByRole("button", { name: "Close this step" }).click();

  // Delivery - handler adapter and its required prop (transformation stays "Passes through").
  // Only one stage is open at a time, so #prop-Url is unambiguous here.
  await page.getByRole("button", { name: /^Delivery/ }).click();
  await pickOption(page, "handler adapter", "NativeHttpHandler");
  await expect(page.getByRole("combobox", { name: "handler adapter" })).toHaveValue(HANDLER_LABEL);
  await page.locator("#prop-Url").fill("https://example.com/sink");
  await expect(page.locator("#prop-Url")).toHaveValue("https://example.com/sink");

  // "Enable immediately" is checked by default.
  await page.getByRole("button", { name: "Create job" }).click();

  // A job opens on its own canvas: its source, and its first route running what was just made.
  await expect(page).toHaveURL(/\/scheduled-jobs\/\d+$/);
  await expect(page.getByRole("heading", { name }).first()).toBeVisible();
  const state = page.getByRole("radiogroup", { name: "Running state" });
  await expect(state.getByRole("radio", { name: "Running" })).toBeChecked();
  // A job has no pause: it is on or off.
  await expect(state.getByRole("radio", { name: "Paused" })).toHaveCount(0);

  // Off and back on, applied on confirm rather than waiting for a save.
  await state.getByRole("radio", { name: "Off" }).click();
  await page.getByRole("dialog", { name: /^Turn .* off\?$/ }).getByRole("button", { name: "Turn off" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(state.getByRole("radio", { name: "Off" })).toBeChecked();

  await state.getByRole("radio", { name: "Running" }).click();
  await page.getByRole("dialog", { name: /^Turn .* on\?$/ }).getByRole("button", { name: "Turn on" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(state.getByRole("radio", { name: "Running" })).toBeChecked();

  // Receive now, from the toolbar.
  await page.getByRole("button", { name: "Receive now" }).click();
  await page.getByRole("dialog", { name: "Receive now?" }).getByRole("button", { name: "Receive now" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // Reload to prove the adapters persisted: the receiver under the job's Source, the handler on
  // the route's Delivery card.
  await page.reload();
  await expect(page.getByRole("combobox", { name: "receiver adapter" })).toHaveValue(RECEIVER_LABEL);
  await expect(page.locator("#prop-Url")).toHaveValue("https://example.com/feed");
  const delivery = page.getByRole("button", { name: /^Delivery/ }).first();
  await expect(delivery).toContainText(HANDLER_LABEL);

  // The jobs list has it, and opening it and deleting it lands back on the list.
  await page.goto("scheduled-jobs");
  const row = page.getByRole("row", { name: new RegExp(name) });
  await expect(row).toBeVisible({ timeout: 15000 });
  await expect(row.getByText("undefined")).toHaveCount(0);
  await row.getByText(name).first().click();
  await expect(page).toHaveURL(/\/scheduled-jobs\/\d+$/);
  await moreAction(page, "Delete");
  const deleting = page.getByRole("dialog", { name: "Delete this scheduled job?" });
  // It has a route, so the name is asked for.
  await deleting.getByRole("textbox").fill(name);
  await deleting.getByRole("button", { name: "Delete job" }).click();
  await expect(page).toHaveURL(/\/scheduled-jobs$/);
  await expect(page.getByText(name)).toHaveCount(0);
});
