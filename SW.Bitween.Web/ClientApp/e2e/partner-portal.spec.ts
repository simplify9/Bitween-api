import { expect, test, type Browser, type Page } from "@playwright/test";
import { AdminApi, stamp } from "./api";
import { FIRST_PASSWORD, openMember, pickOption, signIn, signInAsAdmin, startsWith } from "./helpers";
import { SEED } from "./seed-data";

/**
 * A partner's people in the portal, end to end against a real backend: retrying their own failed
 * exchanges in bulk, one person working for two partners one at a time (in two tabs at once), an
 * invite opened while someone else is signed in, and a partner's viewer reading a mapping and
 * trying it on one of their recent exchanges.
 *
 * Two partners, each with a subscription of its own that delivers to a port nothing listens on, so
 * their exchanges really fail. Everything is named "Playwright …" or "PW …", which the seed project
 * clears if a run dies before cleaning up.
 */

const s = stamp();
/**
 * Where each partner's deliveries fail: nothing listens on either, and neither is SEED.failingUrl.
 * Five failures in a row to one address open its circuit, and every exchange after fails with that
 * longer message instead of the one other specs were written against; one address each keeps this
 * spec's failures under five.
 */
const UNREACHABLE = { ksa: "http://127.0.0.1:10/partner-portal", uae: "http://127.0.0.1:11/partner-portal" };
const KSA = `Playwright DHL KSA ${s}`;
const UAE = `Playwright DHL UAE ${s}`;

/** Their own mapping rules: one value read from the document, one from a partner property hidden from them. */
const RULES = JSON.stringify({
  version: 1,
  sourceFormat: "json",
  targetFormat: "json",
  fields: [
    { target: ["reference"], from: { kind: "path", path: "shipment" } },
    { target: ["account"], from: { kind: "partner", key: "InternalAccount" } },
  ],
  lists: [],
});

type World = {
  ksa: number;
  uae: number;
  ksaSub: number;
  uaeSub: number;
  person: { id: number; email: string };
  /** Works for both partners from the start, set up through the API, for the journeys not about adding one. */
  both: { id: number; email: string };
  roles: Record<string, number>;
  accounts: number[];
};

let w: World;

/** A partner's own subscription whose delivery always fails, and its exchanges once they have. */
async function failingSubscriptionOf(
  api: AdminApi,
  partnerId: number,
  name: string,
  documentId: number,
  mapped: boolean,
  url: string,
) {
  const id = await api.post<number>("/subscriptions", {
    name,
    documentId,
    type: "ApiCall",
    partnerId,
    handlerId: "NativeHttpHandler",
    handlerProperties: [{ key: "Url", value: url }],
    mapperId: mapped ? "NativeMapper" : null,
    mapperProperties: mapped ? [{ key: "MappingRules", value: RULES }] : [],
    receiverProperties: [],
    validatorProperties: [],
    documentFilter: [],
    retryPolicyId: null,
    customRetryPolicy: null,
    runOnBadResponses: false,
    inactive: false,
  });
  for (let i = 0; i < 2; i++) await api.sendExchange(id, { shipment: `PW-${name}-${i}` });
  await expect
    .poll(async () => (await api.exchangesOf(id)).filter((x) => x.status === false).length, { timeout: 60_000 })
    .toBe(2);
  return id;
}

async function personAt(api: AdminApi, partnerId: number, roleId: number, label: string) {
  const email = `pw-${label}-${s}@example.test`;
  const id = await api.post<number>("/accounts", {
    name: `PW ${label} ${s}`,
    email,
    password: FIRST_PASSWORD,
    roleIds: [roleId],
    partnerId,
  });
  w?.accounts.push(id);
  return { id, email };
}

test.beforeAll(async ({ request }) => {
  const api = await AdminApi.signIn(request);
  const roles = Object.fromEntries(
    (await api.get<{ result: { id: number; name: string }[] }>("/roles?pageSize=200")).result
      .filter((r) => r.name.startsWith("Partner "))
      .map((r) => [r.name, r.id]),
  );
  const documentId = await api.idOf("documents", SEED.informationType);
  const ksa = await api.createPartner(KSA);
  const uae = await api.post<number>("/partners", {
    name: UAE,
    adapterProperties: { InternalAccount: "internal-777", Region: "Gulf" },
    secretProperties: [],
    loginIdentity: null,
    portalAccess: { Region: "visible" },
  });
  w = { ksa, uae, ksaSub: 0, uaeSub: 0, person: { id: 0, email: "" }, both: { id: 0, email: "" }, roles, accounts: [] };
  w.ksaSub = await failingSubscriptionOf(api, ksa, `Playwright KSA orders ${s}`, documentId, false, UNREACHABLE.ksa);
  w.uaeSub = await failingSubscriptionOf(api, uae, `Playwright UAE orders ${s}`, documentId, true, UNREACHABLE.uae);
  w.person = await personAt(api, ksa, roles["Partner editor"], "ksa-mapper");
  w.both = await personAt(api, ksa, roles["Partner editor"], "both-partners");
  await api.post(`/accounts/${w.both.id}/setpartneraccess`, { partnerId: uae, roleId: roles["Partner viewer"] });
});

test.afterAll(async ({ request }) => {
  const api = await AdminApi.signIn(request);
  // People first: a partner with someone still signing in to its portal can't be deleted.
  for (const id of w.accounts) await api.post(`/accounts/${id}/remove`).catch(() => undefined);
  for (const id of [w.ksaSub, w.uaeSub]) if (id) await api.delete(`/subscriptions/${id}`).catch(() => undefined);
  for (const id of [w.ksa, w.uae]) await api.delete(`/partners/${id}`).catch(() => undefined);
});

/** A fresh browser signed in as someone, apart from the admin's. */
async function signedIn(browser: Browser, email: string): Promise<Page> {
  const context = await browser.newContext({ ignoreHTTPSErrors: true });
  const page = await context.newPage();
  await signIn(page, email, FIRST_PASSWORD);
  return page;
}

/** The exchange list's rows, by the subscription each ran for. */
const rowsOf = (page: Page, subscription: string) => page.getByRole("row").filter({ hasText: subscription });

test("a partner retries the exchanges they tick, and only their own are retried", async ({ browser, request }) => {
  const api = await AdminApi.signIn(request);
  const page = await signedIn(browser, w.person.email);
  await page.goto("portal");

  // Their own exchanges only; the other partner's aren't there to tick.
  await expect(rowsOf(page, `Playwright KSA orders ${s}`)).toHaveCount(2);
  await expect(rowsOf(page, `Playwright UAE orders ${s}`)).toHaveCount(0);
  for (const row of await rowsOf(page, `Playwright KSA orders ${s}`).all()) await row.getByRole("checkbox").check();

  await page.getByRole("button", { name: /Retry selected/ }).click();
  const dialog = page.getByRole("dialog", { name: "Retry 2 exchanges?" });
  // Always with the current settings: nothing to choose.
  await expect(dialog.getByRole("checkbox")).toHaveCount(0);
  await dialog.getByRole("button", { name: /^Retry/ }).click();
  await expect(page.getByText(/2 retries started/)).toBeVisible({ timeout: 30_000 });

  // On the server: both of theirs have a retry, neither of the other partner's.
  await expect.poll(async () => (await api.exchangesOf(w.ksaSub)).length, { timeout: 30_000 }).toBe(4);
  expect((await api.exchangesOf(w.uaeSub)).length).toBe(2);
  await page.context().close();
});

test("our team lets one person work for a second partner, and they work for each in turn with the role held there", async ({
  browser,
  page,
}) => {
  await signInAsAdmin(page);
  await openMember(page, w.person.email);
  const drawer = page.getByRole("dialog", { name: "Member details" });
  await expect(drawer.getByText("Also works for")).toBeVisible();
  await pickOption(page, "Partner", UAE);
  await drawer.getByRole("combobox", { name: "Their role there" }).selectOption(String(w.roles["Partner viewer"]));
  await drawer.getByRole("button", { name: "Add partner" }).click();
  await expect(drawer.getByRole("combobox", { name: `Their role at ${UAE}` })).toBeVisible();

  const person = await signedIn(browser, w.person.email);
  await person.goto("portal");
  const switcher = person.getByRole("button", { name: "Partner you work as" });
  await expect(switcher).toContainText(KSA);
  await expect(rowsOf(person, `Playwright KSA orders ${s}`).first()).toBeVisible();

  await switcher.click();
  await person.getByRole("button", { name: new RegExp(UAE) }).click();
  await expect(person.getByRole("button", { name: "Partner you work as" })).toContainText(UAE);
  // The other partner's exchanges, and none of the first's.
  await expect(rowsOf(person, `Playwright UAE orders ${s}`)).toHaveCount(2);
  await expect(rowsOf(person, `Playwright KSA orders ${s}`)).toHaveCount(0);
  // A viewer there: nothing to tick, no Retry, whatever they may do at their own partner.
  await expect(person.getByRole("checkbox", { name: /^Select/ })).toHaveCount(0);
  await expect(person.getByRole("button", { name: "Account menu" })).toContainText("Partner viewer");

  // Back to their own partner, where they retry again.
  await person.getByRole("button", { name: "Partner you work as" }).click();
  await person.getByRole("button", { name: new RegExp(KSA) }).click();
  await expect(person.getByRole("button", { name: "Partner you work as" })).toContainText(KSA);
  await expect(person.getByRole("checkbox", { name: /^Select/ }).first()).toBeVisible();
  await person.context().close();
});

test("our team adds someone who works for two partners in one go, and they can work as either", async ({
  browser,
  page,
  request,
}) => {
  const email = `pw-added-both-${s}@example.test`;
  await signInAsAdmin(page);
  await page.goto("team/members?add=1");
  const dialog = page.getByRole("dialog", { name: "Add a member" });
  await dialog.getByRole("textbox", { name: "Name" }).fill(`PW Added both ${s}`);
  await dialog.getByRole("textbox", { name: "Email" }).fill(email);
  await dialog.getByRole("radio", { name: "A partner's person" }).click();
  await pickOption(page, "Partner", KSA);
  await pickOption(page, /^Role$/, startsWith("Partner editor"));
  await dialog.getByRole("button", { name: /Also works for another partner/ }).click();
  await pickOption(page, /^Other partner 1$/, UAE);
  await expect(dialog.getByRole("combobox", { name: "Their role at other partner 1" })).toHaveValue("Partner viewer");
  await dialog.getByRole("button", { name: /Add and/ }).click();

  const handOver = page.getByRole("dialog", { name: `PW Added both ${s} is added` });
  const link = (await handOver.getByText(/set-password|token=/).first().textContent())!.trim();
  await handOver.getByRole("button", { name: "Done" }).click();
  const api = await AdminApi.signIn(request);
  w.accounts.push((await api.account(email)).id);

  // Their page shows the second partner with the role there.
  await openMember(page, email);
  await expect(page.getByRole("dialog", { name: "Member details" }).getByRole("combobox", { name: `Their role at ${UAE}` }))
    .toHaveValue(String(w.roles["Partner viewer"]));

  // They set their password and work as either partner.
  const context = await browser.newContext({ ignoreHTTPSErrors: true });
  const person = await context.newPage();
  await person.goto(link);
  await person.getByLabel("New password").fill(FIRST_PASSWORD);
  await person.getByLabel("Confirm password").fill(FIRST_PASSWORD);
  await person.getByRole("button", { name: "Set password" }).click();
  await expect(person).toHaveURL(/\/login$/, { timeout: 15_000 });
  await signIn(person, email, FIRST_PASSWORD);
  await person.goto("portal");
  await expect(person.getByRole("button", { name: "Partner you work as" })).toContainText(KSA);
  await person.getByRole("button", { name: "Partner you work as" }).click();
  await person.getByRole("button", { name: new RegExp(UAE) }).click();
  await expect(person.getByRole("button", { name: "Partner you work as" })).toContainText(UAE);
  await expect(rowsOf(person, `Playwright UAE orders ${s}`)).toHaveCount(2);
  await context.close();
});

test("each tab works for its own partner", async ({ browser }) => {
  const first = await signedIn(browser, w.both.email);
  const second = await first.context().newPage();
  await first.goto("portal");
  await second.goto("portal");

  await second.getByRole("button", { name: "Partner you work as" }).click();
  await second.getByRole("button", { name: new RegExp(UAE) }).click();
  await expect(second.getByRole("button", { name: "Partner you work as" })).toContainText(UAE);

  // The first tab still works for the other, after a reload too.
  await first.reload();
  await expect(first.getByRole("button", { name: "Partner you work as" })).toContainText(KSA);
  await expect(rowsOf(first, `Playwright KSA orders ${s}`).first()).toBeVisible();
  await expect(rowsOf(second, `Playwright UAE orders ${s}`).first()).toBeVisible();
  await first.context().close();
});

test("an invite link works while a partner's person is signed in another tab", async ({ browser, request }) => {
  const api = await AdminApi.signIn(request);
  const email = `pw-invited-${s}@example.test`;
  const id = await api.post<number>("/accounts", {
    name: `PW Invited ${s}`,
    email,
    invite: true,
    roleIds: [w.roles["Partner viewer"]],
    partnerId: w.ksa,
  });
  w.accounts.push(id);
  const { link } = await api.post<{ link: string }>(`/accounts/${id}/invite`);

  const signedInTab = await signedIn(browser, w.person.email);
  const inviteTab = await signedInTab.context().newPage();
  await inviteTab.goto(link);
  await inviteTab.getByLabel("New password").fill(FIRST_PASSWORD);
  await inviteTab.getByLabel("Confirm password").fill(FIRST_PASSWORD);
  await inviteTab.getByRole("button", { name: "Set password" }).click();

  // Set, and the other account signed out so the new person can sign in as themselves.
  await expect(inviteTab).toHaveURL(/\/login$/, { timeout: 15_000 });
  await expect(inviteTab.getByText("Your password is set. Sign in with it.")).toBeVisible();
  await expect(inviteTab.locator("#login-email")).toHaveValue(email);
  await inviteTab.fill("#login-password", FIRST_PASSWORD);
  await inviteTab.getByRole("button", { name: "Sign in" }).click();
  await expect(inviteTab.getByRole("button", { name: "Account menu" })).toContainText(`PW Invited ${s}`, { timeout: 15_000 });
  await signedInTab.context().close();
});

test("a partner's viewer reads their mapping read only, and tries it on a recent exchange without seeing hidden values", async ({
  browser,
  request,
}) => {
  const api = await AdminApi.signIn(request);
  const viewer = await personAt(api, w.uae, w.roles["Partner viewer"], "uae-viewer");
  const page = await signedIn(browser, viewer.email);

  await page.goto("portal/subscriptions");
  await page.getByText(`Playwright UAE orders ${s}`).click();
  await page.getByRole("button", { name: /Transformation/ }).click();
  await page.getByRole("button", { name: "See the mapping" }).click();

  await expect(page.getByText("Read only")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole("button", { name: "Save" })).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "Output field name" }).first()).toBeDisabled();

  // The newest of their recent exchanges, whichever it is.
  await page.getByRole("combobox", { name: "Use a recent exchange as the sample" }).click();
  await page.getByRole("option").first().click();
  await expect(page.getByRole("textbox", { name: "Sample source document" })).toHaveValue(/PW-Playwright UAE orders/);
  const preview = page.getByText("what a partner would receive").locator("xpath=ancestor::div[2]");
  await expect(preview).toContainText('"reference": "PW-Playwright UAE orders', { timeout: 15_000 });
  await expect(preview).toContainText("(hidden)");
  await expect(preview).not.toContainText("internal-777");
  await page.context().close();
});
