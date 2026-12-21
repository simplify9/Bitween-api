import { type Locator, type Page } from "@playwright/test";
import { ADMIN_EMAIL, ADMIN_PASSWORD } from "./env";

/** Checkbox labels carry their description in the accessible name, so anchor at the start. */
export const startsWith = (text: string) =>
  new RegExp("^" + text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));

/** Who the suite signs in as and where - read from the environment, see env.ts. */
export { ADMIN_EMAIL, ADMIN_PASSWORD, API } from "./env";

/** Passwords the members these tests create are given. Both clear the 8-character minimum. */
/**
 * A subscription's own page. Scheduled jobs, aggregations and response subscriptions open in their
 * own section (/scheduled-jobs/:id …), everything else at /subscriptions/:id.
 */
export const SUBSCRIPTION_PAGE = /\/(subscriptions|scheduled-jobs|aggregations|response-subscriptions)\/\d+$/;

export const FIRST_PASSWORD = "Pl4ywright!1";
export const ROTATED_PASSWORD = "R0tated!Pass2";

/**
 * Choose an option from a SearchSelect, and leave the page interactive.
 *
 * SearchSelect is a Headless UI `Combobox` with `immediate`, so it opens its
 * listbox whenever the input takes focus - and Headless UI restores focus to
 * that input a few milliseconds after the list unmounts. So every close
 * schedules a reopen, and a test that moves on inside that window gets its
 * focus stolen and then wedged: an open listbox marks the rest of the page
 * `inert`, and an inert page can never be clicked to dismiss the listbox. The
 * failure reads as "<section> intercepts pointer events" and never recovers.
 *
 * A person never sees this - their next action is far slower than the restore,
 * which is why the app behaves correctly by hand. This is the test catching up
 * with the UI, so it dismisses the list until it stays shut rather than
 * assuming one Escape is enough.
 */
export async function pickOption(page: Page, combobox: string | RegExp, option: string | RegExp, within?: Locator) {
  await (within ?? page).getByRole("combobox", { name: combobox }).click();
  await page.getByRole("option", { name: option }).click();

  const listbox = page.locator('[role="listbox"]');
  const settled = async () => {
    await page.waitForTimeout(SETTLE_MS);
    return (await listbox.count()) === 0;
  };
  for (let attempt = 0; attempt < 10; attempt++) {
    if (await listbox.count()) await page.keyboard.press("Escape");
    if ((await settled()) && (await settled())) return;
  }
  throw new Error(`the ${combobox} listbox would not stay closed`);
}

/** Long enough for Headless UI's deferred focus restore to have fired. */
const SETTLE_MS = 120;

export async function signIn(page: Page, email: string, password: string) {
  await page.goto("login");
  await page.fill("#login-email", email);
  await page.fill("#login-password", password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((url) => !url.pathname.endsWith("/login"), { timeout: 15000 });
}

export const signInAsAdmin = (page: Page) => signIn(page, ADMIN_EMAIL, ADMIN_PASSWORD);

export async function signOut(page: Page) {
  // An open drawer lays a backdrop over the sidebar, which would swallow the click.
  const drawer = page.getByRole("dialog", { name: "Member details" });
  if (await drawer.count()) {
    await page.keyboard.press("Escape");
    await drawer.waitFor({ state: "detached" });
  }
  await page.getByRole("button", { name: "Account menu" }).click();
  await page.getByRole("button", { name: "Sign out" }).click();
  await page.waitForURL((url) => url.pathname.endsWith("/login"), { timeout: 15000 });
}

/**
 * Adds a member through the UI and returns their email. Unique per run so the suite can be
 * re-run against the same database without colliding on the unique email index.
 */
export async function addMember(
  page: Page,
  { name, role, password = FIRST_PASSWORD }: { name: string; role: string; password?: string },
) {
  const email = `pw-${name.toLowerCase().replace(/\W+/g, "-")}-${Date.now()}@example.test`;

  await page.goto("team/members");
  await page.getByRole("button", { name: "Add member" }).click();
  await page.fill("#member-name", name);
  await page.fill("#member-email", email);
  // The dialog opens on sending an invite; the password box shows once this is chosen.
  await page.getByRole("radio", { name: /Set a password now/ }).check();
  await page.fill("#member-password", password);
  await pickOption(page, /^Role$/, startsWith(role));
  await page.getByRole("button", { name: "Add member" }).last().click();

  await page.waitForSelector(`text=${email}`, { timeout: 15000 });
  return email;
}

/** Creates a role holding exactly the given permissions. Returns its name. */
export async function createRole(
  page: Page,
  { name, permissions }: { name: string; permissions: { area: string; action: string }[] },
) {
  await page.goto("team/roles/new");
  await page.fill("#role-name", name);
  await page.fill("#role-desc", "Created by the Playwright suite.");
  for (const { area, action } of permissions)
    await page.getByRole("checkbox", { name: `${area}: ${action}`, exact: true }).check();
  await page.getByRole("button", { name: "Create role" }).click();
  await page.waitForURL(/\/team\/roles$/, { timeout: 15000 });
  return name;
}

/** Opens a member's drawer from the members list. */
export async function openMember(page: Page, email: string) {
  await page.goto("team/members");
  await page.getByRole("row", { name: new RegExp(email) }).click();
  await page.getByRole("dialog", { name: "Member details" }).waitFor();
}

export async function removeMember(page: Page, email: string) {
  await openMember(page, email);
  await page.getByRole("button", { name: "Remove from team" }).click();
  await page.getByRole("button", { name: "Remove member" }).click();
  await page.getByRole("dialog", { name: "Member details" }).waitFor({ state: "detached" });
}

/** Picks an item from a detail page's "More actions" menu, where Delete and the rarer actions live. */
export async function moreAction(page: Page, name: string) {
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name, exact: true }).click();
}

export async function deleteRole(page: Page, name: string) {
  await page.goto("team/roles");
  await page.getByRole("link", { name: new RegExp(name) }).click();
  await moreAction(page, "Delete");
  await page.getByRole("button", { name: "Delete role" }).click();
  await page.waitForURL(/\/team\/roles$/, { timeout: 15000 });
}

/**
 * A Jwt for the signed-in page's own session, for specs that call the API directly. The app keeps
 * its Jwt in memory where a spec cannot reach it, so this asks the server for one with the refresh
 * cookie the page holds - the same thing a reload does.
 */
export async function sessionToken(page: Page): Promise<string> {
  return page.evaluate(async () => {
    const res = await fetch("/api/accounts/login", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    const data = (await res.json()) as { jwt?: string; Jwt?: string };
    return data.jwt ?? data.Jwt ?? "";
  });
}
