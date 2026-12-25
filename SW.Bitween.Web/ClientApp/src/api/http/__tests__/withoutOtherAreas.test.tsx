import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it } from "vitest";
import { server } from "../../../__tests__/support/server";
import { apiPath } from "../../../__tests__/support/renderApp";
import { exchangeMethods } from "../exchanges";
import { subscriptionMethods } from "../subscriptions";

/** A role that may view subscriptions and exchanges, but not the areas those pages borrow names from. */
describe("lists for a role that can't open the areas around them", () => {
  const refused = () => HttpResponse.json({ title: "Forbidden", status: 403 }, { status: 403 });
  const namesOnly = (names: Record<string, string>) => ({ request }: { request: Request }) =>
    new URL(request.url).searchParams.get("lookup") === "true" ? HttpResponse.json(names) : refused();
  const subscription = { id: 5, name: "Orders to ERP", type: 1, documentId: 10, partnerId: 7, inactive: false, pausedOn: null };

  beforeEach(() => {
    server.use(
      http.get(apiPath("/partners"), namesOnly({ 7: "Cedar Stores" })),
      http.get(apiPath("/documents"), namesOnly({ 10: "Sales order" })),
      http.get(apiPath("/documents/10"), refused),
      http.get(apiPath("/apigateways"), refused),
      http.get(apiPath("/busgateways"), refused),
    );
  });

  it("still lists subscriptions, with their names", async () => {
    server.use(http.get(apiPath("/subscriptions"), () => HttpResponse.json({ result: [subscription], totalCount: 1 })));

    const page = await subscriptionMethods.searchSubscriptionRows({ search: "", type: null, offset: 0, limit: 20 });

    expect(page.total).toBe(1);
    expect(page.result[0]).toMatchObject({
      name: "Orders to ERP",
      informationTypeCode: "Sales order",
      partners: [{ id: 7, name: "Cedar Stores" }],
    });
  });

  it("still opens a subscription", async () => {
    server.use(
      http.get(apiPath("/subscriptions"), () => HttpResponse.json({ result: [subscription], totalCount: 1 })),
      http.get(apiPath("/subscriptions/5"), () => HttpResponse.json(subscription)),
      http.get(apiPath("/xchanges"), refused),
    );

    expect(await subscriptionMethods.getSubscription(5)).toMatchObject({ name: "Orders to ERP", recentExchanges: [] });
  });

  it("still lists exchanges", async () => {
    server.use(http.get(apiPath("/xchanges"), () => HttpResponse.json({ result: [], totalCount: 0 })));

    expect(await exchangeMethods.searchExchanges({ offset: 0, limit: 20 })).toEqual({ result: [], total: 0 });
  });
});
