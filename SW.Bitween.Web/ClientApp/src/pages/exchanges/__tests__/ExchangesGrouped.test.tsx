import { screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";
import { apiPath, renderApp } from "../../../__tests__/support/renderApp";

/**
 * The list grouped by arrival: one row per call, message or file, its status the worst of its
 * deliveries, opening to the exchanges it led to.
 */

/** GET /arrivals: `RawArrivalRow` in src/api/http/exchanges.ts. */
const arrival = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  kind: "InternalBus",
  entryId: null,
  entryName: "Internal bus",
  documentId: 5,
  documentName: "PURCHASE_ORDER",
  partnerId: null,
  partnerName: null,
  receivedOn: "2026-09-20T10:00:00Z",
  inputName: "orders.json",
  inputSize: 40,
  correlationId: null,
  status: "Failed",
  deliveries: 3,
  failed: 1,
  badResponse: 0,
  processing: 0,
  onHold: 0,
  ...over,
});

/** GET /xchanges: a delivery of one arrival. */
const delivery = (id: string, subscriptionName: string, ok: boolean) => ({
  id,
  subscriptionId: 16,
  subscriptionName,
  documentId: 5,
  documentName: "PURCHASE_ORDER",
  mapperId: null,
  status: ok,
  exception: ok ? null : "Connection refused",
  finishedOn: "2026-09-20T10:00:02Z",
  startedOn: "2026-09-20T10:00:00Z",
  inputFileName: null,
  outputFileName: null,
  responseFileName: null,
  inputFileSize: 0,
  outputFileSize: 0,
  responseFileSize: 0,
  inputKey: null,
  outputKey: null,
  responseKey: null,
  promotedProperties: null,
  retryFor: null,
  arrivalId: "a-1",
  aggregationXchangeId: null,
  responseBad: null,
  correlationId: null,
  partnerId: null,
  scheduledRetryOn: null,
  hasRetry: false,
});

const around = [
  ...["/partners", "/subscriptions", "/documents"].map((p) =>
    http.get(apiPath(p), () => HttpResponse.json({ result: [], totalCount: 0 })),
  ),
  http.get(apiPath("/xchanges/summary"), () =>
    HttpResponse.json({ counts: { processing: 0, success: 2, badResponse: 0, failed: 1 }, buckets: [], bucketMinutes: 0 }),
  ),
];

describe("grouping by arrival", () => {
  it("shows each arrival with its worst status, and opens to its deliveries", async () => {
    const asked: URLSearchParams[] = [];
    const { user } = renderApp("/exchanges", {
      handlers: [
        ...around,
        http.get(apiPath("/arrivals"), () =>
          HttpResponse.json({
            result: [arrival("a-1"), arrival("a-2", { status: "NoRoute", deliveries: 0, failed: 0, inputName: "unrouted.json" })],
            totalCount: 0,
          }),
        ),
        http.get(/\/api\/xchanges(\?|$)/, ({ request }) => {
          asked.push(new URL(request.url).searchParams);
          return HttpResponse.json({
            result: [delivery("x-1", "Save to ERP", true), delivery("x-2", "Map to System C", false)],
            totalCount: 0,
          });
        }),
      ],
    });

    const first = (await screen.findByText("orders.json")).closest("tr")!;
    expect(within(first).getByText("Failed")).toBeTruthy();
    expect(within(screen.getByText("unrouted.json").closest("tr")!).getByText("No route")).toBeTruthy();
    // Where it went and how, worst first, and the error that failed it - without opening it.
    const chips = await within(first).findAllByRole("button", { name: /^Open the .* delivery/ });
    expect(chips.map((c) => c.getAttribute("aria-label"))).toEqual([
      "Open the Map to System C delivery: Failed",
      "Open the Save to ERP delivery: Success",
    ]);
    expect(within(first).getByText("Connection refused")).toBeTruthy();
    // One read for every arrival on the page; the one nothing matched isn't asked about.
    expect(asked.some((q) => q.getAll("filter").includes("ArrivalId:1:a-1") && q.getAll("filter").includes("LatestOnly:1:true"))).toBe(true);

    await user.click(within(first).getByRole("button", { name: "Show its deliveries" }));
    // The arrival's own row, and its delivery's under it.
    await vi.waitFor(() => expect(screen.getAllByRole("row", { name: /Map to System C/ }).length).toBeGreaterThan(1));
  });

  it("groups by default, and shows the flat list on its own while the server can't group yet", async () => {
    let flatAsked = 0;
    renderApp("/exchanges", {
      handlers: [
        ...around,
        http.get(apiPath("/arrivals"), () =>
          HttpResponse.json({ ARRIVALS_NOT_READY: ["Grouping by arrival is available once its index is built."] }, { status: 400 }),
        ),
        http.get(/\/api\/xchanges(\?|$)/, () => {
          flatAsked++;
          return HttpResponse.json({ result: [], totalCount: 0 });
        }),
      ],
    });

    expect(await screen.findByText(/Grouping by arrival starts in a few minutes/)).toBeTruthy();
    await vi.waitFor(() => expect(flatAsked).toBeGreaterThan(0));
    expect(screen.queryByRole("button", { name: "Group by arrival" })).toBeNull();
  });

  it("lists an exchange from before arrivals on its own, and opens it from its row", async () => {
    const asked: string[] = [];
    const { user } = renderApp("/exchanges", {
      handlers: [
        ...around,
        http.get(apiPath("/arrivals"), () =>
          HttpResponse.json({
            result: [
              arrival("x-old", {
                kind: "Exchange",
                xchangeId: "x-old",
                entryId: 16,
                entryName: "Orders to ERP",
                inputName: null,
                status: "Success",
                deliveries: 1,
                failed: 0,
              }),
            ],
            totalCount: 1,
          }),
        ),
        http.get(/\/api\/xchanges/, ({ request }) => {
          asked.push(request.url);
          return HttpResponse.json({ result: [], totalCount: 0 });
        }),
      ],
    });

    const row = (await screen.findByText("Exchange from before arrivals")).closest("tr")!;
    expect(within(row).getByText("Orders to ERP")).toBeTruthy();
    expect(within(row).queryByRole("button", { name: "Show its deliveries" })).toBeNull();
    await user.click(row);
    await vi.waitFor(() => expect(asked.some((u) => u.includes("x-old"))).toBe(true));
    expect(asked.some((u) => u.includes("arrivalId"))).toBe(false);
  });

  it("refreshes the arrivals, not the hidden flat list, when Refresh is pressed", async () => {
    let arrivalsAsked = 0;
    let flatAsked = 0;
    let deliveriesAsked = 0;
    const { user } = renderApp("/exchanges", {
      handlers: [
        ...around,
        http.get(apiPath("/arrivals"), () => {
          arrivalsAsked++;
          return HttpResponse.json({ result: [arrival("a-1")], totalCount: 0 });
        }),
        http.get(/\/api\/xchanges(\?|$)/, ({ request }) => {
          // The page's own read of its arrivals' deliveries isn't the flat list.
          if (!new URL(request.url).searchParams.getAll("filter").some((f) => f.startsWith("ArrivalId:"))) flatAsked++;
          else deliveriesAsked++;
          return HttpResponse.json({ result: [], totalCount: 0 });
        }),
      ],
    });
    await screen.findByText("orders.json");
    await vi.waitFor(() => expect(deliveriesAsked).toBeGreaterThan(0));
    const before = arrivalsAsked;
    const deliveriesBefore = deliveriesAsked;

    await user.click(screen.getByRole("button", { name: "Refresh" }));

    await vi.waitFor(() => expect(arrivalsAsked).toBeGreaterThan(before));
    // The rows' deliveries too, so a delivery that finished shows with live refresh paused.
    await vi.waitFor(() => expect(deliveriesAsked).toBeGreaterThan(deliveriesBefore));
    expect(flatAsked).toBe(0);
  });

  it("opens an editor from the Arrival filter chip", async () => {
    const { user } = renderApp("/exchanges?arrivalId=a-1", {
      handlers: [
        ...around,
        http.get(apiPath("/arrivals"), () => HttpResponse.json({ result: [arrival("a-1")], totalCount: 0 })),
        http.get(/\/api\/xchanges(\?|$)/, () => HttpResponse.json({ result: [], totalCount: 0 })),
      ],
    });

    await user.click(await screen.findByRole("button", { name: "Edit filter: Arrival is a-1" }));
    expect(await screen.findByDisplayValue("a-1")).toBeTruthy();
  });

  it("opens an arrival with one delivery in one click, showing its values, route and pipeline", async () => {
    const { user, router } = renderApp("/exchanges", {
      handlers: [
        ...around,
        http.get(apiPath("/arrivals"), () =>
          HttpResponse.json({ result: [arrival("a-1", { deliveries: 1, failed: 1 })], totalCount: 0 }),
        ),
        http.get(/\/api\/xchanges(\?|$)/, () =>
          HttpResponse.json({
            result: [{ ...delivery("x-2", "Map to System C", false), promotedProperties: { awb: "AWB-1" } }],
            totalCount: 0,
          }),
        ),
        http.get(apiPath("/xchanges/x-2"), () => HttpResponse.json(null, { status: 404 })),
        http.get(apiPath("/arrivals/a-1"), () => HttpResponse.json(arrival("a-1", { deliveries: 1, failed: 1 }))),
      ],
    });

    const row = await screen.findByRole("row", { name: "Open exchange x-2" });
    expect(within(row).getByText("AWB-1")).toBeTruthy();
    expect(within(row).getByText("Map to System C")).toBeTruthy();
    expect(within(row).getByText(/^Failed while/)).toBeTruthy();
    expect(within(row).queryByRole("button", { name: "Show its deliveries" })).toBeNull();

    await user.click(row);
    expect(router.state.location.search).toContain("x-2");
  });

  it("shows the counts, not a partial list of routes, when the page's read of deliveries is cut short", async () => {
    // 250 is the page-wide cap: this arrival's other 50, its failure among them, were left out.
    const many = Array.from({ length: 250 }, (_, i) => ({
      ...delivery(`x-${i}`, `Route ${i}`, true),
      promotedProperties: { awb: `AWB-${i}` },
    }));
    renderApp("/exchanges", {
      handlers: [
        ...around,
        http.get(apiPath("/arrivals"), () =>
          HttpResponse.json({ result: [arrival("a-1", { deliveries: 300, failed: 1 })], totalCount: 0 }),
        ),
        http.get(/\/api\/xchanges(\?|$)/, () => HttpResponse.json({ result: many, totalCount: 0 })),
      ],
    });

    // Its values show once the deliveries are read; the counts stand in for the routes.
    expect(await screen.findByText("AWB-0")).toBeTruthy();
    expect(screen.getByText("300 deliveries")).toBeTruthy();
    expect(screen.getByText(", 1 failed")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Open the Route 0 delivery/ })).toBeNull();
  });

  it("folds From and Received into the other cells while an exchange is open beside the list", async () => {
    const { user } = renderApp("/exchanges", {
      handlers: [
        ...around,
        http.get(apiPath("/arrivals"), () =>
          HttpResponse.json({ result: [arrival("a-1", { deliveries: 1, failed: 1, partnerName: "Aramex" })], totalCount: 0 }),
        ),
        http.get(/\/api\/xchanges(\?|$)/, () => HttpResponse.json({ result: [delivery("x-2", "Map to System C", false)], totalCount: 0 })),
        http.get(apiPath("/xchanges/x-2"), () => HttpResponse.json(null, { status: 404 })),
        http.get(apiPath("/arrivals/a-1"), () => HttpResponse.json(arrival("a-1", { deliveries: 1, failed: 1 }))),
      ],
    });

    expect(await screen.findByRole("columnheader", { name: /From/ })).toBeVisible();
    await user.click(await screen.findByRole("row", { name: "Open exchange x-2" }));

    await waitFor(() => expect(screen.queryByRole("columnheader", { name: /From/ })).toBeNull());
    expect(screen.queryByRole("columnheader", { name: /Received/ })).toBeNull();
    const row = screen.getByRole("row", { name: "Open exchange x-2" });
    expect(within(row).getByText("· Internal bus · Aramex")).toBeVisible();
  });

  it("takes the arrival's values from a delivery that has some", async () => {
    renderApp("/exchanges", {
      handlers: [
        ...around,
        http.get(apiPath("/arrivals"), () => HttpResponse.json({ result: [arrival("a-1", { deliveries: 2 })], totalCount: 0 })),
        http.get(/\/api\/xchanges(\?|$)/, () =>
          HttpResponse.json({
            result: [
              { ...delivery("x-1", "To ERP", false), promotedProperties: { awb: null } },
              { ...delivery("x-2", "To System C", true), promotedProperties: { awb: "AWB-2" } },
            ],
            totalCount: 0,
          }),
        ),
      ],
    });

    expect(await screen.findByText("AWB-2")).toBeTruthy();
  });

  describe("selecting for a bulk action", () => {
    const one = (arrivalId: string, id: string, ok: boolean) => ({ ...delivery(id, `Route ${id}`, ok), arrivalId });
    /** Two arrivals and an exchange from before them: x-1 failed and x-2 delivered, x-3 failed, x-old failed. */
    const page = [
      arrival("a-1", { deliveries: 2, failed: 1 }),
      arrival("a-2", { deliveries: 1, failed: 1, inputName: "second.json" }),
      arrival("x-old", { kind: "Exchange", xchangeId: "x-old", deliveries: 1, failed: 1, inputName: "old.json" }),
    ];
    const latest = [one("a-1", "x-1", false), one("a-1", "x-2", true), one("a-2", "x-3", false)];
    const handlers = (previews: unknown[] = [], failed = 30) => [
      ...around.slice(0, 3),
      http.get(apiPath("/xchanges/summary"), () =>
        HttpResponse.json({ counts: { processing: 0, success: 2, badResponse: 0, failed }, buckets: [], bucketMinutes: 0 }),
      ),
      http.get(apiPath("/arrivals"), () => HttpResponse.json({ result: page, totalCount: 0 })),
      http.get(/\/api\/xchanges(\?|$)/, ({ request }) => {
        const filters = new URL(request.url).searchParams.getAll("filter");
        const failedOnly = filters.includes("StatusFilter:1:3");
        const mine = filters.find((f) => f.startsWith("ArrivalId:1:"))?.slice("ArrivalId:1:".length);
        return HttpResponse.json({
          result: latest.filter((x) => (!failedOnly || !x.status) && (!mine || x.arrivalId === mine)),
          totalCount: 0,
        });
      }),
      http.post(apiPath("/xchanges/bulkretrypreview"), async ({ request }) => {
        previews.push(await request.json());
        return HttpResponse.json({ selected: 3, willRetry: 3, limit: 500, overLimit: false, substituted: [], skipped: [], properties: {} });
      }),
    ];
    const selectPage = async (user: ReturnType<typeof renderApp>["user"]) => {
      const box = await screen.findByRole("checkbox", { name: "Select all on this page" });
      await waitFor(() => expect(box).toBeEnabled());
      await user.click(box);
      return box;
    };

    it("ticks what the filter matches on the page, and retries just those", async () => {
      const previews: unknown[] = [];
      const { user } = renderApp("/exchanges?status=failed", { handlers: handlers(previews) });

      expect(await selectPage(user)).toBeChecked();
      // Not x-2: it was delivered, and only its arrival is on the Failed tab.
      expect(screen.getByText("Only the 3 exchanges on this page.", { exact: false })).toBeVisible();
      expect(screen.getByRole("checkbox", { name: "Select the deliveries of orders.json" })).toBeChecked();
      expect(screen.getByRole("checkbox", { name: "Select x-3" })).toBeChecked();
      expect(screen.getByRole("checkbox", { name: "Select x-old" })).toBeChecked();

      await user.click(screen.getByRole("button", { name: "Retry selected…" }));
      await vi.waitFor(() => expect(previews).toHaveLength(1));
      expect((previews[0] as { ids: string[] }).ids.toSorted()).toEqual(["x-1", "x-3", "x-old"]);
    });

    it("goes on to everything matching, which an opened arrival's other deliveries are no part of", async () => {
      const previews: unknown[] = [];
      const { user } = renderApp("/exchanges?status=failed", { handlers: handlers(previews) });

      await selectPage(user);
      await user.click(screen.getByRole("button", { name: "Select all 30 matching this filter" }));
      expect(screen.getByText(/everything this filter matches/)).toBeVisible();

      await user.click(screen.getByRole("button", { name: "Show its deliveries" }));
      expect(await screen.findByRole("checkbox", { name: "Select x-1" })).toBeChecked();
      expect(screen.queryByRole("checkbox", { name: "Select x-2" })).toBeNull();

      await user.click(screen.getByRole("checkbox", { name: "Select x-3" }));
      expect(screen.getByText(/1 unticked/)).toBeVisible();
      await user.click(screen.getByRole("button", { name: "Retry selected…" }));
      await vi.waitFor(() => expect(previews).toHaveLength(1));
      expect(previews[0]).toMatchObject({ filters: ["StatusFilter:1:3"], excludeIds: ["x-3"] });
    });

    it("waits for the new filter's matches before an arrival can be ticked", async () => {
      const previews: unknown[] = [];
      let answer = () => {};
      const waiting = new Promise<void>((resolve) => (answer = resolve));
      const { user, router } = renderApp("/exchanges?status=failed", {
        handlers: [
          http.get(/\/api\/xchanges(\?|$)/, async ({ request }) => {
            if (!new URL(request.url).searchParams.getAll("filter").includes("StatusFilter:1:1")) return;
            await waiting;
            return HttpResponse.json({ result: [latest[1]], totalCount: 0 });
          }),
          ...handlers(previews),
        ],
      });
      const box = () => screen.queryByRole("checkbox", { name: "Select the deliveries of orders.json" });
      await waitFor(() => expect(box()).toBeVisible());

      await router.navigate("/exchanges?status=success");
      // x-1 is all that is known to match, and it matched the filter before this one.
      await waitFor(() => expect(box()).toBeNull());

      answer();
      await waitFor(() => expect(box()).toBeVisible());
      await user.click(box()!);
      await user.click(screen.getByRole("button", { name: "Retry selected…" }));
      await vi.waitFor(() => expect(previews).toHaveLength(1));
      expect((previews[0] as { ids: string[] }).ids).toEqual(["x-2"]);
    });

    it("keeps an arrival's box while the matches of one that just came in are read", async () => {
      let arrived = false;
      const { user } = renderApp("/exchanges?status=failed", {
        handlers: [
          http.get(apiPath("/arrivals"), () =>
            HttpResponse.json({ result: arrived ? [arrival("a-0", { inputName: "new.json" }), ...page] : page, totalCount: 0 }),
          ),
          http.get(/\/api\/xchanges(\?|$)/, ({ request }) =>
            new URL(request.url).searchParams.getAll("filter").some((f) => f.startsWith("ArrivalId:") && f.includes("a-0"))
              ? new Promise<never>(() => {})
              : undefined,
          ),
          ...handlers(),
        ],
      });
      const box = await screen.findByRole("checkbox", { name: "Select the deliveries of orders.json" });
      arrived = true;
      await user.click(screen.getByRole("button", { name: "Refresh" }));

      expect(await screen.findByText("new.json")).toBeVisible();
      expect(box).toBeVisible();
    });

    it("ticks a delivery that matches even when older attempts fill the read of what matches", async () => {
      const previews: unknown[] = [];
      const older = Array.from({ length: 250 }, (_, i) => one("a-1", `older-${i}`, false));
      const { user } = renderApp("/exchanges?status=failed", {
        handlers: [
          http.get(/\/api\/xchanges(\?|$)/, ({ request }) => {
            const filters = new URL(request.url).searchParams.getAll("filter");
            if (!filters.includes("StatusFilter:1:3") || filters.includes("LatestOnly:1:true")) return;
            return HttpResponse.json({ result: older, totalCount: 0 });
          }),
          ...handlers(previews),
        ],
      });

      await selectPage(user);
      expect(screen.getByText("Only the 3 exchanges on this page.", { exact: false })).toBeVisible();
      await user.click(screen.getByRole("button", { name: "Retry selected…" }));
      await vi.waitFor(() => expect(previews).toHaveLength(1));
      expect((previews[0] as { ids: string[] }).ids.toSorted()).toEqual(["x-1", "x-3", "x-old"]);
    });

    it("ticks an arrival's deliveries together, with a dash when only some are", async () => {
      const { user } = renderApp("/exchanges", { handlers: handlers([], 1) });

      const box = await screen.findByRole<HTMLInputElement>("checkbox", { name: "Select the deliveries of orders.json" });
      await user.click(box);
      expect(box).toBeChecked();
      expect(screen.getByText("2", { selector: "strong" })).toBeVisible();

      await user.click(screen.getByRole("button", { name: "Show its deliveries" }));
      await user.click(await screen.findByRole("checkbox", { name: "Select x-2" }));
      expect(box).not.toBeChecked();
      expect(box.indeterminate).toBe(true);
    });
  });
});
