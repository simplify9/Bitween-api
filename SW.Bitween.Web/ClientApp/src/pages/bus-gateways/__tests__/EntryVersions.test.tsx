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
const gateway = (name: string) => ({
  id: 1,
  name,
  documentId: 3,
  documentName: "Shipment",
  routesCount: 1,
  inactive: false,
  dataSourceId: null,
  routes: [route(5, "To ERP")],
});
const history = (numbers: number[]) =>
  numbers.map((number) => ({ number, savedOn: "2026-12-20T10:00:00Z", savedBy: "Hamza", changed: number === 1 ? [] : ["name"] }));
const around = [
  http.get(apiPath("/subscriptions/9"), () => new HttpResponse(null, { status: 404 })),
  ...["/adapters/Catalog", "/datasources/Providers"].map((p) => http.get(apiPath(p), () => HttpResponse.json([]))),
  ...["/busgateways", "/documents", "/partners", "/subscriptions", "/audit", "/apigateways", "/xchanges"].map((p) =>
    http.get(apiPath(p), () => HttpResponse.json(noRows)),
  ),
];
/** Its own panels show one section at a time: Versions is picked from their pills first. */
const openVersions = async () => {
  const tab = await screen.findByRole("tab", { name: "Versions" }, { timeout: 5000 });
  if (tab.getAttribute("aria-selected") !== "true") tab.click();
  return (await screen.findByText("Versions", { selector: "h2, h3" }, { timeout: 5000 })).closest("section") ?? document.body;
};
const versionsPanel = async () => within((await openVersions()) as HTMLElement);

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

    const versions = await openVersions();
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

  it("marks the newest version Current again after an ordinary save", async () => {
    let name = "Aramex events";
    const { user } = renderApp("/bus-gateways/1", {
      handlers: [
        ...around,
        http.get(apiPath("/busgateways/1"), () => HttpResponse.json(gateway(name))),
        http.post(apiPath("/busgateways/1"), async ({ request }) => {
          name = ((await request.json()) as { name: string }).name;
          return HttpResponse.json(null);
        }),
        http.get(apiPath("/entrypointversions/history"), () =>
          HttpResponse.json(history(name === "Aramex events" ? [2, 1] : [3, 2, 1])),
        ),
      ],
    });

    const versions = await versionsPanel();
    expect(await versions.findByText("#2")).toBeTruthy();
    const title = screen.getByRole("textbox", { name: "Name" });
    await user.clear(title);
    await user.type(title, "Aramex shipments");
    await user.click(screen.getByRole("button", { name: /^Save/ }));

    expect(await versions.findByText("#3")).toBeTruthy();
    // #2 is no longer the one marked Current, so it can be restored to undo the save.
    expect(versions.getAllByRole("button", { name: "Restore" }).length).toBe(2);
  });

  it("says when its versions can't be read, rather than that there are none", async () => {
    renderApp("/bus-gateways/1", {
      handlers: [
        ...around,
        http.get(apiPath("/busgateways/1"), () => HttpResponse.json(gateway("Aramex events"))),
        http.get(apiPath("/entrypointversions/history"), () => new HttpResponse(null, { status: 500 })),
      ],
    });

    const versions = await versionsPanel();
    expect(await versions.findByRole("button", { name: "Try again" })).toBeTruthy();
    expect(versions.queryByText(/No versions yet/)).toBeNull();
  });

  it("seeds the page from the restored gateway even when the first reload fails", async () => {
    let restored = false;
    let failNext = false;
    const { user } = renderApp("/bus-gateways/1", {
      handlers: [
        ...around,
        http.get(apiPath("/busgateways/1"), () => {
          if (failNext) {
            failNext = false;
            return new HttpResponse(null, { status: 500 });
          }
          return HttpResponse.json(gateway(restored ? "Aramex restored" : "Aramex events"));
        }),
        http.get(apiPath("/entrypointversions/history"), () => HttpResponse.json(history([2, 1]))),
        http.post(apiPath("/entrypointversions/restore"), () => {
          restored = true;
          failNext = true;
          return HttpResponse.json(null);
        }),
      ],
    });

    const versions = await versionsPanel();
    await user.click(await versions.findByRole("button", { name: "Restore" }));
    await user.click(within(await screen.findByRole("dialog", { name: "Restore version #1?" })).getByRole("button", { name: "Restore" }));

    await user.click(await screen.findByRole("button", { name: "Try again" }));

    expect(await screen.findByDisplayValue("Aramex restored")).toBeTruthy();
    // Nothing unsaved: what was there before isn't a change waiting to undo the restore.
    expect(screen.queryByRole("button", { name: /^Save/ })).toBeNull();
  });
});
