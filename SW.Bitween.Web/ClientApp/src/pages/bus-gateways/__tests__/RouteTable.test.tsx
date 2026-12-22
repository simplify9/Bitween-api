import { screen, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { apiPath, renderApp } from "../../../__tests__/support/renderApp";

/**
 * Many routes as a table: the same search and filters as the canvas, but rows they leave out are
 * hidden; sortable; a row opens its route's panels.
 */
Element.prototype.scrollTo ??= () => {};
Element.prototype.scrollIntoView ??= () => {};
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const noRows = { result: [], totalCount: 0 };
const route = (id: number, name: string, partnerId: number | null, partnerName: string | null) => ({
  id,
  name,
  subscriptionId: 40 + id,
  subscriptionName: `Subscription ${id}`,
  partnerId,
  partnerName,
  matchExpression: null,
});

const open = (path: string) =>
  renderApp(path, {
    handlers: [
      http.get(apiPath("/busgateways/1"), () =>
        HttpResponse.json({
          id: 1,
          name: "Aramex events",
          documentId: 3,
          documentName: "Shipment",
          routesCount: 3,
          inactive: false,
          dataSourceId: null,
          routes: [route(5, "Beta", 7, "Aramex"), route(6, "Alpha", null, null), route(7, "Gamma", 8, "DHL")],
        }),
      ),
      http.get(/\/api\/subscriptions\/4\d$/, () => new HttpResponse(null, { status: 404 })),
      ...["/adapters/Catalog", "/datasources/Providers", "/entrypointversions/history"].map((p) =>
        http.get(apiPath(p), () => HttpResponse.json([])),
      ),
      ...["/busgateways", "/documents", "/partners", "/subscriptions", "/audit", "/apigateways", "/xchanges"].map((p) =>
        http.get(apiPath(p), () => HttpResponse.json(noRows)),
      ),
    ],
  });

const names = () =>
  screen
    .getAllByRole("row", { name: /^Route: / })
    .map((r) => r.getAttribute("aria-label")!.replace("Route: ", ""));

describe("a gateway's routes as a table", () => {
  it("switches from the canvas, sorts, filters by partner, and opens a route from its row", async () => {
    const { user, router } = open("/bus-gateways/1");

    await user.click(await screen.findByRole("button", { name: "Table" }, { timeout: 5000 }));
    expect(router.state.location.search).toContain("view=table");
    expect(names()).toEqual(["Alpha", "Beta", "Gamma"]);

    await user.click(screen.getByRole("button", { name: "Route" }));
    expect(names()).toEqual(["Gamma", "Beta", "Alpha"]);
    // The same button, still focused, sorts back.
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Route" }));
    await user.keyboard("{Enter}");
    expect(names()).toEqual(["Alpha", "Beta", "Gamma"]);
    // A row is what "jump to" scrolls to.
    expect(screen.getByRole("row", { name: "Route: Beta" })).toHaveAttribute("id", "route-5");

    await user.click(screen.getByRole("combobox", { name: "Runs as" }));
    await user.click(await screen.findByRole("option", { name: /Aramex/ }));
    expect(names()).toEqual(["Beta"]);
    expect(screen.getByText("1 of 3 routes")).toBeTruthy();

    await user.click(screen.getByRole("row", { name: "Route: Beta" }));
    expect(router.state.location.search).toContain("route=5");
    expect(within(screen.getByRole("row", { name: "Route: Beta" })).getByText("Runs as Aramex")).toBeTruthy();
  });

  it("opens as a table from a shared link", async () => {
    open("/bus-gateways/1?view=table");
    expect(await screen.findByRole("row", { name: "Route: Gamma" }, { timeout: 5000 })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Table" })).toHaveAttribute("aria-pressed", "true");
  });
});
