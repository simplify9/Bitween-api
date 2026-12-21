import { screen, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { apiPath, renderApp } from "../../../__tests__/support/renderApp";
import { caller, gateway } from "../../api-gateways/__tests__/gatewayHarness";

/**
 * A partner's page lists every route it goes through: on an API gateway it calls, those for it -
 * named, or for every caller of the type it sends - and anywhere, those that run as it. A gateway it
 * calls with no route for it says so.
 */
const empty = { result: [], totalCount: 0 };
const route = (id: number, fields: Record<string, unknown> = {}) => ({
  id,
  name: null,
  subscriptionId: 40 + id,
  subscriptionName: `Subscription ${id}`,
  callers: [],
  answersCaller: false,
  inactive: false,
  fallback: false,
  partnerId: null,
  partnerName: null,
  matchExpression: null,
  documentId: 3,
  ownMapping: false,
  then: [],
  ...fields,
});

describe("a partner's routes", () => {
  it("lists the routes for it as a caller and those that run as it, each opening its route", async () => {
    renderApp("/partners/7", {
      handlers: [
        http.get(apiPath("/partners/7"), () =>
          HttpResponse.json({ name: "Acme", apiCredentials: [], adapterProperties: {}, secretProperties: [], loginIdentity: null }),
        ),
        http.get(apiPath("/apigateways"), () =>
          HttpResponse.json({
            result: [
              gateway({
                id: 15,
                name: "Orders",
                callers: [caller(7, "Acme"), caller(8, "Globex")],
                routes: [
                  route(1, { name: "To ERP", answersCaller: true }),
                  route(2, { name: "Globex only", callers: [8] }),
                  route(3, { name: "Done ones", callers: [7], inactive: true, matchExpression: { type: "one_of", path: "$.status", values: ["DONE"] } }),
                ],
              }),
              gateway({ id: 16, name: "Returns", urlName: "returns", callers: [caller(7, "Acme")], routes: [] }),
            ],
            totalCount: 2,
          }),
        ),
        http.get(apiPath("/busgateways"), () =>
          HttpResponse.json({
            result: [{ id: 2, name: "Events", documentId: 3, documentName: "Order", inactive: false, routesCount: 1, routes: [route(5, { partnerId: 7, partnerName: "Acme" })] }],
            totalCount: 1,
          }),
        ),
        ...["/subscriptions", "/xchanges", "/audit", "/partners"].map((p) => http.get(apiPath(p), () => HttpResponse.json(empty))),
      ],
    });

    const list = within((await screen.findByText("Routes it goes through", {}, { timeout: 5000 })).parentElement!);
    expect(list.getByRole("link", { name: "To ERP" })).toHaveAttribute("href", "/api-gateways/15?route=1&node=route");
    expect(list.getByText("Answers")).toBeVisible();
    expect(list.getByRole("link", { name: "Done ones" })).toBeVisible();
    expect(list.getByText("status is DONE")).toBeVisible();
    expect(list.queryByRole("link", { name: "Globex only" })).toBeNull();
    expect(list.getByText("It calls this gateway, but no route is for it.")).toBeVisible();
    expect(list.getByRole("link", { name: "Subscription 5" })).toHaveAttribute("href", "/bus-gateways/2?route=5&node=route");
    expect(list.getByText("· runs as it")).toBeVisible();
  });
});
