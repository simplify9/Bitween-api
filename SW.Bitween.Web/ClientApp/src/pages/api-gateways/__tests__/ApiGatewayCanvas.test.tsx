import { screen, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { apiPath } from "../../../__tests__/support/renderApp";
import { caller, openGateway } from "./gatewayHarness";

/**
 * An API gateway on the route canvas: every route at once, each saying who it is for, whether it
 * answers, and whether it runs. That the server runs them so is ApiGatewayRouteTests.
 */
const route = (id: number, fields: Record<string, unknown>) => ({
  id,
  name: null,
  subscriptionId: 40 + id,
  subscriptionName: `Subscription ${id}`,
  callers: [],
  answersCaller: false,
  inactive: false,
  partnerId: null,
  partnerName: null,
  matchExpression: null,
  documentId: 3,
  ownMapping: false,
  mapperId: null,
  handlerId: null,
  then: [],
  responseMessageTypeName: null,
  ...fields,
});

const detail = {
  callers: [caller(7, "Acme"), caller(8, "Globex")],
  routes: [
    route(1, { name: "Save to ERP", answersCaller: true }),
    route(2, { name: "Notify Globex", callers: [8], matchExpression: { type: "one_of", path: "$.status", values: ["DONE"] } }),
    route(3, { name: "Old copy", callers: [7], inactive: true }),
  ],
};

describe("an API gateway's canvas", () => {
  it("draws every route, who it is for, which answers and which is off", async () => {
    openGateway(detail);

    const erp = await screen.findByRole("button", { name: "Route: Save to ERP" }, { timeout: 5000 });
    expect(within(erp).getByText("every caller (2)")).toBeVisible();
    expect(within(erp).getByText("Answers")).toBeVisible();
    expect(within(erp).getByText("Runs as the caller")).toBeVisible();

    const globex = screen.getByRole("button", { name: "Route: Notify Globex" });
    expect(within(globex).getByText("Globex")).toBeVisible();
    expect(within(globex).getByText("status is DONE")).toBeVisible();
    expect(within(globex).queryByText("Answers")).not.toBeInTheDocument();

    expect(within(screen.getByRole("button", { name: "Route: Old copy" })).getByText("Off")).toBeVisible();
    // The source: where partners call.
    expect(screen.getByText("/api/gateway/orders")).toBeVisible();
  });

  it("saves a route's callers, answer and state", async () => {
    const sent: Record<string, unknown>[] = [];
    const { user } = openGateway(detail, [
      http.post(apiPath("/apigateways/15/updateroute"), async ({ request }) => {
        sent.push((await request.json()) as Record<string, unknown>);
        return HttpResponse.json(null);
      }),
      http.get(apiPath("/subscriptions/41"), () => new HttpResponse(null, { status: 404 })),
    ]);

    await user.click(await screen.findByRole("button", { name: "Route: Save to ERP" }, { timeout: 5000 }));
    await user.click(await screen.findByRole("radio", { name: "Only these" }));
    await user.click(screen.getByRole("checkbox", { name: "Globex" }));
    await user.click(screen.getByRole("checkbox", { name: /Answers the caller/ }));
    expect(screen.getByText(/Unsaved: the route \(callers, answers the caller\)/)).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    await expect.poll(() => sent.length).toBe(1);
    expect(sent[0]).toMatchObject({ routeId: 1, subscriptionId: 41, callers: [7, 8], answersCaller: false, inactive: false });
  });
});
