import { screen, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";
import { ALL_PERMISSIONS, apiPath, renderApp } from "../../../__tests__/support/renderApp";

/**
 * What a canvas shows without a click: a source's facts, each route's last 7 days, and - zoomed out -
 * only names and health, so many routes stay legible. A route's panel lists its latest exchanges.
 */
Element.prototype.scrollTo ??= () => {};
Element.prototype.scrollIntoView ??= () => {};
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const noRows = { result: [], totalCount: 0 };
const lastHour = new Date(Date.now() - 3 * 3600_000).toISOString();

const open = (
  path: string,
  recent: unknown[] = [],
  { stats = { total: 120, failed: 3, lastExchangeHour: lastHour }, permissions, partners = true }: {
    stats?: { total: number; failed: number; lastExchangeHour: string | null };
    permissions?: string[];
    partners?: boolean;
  } = {},
) =>
  renderApp(path, {
    as: permissions ? { permissions } : {},
    handlers: [
      ...(partners ? [] : [http.get(apiPath("/partners"), () => new HttpResponse(null, { status: 403 }))]),
      http.get(apiPath("/busgateways/1"), () =>
        HttpResponse.json({
          id: 1,
          name: "Aramex events",
          documentId: 3,
          documentName: "Shipment",
          routesCount: 1,
          inactive: false,
          dataSourceId: null,
          routes: [
            {
              id: 5,
              name: "Save to ERP",
              subscriptionId: 41,
              subscriptionName: "ERP",
              partnerId: null,
              partnerName: null,
              matchExpression: { type: "one_of", path: "$.status", values: ["DELIVERED"] },
            },
          ],
        }),
      ),
      http.get(apiPath("/metrics/subscriptions"), () =>
        HttpResponse.json({
          since: null,
          days: 7,
          subscriptions: [{ subscriptionId: 41, name: "ERP", type: "BusGateway", status: "ok", ...stats, badResponse: 0, daily: [] }],
        }),
      ),
      http.get(/\/api\/xchanges(\?|$)/, () => HttpResponse.json({ result: recent, totalCount: 0 })),
      http.get(apiPath("/subscriptions/41"), () => new HttpResponse(null, { status: 404 })),
      ...["/adapters/Catalog", "/datasources/Providers", "/entrypointversions/history"].map((p) =>
        http.get(apiPath(p), () => HttpResponse.json([])),
      ),
      ...["/busgateways", "/documents", "/partners", "/subscriptions", "/audit", "/apigateways"].map((p) =>
        http.get(apiPath(p), () => HttpResponse.json(noRows)),
      ),
    ],
  });

describe("a richer canvas", () => {
  it("shows a source's facts and each route's last 7 days, and only names and health zoomed out", async () => {
    const { user } = open("/bus-gateways/1");

    expect(await screen.findByText("Messages published on Bitween's bus", {}, { timeout: 5000 })).toBeTruthy();
    expect(screen.getByText("Every message offered to its route")).toBeTruthy();

    const card = screen.getByRole("button", { name: "Route: Save to ERP" });
    expect(await within(card).findByText("117 ok")).toBeTruthy();
    expect(within(card).getByText("· 3 failed")).toBeTruthy();
    expect(within(card).getByText("· 3h ago")).toBeTruthy();
    expect(within(card).getByText("status is DELIVERED")).toBeTruthy();

    for (let i = 0; i < 4; i++) await user.click(screen.getByRole("button", { name: "Zoom out" }));
    const small = screen.getByRole("button", { name: "Route: Save to ERP" });
    expect(within(small).queryByText("status is DELIVERED")).toBeNull();
    expect(within(small).queryByText("117 ok")).toBeNull();
    expect(screen.queryByText("Messages published on Bitween's bus")).toBeNull();
  });

  it("lists a route's latest exchanges in its panel, each opening on the Exchanges page", async () => {
    open("/bus-gateways/1?route=5&node=route", [
      {
        id: "x-1",
        subscriptionId: 41,
        documentId: 3,
        status: false,
        exception: "Connection refused",
        startedOn: lastHour,
        promotedProperties: { awb: "AWB-9" },
        retryFor: null,
        arrivalId: "a-1",
      },
    ]);

    const recent = await screen.findByRole("region", { name: "Recent exchanges" }, { timeout: 5000 });
    expect(await within(recent).findByText("AWB-9")).toBeTruthy();
    expect(within(recent).getByRole("link", { name: /AWB-9/ })).toHaveAttribute("href", "/exchanges?ids=x-1&group=flat");
    expect(within(recent).getByRole("link", { name: "See all" })).toHaveAttribute("href", "/exchanges?subscriptionId=41");
  });

  it("opens a linked route in view", async () => {
    const scrolled = vi.spyOn(Element.prototype, "scrollIntoView");
    open("/bus-gateways/1?route=5&node=route");

    await screen.findByRole("button", { name: "Route: Save to ERP" }, { timeout: 5000 });
    await expect.poll(() => scrolled.mock.contexts.some((el) => (el as Element).id === "route-5")).toBe(true);
    scrolled.mockRestore();
  });

  it("says when an idle route last ran, even before the 7 days counted", async () => {
    const tenDaysAgo = new Date(Date.now() - 10 * 24 * 3600_000).toISOString();
    open("/bus-gateways/1", [], { stats: { total: 0, failed: 0, lastExchangeHour: tenDaysAgo } });

    const card = await screen.findByRole("button", { name: "Route: Save to ERP" }, { timeout: 5000 });
    expect(await within(card).findByText("Nothing in 7 days")).toBeTruthy();
    expect(within(card).getByText(/^· .*ago$/)).toBeTruthy();
  });

  it("leaves out a route's latest exchanges for someone who can't see exchanges", async () => {
    open("/bus-gateways/1?route=5&node=route", [], { permissions: ALL_PERMISSIONS.filter((p) => p !== "exchanges.view") });

    expect(await screen.findByRole("button", { name: "Close this step" }, { timeout: 5000 })).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Recent exchanges" })).toBeNull();
  });

  it("reads a route's latest exchanges without the right to list partners", async () => {
    open("/bus-gateways/1?route=5&node=route", [{ id: "x-1", subscriptionId: 41, documentId: 3, status: true, startedOn: lastHour, promotedProperties: { awb: "AWB-9" }, retryFor: null }], {
      partners: false,
    });

    const recent = await screen.findByRole("region", { name: "Recent exchanges" }, { timeout: 5000 });
    expect(await within(recent).findByText("AWB-9")).toBeTruthy();
  });
});
