import { screen } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { apiPath, renderApp } from "../../../__tests__/support/renderApp";
import { noRows, raw } from "../../subscriptions/__tests__/subscriptionBackend";

// The canvas scrolls and measures, and jsdom does neither.
Element.prototype.scrollTo ??= () => {};
Element.prototype.scrollIntoView ??= () => {};
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const shipment = { id: 3, code: "SHIPMENT", name: "Shipment", documentFormat: "Json", busEnabled: false, promotedProperties: [], usedByCount: 0, retiredOn: null };
const http_ = {
  key: "NativeHttpHandler",
  native: true,
  versions: [],
  startupValues: { Url: { optional: false, default: null, private: false, description: null } },
};

/** What the canvas asks for around the one thing a test is about. */
const around = (created: Record<string, unknown>[]) => [
  http.get(apiPath("/adapters/Catalog"), () => HttpResponse.json([http_])),
  http.get(apiPath("/documents"), () => HttpResponse.json({ result: [shipment], totalCount: 1 })),
  http.get(apiPath("/documents/3"), () => HttpResponse.json({ ...shipment, busMessageTypeName: null, duplicateInterval: 0 })),
  http.post(apiPath("/subscriptions"), async ({ request }) => {
    created.push((await request.json()) as Record<string, unknown>);
    return HttpResponse.json(55);
  }),
  http.get(apiPath("/subscriptions/55"), () => HttpResponse.json(raw({ id: 55, name: "Label follow-up", type: "Response", handlerId: "NativeHttpHandler" }))),
  // The page that asked for it, once Create goes back there.
  http.get(apiPath("/subscriptions/10"), () => HttpResponse.json(raw({ id: 10, name: "Acme orders", type: "BusGateway", handlerId: "NativeHttpHandler" }))),
  http.post(apiPath("/subscriptions/:id/retryusage"), () => HttpResponse.json([])),
  http.get(apiPath("/subscriptions/sourcepaths"), () => HttpResponse.json({ subscriptionId: null, xchangeId: null, receivedOn: null, paths: [] })),
  ...["/datasources/Providers"].map((p) => http.get(apiPath(p), () => HttpResponse.json([]))),
  ...["/subscriptions", "/globaladaptervaluessets", "/connections", "/busgateways", "/apigateways", "/partners", "/workgroups", "/retrypolicies", "/audit", "/xchanges"].map((p) =>
    http.get(apiPath(p), () => HttpResponse.json(noRows)),
  ),
];

/**
 * A new response subscription is its canvas before it exists: what it carries on its first card, its
 * pipeline after it. Nothing is made until Create; started from a Then step elsewhere, Create goes
 * back there with it picked.
 */
describe("a new response subscription", () => {
  it("is made from its canvas, and goes back to the step that asked for it", async () => {
    const created: Record<string, unknown>[] = [];
    const { user, router } = renderApp(`/response-subscriptions/new?return=${encodeURIComponent("/subscriptions/10?stage=response")}`, {
      handlers: around(created),
    });

    expect(await screen.findByText("Not created yet", undefined, { timeout: 5000 })).toBeVisible();
    expect(screen.getByText(/Still needs the information type it carries, a name and a delivery/)).toBeVisible();
    expect(screen.getByRole("button", { name: "Create" })).toBeDisabled();

    await user.click(screen.getByRole("combobox", { name: "Information type" }));
    await user.click(await screen.findByRole("option", { name: /Shipment/ }));
    await user.type(screen.getByPlaceholderText("Name it"), "Label follow-up");
    // Its delivery, on the canvas's Delivery card.
    await user.click(screen.getByText("Needed"));
    await user.click(await screen.findByRole("combobox", { name: "handler adapter" }));
    await user.click(await screen.findByRole("option", { name: /NativeHttpHandler|HTTP/ }));
    await user.type(await screen.findByLabelText(/^Url|^URL/), "https://labels.example/in");

    const visited: string[] = [];
    router.subscribe((state) => visited.push(state.location.pathname + state.location.search));
    await user.click(screen.getByRole("button", { name: "Create" }));
    await expect.poll(() => created.length).toBe(1);
    expect(created[0]).toMatchObject({
      type: "Response",
      name: "Label follow-up",
      documentId: 3,
      handlerId: "NativeHttpHandler",
      handlerProperties: [{ key: "Url", value: "https://labels.example/in" }],
    });
    // Back with it picked - the page there takes the mark off once it has read it.
    await expect.poll(() => visited).toContain("/subscriptions/10?stage=response&pickedResponse=55");
  });
});
