import { screen, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { apiPath, renderApp } from "../../../__tests__/support/renderApp";

const ACME = { id: 7, name: "Acme Freight" };

const steps = {
  id: 3, name: "Acme webhook", type: "GatewayApiCall", documentName: "Shipment", state: "Running",
  via: "API gateway Orders", respondsTo: [], aggregationOf: null, schedules: [], source: null,
  validation: null, transformation: null as string | null, delivery: "HttpHandler", responseTo: null,
  responsePublished: false, mappingHere: true,
};

const handlers = [
  http.get(apiPath("/portal/subscriptions"), () =>
    HttpResponse.json([{ id: 3, name: "Acme webhook", type: "GatewayApiCall", documentName: "Shipment", paused: false, state: "Running", via: "API gateway Orders" }]),
  ),
  http.get(apiPath("/portal/subscription"), () => HttpResponse.json(steps)),
  http.get(apiPath("/portal/mappings"), () =>
    HttpResponse.json([{ subscriptionId: 3, subscriptionName: "Acme webhook", via: "API gateway Orders", documentName: "Shipment",
      customized: true, setAside: false, customizable: true, waiting: false, modifiedOn: null }]),
  ),
  http.get(apiPath("/portal/mapping"), () =>
    HttpResponse.json({ subscriptionId: 3, subscriptionName: "Acme webhook", customizable: true, default: null,
      theirs: { MappingRules: "{}" }, setAside: false, needsApproval: false, waiting: null, rejected: null }),
  ),
];

describe("a partner's subscriptions, on our own subscription page's steps", () => {
  it("lists how they're connected and whose mapping, and opens one to its steps with none of their settings", async () => {
    const { user } = renderApp("/portal/subscriptions", {
      as: { partner: ACME, permissions: ["portal-subscriptions.view", "portal-mappings.view"] },
      handlers,
    });

    const row = (await screen.findByText("Acme webhook")).closest("tr")!;
    expect(within(row).getByText("API gateway Orders")).toBeVisible();
    expect(within(row).getByText("Yours")).toBeVisible();
    await user.click(row);

    expect(await screen.findByRole("heading", { name: /Acme webhook/ })).toBeVisible();
    await user.click(screen.getByRole("button", { name: /Delivery/ }));
    expect(await screen.findByText("HttpHandler delivers it.")).toBeVisible();
    expect(screen.getByText(/ours to keep/)).toBeVisible();

    await user.click(screen.getByRole("button", { name: /Transformation/ }));
    // Their own mapping runs here, though ours doesn't map at all.
    expect(await screen.findByText("Your own mapping shapes what you receive.")).toBeVisible();
    expect(await screen.findByRole("button", { name: "See the mapping" })).toBeVisible();
  });

  it("says it couldn't load whose mapping, rather than that the document passes through", async () => {
    renderApp("/portal/subscriptions/3?stage=transformation", {
      as: { partner: ACME, permissions: ["portal-subscriptions.view", "portal-mappings.view"] },
      handlers: [handlers[1], http.get(apiPath("/portal/mappings"), () => new HttpResponse(null, { status: 500 })), handlers[3]],
    });
    expect(await screen.findByText("We couldn't load whose mapping you get.")).toBeVisible();
    expect(screen.queryByText(/passes through/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeVisible();
  });

  it("lists how they're connected to a role that can't see mappings", async () => {
    renderApp("/portal/subscriptions", { as: { partner: ACME, permissions: ["portal-subscriptions.view"] }, handlers: handlers.slice(0, 1) });
    const row = (await screen.findByText("Acme webhook")).closest("tr")!;
    expect(within(row).getByText("API gateway Orders")).toBeVisible();
    expect(screen.queryByRole("columnheader", { name: /Mapping/ })).not.toBeInTheDocument();
  });

  it("shows the steps but no mapping to a role that can't see mappings", async () => {
    steps.transformation = "Visual mapper";
    const { user } = renderApp("/portal/subscriptions/3", {
      as: { partner: ACME, permissions: ["portal-subscriptions.view"] },
      handlers: handlers.filter((_, i) => i < 2),
    });
    await user.click(await screen.findByRole("button", { name: /Transformation/ }));
    expect(await screen.findByText("Visual mapper shapes the document.")).toBeVisible();
    expect(screen.queryByText("What you receive")).not.toBeInTheDocument();
  });
});
