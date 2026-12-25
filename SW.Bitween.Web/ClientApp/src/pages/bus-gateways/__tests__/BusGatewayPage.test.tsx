import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";
import { apiPath, renderApp } from "../../../__tests__/support/renderApp";
import { onAPhone } from "../../../__tests__/support/phone";

const noRows = { result: [], totalCount: 0 };

// jsdom has neither, and the canvas a route opens on uses both.
Element.prototype.scrollTo ??= () => {};
Element.prototype.scrollIntoView ??= () => {};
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
  ...["/adapters/Catalog", "/datasources/Providers", "/entrypointversions/history"].map((p) =>
    http.get(apiPath(p), () => HttpResponse.json([])),
  ),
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

describe("saving a bus gateway", () => {
  it("sends back the endpoint settings it can't show, so a rename doesn't wipe them", async () => {
    const bodies: Record<string, unknown>[] = [];
    const onBroker = {
      ...gateway(1, "Label distribution"),
      dataSourceId: 4,
      dataSourceName: "Acme broker",
      endpoint: "labels",
      endpointProperties: { Prefetch: "5" },
    };
    const { user } = renderApp("/bus-gateways/1", {
      handlers: [
        http.get(apiPath("/busgateways/1"), () => HttpResponse.json(onBroker)),
        http.post(apiPath("/busgateways/1"), async ({ request }) => {
          bodies.push((await request.json()) as Record<string, unknown>);
          return new HttpResponse(null, { status: 204 });
        }),
        ...handlers(),
        ...["/apigateways", "/xchanges"].map((p) => http.get(apiPath(p), () => HttpResponse.json(noRows))),
      ],
    });
    await user.type(await screen.findByDisplayValue("Label distribution"), " 2");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toMatchObject({ name: "Label distribution 2", endpoint: "labels", endpointProperties: { Prefetch: "5" } });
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

  it("draws every route at once, by its name or its subscription's, with its filter in a When block", async () => {
    renderApp("/bus-gateways/1", { handlers: withRoutes() });

    const named = await screen.findByRole("button", { name: "Route: Item has no Nozzle ID yet" });
    // The path without its "$.", in the When block under the name.
    expect(within(named).getByText("items[*].nozzleId has no value")).toBeVisible();
    expect(within(named).getByText("No partner")).toBeVisible();

    const unnamed = screen.getByRole("button", { name: "Route: Label print" });
    expect(within(unnamed).getByText("status is DELIVERED")).toBeVisible();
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

  it("makes a route the fallback: no filter, drawn last, and saved so", async () => {
    const bodies: Record<string, unknown>[] = [];
    const { user } = renderApp("/bus-gateways/1?route=5&node=route", {
      handlers: [
        ...withRoutes(),
        http.post(apiPath("/busgateways/1/updateroute"), async ({ request }) => {
          bodies.push((await request.json()) as Record<string, unknown>);
          return new HttpResponse(null, { status: 204 });
        }),
      ],
    });
    await screen.findByRole("combobox", { name: "Property" });

    await user.click(screen.getByRole("checkbox", { name: /Fallback/ }));

    expect(screen.queryByRole("combobox", { name: "Property" })).not.toBeInTheDocument();
    const card = screen.getByRole("button", { name: "Route: Item has no Nozzle ID yet" });
    expect(within(card).getByText("Fallback")).toBeVisible();
    expect(within(card).getByText("Otherwise")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toMatchObject({ routeId: 5, fallback: true, matchExpression: null });
  });

  it("draws a saved fallback after the other routes, and lets no other route be one", async () => {
    const fallbackFirst = [{ ...routes[0], name: null, matchExpression: null, fallback: true }, routes[1]];
    renderApp("/bus-gateways/1?route=6&node=route", {
      handlers: [
        ...handlers(fallbackFirst),
        ...[9, 10].map((id) => http.get(apiPath(`/subscriptions/${id}`), () => new HttpResponse(null, { status: 404 }))),
        ...["/apigateways", "/xchanges"].map((p) => http.get(apiPath(p), () => HttpResponse.json(noRows))),
      ],
    });

    const cards = await screen.findAllByRole("button", { name: /^Route: / });
    expect(cards.map((c) => c.getAttribute("aria-label"))).toEqual(["Route: Label print", "Route: Nozzle sync"]);
    expect(within(cards[1]).getByText("Otherwise")).toBeVisible();
    expect(screen.getByRole("checkbox", { name: /Fallback/ })).toBeDisabled();
  });

  it("shows a filter's path in the condition builder when no property carries it", async () => {
    renderApp("/bus-gateways/1?route=5&node=route", { handlers: withRoutes() });

    // It was an empty box over a filter that worked.
    expect(await screen.findByRole("combobox", { name: "Property" })).toHaveDisplayValue("items[*].nozzleId");
    expect(screen.getByDisplayValue("Item has no Nozzle ID yet")).toHaveAttribute("id", "bs-route-name");
  });
});

describe("a route's Then steps on the canvas", () => {
  /** RawSubscription in src/api/http/subscriptions.ts. */
  const sub = (id: number, name: string, type: string, extra: Record<string, unknown> = {}) => ({
    id,
    name,
    type,
    documentId: 3,
    partnerId: null,
    aggregationForId: null,
    handlerId: "NativeHttpHandler",
    mapperId: null,
    receiverId: null,
    validatorId: null,
    dataSourceId: null,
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
    then: [],
    responseMessageTypeName: null,
    runOnBadResponses: false,
    receiveOn: null,
    aggregateOn: null,
    pausedOn: null,
    isRunning: false,
    consecutiveFailures: 0,
    lastException: null,
    ...extra,
  });
  const route = { id: 5, name: null, subscriptionId: 9, subscriptionName: "Nozzle sync", partnerId: null, partnerName: null, matchExpression: null };
  const steps = [
    { id: 1, name: "Confirm", subscriptionId: 20, passOn: "Reply", matchExpression: null, partnerId: null },
    { id: 2, name: "Archive original", subscriptionId: 21, passOn: "Original", matchExpression: { type: "one_of", path: "$.status", values: ["DONE"] }, partnerId: null },
  ];
  const withSteps = () => [
    ...handlers([{ ...route, then: steps.map((t) => ({ ...t, subscriptionName: t.name })) }]),
    http.get(apiPath("/subscriptions/9"), () => HttpResponse.json(sub(9, "Nozzle sync", "BusGateway", { then: steps }))),
    http.get(apiPath("/subscriptions/20"), () => HttpResponse.json(sub(20, "Confirm to Aramex", "Response"))),
    http.get(apiPath("/subscriptions/21"), () => HttpResponse.json(sub(21, "Archive to S3", "Response"))),
    http.post(apiPath("/subscriptions/:id/retryusage"), () => HttpResponse.json([])),
    http.get(apiPath("/documents/3"), () =>
      HttpResponse.json({ id: 3, code: "SHIPMENT", name: "Shipment", documentFormat: "Json", busEnabled: false, promotedProperties: [], usedByCount: 1, retiredOn: null }),
    ),
    http.get(apiPath("/subscriptions/sourcepaths"), () => HttpResponse.json({ subscriptionId: 9, xchangeId: null, receivedOn: null, paths: [] })),
    ...["/apigateways", "/xchanges", "/workgroups", "/retrypolicies"].map((p) => http.get(apiPath(p), () => HttpResponse.json(noRows))),
  ];

  it("draws every step, opens the first, and follows another in its place", async () => {
    const { user, router } = renderApp("/bus-gateways/1?route=5&node=route&then=1", { handlers: withSteps() });

    // The first step is open as the next hop; the second waits beside it, saying what it gets.
    expect(await screen.findByTitle("Confirm to Aramex")).toBeVisible();
    const other = await screen.findByRole("button", { name: "Then step 2: Archive original" });
    expect(within(other).getByText("Hands on the original file")).toBeVisible();
    expect(within(other).getByText("status is DONE")).toBeVisible();
    expect(within(other).getByText("Runs as the partner that fed it")).toBeVisible();

    await user.click(other);

    expect(await screen.findByTitle("Archive to S3")).toBeVisible();
    expect(new URLSearchParams(router.state.location.search).get("path")).toBe("1");
    // The open step keeps its card, with its condition, in front of its subscription.
    const opened = screen.getByRole("button", { name: "Then step 2, open: Archive original" });
    expect(within(opened).getByText("status is DONE")).toBeVisible();
    // And the step that was open is now the one waiting.
    expect(screen.getByRole("button", { name: "Then step 1: Confirm" })).toBeVisible();

    // Clicking the open step shows its settings: the Then panel of the subscription it follows.
    await user.click(opened);
    expect(new URLSearchParams(router.state.location.search).get("node")).toBe("response");
  });

  it("drops the pinned version when another adapter is picked", async () => {
    const bodies: Record<string, unknown>[] = [];
    const { user } = renderApp("/bus-gateways/1?route=5&node=delivery", {
      handlers: [
        http.get(apiPath("/adapters/Catalog"), () =>
          HttpResponse.json(["NativeHttpHandler", "NativeFtpHandler"].map((key) => ({ key, native: true, versions: [], startupValues: {} }))),
        ),
        http.get(apiPath("/subscriptions/9"), () => HttpResponse.json(sub(9, "Nozzle sync", "BusGateway", { handlerVersion: "1.2.0" }))),
        http.post(apiPath("/subscriptions/9"), async ({ request }) => {
          bodies.push((await request.json()) as Record<string, unknown>);
          return new HttpResponse(null, { status: 204 });
        }),
        ...withSteps(),
      ],
    });
    await user.click(await screen.findByRole("combobox", { name: "handler adapter" }));
    await user.click(await screen.findByRole("option", { name: /Ftp/i }));
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    // 1.2.0 was the old adapter's: kept, the delivery would look for a version the new one never had.
    expect(bodies[0]).toMatchObject({ handlerId: "NativeFtpHandler", handlerVersion: null });
  });

  it("shows a response subscription defined in the Then panel where it is drawn", async () => {
    const scrolled = vi.spyOn(Element.prototype, "scrollIntoView");
    const user = userEvent.setup();
    renderApp("/bus-gateways/1?route=5&node=response", {
      handlers: [
        ...handlers([{ ...route, then: [] }]),
        http.get(apiPath("/subscriptions/9"), () => HttpResponse.json(sub(9, "Nozzle sync", "BusGateway"))),
        ...withSteps().slice(handlers().length + 3),
      ],
    });

    await user.click(await screen.findByRole("button", { name: /^Add$/ }, { timeout: 5000 }));
    await user.click(await screen.findByText("Run a new response subscription"));

    // Its pipeline - where its delivery is set - is brought into view, not left past the edge.
    await waitFor(() => expect(scrolled.mock.contexts.some((el) => (el as Element).id === "hop-1")).toBe(true));
    scrolled.mockRestore();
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
