import { screen, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { apiPath, renderApp } from "../../../__tests__/support/renderApp";

/**
 * An entry point's versions on its own panels: what each save changed, a version beside now, and a
 * restore that puts it all back and reloads the page. That the server restores it whole is
 * EntryPointVersionTests.
 */
Element.prototype.scrollTo ??= () => {};
Element.prototype.scrollIntoView ??= () => {};
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const noRows = { result: [], totalCount: 0 };
const route = (id: number, name: string) => ({ id, name, subscriptionId: 9, subscriptionName: "Nozzle sync", partnerId: null, partnerName: null, matchExpression: null });

describe("an entry point's versions", () => {
  it("lists what each save changed, compares one with now, and restores it", async () => {
    let restored: unknown = null;
    let loads = 0;
    const { user } = renderApp("/bus-gateways/1", {
      handlers: [
        http.get(apiPath("/busgateways/1"), () => {
          loads++;
          return HttpResponse.json({
            id: 1,
            name: "Aramex events",
            documentId: 3,
            documentName: "Shipment",
            routesCount: 1,
            inactive: false,
            dataSourceId: null,
            routes: [route(5, restored ? "Old name" : "New name")],
          });
        }),
        http.get(apiPath("/entrypointversions/history"), () =>
          HttpResponse.json([
            { number: 2, savedOn: "2026-12-20T10:00:00Z", savedBy: "Hamza", changed: ["checks", "a route changed"] },
            { number: 1, savedOn: "2026-12-19T10:00:00Z", savedBy: "Hamza", changed: [] },
          ]),
        ),
        http.get(apiPath("/entrypointversions/revision"), () =>
          HttpResponse.json({
            number: 1,
            savedOn: "2026-12-19T10:00:00Z",
            snapshot: { settings: { name: "Aramex events", checks: { schemaCheck: true, rules: [] } }, callers: [], routes: [{ routeId: 5, name: "Old name" }] },
            current: { settings: { name: "Aramex events", checks: { schemaCheck: false, rules: [] } }, callers: [], routes: [{ routeId: 5, name: "New name" }] },
            restoring: ["checks", "a route changed"],
          }),
        ),
        http.post(apiPath("/entrypointversions/restore"), async ({ request }) => {
          restored = await request.json();
          return HttpResponse.json(null);
        }),
        http.get(apiPath("/subscriptions/9"), () => new HttpResponse(null, { status: 404 })),
        ...["/adapters/Catalog", "/datasources/Providers"].map((p) => http.get(apiPath(p), () => HttpResponse.json([]))),
        ...["/busgateways", "/documents", "/partners", "/subscriptions", "/audit", "/apigateways", "/xchanges"].map((p) =>
          http.get(apiPath(p), () => HttpResponse.json(noRows)),
        ),
      ],
    });

    const versions = (await screen.findByText("Versions", { selector: "h2, h3" }, { timeout: 5000 })).closest("section") ?? document.body;
    expect(await within(versions as HTMLElement).findByText("Checks, a route changed")).toBeTruthy();
    expect(within(versions as HTMLElement).getByText("First version recorded")).toBeTruthy();

    await user.click(within(versions as HTMLElement).getByRole("button", { name: "Compare" }));
    const compare = within(await screen.findByRole("dialog", { name: "Version #1 compared with now" }));
    expect(compare.getByText("Checks, a route changed")).toBeTruthy();
    expect(compare.getByText("Routes")).toBeTruthy();
    await user.click(compare.getByRole("button", { name: /Close/ }));

    const before = loads;
    await user.click(within(versions as HTMLElement).getByRole("button", { name: "Restore" }));
    const confirm = within(await screen.findByRole("dialog", { name: "Restore version #1?" }));
    await user.click(confirm.getByRole("button", { name: "Restore" }));

    await expect.poll(() => restored).toEqual({ entryKind: "busGateway", entryId: 1, number: 1 });
    await expect.poll(() => loads).toBeGreaterThan(before);
    expect(await screen.findByRole("button", { name: "Route: Old name" })).toBeTruthy();
  });
});
