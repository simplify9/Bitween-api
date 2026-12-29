import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";
import { apiPath, renderApp } from "../../../__tests__/support/renderApp";
import { empty } from "../../../__tests__/support/listPage";

// jsdom has neither, and the map's canvas uses both.
Element.prototype.scrollTo ??= () => {};
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

describe("the flow page", () => {
  it("opens on an empty instance without asking for anything it can't have", async () => {
    renderApp("/flow", {
      handlers: [
        ...empty("/subscriptions", "/documents", "/apigateways", "/busgateways"),
        http.get(apiPath("/scheduledjobs"), () => HttpResponse.json([])),
      ],
    });
    expect(await screen.findByRole("heading", { level: 1 })).toBeVisible();
  });

  const gateways = [
    { id: 1, name: "Orders in", urlName: "orders", partnersCount: 0, inactive: false, partners: [], callers: [], routes: [] },
    { id: 2, name: "Returns in", urlName: "returns", partnersCount: 0, inactive: false, partners: [], callers: [], routes: [] },
  ];
  const handlers = [
    ...empty("/subscriptions", "/documents", "/busgateways"),
    http.get(apiPath("/apigateways"), () => HttpResponse.json({ result: gateways, totalCount: 2 })),
    http.get(apiPath("/scheduledjobs"), () => HttpResponse.json([])),
  ];

  it("fades what the search leaves out, and focuses on one node from the address", async () => {
    const user = userEvent.setup();
    const { router } = renderApp("/flow", { handlers });

    const orders = await screen.findByRole("link", { name: /Orders in/ });
    await user.type(screen.getByRole("textbox", { name: "Search the map" }), "returns");
    expect(orders.className).toContain("opacity-30");
    expect(screen.getByRole("link", { name: /Returns in/ }).className).not.toContain("opacity-30");

    await router.navigate("/flow?focus=apigw:1");
    expect(await screen.findByText(/Showing Orders in and what follows it/)).toBeVisible();
    expect(screen.queryByRole("link", { name: /Returns in/ })).toBeNull();
  });

  it("keeps the search and the kind filter in the address, and counts the matches", async () => {
    const user = userEvent.setup();
    const { router } = renderApp("/flow?q=returns&kind=apiGateway", { handlers });

    const box = await screen.findByRole("textbox", { name: "Search the map" });
    expect(box).toHaveValue("returns");
    expect(screen.getByRole("button", { name: "API gateways" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("1 match")).toBeVisible();

    await user.clear(box);
    await user.type(box, "zzzz");
    expect(await screen.findByText("No match")).toBeVisible();
    await vi.waitFor(() => expect(router.state.location.search).toContain("q=zzzz"));
  });

  it("starts a new focus at its beginning, even when its map is the same size", async () => {
    const scrolled = vi.spyOn(Element.prototype, "scrollTo");
    const { router } = renderApp("/flow?focus=apigw:1", { handlers });
    expect(await screen.findByText(/Showing Orders in and what follows it/)).toBeVisible();
    const before = scrolled.mock.calls.length;

    await router.navigate("/flow?focus=apigw:2");
    expect(await screen.findByText(/Showing Returns in and what follows it/)).toBeVisible();
    expect(scrolled.mock.calls.length).toBeGreaterThan(before);
    scrolled.mockRestore();
  });

  it("drops the last 24 hours' numbers when they can't be refreshed, rather than show old ones", async () => {
    let failing = false;
    const { queryClient } = renderApp("/flow", {
      handlers: [
        ...empty("/subscriptions", "/documents", "/busgateways"),
        http.get(apiPath("/apigateways"), () =>
          HttpResponse.json({
            result: [{ ...gateways[0], routes: [{ id: 7, subscriptionId: 10, subscriptionName: "ERP", callers: [], answersCaller: false, inactive: false }] }],
            totalCount: 1,
          }),
        ),
        http.get(apiPath("/scheduledjobs"), () => HttpResponse.json([])),
        http.get(apiPath("/metrics/subscriptions"), () =>
          failing
            ? new HttpResponse(null, { status: 500 })
            : HttpResponse.json({
                since: null,
                days: 1,
                subscriptions: [{ subscriptionId: 10, name: "ERP", type: "GatewayApiCall", status: "ok", total: 50, failed: 0, badResponse: 0, lastExchangeHour: null, daily: [] }],
              }),
        ),
      ],
    });
    expect(await screen.findByText("50 in 24h")).toBeVisible();

    failing = true;
    await queryClient.refetchQueries();
    await expect.poll(() => screen.queryByText("50 in 24h")).toBeNull();
  });
});
