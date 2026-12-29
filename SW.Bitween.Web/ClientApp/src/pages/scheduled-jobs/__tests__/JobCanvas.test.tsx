import { screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { apiPath, renderApp } from "../../../__tests__/support/renderApp";

const noRows = { result: [], totalCount: 0 };

// jsdom has neither, and the canvas uses both.
Element.prototype.scrollTo ??= () => {};
Element.prototype.scrollIntoView ??= () => {};
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const route = (id: number, fields: Record<string, unknown>) => ({
  id,
  name: null,
  subscriptionId: id + 100,
  subscriptionName: `Subscription ${id}`,
  namePattern: null,
  matchExpression: null,
  partnerId: null,
  partnerName: null,
  partnerMatch: null,
  fallback: false,
  inactive: false,
  handlerId: null,
  ...fields,
});

/** ScheduledJobRow in SW.Bitween.Sdk/Model/ScheduledJob.cs. */
const job = (receiverId: string, routes: unknown[]) => ({
  id: 1,
  name: "Aramex SFTP pickup",
  documentId: 3,
  receiverId,
  receiverVersion: null,
  receiverProperties: [],
  dataSourceId: null,
  schedules: [{ recurrence: "Hourly", days: 0, hours: 0, minutes: 15, backwards: false }],
  inactive: false,
  whenNoRoute: "Leave",
  receiveOn: null,
  isRunning: false,
  consecutiveFailures: 0,
  lastException: null,
  routes,
});

const backend = (receiverId: string, routes: unknown[], bodies: Record<string, unknown>[] = []) => [
  http.get(apiPath("/scheduledjobs/1"), () => HttpResponse.json(job(receiverId, routes))),
  http.post(apiPath("/scheduledjobs/1/updateroute"), async ({ request }) => {
    bodies.push((await request.json()) as Record<string, unknown>);
    return new HttpResponse(null, { status: 204 });
  }),
  http.post(apiPath("/scheduledjobs/1"), async ({ request }) => {
    bodies.push((await request.json()) as Record<string, unknown>);
    return new HttpResponse(null, { status: 204 });
  }),
  ...[101, 102, 103].map((id) => http.get(apiPath(`/subscriptions/${id}`), () => new HttpResponse(null, { status: 404 }))),
  ...["/adapters/Catalog", "/datasources/Providers", "/subscriptions/schedulehealth", "/subscriptions/lastruns"].map((p) =>
    http.get(apiPath(p), () => HttpResponse.json([])),
  ),
  ...["/documents", "/partners", "/subscriptions", "/audit", "/apigateways", "/busgateways", "/xchanges", "/subscriptions/receiveattempts"].map(
    (p) => http.get(apiPath(p), () => HttpResponse.json(noRows)),
  ),
];

describe("a scheduled job's canvas", () => {
  const routes = [
    route(1, { name: "Shipments", namePattern: "shipments_*" }),
    route(2, { fallback: true }),
    route(3, { namePattern: "returns_*", inactive: true }),
  ];

  it("draws every route with the file names it takes, the fallback last", async () => {
    renderApp("/scheduled-jobs/1", { handlers: backend("NativeSftpReceiver", routes) });

    const cards = await screen.findAllByRole("button", { name: /^Route: / });
    expect(cards.map((c) => c.getAttribute("aria-label"))).toEqual(["Route: Shipments", "Route: Subscription 3", "Route: Subscription 2"]);
    expect(within(cards[1]).getByText("Every item")).toBeVisible();
    expect(within(cards[2]).getByText("Otherwise")).toBeVisible();
    expect(within(cards[0]).getByText("shipments_*")).toBeVisible();
    expect(within(cards[1]).getByText("Off")).toBeVisible();
    expect(within(cards[2]).getByText("Fallback")).toBeVisible();
    // The source card: what it reads and when.
    expect(screen.getByText("SFTP folder")).toBeVisible();
  });

  it("calls the pattern an email subject on a mailbox", async () => {
    renderApp("/scheduled-jobs/1?route=1&node=route", { handlers: backend("NativeImapReceiver", routes) });
    expect(await screen.findByRole("textbox", { name: "Email subject" })).toHaveValue("shipments_*");
  });

  it("offers no pattern where items have no name, and shows one kept from before so it can go", async () => {
    const { user } = renderApp("/scheduled-jobs/1?route=1&node=route", { handlers: backend("NativeHttpReceiver", routes) });
    // Route 1 kept shipments_* from a file receiver: on HTTP it would take nothing.
    expect(await screen.findByText(/so it takes nothing/)).toBeVisible();
    expect(screen.queryByRole("textbox", { name: "File name" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Clear the name pattern" }));
    expect(screen.getByText(/have no name a route can match/)).toBeVisible();
  });

  it("saves a route's file name, and what happens when no route matches", async () => {
    const bodies: Record<string, unknown>[] = [];
    const { user } = renderApp("/scheduled-jobs/1?route=1&node=route", { handlers: backend("NativeSftpReceiver", routes, bodies) });

    const pattern = await screen.findByRole("textbox", { name: "File name" });
    await user.clear(pattern);
    await user.type(pattern, "shipments_2026*");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toMatchObject({ routeId: 1, namePattern: "shipments_2026*", fallback: false });

    // The job's own panels: nothing selected.
    await user.click(screen.getByRole("button", { name: /Close/ }));
    await user.click(await screen.findByRole("tab", { name: "When no route matches" }));
    await user.click(screen.getByRole("radio", { name: "Drop it" }));
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(bodies).toHaveLength(2));
    expect(bodies[1]).toMatchObject({ name: "Aramex SFTP pickup", whenNoRoute: "Drop", documentId: 3 });
  });
});

describe("a route that finds each item's partner", () => {
  const match = { partnerProperty: "VesselId", documentProperty: "vesselId" };
  const type = { id: 3, code: "ORDER", name: "Order", documentFormat: "Json", busEnabled: false, promotedProperties: [{ key: "vesselId", value: "$.vesselId" }, { key: "number", value: "$.number" }] };
  const partner = { id: 7, name: "North Star", propertyKeys: ["VesselId", "Folder"], isSystem: false };
  // The canvas has a filter by the same name.
  const runsAs = async () => {
    const found = await screen.findAllByRole("combobox", { name: "Runs as" });
    return found.find((e) => e.id === "bs-partner")!;
  };
  const withData = (routes: object[], bodies: Record<string, unknown>[] = []) => [
    http.get(apiPath("/documents"), () => HttpResponse.json({ result: [type], totalCount: 1 })),
    http.get(apiPath("/documents/3"), () => HttpResponse.json(type)),
    http.get(apiPath("/partners"), () => HttpResponse.json({ result: [partner], totalCount: 1 })),
    ...backend("NativeSftpReceiver", routes, bodies),
  ];

  it("says so on its card, and shows what is compared", async () => {
    renderApp("/scheduled-jobs/1?route=1&node=route", { handlers: withData([route(1, { partnerMatch: match })]) });

    expect(await screen.findByText("the partner with its vesselId")).toBeVisible();
    expect(await screen.findByLabelText("Partner property")).toHaveValue("VesselId");
    expect(await runsAs()).toHaveValue("The partner that matches the item");
  });

  it("is set by picking it and naming both, and can't be saved with one missing", async () => {
    const bodies: Record<string, unknown>[] = [];
    const { user } = renderApp("/scheduled-jobs/1?route=1&node=route", { handlers: withData([route(1, {})], bodies) });

    await screen.findByText("File name");
    await user.click(await runsAs());
    await user.click(await screen.findByRole("option", { name: /The partner that matches the item/ }));
    await user.type(screen.getByLabelText("Partner property"), "VesselId");
    expect(screen.getByRole("button", { name: "Save changes" })).toBeDisabled();

    await user.click(screen.getByRole("combobox", { name: "Document property" }));
    await user.click(await screen.findByRole("option", { name: "vesselId" }));
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toMatchObject({ routeId: 1, partnerId: null, partnerMatch: match });
  });

  it("goes when the route becomes the fallback, which then doesn't offer it", async () => {
    const bodies: Record<string, unknown>[] = [];
    const { user } = renderApp("/scheduled-jobs/1?route=1&node=route", { handlers: withData([route(1, { partnerMatch: match })], bodies) });

    await screen.findByLabelText("Partner property");
    await user.click(screen.getByRole("checkbox", { name: /Fallback/i }));
    expect(screen.queryByLabelText("Partner property")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toMatchObject({ fallback: true, partnerMatch: null });
  });
});

describe("a scheduled job's next run", () => {
  it("is read again while a run is under way, until the schedule's next run shows", async () => {
    let reads = 0;
    const started = Date.now();
    const tomorrow = new Date(Date.now() + 15 * 3600_000).toISOString();
    renderApp("/scheduled-jobs/1", {
      handlers: [
        http.get(apiPath("/scheduledjobs/1"), () => {
          reads++;
          // Receive now: due a minute ago, and running - then done, the next run tomorrow.
          return HttpResponse.json(
            Date.now() - started < 2500
              ? { ...job("NativeSftpReceiver", []), isRunning: true, receiveOn: new Date(Date.now() - 60_000).toISOString() }
              : { ...job("NativeSftpReceiver", []), receiveOn: tomorrow },
          );
        }),
        ...backend("NativeSftpReceiver", []).slice(1),
      ],
    });

    // In the toolbar, and on the source card.
    expect(await screen.findAllByText("Running now", {}, { timeout: 5000 })).not.toHaveLength(0);
    expect(await screen.findAllByText("Next run in 15h", {}, { timeout: 8000 })).not.toHaveLength(0);
    expect(screen.queryByText(/overdue/)).toBeNull();
    expect(reads).toBeGreaterThan(1);
  }, 15000);
});
