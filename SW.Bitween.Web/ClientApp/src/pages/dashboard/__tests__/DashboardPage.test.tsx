import { screen, within } from "@testing-library/react";
import { delay, http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";
import { apiPath, renderApp } from "../../../__tests__/support/renderApp";
import { metricsHandlers, overview, summary } from "../../../__tests__/support/metricsFixtures";

const none = { result: [], totalCount: 0 };

/** An answer that never comes, for a part still loading. */
const never = async () => {
  await delay("infinite");
  return HttpResponse.json({});
};

/** A subscription row as GET /subscriptions sends it: `RawSubscription` in src/api/http/subscriptions.ts. */
const subscription = (i: number, { failures = 0, paused = false } = {}) => ({
  id: 900000 + i,
  name: `Health page ${i + 1}`,
  documentId: 3,
  partnerId: null,
  aggregationForId: null,
  type: "Receiving",
  handlerId: "NativeHttpHandler",
  mapperId: null,
  receiverId: "NativeHttpReceiver",
  dataSourceId: null,
  validatorId: null,
  inactive: false,
  temporary: false,
  categoryId: null,
  handlerProperties: [],
  mapperProperties: [],
  receiverProperties: [],
  validatorProperties: [],
  documentFilter: [],
  matchExpression: null,
  workGroupId: null,
  retryPolicyId: null,
  customRetryPolicy: null,
  schedules: [],
  responseSubscriptionId: null,
  responseMessageTypeName: null,
  receiveOn: null,
  aggregateOn: null,
  pausedOn: paused ? "2026-09-24T08:00:00Z" : null,
  isRunning: false,
  consecutiveFailures: failures,
  lastException: failures ? "Request failed with status NotFound" : null,
});

/** Everything the dashboard reads, with `subscriptions` as the rows behind the health panel. */
const dashboard = (subscriptions: ReturnType<typeof subscription>[], metrics = metricsHandlers()) => [
  ...metrics,
  http.get(apiPath("/xchanges"), () => HttpResponse.json(none)),
  http.get(apiPath("/delayedretries"), () => HttpResponse.json(none)),
  http.get(apiPath("/dashboard/retrysummary"), () =>
    HttpResponse.json({ retriesLast7Days: { finished: 0, succeeded: 0 }, failingChains: [] }),
  ),
  http.get(apiPath("/dashboard/failurestoacton"), () => HttpResponse.json({ total: 0 })),
  http.get(apiPath("/ops/alerts"), () => HttpResponse.json([])),
  http.get(apiPath("/subscriptions"), () =>
    HttpResponse.json({ result: subscriptions, totalCount: subscriptions.length }),
  ),
  // Read alongside the rows to name what each one uses.
  http.get(apiPath("/documents"), () => HttpResponse.json(none)),
  http.get(apiPath("/partners"), () => HttpResponse.json(none)),
  http.get(apiPath("/apigateways"), () => HttpResponse.json(none)),
];

describe("the dashboard", () => {
  it("pages subscription health instead of letting it grow without bound", async () => {
    // Fourteen unhealthy subscriptions: eleven failing, then three paused.
    const rows = Array.from({ length: 14 }, (_, i) => subscription(i, i < 11 ? { failures: i + 1 } : { paused: true }));
    const { user } = renderApp("/dashboard", { handlers: dashboard(rows) });

    const heading = await screen.findByRole("heading", { name: "Subscription health" });
    const panel = within(heading.closest("section")!);

    expect(await panel.findByText("1-10 of 14")).toBeVisible();
    expect(panel.getAllByRole("listitem")).toHaveLength(10);
    expect(panel.getByText("Health page 1", { exact: true })).toBeVisible();

    await user.click(panel.getByRole("button", { name: "Next →" }));

    expect(panel.getByText("11-14 of 14")).toBeVisible();
    expect(panel.getAllByRole("listitem")).toHaveLength(4);
    expect(panel.getByText("Health page 11", { exact: true })).toBeVisible();
    expect(panel.getAllByText("Paused")).toHaveLength(3);
    expect(panel.getByRole("button", { name: "Next →" })).toBeDisabled();
  });

  it("shows a new instance where to start, in order, and no success rate before anything has finished", async () => {
    renderApp("/dashboard", { handlers: dashboard([]) });

    const card = within((await screen.findByRole("heading", { name: "Getting started" })).closest("section")!);
    expect(card.getByText("0 of 5 done. Each step needs the one before it.")).toBeVisible();
    // The next step is the one that stands out, and leads to where it's done.
    expect(card.getByRole("link", { name: "Information types" })).toHaveAttribute("href", "/information-types");
    expect(card.getByText("1. Describe a document")).toBeVisible();

    const rate = screen.getByText("Success rate, 7 days").closest("a")!;
    expect(within(rate).getByText("-")).toBeVisible();
  });

  it("can be dismissed for good", async () => {
    const { user } = renderApp("/dashboard", { handlers: dashboard([]) });
    await user.click(await screen.findByRole("button", { name: "Dismiss getting started" }));
    expect(screen.queryByRole("heading", { name: "Getting started" })).not.toBeInTheDocument();
    expect(localStorage.getItem("bitween_getting_started_dismissed")).toBe("1");
    localStorage.removeItem("bitween_getting_started_dismissed");
  });

  it("isn't offered once the instance is set up", async () => {
    renderApp("/dashboard", {
      handlers: [
        http.get(apiPath("/documents"), () =>
          HttpResponse.json({ result: [{ id: 3, name: "Order", code: "ORDER" }], totalCount: 1 }),
        ),
        // A partner with no key yet still counts: one that sends by token never has one.
        http.get(apiPath("/partners"), () =>
          HttpResponse.json({
            result: [{ id: 7, name: "Acme", keys: 0, subscriptionsCount: 1, propertyKeys: [] }],
            totalCount: 1,
          }),
        ),
        ...dashboard([subscription(0)]),
      ],
    });
    expect(await screen.findByText("All subscriptions healthy")).toBeVisible();
    // The card waits for the metrics, which say whether anything has moved yet.
    expect(await screen.findByText(/moved in and out over the month/)).toBeVisible();
    expect(screen.queryByRole("heading", { name: "Getting started" })).not.toBeInTheDocument();
  });

  it("shows a count that couldn't be read in time on its own tile, and the rest of the dashboard anyway", async () => {
    renderApp("/dashboard", {
      handlers: [
        // A database timeout reaches the browser as a 500.
        http.get(apiPath("/dashboard/failurestoacton"), () => new HttpResponse(null, { status: 500 })),
        http.get(apiPath("/dashboard/retrysummary"), () => new HttpResponse(null, { status: 500 })),
        http.get(apiPath("/xchanges"), ({ request }) =>
          new URL(request.url).searchParams.getAll("filter").includes("StatusFilter:1:0")
            ? new HttpResponse(null, { status: 500 })
            : HttpResponse.json(none),
        ),
        ...dashboard([subscription(0, { failures: 2 })]),
      ],
    });

    const tile = (await screen.findByText("Failures to act on")).closest("a")!;
    expect(await within(tile).findByText("unavailable right now")).toBeVisible();
    expect(within(tile).getByText("-")).toBeVisible();

    // Not left looking like nothing is in flight.
    const exchanges = screen.getByText("Exchanges, last 24 hours").closest("a")!;
    expect(await within(exchanges).findByText(/in flight unavailable/)).toBeVisible();

    const chains = within(screen.getByRole("heading", { name: "Chains that keep failing" }).closest("section")!);
    expect(await chains.findByText("Unavailable right now")).toBeVisible();

    const health = within(screen.getByRole("heading", { name: "Subscription health" }).closest("section")!);
    expect(await health.findByText("Health page 1", { exact: true })).toBeVisible();
  });

  it("keeps the rest of the page when the metrics can't be read", async () => {
    renderApp("/dashboard", {
      handlers: [
        http.get(apiPath("/metrics/overview"), () => new HttpResponse(null, { status: 500 })),
        http.get(apiPath("/metrics/insights"), () => new HttpResponse(null, { status: 500 })),
        ...dashboard([subscription(0, { failures: 2 })]),
      ],
    });

    const exchanges = (await screen.findByText("Exchanges, last 24 hours")).closest("a")!;
    expect(await within(exchanges).findByText("unavailable right now")).toBeVisible();
    const traffic = within(screen.getByRole("heading", { name: "Traffic, last 48 hours" }).closest("section")!);
    expect(traffic.getByText("Unavailable right now")).toBeVisible();
    const housekeeping = within(screen.getByRole("heading", { name: "Housekeeping" }).closest("section")!);
    expect(await housekeeping.findByText("Unavailable right now")).toBeVisible();

    const health = within(screen.getByRole("heading", { name: "Subscription health" }).closest("section")!);
    expect(await health.findByText("Health page 1", { exact: true })).toBeVisible();
  });

  it("opens at once, and each part fills in when it arrives", async () => {
    renderApp("/dashboard", {
      handlers: [
        http.get(apiPath("/metrics/overview"), never),
        http.get(apiPath("/dashboard/failurestoacton"), never),
        // The latest failures; the in-flight count answers.
        http.get(apiPath("/xchanges"), ({ request }) =>
          new URL(request.url).searchParams.getAll("filter").includes("StatusFilter:1:0") ? HttpResponse.json(none) : never(),
        ),
        ...dashboard([subscription(0, { failures: 2 })]),
      ],
    });

    const health = within((await screen.findByRole("heading", { name: "Subscription health" })).closest("section")!);
    expect(await health.findByText("Health page 1", { exact: true })).toBeVisible();
    const retries = screen.getByText("Pending auto-retries").closest("a")!;
    expect(await within(retries).findByText("queue is clear")).toBeVisible();

    for (const label of ["Failures to act on", "Exchanges, last 24 hours", "Gone quiet"])
      expect(within(screen.getAllByText(label)[0].closest("a")!).getByText("loading…")).toBeVisible();
    const latest = within(screen.getByRole("heading", { name: "Latest failures" }).closest("section")!);
    expect(latest.getByText("Finding the latest failures…")).toBeVisible();
  });

  it("shows the latest failures without waiting for the metrics", async () => {
    const failure = {
      id: "0f1e2d3c4b5a69788796a5b4c3d2e1f0",
      subscriptionId: 900000,
      documentName: "ORDER",
      status: false,
      responseBad: null,
      exception: "Request failed with status NotFound",
      startedOn: "2026-10-01T10:00:00Z",
    };
    renderApp("/dashboard", {
      handlers: [
        http.get(apiPath("/metrics/overview"), never),
        http.get(apiPath("/xchanges"), ({ request }) =>
          HttpResponse.json(
            new URL(request.url).searchParams.getAll("filter").includes("StatusFilter:1:3")
              ? { result: [failure], totalCount: 1 }
              : none,
          ),
        ),
        ...dashboard([subscription(0, { failures: 2 })]),
      ],
    });

    const latest = within((await screen.findByRole("heading", { name: "Latest failures" })).closest("section")!);
    // Named from the subscription rows, which answer apart from it.
    expect(await latest.findByRole("link", { name: "Health page 1" })).toBeVisible();
    expect(latest.getByText("Request failed with status NotFound")).toBeVisible();
    expect(latest.getByRole("link", { name: `Open exchange ${failure.id}` })).toHaveAttribute(
      "href",
      `/exchanges?ids=${failure.id}&open=${failure.id}`,
    );
    expect(within(screen.getByText("Exchanges, last 24 hours").closest("a")!).getByText("loading…")).toBeVisible();
  });

  it("reads its numbers from the metrics, and names subscriptions that have gone quiet", async () => {
    const metrics = overview({
      since: "2026-09-01T00:00:00Z",
      last24h: summary({ total: 12_400, succeeded: 12_000, failed: 300, badResponse: 100, p50Ms: 180, p95Ms: 2_400 }),
      previous24h: summary({ total: 11_000 }),
      last7d: summary({ total: 80_000, succeeded: 78_800, successRate: 98.5 }),
      silent: [
        {
          subscriptionId: 41,
          name: "Acme orders in",
          type: "GatewayApiCall",
          lastExchangeHour: "2026-10-10T08:00:00Z",
          quietHours: 26,
          usualGapHours: 1.2,
        },
      ],
    });
    renderApp("/dashboard", {
      handlers: dashboard(
        [],
        metricsHandlers(metrics, {
          since: null,
          insights: [
            {
              kind: "unused-retry-policies",
              severity: "info",
              title: "Retry policies nothing uses",
              detail: "No subscription is assigned them.",
              count: 1,
              items: [{ label: "Old backoff", href: "/retry-policies/4" }],
            },
          ],
        }),
      ),
    });

    const exchanges = (await screen.findByText("Exchanges, last 24 hours")).closest("a")!;
    expect(await within(exchanges).findByText("12K")).toBeVisible();
    expect(within(exchanges).getByText(/\+1.4K vs the day before/)).toBeVisible();
    expect(within(screen.getByText("Success rate, 7 days").closest("a")!).getByText("98.5%")).toBeVisible();
    expect(within(screen.getByText("End-to-end time, last 24 hours").closest("a")!).getByText("2.4s")).toBeVisible();

    const quiet = within(screen.getByRole("heading", { name: "Gone quiet" }).closest("section")!);
    expect(quiet.getByRole("link", { name: "Acme orders in" })).toHaveAttribute("href", "/subscriptions/41");
    expect(quiet.getByText(/quiet 1d 2h|quiet 26h 0m/)).toBeVisible();

    const housekeeping = within(screen.getByRole("heading", { name: "Housekeeping" }).closest("section")!);
    expect(await housekeeping.findByRole("link", { name: "Old backoff" })).toHaveAttribute("href", "/retry-policies/4");
  });

  it("doesn't offer changed settings to a role that can't open Settings", async () => {
    renderApp("/dashboard", {
      as: { permissions: ["dashboard.view"] },
      handlers: dashboard(
        [],
        metricsHandlers(overview({}), {
          since: null,
          insights: [
            {
              kind: "changed-settings", severity: "info", title: "Settings changed from their defaults",
              detail: "What is particular about this instance.", count: 60, items: [{ label: "Settings", href: "/settings" }],
            },
          ],
        }),
      ),
    });
    expect(await screen.findByText("Nothing to tidy", {}, { timeout: 5000 })).toBeVisible();
    expect(screen.queryByText("Settings changed from their defaults")).not.toBeInTheDocument();
  });
  it("opens a tile's list over the time its number counted", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-10T14:25:00"));
    const metrics = overview({
      last24h: summary({ total: 50, failed: 7, badResponse: 3 }),
      last7d: summary({ total: 80, successRate: 90 }),
    });
    renderApp("/dashboard", { handlers: dashboard([], metricsHandlers(metrics)) });

    const failed = (await screen.findByText("Failed or rejected, last 24 hours")).closest("a")!;
    expect(await within(failed).findByText("7 failed · 3 bad responses")).toBeVisible();
    const link = (label: string) => screen.getByText(label).closest("a")!.getAttribute("href");
    expect(link("Failed or rejected, last 24 hours")).toBe("/exchanges?status=failed&from=2026-10-09T15:00");
    expect(link("Exchanges, last 24 hours")).toBe("/exchanges?from=2026-10-09T15:00");
    expect(link("Success rate, 7 days")).toBe("/exchanges?status=success&from=2026-10-03T15:00");
    vi.useRealTimers();
  });

  it("lists a paused, failing subscription once and calls adapters by name", async () => {
    renderApp("/dashboard", {
      handlers: [
        http.get(apiPath("/adapters/Catalog"), ({ request }) =>
          HttpResponse.json(
            new URL(request.url).searchParams.get("prefix") === "handlers"
              ? [{ key: "NativeEmailMessageHandler", displayName: "Email message", native: true }]
              : [],
          ),
        ),
        ...dashboard(
          [subscription(0, { failures: 2, paused: true })],
          metricsHandlers(
            overview({ slowestAdapters: [{ adapterId: "nativeemailmessagehandler", calls: 9, p95Ms: 20, failureRate: 0 }] }),
          ),
        ),
      ],
    });

    const health = within((await screen.findByRole("heading", { name: "Subscription health" })).closest("section")!);
    expect(await health.findByText("Paused")).toBeVisible();
    expect(health.getAllByRole("link", { name: "Health page 1" })).toHaveLength(1);
    expect(health.getByText("2 consecutive failures")).toBeVisible();
    expect(await screen.findByRole("link", { name: "Email message" })).toBeVisible();
  });

});
