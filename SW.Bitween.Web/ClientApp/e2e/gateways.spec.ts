import { test, expect } from "@playwright/test";
import { pickOption, signInAsAdmin, moreAction } from "./helpers";
import { SEED } from "./seed-data";

/** A seeded partner, used for the attachment this test makes and then removes. */
const PARTNER = SEED.partner;

test.beforeEach(async ({ page }) => {
  await signInAsAdmin(page);
});

test("API gateway: create, add a caller, add a route with its own subscription on the canvas, delete", async ({ page }) => {
  const name = `Playwright API GW ${Date.now()}`;

  await page.goto("api-gateways/new");
  await page.fill("#nag-name", name);
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await expect(page).toHaveURL(/\/api-gateways\/\d+$/);
  // The name heads the page and, with nothing selected, the panels under the canvas.
  await expect(page.getByRole("heading", { name }).first()).toBeVisible();

  // Nothing selected: the gateway's own panels, Callers first. A caller is a partner allowed to
  // call, and what it sends - the type its routes' subscriptions carry.
  await page.getByRole("button", { name: "Add caller" }).click();
  const dialog = page.getByRole("dialog", { name: "Add a caller" });
  // In the dialog: the canvas has a Partner filter of its own behind it.
  await pickOption(page, "Partner", new RegExp(PARTNER), dialog);
  await pickOption(page, "Information type", new RegExp(SEED.informationType), dialog);
  await dialog.getByRole("button", { name: "Add caller" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("button", { name: `Edit ${PARTNER}` })).toBeVisible();

  // A route, built on the canvas like a bus gateway's: it brings its own subscription, whose
  // delivery is a node on the same canvas, and "Create route" saves the lot.
  await page.getByRole("button", { name: /^Add (a |the first )?route/ }).first().click();
  await expect(page).toHaveURL(/\/api-gateways\/\d+\?route=new/);
  const subscriptionName = `Playwright GW Subscription ${Date.now()}`;
  await page.getByRole("button", { name: "New subscription" }).click();
  await page.fill("#bs-int-name", subscriptionName);
  await page.getByRole("button", { name: /^Delivery/ }).click();
  await pickOption(page, "handler adapter", "NativeHttpHandler");
  await page.locator("#prop-Url").fill("https://example.com/sink");
  await expect(page.locator("#prop-Url")).toHaveValue("https://example.com/sink");
  await page.getByRole("button", { name: "Create route" }).click();
  await expect(page).toHaveURL(/\/api-gateways\/\d+\?.*route=\d+/);

  // Reload to prove it round-tripped: the route is drawn for every caller, running the new subscription.
  await page.reload();
  await expect(page.getByText(subscriptionName).first()).toBeVisible();
  await expect(page.getByText(/For every caller/).first()).toBeVisible();

  await moreAction(page, "Delete");
  const deleting = page.getByRole("dialog", { name: "Delete this API gateway?" });
  // It still has a route, so the name is asked for.
  await deleting.getByRole("textbox").fill(name);
  await deleting.getByRole("button", { name: "Delete gateway" }).click();
  await expect(page).toHaveURL(/\/api-gateways$/);
});

test("Bus gateway: create, add route with match expression, edit route, remove, delete", async ({ page }) => {
  const name = `Playwright Bus GW ${Date.now()}`;

  await page.goto("bus-gateways/new");
  await page.fill("#nbg-name", name);
  // Bus-enabled types only, and this one is the one no seeded gateway already listens for.
  await pickOption(page, "Information type", new RegExp(SEED.busInformationType));
  await expect(page.getByRole("combobox", { name: "Information type" })).toHaveValue(new RegExp(SEED.busInformationType));
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await expect(page).toHaveURL(/\/bus-gateways\/\d+$/);
  // The name heads the page and, with nothing selected, the panels under the canvas.
  await expect(page.getByRole("heading", { name }).first()).toBeVisible();

  // Routes are built on the gateway's own canvas now - no separate add-route page, and no
  // wizard: the route, its subscription and that subscription's delivery are all edited in
  // place, and "Create route" saves the lot.
  // The canvas's Add route, under the source.
  await page.getByRole("button", { name: /^Add (a |the first )?route/ }).first().click();
  await expect(page).toHaveURL(/\/bus-gateways\/\d+\?route=new/);

  // A new route opens on its own node, which is where its filter lives. Filters match on the
  // information type's promoted properties, which the seed gives this type.
  const { path, key } = SEED.busFilterProperty;
  await page.getByRole("button", { name: "Add a filter" }).click();
  await page.getByRole("combobox", { name: "Property" }).selectOption(path);
  await page.getByRole("textbox", { name: "Values" }).fill("DHL");

  // No partner: the route runs without {{partner.…}} values.
  const subscriptionName = `Playwright Bus Subscription ${Date.now()}`;
  await page.getByRole("button", { name: "New subscription" }).click();
  await page.fill("#bs-int-name", subscriptionName);

  // Its delivery is a node on the same canvas.
  await page.getByRole("button", { name: /^Delivery/ }).click();
  await pickOption(page, "handler adapter", "NativeHttpHandler");
  await page.locator("#prop-Url").fill("https://example.com/sink");
  await expect(page.locator("#prop-Url")).toHaveValue("https://example.com/sink");

  await page.getByRole("button", { name: "Create route" }).click();
  await expect(page).toHaveURL(/\/bus-gateways\/\d+\?.*route=\d+/);

  // Reload to prove the route round-tripped, filter and all. A route card's When block says its
  // filter, naming the property rather than its path.
  await page.reload();
  await expect(page.getByText(subscriptionName).first()).toBeVisible();
  await expect(page.getByText(`${key} is DHL`).first()).toBeVisible();

  // Edit the route: widen the filter to a second value. This goes through the route update
  // rather than the create, which is the path that has to carry the expression over intact.
  // Each route is a card on the canvas, named by its filter.
  await page.getByRole("button", { name: /^Route: / }).first().click();
  await expect(page.getByRole("textbox", { name: "Values" })).toHaveValue("DHL");
  await page.getByRole("textbox", { name: "Values" }).fill("DHL, UPS");
  await expect(page.getByText(/Unsaved: the route \(filter\)/)).toBeVisible();
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText(/^Unsaved:/)).toHaveCount(0);

  await page.reload();
  await expect(page.getByText(`${key} is one of DHL, UPS`).first()).toBeVisible();
  await expect(page.getByText(`${key} is DHL`, { exact: true })).toHaveCount(0);

  // Remove the route.
  await page.getByRole("button", { name: "Remove route" }).click();
  await page
    .getByRole("dialog", { name: "Remove this route?" })
    .getByRole("button", { name: "Remove route" })
    .click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  // No route card is left, and the page doesn't still point at the one removed.
  await expect(page.getByRole("button", { name: /^Route: / })).toHaveCount(0);
  await expect(page).not.toHaveURL(/route=\d+/);

  await moreAction(page, "Delete");
  await page
    .getByRole("dialog", { name: "Delete this bus gateway?" })
    .getByRole("button", { name: "Delete gateway" })
    .click();
  // Bus gateways have their own list page now, which is where deleting one lands.
  await expect(page).toHaveURL(/\/bus-gateways$/);
});
