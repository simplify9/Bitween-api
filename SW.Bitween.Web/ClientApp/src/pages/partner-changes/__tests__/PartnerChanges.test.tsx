import { act, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { ALL_PERMISSIONS, apiPath, renderApp } from "../../../__tests__/support/renderApp";

const RULES = '{"version":1,"fields":[{"target":["reference"],"from":{"kind":"path","path":"orderId"}}]}';
const OURS = '{"version":1,"fields":[{"target":["id"],"from":{"kind":"path","path":"orderId"}}]}';

const CHANGE = {
  id: 41,
  kind: "mapping",
  subscriptionId: 10,
  subscriptionName: "Orders webhook",
  partnerId: 7,
  partnerName: "Acme Freight",
  status: "waiting",
  backToOurs: false,
  requestedOn: "2026-11-25T09:00:00Z",
  requestedBy: "Pat at Acme",
  decidedOn: null,
  decidedBy: null,
  note: null,
};

/** One change waiting, recording what was decided. */
function backend(problem: string | null = null) {
  const approved: unknown[] = [];
  const rejected: unknown[] = [];
  const decided = () => approved.length + rejected.length > 0;
  const handlers = [
    http.get(apiPath("/partnerchanges"), ({ request }) =>
      HttpResponse.json(new URL(request.url).searchParams.get("waiting") === "true" && !decided() ? [CHANGE] : []),
    ),
    http.get(apiPath("/partnerchanges/count"), () => HttpResponse.json(decided() ? 0 : 1)),
    http.get(apiPath("/partnerchanges/41"), () =>
      HttpResponse.json({ ...CHANGE, mappingRules: RULES, currentRules: OURS, currentIsOurs: true, problem }),
    ),
    http.post(apiPath("/partnerchanges/41/approve"), async ({ request }) => {
      approved.push(await request.json());
      return new HttpResponse(null, { status: 204 });
    }),
    http.post(apiPath("/partnerchanges/41/reject"), async ({ request }) => {
      rejected.push(await request.json());
      return new HttpResponse(null, { status: 204 });
    }),
  ];
  return { handlers, approved, rejected };
}

describe("partner changes waiting for approval", () => {
  it("are listed, counted in the sidebar, and approved beside what the partner gets now", async () => {
    const { handlers, approved } = backend();
    const { user, router } = renderApp("/partner-changes", { handlers });

    const nav = await screen.findByRole("navigation", { name: "Main" });
    expect(await within(nav).findByTitle("1 waiting for approval")).toBeVisible();

    await user.click(await screen.findByText("Acme Freight"));
    const dialog = await screen.findByRole("dialog", { name: "Acme Freight: Orders webhook" });
    expect(await within(dialog).findByTestId("rules-compare")).toBeVisible();
    expect(within(dialog).getByText("Used for them now: the subscription's")).toBeVisible();

    await user.click(within(dialog).getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(approved).toHaveLength(1));
    expect(await screen.findByText("Nothing waits for approval")).toBeVisible();
    await waitFor(() => expect(within(nav).queryByTitle(/waiting for approval/)).not.toBeInTheDocument());
    // Back doesn't open the one just decided.
    await act(() => router.navigate(-1));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("open either side in the mapping editor, read only, and come back to decide", async () => {
    const { handlers } = backend();
    const { user } = renderApp("/partner-changes", {
      handlers: [
        ...handlers,
        // What the editor asks for: recent exchanges to sample, and partners to preview as.
        ...["/xchanges", "/partners"].map((p) => http.get(apiPath(p), () => HttpResponse.json({ result: [], totalCount: 0 }))),
      ],
    });

    await user.click(await screen.findByText("Acme Freight"));
    const dialog = await screen.findByRole("dialog", { name: "Acme Freight: Orders webhook" });
    await user.click(await within(dialog).findByRole("button", { name: "Open their change in the editor" }));

    expect(await screen.findByText("Read only", {}, { timeout: 5000 })).toBeVisible();
    expect(await screen.findByRole("textbox", { name: "Output field name" })).toHaveValue("reference");
    await user.click(screen.getByRole("button", { name: "Back" }));
    expect(await screen.findByRole("button", { name: "Approve" })).toBeVisible();
  });

  it("are rejected with a reason the partner sees", async () => {
    const { handlers, rejected } = backend();
    const { user } = renderApp("/partner-changes", { handlers });

    await user.click(await screen.findByText("Acme Freight"));
    const dialog = await screen.findByRole("dialog");
    await user.type(await within(dialog).findByPlaceholderText("The partner sees this"), "Keep the id field");
    await user.click(within(dialog).getByRole("button", { name: "Reject" }));
    await waitFor(() => expect(rejected).toEqual([{ note: "Keep the id field" }]));
  });

  it("can't be approved when they no longer fit ours", async () => {
    const { handlers } = backend("Your mapping can't read these internal values: company.region.");
    const { user } = renderApp("/partner-changes", { handlers });

    await user.click(await screen.findByText("Acme Freight"));
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText(/can't read these internal values/)).toBeVisible();
    expect(within(dialog).getByRole("button", { name: "Approve" })).toBeDisabled();
  });

  it("are only looked at by a role that can't decide", async () => {
    const { user } = renderApp("/partner-changes", {
      as: { permissions: ALL_PERMISSIONS.filter((p) => p !== "partner-changes.operate") },
      handlers: backend().handlers,
    });

    await user.click(await screen.findByText("Acme Freight"));
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByTestId("rules-compare");
    expect(within(dialog).queryByRole("button", { name: "Approve" })).not.toBeInTheDocument();
  });

  it("include changes to a partner's details, a secret one never shown", async () => {
    const approved: number[] = [];
    const DETAILS = { ...CHANGE, id: 7, kind: "properties", subscriptionId: null, subscriptionName: null };
    const { user } = renderApp("/partner-changes", {
      handlers: [
        http.get(apiPath("/partnerchanges"), () => HttpResponse.json(approved.length ? [] : [DETAILS])),
        http.get(apiPath("/partnerpropertychanges/7"), () =>
          HttpResponse.json({
            ...DETAILS,
            problem: null,
            items: [
              { key: "webhookUrl", current: "https://acme/in", proposed: "https://acme/v2", secret: false },
              { key: "apiKey", current: null, proposed: null, secret: true },
            ],
          }),
        ),
        http.post(apiPath("/partnerpropertychanges/7/approve"), () => {
          approved.push(7);
          return new HttpResponse(null, { status: 204 });
        }),
      ],
    });

    await user.click(await screen.findByText("Their details"));
    const dialog = await screen.findByRole("dialog", { name: "Acme Freight: their details" });
    expect(within(dialog).getByText("https://acme/v2")).toBeVisible();
    expect(within(dialog).getByText("Secret, replaced")).toBeVisible();
    await user.click(within(dialog).getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(approved).toEqual([7]));
  });
});

describe("the address of Partner changes", () => {
  it("keeps the tab and the open change, so a reload or a link shows them", async () => {
    const { user, router } = renderApp("/partner-changes", { handlers: backend().handlers });
    await user.click(await screen.findByText("Acme Freight", {}, { timeout: 5000 }));
    expect(router.state.location.search).toBe("?change=mapping-41");
    await act(() => router.navigate(-1));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await user.click(screen.getByRole("radio", { name: "Decided" }));
    expect(router.state.location.search).toBe("?show=decided");
  });

  it("opens the change a link names", async () => {
    renderApp("/partner-changes?change=mapping-41", { handlers: backend().handlers });
    expect(await screen.findByRole("dialog", { name: "Acme Freight: Orders webhook" }, { timeout: 5000 })).toBeVisible();
  });
});
