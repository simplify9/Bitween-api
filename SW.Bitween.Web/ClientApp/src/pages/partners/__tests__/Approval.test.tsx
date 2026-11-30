import { screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { ALL_PERMISSIONS, apiPath, renderApp } from "../../../__tests__/support/renderApp";

const empty = { result: [], totalCount: 0 };

const openPartner = (writes: unknown[], permissions = ALL_PERMISSIONS) => {
  let needed = false;
  return renderApp("/partners/7", {
    as: { permissions },
    handlers: [
      http.get(apiPath("/partners/7"), () =>
        HttpResponse.json({
          name: "Acme",
          apiCredentials: [],
          adapterProperties: { webhookUrl: "https://acme/in", internalCode: "X9" },
          secretProperties: [],
          changesNeedApproval: needed,
          portalAccess: { webhookUrl: "visible" },
        }),
      ),
      http.post(apiPath("/partners/7"), async ({ request }) => {
        writes.push(await request.json());
        return HttpResponse.json(null);
      }),
      http.post(apiPath("/partners/7/approval"), async ({ request }) => {
        const body = (await request.json()) as { changesNeedApproval: boolean };
        writes.push(body);
        needed = body.changesNeedApproval;
        return new HttpResponse(null, { status: 204 });
      }),
      ...["/partners", "/apigateways", "/busgateways", "/xchanges", "/subscriptions", "/audit"].map((p) =>
        http.get(apiPath(p), () => HttpResponse.json(empty)),
      ),
    ],
  });
};

describe("whether a partner's portal changes need approval", () => {
  it("is saved the moment it's ticked, apart from the partner's details", async () => {
    const writes: unknown[] = [];
    const { user } = openPartner(writes);

    const box = await screen.findByRole("checkbox", { name: /Their changes need our approval/ });
    expect(box).not.toBeChecked();
    await user.click(box);

    await waitFor(() => expect(writes).toEqual([{ changesNeedApproval: true }]));
    // Enabled again only once the save and the refetch after it are done, so this is the saved state.
    await waitFor(() => expect(box).toBeEnabled());
    expect(box).toBeChecked();
    expect(screen.queryByRole("button", { name: "Save changes" })).not.toBeInTheDocument();
  });

  it("can't be changed without the right to edit partners", async () => {
    openPartner([], ALL_PERMISSIONS.filter((p) => p !== "partners.edit"));
    expect(await screen.findByRole("checkbox", { name: /Their changes need our approval/ })).toBeDisabled();
  });

  it("sets what they see of each property, saved with the partner", async () => {
    const writes: unknown[] = [];
    const { user } = openPartner(writes);

    const choices = await screen.findByRole("radiogroup", { name: "What they see of internalCode" });
    expect(within(choices).getByRole("radio", { name: "Hidden" })).toBeChecked();
    await user.click(within(choices).getByRole("radio", { name: "Can edit" }));
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => expect(writes).toHaveLength(1));
    expect((writes[0] as { portalAccess: unknown }).portalAccess).toEqual({ internalCode: "editable", webhookUrl: "visible" });
  });

  it("starts a new property as Visible, and leaves the ones they had as they were", async () => {
    const writes: unknown[] = [];
    const { user } = openPartner(writes);

    await screen.findByRole("radiogroup", { name: "What they see of internalCode" });
    await user.click(screen.getByRole("button", { name: "Add property" }));
    await user.type(screen.getByRole("textbox", { name: "Property 3" }), "region");
    const region = await screen.findByRole("radiogroup", { name: "What they see of region" });
    expect(within(region).getByRole("radio", { name: "Visible" })).toBeChecked();
    expect(
      within(screen.getByRole("radiogroup", { name: "What they see of internalCode" })).getByRole("radio", { name: "Hidden" }),
    ).toBeChecked();
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => expect(writes).toHaveLength(1));
    expect((writes[0] as { portalAccess: unknown }).portalAccess).toEqual({ region: "visible", webhookUrl: "visible" });
  });

  it("keeps a hidden property hidden when it is renamed", async () => {
    const writes: unknown[] = [];
    const { user } = openPartner(writes);

    await screen.findByRole("radiogroup", { name: "What they see of internalCode" });
    const name = screen.getByRole("textbox", { name: "Property 2" });
    await user.clear(name);
    await user.type(name, "internalRef");
    const renamed = await screen.findByRole("radiogroup", { name: "What they see of internalRef" });
    expect(within(renamed).getByRole("radio", { name: "Hidden" })).toBeChecked();
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => expect(writes).toHaveLength(1));
    expect((writes[0] as { portalAccess: unknown }).portalAccess).toEqual({ webhookUrl: "visible" });
  });

  it("starts a new property named like a built-in object member as Visible too", async () => {
    const writes: unknown[] = [];
    const { user } = openPartner(writes);

    await screen.findByRole("radiogroup", { name: "What they see of internalCode" });
    await user.click(screen.getByRole("button", { name: "Add property" }));
    await user.type(screen.getByRole("textbox", { name: "Property 3" }), "constructor");
    const added = await screen.findByRole("radiogroup", { name: "What they see of constructor" });
    expect(within(added).getByRole("radio", { name: "Visible" })).toBeChecked();
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => expect(writes).toHaveLength(1));
    expect((writes[0] as { portalAccess: unknown }).portalAccess).toEqual({ constructor: "visible", webhookUrl: "visible" });
  });

  it("keeps a new property hidden when you say so", async () => {
    const writes: unknown[] = [];
    const { user } = openPartner(writes);

    await screen.findByRole("radiogroup", { name: "What they see of internalCode" });
    await user.click(screen.getByRole("button", { name: "Add property" }));
    await user.type(screen.getByRole("textbox", { name: "Property 3" }), "region");
    await user.click(within(await screen.findByRole("radiogroup", { name: "What they see of region" })).getByRole("radio", { name: "Hidden" }));
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => expect(writes).toHaveLength(1));
    expect((writes[0] as { portalAccess: unknown }).portalAccess).toEqual({ webhookUrl: "visible" });
  });
});
