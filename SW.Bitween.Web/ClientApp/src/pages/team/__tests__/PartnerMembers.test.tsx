import { screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { ADMIN, apiPath, renderApp } from "../../../__tests__/support/renderApp";

const role = (id: number, name: string, forPartners = false, isSystem = id <= 3) => ({
  id,
  name,
  description: "",
  isSystem,
  forPartners,
  permissions: [],
  memberCount: 0,
  createdOn: "2026-01-01T00:00:00Z",
});
const ROLES = [role(1, "Administrator"), role(3, "Viewer"), role(41, "Partner viewer", true, true), role(40, "Acme viewers", true)];

const account = (id: number, name: string, partner: { id: number; name: string } | null, roleIds: number[]) => ({
  id,
  name,
  email: `${name.toLowerCase().replace(/\W/g, "")}@test.local`,
  role: "Viewer",
  disabled: false,
  lockoutEnd: null,
  createdOn: "2026-01-01T00:00:00Z",
  hasPassword: true,
  roles: ROLES.filter((r) => roleIds.includes(r.id)).map(({ id, name }) => ({ id, name })),
  partnerId: partner?.id ?? null,
  partnerName: partner?.name ?? null,
});

function team() {
  const accounts = [account(ADMIN.id, ADMIN.name, null, [1]), account(50, "Dana at Acme", { id: 7, name: "Acme Freight" }, [40])];
  const created: Record<string, unknown>[] = [];
  const access: { partnerId: number; partnerName: string; roleId: number; roleName: string }[] = [];
  const accessWrites: { path: string; body: unknown }[] = [];
  const handlers = [
    http.get(apiPath("/accounts/:id/partneraccess"), () => HttpResponse.json(access)),
    http.post(apiPath("/accounts/:id/setpartneraccess"), async ({ request }) => {
      const body = (await request.json()) as { partnerId: number; roleId: number };
      accessWrites.push({ path: "set", body });
      access.push({ ...body, partnerName: "Acme UAE", roleName: "Partner viewer" });
      return new HttpResponse(null, { status: 204 });
    }),
    http.post(apiPath("/accounts/:id/removepartneraccess"), async ({ request }) => {
      accessWrites.push({ path: "remove", body: await request.json() });
      access.splice(0);
      return new HttpResponse(null, { status: 204 });
    }),
    http.get(apiPath("/accounts/connectedapps"), () => HttpResponse.json([])),
    http.get(apiPath("/accounts"), () => HttpResponse.json({ result: accounts, totalCount: accounts.length })),
    http.get(apiPath("/roles"), () => HttpResponse.json({ result: ROLES, totalCount: ROLES.length })),
    http.get(apiPath("/audit"), () => HttpResponse.json({ result: [], totalCount: 0 })),
    http.get(apiPath("/partners"), () =>
      HttpResponse.json({
        result: [
          { id: 7, name: "Acme Freight", subscriptionsCount: 0, keys: 0, propertyKeys: [] },
          { id: 9, name: "Acme UAE", subscriptionsCount: 0, keys: 0, propertyKeys: [] },
          { id: 11, name: "Acme Egypt", subscriptionsCount: 0, keys: 0, propertyKeys: [] },
        ],
        totalCount: 3,
      }),
    ),
    http.post(apiPath("/accounts"), async ({ request }) => {
      const body = (await request.json()) as Record<string, unknown>;
      created.push(body);
      accounts.push(account(51, String(body.name), { id: 7, name: "Acme Freight" }, body.roleIds as number[]));
      return HttpResponse.json(51);
    }),
    http.post(apiPath("/accounts/:id/invite"), () =>
      HttpResponse.json({ emailed: false, emailError: null, expiresOn: null, link: "https://bitween.test/set-password?token=t" }),
    ),
  ];
  return { handlers, created, accessWrites };
}

describe("a partner's people on the Team page", () => {
  it("lists who belongs to a partner", async () => {
    renderApp("/team/members", { handlers: team().handlers });
    const dana = await screen.findByRole("row", { name: /Dana at Acme/ });
    expect(within(dana).getByText("Acme Freight")).toBeVisible();
    expect(within(screen.getByRole("row", { name: new RegExp(ADMIN.email) })).getByText("Our team")).toBeVisible();
  });

  it("adds one with the partner and a partner role, offering only partner roles", async () => {
    const { handlers, created } = team();
    const { user } = renderApp("/team/members?add=1", { handlers });
    const dialog = within(await screen.findByRole("dialog", { name: "Add a member" }));

    await user.type(dialog.getByLabelText("Name"), "Sam at Acme");
    await user.type(dialog.getByLabelText("Email"), "sam@acme.test");
    const role = dialog.getByRole("combobox", { name: "Role" });
    await waitFor(() => expect(role).toHaveValue("Viewer"));

    await user.click(dialog.getByRole("radio", { name: "A partner's person" }));
    // The built-in partner role is ready to use, picked for them.
    expect(role).toHaveValue("Partner viewer");
    await user.click(dialog.getByRole("combobox", { name: "Partner" }));
    await user.click(await screen.findByRole("option", { name: /Acme Freight/ }));
    await user.click(dialog.getByRole("button", { name: "Role: show the choices" }));
    expect(screen.queryByRole("option", { name: /^Viewer/ })).not.toBeInTheDocument();
    await user.click(await screen.findByRole("option", { name: /Acme viewers/ }));
    await user.click(dialog.getByRole("button", { name: /Add and/ }));

    await waitFor(() => expect(created).toHaveLength(1));
    expect(created[0]).toMatchObject({ name: "Sam at Acme", partnerId: 7, roleIds: [40], invite: true });
  });

  it("adds one who also works for other partners, each with a role there, in one go", async () => {
    const { handlers, created, accessWrites } = team();
    const { user } = renderApp("/team/members?add=1", { handlers });
    const dialog = within(await screen.findByRole("dialog", { name: "Add a member" }));
    await user.type(dialog.getByLabelText("Name"), "Sam at Acme");
    await user.type(dialog.getByLabelText("Email"), "sam@acme.test");
    // Only for a partner's person.
    expect(dialog.queryByRole("button", { name: /Also works for another partner/ })).not.toBeInTheDocument();
    await user.click(dialog.getByRole("radio", { name: "A partner's person" }));
    await user.click(dialog.getByRole("combobox", { name: "Partner" }));
    await user.click(await screen.findByRole("option", { name: /Acme Freight/ }));

    await user.click(dialog.getByRole("button", { name: /Also works for another partner/ }));
    await user.click(dialog.getByRole("combobox", { name: "Other partner 1" }));
    // Not the partner they belong to.
    expect(screen.queryByRole("option", { name: /Acme Freight/ })).not.toBeInTheDocument();
    await user.click(await screen.findByRole("option", { name: /Acme UAE/ }));
    // The built-in partner role first, and only partner roles.
    expect(dialog.getByRole("combobox", { name: "Their role at other partner 1" })).toHaveValue("Partner viewer");
    await user.click(dialog.getByRole("button", { name: "Their role at other partner 1: show the choices" }));
    expect(screen.queryByRole("option", { name: /^Viewer/ })).not.toBeInTheDocument();
    await user.keyboard("{Escape}");

    await user.click(dialog.getByRole("button", { name: /Also works for another partner/ }));
    await user.click(dialog.getByRole("combobox", { name: "Other partner 2" }));
    // Nor one already chosen.
    expect(screen.queryByRole("option", { name: /Acme UAE/ })).not.toBeInTheDocument();
    await user.click(await screen.findByRole("option", { name: /Acme Egypt/ }));
    await user.click(dialog.getByRole("button", { name: "Their role at other partner 2: show the choices" }));
    await user.click(await screen.findByRole("option", { name: /Acme viewers/ }));

    await user.click(dialog.getByRole("button", { name: /Add and/ }));
    await waitFor(() => expect(accessWrites).toHaveLength(2));
    expect(created[0]).toMatchObject({ partnerId: 7 });
    expect(accessWrites).toEqual([
      { path: "set", body: { partnerId: 9, roleId: 41 } },
      { path: "set", body: { partnerId: 11, roleId: 40 } },
    ]);
  });

  it("asks for the other partner before adding, and says when one couldn't be added", async () => {
    const { handlers, created } = team();
    const { user } = renderApp("/team/members?add=1", {
      handlers: [
        http.post(apiPath("/accounts/:id/setpartneraccess"), () =>
          HttpResponse.json({ errors: { roleId: ["That role isn't for partners."] } }, { status: 400 }),
        ),
        ...handlers,
      ],
    });
    const dialog = within(await screen.findByRole("dialog", { name: "Add a member" }));
    await user.type(dialog.getByLabelText("Name"), "Sam at Acme");
    await user.type(dialog.getByLabelText("Email"), "sam@acme.test");
    await user.click(dialog.getByRole("radio", { name: "A partner's person" }));
    await user.click(dialog.getByRole("combobox", { name: "Partner" }));
    await user.click(await screen.findByRole("option", { name: /Acme Freight/ }));
    await user.click(dialog.getByRole("button", { name: /Also works for another partner/ }));

    await user.click(dialog.getByRole("button", { name: /Add and/ }));
    expect(await dialog.findByText(/Choose each other partner/)).toBeVisible();
    expect(created).toHaveLength(0);

    await user.click(dialog.getByRole("combobox", { name: "Other partner 1" }));
    await user.click(await screen.findByRole("option", { name: /Acme UAE/ }));
    await user.click(dialog.getByRole("button", { name: /Add and/ }));
    const added = within(await screen.findByRole("dialog", { name: "Sam at Acme is added" }));
    // Names the partner that failed, so it can be added again.
    expect(added.getByText(/1 of the other partners couldn't be added: Acme UAE: /)).toBeVisible();
    // The invite link still comes.
    expect(added.getByText("https://bitween.test/set-password?token=t")).toBeVisible();
  });

  it("offers a partner's person only partner roles in their drawer", async () => {
    const { user } = renderApp("/team/members", { handlers: team().handlers });
    await user.click(await screen.findByRole("row", { name: /Dana at Acme/ }));
    const drawer = within(screen.getByRole("dialog", { name: "Member details" }));
    expect(await drawer.findByRole("radio", { name: /Acme viewers/ })).toBeChecked();
    expect(drawer.queryByRole("radio", { name: /Administrator/ })).not.toBeInTheDocument();
  });

  it("lets one person work for another partner too, with a role there, and stop", async () => {
    const { handlers, accessWrites } = team();
    const { user } = renderApp("/team/members", { handlers });
    await user.click(await screen.findByRole("row", { name: /Dana at Acme/ }));
    const drawer = within(screen.getByRole("dialog", { name: "Member details" }));

    expect(await drawer.findByText("Also works for")).toBeVisible();
    await user.click(drawer.getByRole("combobox", { name: "Partner" }));
    // Not their own partner.
    expect(screen.queryByRole("option", { name: /Acme Freight/ })).not.toBeInTheDocument();
    await user.click(await screen.findByRole("option", { name: /Acme UAE/ }));
    // A partner role only, and that partner's own if it had any.
    await user.click(drawer.getByRole("button", { name: "Their role there: show the choices" }));
    expect(screen.queryByRole("option", { name: /^Viewer/ })).not.toBeInTheDocument();
    await user.click(await screen.findByRole("option", { name: /^Partner viewer/ }));
    await user.click(drawer.getByRole("button", { name: "Add partner" }));
    await waitFor(() => expect(accessWrites).toEqual([{ path: "set", body: { partnerId: 9, roleId: 41 } }]));

    await user.click(await drawer.findByRole("button", { name: "Stop working for Acme UAE" }));
    await waitFor(() => expect(accessWrites.at(-1)).toEqual({ path: "remove", body: { partnerId: 9 } }));
  });

  it("says when the roles couldn't be read in Also works for, and still shows the role held there", async () => {
    const { handlers } = team();
    const { user } = renderApp("/team/members", {
      handlers: [
        http.get(apiPath("/roles"), () => new HttpResponse(null, { status: 500 })),
        http.get(apiPath("/accounts/:id/partneraccess"), () =>
          HttpResponse.json([{ partnerId: 9, partnerName: "Acme UAE", roleId: 41, roleName: "Partner viewer" }]),
        ),
        ...handlers,
      ],
    });
    await user.click(await screen.findByRole("row", { name: /Dana at Acme/ }));
    const drawer = within(screen.getByRole("dialog", { name: "Member details" }));
    expect(await drawer.findByText(/roles couldn't be loaded, so roles can't be chosen/)).toBeVisible();
    expect(drawer.getByText("Partner viewer")).toBeVisible();
    expect(drawer.getByRole("button", { name: "Try again" })).toBeVisible();
    expect(drawer.queryByRole("combobox", { name: "Their role at Acme UAE" })).not.toBeInTheDocument();
  });

  it("asks someone holding several roles from before to choose one", async () => {
    const { handlers } = team();
    const both = account(52, "Two Roles", null, [1, 3]);
    const { user } = renderApp("/team/members", {
      handlers: [http.get(apiPath("/accounts"), () => HttpResponse.json({ result: [both], totalCount: 1 })), ...handlers],
    });
    await user.click(await screen.findByRole("row", { name: /Two Roles/ }));
    const drawer = within(screen.getByRole("dialog", { name: "Member details" }));
    expect(await drawer.findByText(/Holds Administrator and Viewer from before/)).toBeVisible();
    expect(drawer.getByRole("radio", { name: /^Viewer/ })).not.toBeChecked();
  });
});
