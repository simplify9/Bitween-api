import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { apiPath, renderApp } from "../../../__tests__/support/renderApp";
import { onAPhone } from "../../../__tests__/support/phone";

const noRows = { result: [], totalCount: 0 };

// jsdom has neither, and the canvas a route opens on uses both.
Element.prototype.scrollTo ??= () => {};
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

/** RawBusGateway in src/api/http/gateways.ts, with no routes until a test gives it some. */
const gateway = (id: number, name: string) => ({
  id,
  name,
  documentId: 3,
  documentName: "Shipment",
  routesCount: 0,
  inactive: false,
  routes: [],
  dataSourceId: null,
});

const handlers = (routes: unknown[] = []) => [
  http.get(apiPath("/busgateways/1"), () =>
    HttpResponse.json({ ...gateway(1, "Label distribution"), routes, routesCount: routes.length }),
  ),
  http.get(apiPath("/busgateways/2"), () => HttpResponse.json(gateway(2, "Tracking fan-out"))),
  ...["/adapters/Catalog", "/datasources/Providers"].map((p) => http.get(apiPath(p), () => HttpResponse.json([]))),
  ...["/busgateways", "/documents", "/partners", "/subscriptions", "/audit"].map((p) =>
    http.get(apiPath(p), () => HttpResponse.json(noRows)),
  ),
];

describe("a bus gateway's page", () => {
  it("offers a new subscription only to a new route", async () => {
    const saved = { id: 5, subscriptionId: 9, subscriptionName: "Label print", partnerId: null, partnerName: null, matchExpression: null };
    const { router } = renderApp("/bus-gateways/1?route=new&node=route", {
      handlers: [
        ...handlers([saved]),
        // The saved route's subscription; this test is about the route, not what it runs.
        http.get(apiPath("/subscriptions/9"), () => new HttpResponse(null, { status: 404 })),
        ...["/apigateways", "/xchanges"].map((p) => http.get(apiPath(p), () => HttpResponse.json(noRows))),
      ],
    });
    expect(await screen.findByRole("button", { name: /New subscription/ })).toBeVisible();

    // Updating a route takes an existing subscription; a new one here could never be saved.
    await router.navigate("/bus-gateways/1?route=5&node=route");
    await waitFor(() => expect(screen.queryByRole("button", { name: /New subscription/ })).not.toBeInTheDocument());
    expect(screen.getByRole("combobox", { name: "Subscription" })).toBeVisible();
  });

  it("starts over when another gateway is opened from it", async () => {
    const { router } = renderApp("/bus-gateways/1", { handlers: handlers() });

    expect(await screen.findByDisplayValue("Label distribution")).toBeVisible();

    // What a listener card on the canvas does when the listener is on another gateway.
    await router.navigate("/bus-gateways/2");

    // Its own name, not the one just left read back as an unsaved rename of this one.
    expect(await screen.findByDisplayValue("Tracking fan-out")).toBeVisible();
    await waitFor(() => expect(screen.queryByDisplayValue("Label distribution")).not.toBeInTheDocument());
    expect(screen.queryByText(/^Unsaved/)).not.toBeInTheDocument();
  });
});

describe("a bus gateway's canvas", () => {
  /** RawBusGatewayRoute: a named route on an array path, and one with no name. */
  const routes = [
    {
      id: 5,
      name: "Item has no Nozzle ID yet",
      subscriptionId: 9,
      subscriptionName: "Nozzle sync",
      partnerId: null,
      partnerName: null,
      matchExpression: { type: "not_exists", path: "$.items[*].nozzleId" },
      handlerId: null,
    },
    {
      id: 6,
      name: null,
      subscriptionId: 10,
      subscriptionName: "Label print",
      partnerId: 7,
      partnerName: "Aramex",
      matchExpression: { type: "one_of", path: "$.status", values: ["DELIVERED"] },
      handlerId: null,
    },
  ];
  const withRoutes = () => [
    ...handlers(routes),
    ...[9, 10].map((id) => http.get(apiPath(`/subscriptions/${id}`), () => new HttpResponse(null, { status: 404 }))),
    ...["/apigateways", "/xchanges"].map((p) => http.get(apiPath(p), () => HttpResponse.json(noRows))),
  ];

  it("draws every route at once, by its name or its filter in words", async () => {
    renderApp("/bus-gateways/1", { handlers: withRoutes() });

    const named = await screen.findByRole("button", { name: "Route: Item has no Nozzle ID yet" });
    // The path without its "$.", under the name rather than in its place.
    expect(within(named).getByText("items[*].nozzleId has no value")).toBeVisible();
    expect(within(named).getByText("No partner")).toBeVisible();

    const unnamed = screen.getByRole("button", { name: "Route: status is DELIVERED" });
    expect(within(unnamed).getByText("Aramex")).toBeVisible();
    // Nothing selected: the gateway's own panels.
    expect(screen.getByText(/The gateway itself\. Pick a route or a step/)).toBeVisible();
  });

  it("fades the routes a search leaves out, and counts the rest", async () => {
    renderApp("/bus-gateways/1", { handlers: withRoutes() });
    await screen.findByRole("button", { name: "Route: Item has no Nozzle ID yet" });

    await userEvent.type(screen.getByRole("textbox", { name: "Search routes" }), "aramex");

    expect(screen.getByText("1 of 2 routes")).toBeVisible();
    expect(document.getElementById("route-5")).toHaveClass("opacity-35");
    expect(document.getElementById("route-6")).not.toHaveClass("opacity-35");
  });

  it("shows a filter's path in the condition builder when no property carries it", async () => {
    renderApp("/bus-gateways/1?route=5&node=route", { handlers: withRoutes() });

    // It was an empty box over a filter that worked.
    expect(await screen.findByRole("combobox", { name: "Property" })).toHaveDisplayValue("items[*].nozzleId");
    expect(screen.getByDisplayValue("Item has no Nozzle ID yet")).toHaveAttribute("id", "bs-route-name");
  });
});

describe("a bus gateway's page on a phone", () => {
  onAPhone();

  it("lists the routes as cards in place of the canvas", async () => {
    const saved = { id: 5, subscriptionId: 9, subscriptionName: "Label print", partnerId: null, partnerName: null, matchExpression: null };
    renderApp("/bus-gateways/1", {
      handlers: [
        ...handlers([saved]),
        http.get(apiPath("/subscriptions/9"), () => new HttpResponse(null, { status: 404 })),
        ...["/apigateways", "/xchanges"].map((p) => http.get(apiPath(p), () => HttpResponse.json(noRows))),
      ],
    });

    const routes = within(await screen.findByRole("list", { name: "Routes" }));
    expect(routes.getByText("Label print")).toBeVisible();
    expect(routes.getByText("Every message · Any partner")).toBeVisible();
    expect(routes.getByRole("link", { name: "Open subscription" })).toHaveAttribute("href", "/subscriptions/9");
    expect(screen.getByText("The route canvas opens on a screen wider than 900 px.")).toBeVisible();
  });
});
