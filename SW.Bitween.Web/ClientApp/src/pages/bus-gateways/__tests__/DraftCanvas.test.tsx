import { screen } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { apiPath, renderApp } from "../../../__tests__/support/renderApp";

// jsdom has neither, and the canvas uses both.
Element.prototype.scrollTo ??= () => {};
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const noRows = { result: [], totalCount: 0 };
const events = { id: 3, code: "ERP_EVENT", name: "ERP event", documentFormat: "Json", busEnabled: true, busMessageTypeName: "ErpEvent", promotedProperties: [], usedByCount: 0, retiredOn: null };

/**
 * A new entry point opens on its canvas before it exists. Nothing is made until Create - or Add route,
 * which makes it first and then opens its first route, on the page it has become.
 */
describe("a new bus gateway's canvas", () => {
  it("makes nothing until it has what it needs, then makes it and opens its first route", async () => {
    let posted = 0;
    const { user, router } = renderApp("/bus-gateways/new", {
      handlers: [
        http.get(apiPath("/adapters/Catalog"), () => HttpResponse.json([])),
        http.get(apiPath("/documents"), () => HttpResponse.json({ result: [events], totalCount: 1 })),
        http.post(apiPath("/busgateways"), () => {
          posted++;
          return HttpResponse.json(7);
        }),
        http.get(apiPath("/busgateways/7"), () => new HttpResponse(null, { status: 404 })),
        ...["/busgateways", "/partners", "/subscriptions"].map((p) => http.get(apiPath(p), () => HttpResponse.json(noRows))),
      ],
    });

    expect(await screen.findByText("Not created yet", undefined, { timeout: 5000 })).toBeVisible();
    expect(screen.getByRole("heading", { name: "New bus gateway", level: 1 })).toBeVisible();

    // Add route with nothing filled in: says what is missing, and makes nothing.
    await user.click(screen.getByRole("button", { name: /Add route/ }));
    expect(screen.getByText(/Still needs a name and an information type to listen for/)).toBeVisible();
    expect(posted).toBe(0);

    await user.type(screen.getByLabelText("Name"), "ERP events");
    expect(screen.getByRole("heading", { name: "ERP events", level: 1 })).toBeVisible();
    await user.click(screen.getByRole("combobox", { name: "Information type" }));
    await user.click(await screen.findByRole("option", { name: /ERP event/ }));
    // The source card says what it will listen for, before anything is made.
    expect(screen.getByText("ErpEvent")).toBeVisible();

    await user.click(screen.getByRole("button", { name: /Add route/ }));
    await expect.poll(() => posted).toBe(1);
    await expect.poll(() => router.state.location.pathname).toBe("/bus-gateways/7");
    expect(router.state.location.search).toBe("?route=new&node=route");
  });
});
