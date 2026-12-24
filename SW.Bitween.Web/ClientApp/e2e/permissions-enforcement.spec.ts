import { test, expect, type Page } from "@playwright/test";
import {
  API,
  FIRST_PASSWORD,
  addMember,
  createRole,
  deleteRole,
  removeMember,
  signIn,
  signInAsAdmin,
  signOut,
  sessionToken,
} from "./helpers";

/**
 * What a role grants has to hold in three places at once: the pages offered in the sidebar, the
 * page reached by typing its URL, and the API behind the button. A permission system that only
 * hides UI isn't one, so every check here ends at the server.
 */

const sidebarLinks = (page: Page) =>
  page.getByRole("navigation").getByRole("link").filter({ hasNotText: /^$/ });

/** Calls the API directly with the signed-in member's own token - no UI in the way. */
async function apiStatus(
  page: Page,
  method: "GET" | "POST",
  path: string,
  body?: unknown,
): Promise<number> {
  const token = await sessionToken(page);
  const res = await page.request.fetch(`${API}${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    ...(body === undefined ? {} : { data: body }),
  });
  return res.status();
}

test("a custom role grants exactly what was ticked, in the nav, by URL, and at the API", async ({
  page,
}) => {
  const roleName = `PW Exchange Watcher ${Date.now()}`;
  await signInAsAdmin(page);
  await createRole(page, {
    name: roleName,
    permissions: [{ area: "Exchanges", action: "View" }],
  });
  const email = await addMember(page, { name: "Watcher Only", role: roleName });

  await signOut(page);
  await signIn(page, email, FIRST_PASSWORD);

  // 1. The sidebar offers the one page they can see, and nothing else.
  await expect(sidebarLinks(page).filter({ hasText: "Exchanges" })).toBeVisible();
  for (const hidden of ["Partners", "Subscriptions", "Work groups", "Team", "Settings"])
    await expect(sidebarLinks(page).filter({ hasText: hidden })).toHaveCount(0);

  // 2. Typing the URL of a page they lack doesn't get them in.
  await page.goto("partners");
  await expect(page.getByText("You don't have access to this page")).toBeVisible();

  await page.goto("team/members");
  await expect(page.getByText("You don't have access to this page")).toBeVisible();

  // 3. The page they do have loads, and offers no write actions.
  await page.goto("exchanges");
  await expect(page.getByText("You don't have access to this page")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Retry/ })).toHaveCount(0);

  // 4. And the API refuses the same things, so a crafted request gains nothing.
  expect(await apiStatus(page, "POST", "/partners", { name: "sneaky" })).toBe(403);
  expect(await apiStatus(page, "GET", "/accounts?limit=5")).toBe(403);
  expect(await apiStatus(page, "POST", "/roles", { name: "x", description: "", permissions: [] })).toBe(403);

  await signOut(page);
  await signInAsAdmin(page);
  await removeMember(page, email);
  await deleteRole(page, roleName);
});

test("Viewer can read but not write", async ({ page }) => {
  await signInAsAdmin(page);
  const email = await addMember(page, { name: "Read Only", role: "Viewer" });

  await signOut(page);
  await signIn(page, email, FIRST_PASSWORD);

  // Reading the configuration pages is fine.
  await page.goto("partners");
  await expect(page.getByText("You don't have access to this page")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "New partner" })).toHaveCount(0);

  await page.goto("retry-policies");
  await expect(page.getByText("You don't have access to this page")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^New retry policy/ })).toHaveCount(0);

  // Administration is out of reach entirely.
  await expect(sidebarLinks(page).filter({ hasText: "Team" })).toHaveCount(0);
  // Of Settings, only the notification channels its role may see.
  await page.goto("settings");
  const sections = page.getByRole("navigation", { name: "Settings sections" });
  await expect(sections.getByRole("link")).toHaveText(["Notification channels"]);
  await expect(page.getByRole("button", { name: /^New channel/ })).toHaveCount(0);
  expect(await apiStatus(page, "GET", "/settings")).toBe(403);

  // Writes are refused at the source, not just hidden.
  expect(await apiStatus(page, "POST", "/partners", { name: "nope" })).toBe(403);
  expect(await apiStatus(page, "POST", "/retrypolicies", { name: "nope" })).toBe(403);
  // Work groups had no guard of any kind until the handlers were given one.
  expect(await apiStatus(page, "POST", "/workgroups", { name: "nope", busMessageName: "nope" })).toBe(403);

  await signOut(page);
  await signInAsAdmin(page);
  await removeMember(page, email);
});

test("editing a role changes what its members can do, without them signing in again", async ({
  page,
}) => {
  const roleName = `PW Growing ${Date.now()}`;
  await signInAsAdmin(page);
  await createRole(page, { name: roleName, permissions: [{ area: "Exchanges", action: "View" }] });
  const email = await addMember(page, { name: "Gains Access", role: roleName });

  await signOut(page);
  await signIn(page, email, FIRST_PASSWORD);
  await expect(sidebarLinks(page).filter({ hasText: "Partners" })).toHaveCount(0);

  // Grant Partners while they're signed in. Permissions are resolved per request from the
  // database rather than baked into the token, so this must take effect without a new login.
  const admin = await page.context().browser()!.newContext({ ignoreHTTPSErrors: true });
  const adminPage = await admin.newPage();
  await signInAsAdmin(adminPage);
  await adminPage.goto("team/roles");
  await adminPage.getByRole("link", { name: new RegExp(roleName) }).click();
  await adminPage.getByRole("checkbox", { name: "Partners: View", exact: true }).check();
  await adminPage.getByRole("button", { name: "Save changes" }).click();
  await adminPage.waitForURL(/\/team\/roles$/);

  await page.reload();
  await expect(sidebarLinks(page).filter({ hasText: "Partners" })).toBeVisible();
  await page.goto("partners");
  await expect(page.getByText("You don't have access to this page")).toHaveCount(0);

  await admin.close();
  await signOut(page);
  await signInAsAdmin(page);
  await removeMember(page, email);
  await deleteRole(page, roleName);
});
