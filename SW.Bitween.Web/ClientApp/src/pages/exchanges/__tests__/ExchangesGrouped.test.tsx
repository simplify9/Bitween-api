import { screen, within } from "@testing-library/react";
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
    expect(within(first).getByText("3 deliveries")).toBeTruthy();
    expect(within(first).getByText(", 1 failed")).toBeTruthy();
    expect(within(first).getByText("Failed")).toBeTruthy();
    expect(within(screen.getByText("unrouted.json").closest("tr")!).getByText("No route")).toBeTruthy();

    await user.click(within(first).getByRole("button", { name: "Show its deliveries" }));
    expect(await screen.findByText(/Map to System C/)).toBeTruthy();
    expect(asked.some((q) => q.getAll("filter").includes("ArrivalId:1:a-1"))).toBe(true);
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
    const { user } = renderApp("/exchanges", {
      handlers: [
        ...around,
        http.get(apiPath("/arrivals"), () => {
          arrivalsAsked++;
          return HttpResponse.json({ result: [arrival("a-1")], totalCount: 0 });
        }),
        http.get(/\/api\/xchanges(\?|$)/, () => {
          flatAsked++;
          return HttpResponse.json({ result: [], totalCount: 0 });
        }),
      ],
    });
    await screen.findByText("orders.json");
    const before = arrivalsAsked;

    await user.click(screen.getByRole("button", { name: "Refresh" }));

    await vi.waitFor(() => expect(arrivalsAsked).toBeGreaterThan(before));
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
});
