import { screen, within } from "@testing-library/react";
import { http, HttpResponse, type JsonBodyType } from "msw";
import { describe, expect, it } from "vitest";
import { apiPath, renderApp } from "../../../__tests__/support/renderApp";

/**
 * Where our team sees that a partner maps a subscription their own way, made in the partner portal:
 * on the partner's page, and beside the partner on each gateway that reaches it.
 */
const empty = { result: [], totalCount: 0 };
const json = (path: string, body: JsonBodyType) => http.get(apiPath(path), () => HttpResponse.json(body));
const none = (...paths: string[]) => paths.map((p) => json(p, empty));

describe("a partner's own mappings, as our team sees them", () => {
  it("are listed on the partner's page, each opening its subscription", async () => {
    renderApp("/partners/7", {
      handlers: [
        json("/partners/7", { name: "Acme", apiCredentials: [], adapterProperties: {}, secretProperties: [], changesNeedApproval: true }),
        json("/partners/7/ownmappings", [
          { subscriptionId: 21, subscriptionName: "Acme webhook", changedOn: "2026-11-25T10:00:00Z", changedBy: "Pat", inUse: true, waiting: true },
        ]),
        ...none("/partners", "/apigateways", "/busgateways", "/xchanges", "/subscriptions", "/audit"),
      ],
    });

    const panel = (await screen.findByRole("heading", { name: "Their own mappings" })).closest("section")!;
    expect(within(panel).getByRole("link", { name: "Acme webhook" })).toHaveAttribute("href", "/subscriptions/21");
    expect(within(panel).getByText("Waiting")).toBeVisible();
  });

  it("are marked on the API gateway route that runs them", async () => {
    // jsdom has neither, and the gateway's canvas uses both.
    Element.prototype.scrollTo ??= () => {};
    globalThis.ResizeObserver ??= class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
    const route = (id: number, name: string, ownMapping: boolean) => ({
      id, name, subscriptionId: 21, subscriptionName: "Acme webhook", callers: [id === 1 ? 7 : 8], answersCaller: true,
      inactive: false, partnerId: null, partnerName: null, matchExpression: null, documentId: 3, ownMapping,
      mapperId: null, handlerId: null, then: [], responseMessageTypeName: null,
    });
    const caller = (partnerId: number, partnerName: string) => ({
      partnerId, partnerName, partnerLoginIdentity: null, documentId: 3, documentName: "Order", syncAnswers: null, answers: null,
    });
    renderApp("/api-gateways/15", {
      handlers: [
        json("/apigateways/15", {
          id: 15, name: "Orders", urlName: "orders", inactive: false, partners: [], authentication: null, defaultKeyHeader: "partnerkey",
          callers: [caller(7, "Acme"), caller(8, "Beta")],
          routes: [route(1, "For Acme", true), route(2, "For Beta", false)],
        }),
        json("/apigateways/15/rejections", { node: "web-1:12", since: "2026-10-10T08:00:00Z", counts: {}, recent: [] }),
        json("/adapters/Catalog", []),
        json("/datasources/Providers", []),
        ...none("/subscriptions", "/documents", "/partners", "/busgateways", "/apigateways", "/xchanges", "/audit"),
      ],
    });

    const acme = await screen.findByRole("button", { name: "Route: For Acme" }, { timeout: 5000 });
    expect(within(acme).getByText("Own mapping")).toBeVisible();
    expect(within(screen.getByRole("button", { name: "Route: For Beta" })).queryByText("Own mapping")).not.toBeInTheDocument();
  });
});
