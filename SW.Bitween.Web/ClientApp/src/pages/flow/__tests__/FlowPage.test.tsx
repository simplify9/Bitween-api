import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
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
});
