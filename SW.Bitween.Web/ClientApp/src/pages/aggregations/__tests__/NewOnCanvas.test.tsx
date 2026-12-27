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

const http_ = {
  key: "NativeHttpHandler",
  native: true,
  versions: [],
  startupValues: { Url: { optional: false, default: null, private: false, description: null } },
};
const source = raw({ id: 8, name: "Shipments to ERP", type: "Receiving", partnerId: 5 });
const acme = { id: 5, name: "Acme", key: "acme", subscriptionsCount: 1 };

/**
 * A new aggregation is its canvas before it exists. Started from a subscription (`?source=`) it rolls
 * that one up, belongs to its partner unless another is picked, runs daily until told otherwise, and
 * is made off.
 */
describe("a new aggregation", () => {
  it("is made from its canvas, rolling up the subscription it was started from", async () => {
    const created: Record<string, unknown>[] = [];
    const { user, router } = renderApp("/aggregations/new?source=8", {
      handlers: [
        http.get(apiPath("/adapters/Catalog"), () => HttpResponse.json([http_])),
        http.get(apiPath("/subscriptions"), () => HttpResponse.json({ result: [source], totalCount: 1 })),
        http.get(apiPath("/partners"), () => HttpResponse.json({ result: [acme], totalCount: 1 })),
        http.post(apiPath("/subscriptions"), async ({ request }) => {
          created.push((await request.json()) as Record<string, unknown>);
          return HttpResponse.json(56);
        }),
        http.get(apiPath("/subscriptions/56"), () => HttpResponse.json(raw({ id: 56, name: "Daily manifest", type: "Aggregation", aggregationForId: 8 }))),
        // A daily run is well inside how long exchanges are kept: no warning.
        http.post(apiPath("/retention/aggregation"), () => HttpResponse.json({ warning: null })),
        // What the source carries, read for the values its delivery could use; not needed here.
        http.get(apiPath("/documents/3"), () => new HttpResponse(null, { status: 404 })),
        ...["/datasources/Providers"].map((p) => http.get(apiPath(p), () => HttpResponse.json([]))),
        ...["/documents", "/busgateways", "/apigateways", "/workgroups", "/retrypolicies", "/audit", "/xchanges", "/globaladaptervaluessets", "/connections"].map(
          (p) => http.get(apiPath(p), () => HttpResponse.json(noRows)),
        ),
      ],
    });

    expect(await screen.findByText("Not created yet", undefined, { timeout: 5000 })).toBeVisible();
    // What it rolls up, on its first card; a daily run to start with.
    expect(await screen.findAllByText("Shipments to ERP")).not.toHaveLength(0);
    expect(screen.getAllByText(/^Daily at \d{1,2}:\d{2}/)).not.toHaveLength(0);
    expect(screen.getByText(/Still needs a name and a delivery/)).toBeVisible();

    await user.type(screen.getByPlaceholderText("Name it"), "Daily manifest");
    await user.click(screen.getByText("Needed"));
    await user.click(await screen.findByRole("combobox", { name: "handler adapter" }));
    await user.click(await screen.findByRole("option", { name: /NativeHttpHandler|HTTP/ }));
    await user.type(await screen.findByLabelText(/^Url|^URL/), "https://erp.example/manifest");

    await user.click(screen.getByRole("button", { name: "Create" }));
    await expect.poll(() => created.length).toBe(1);
    expect(created[0]).toMatchObject({
      type: "Aggregation",
      name: "Daily manifest",
      aggregationForId: 8,
      // The source's partner, suggested and not changed.
      partnerId: 5,
      handlerId: "NativeHttpHandler",
      schedules: [expect.objectContaining({ recurrence: "Daily", hours: 0, minutes: 0 })],
      // Made off unless asked: its first run collects everything the source ever produced.
      inactive: true,
    });
    await expect.poll(() => router.state.location.pathname).toBe("/aggregations/56");
  });
});
