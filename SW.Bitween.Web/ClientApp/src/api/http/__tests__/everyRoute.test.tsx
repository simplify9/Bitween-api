import { http, HttpResponse } from "msw";
import { expect, it } from "vitest";
import { server } from "../../../__tests__/support/server";
import { apiPath } from "../../../__tests__/support/renderApp";
import { subscriptionMethods } from "../subscriptions";

/** The server's `partners` keep one subscription per caller; a caller's other routes are only in `routes`. */
it("counts the gateway for a subscription that is not the first its caller runs", async () => {
  const route = (id: number, subscriptionId: number, callers: number[] = []) => ({ id, subscriptionId, documentId: 10, callers });
  server.use(
    http.get(apiPath("/subscriptions/6"), () => HttpResponse.json({ id: 6, name: "Archive", type: 1, documentId: 10, partnerId: null })),
    http.get(apiPath("/subscriptions"), () => HttpResponse.json({ result: [], totalCount: 0 })),
    http.get(apiPath("/documents/10"), () => HttpResponse.json({ id: 10, name: "Order", promotedProperties: [] })),
    http.get(apiPath("/busgateways"), () => HttpResponse.json({ result: [], totalCount: 0 })),
    http.get(apiPath("/partners"), () => HttpResponse.json({})),
    http.get(apiPath("/xchanges"), () => HttpResponse.json({ result: [], totalCount: 0 })),
    http.get(apiPath("/apigateways"), () =>
      HttpResponse.json({
        result: [
          {
            id: 1,
            name: "Orders",
            urlName: "orders",
            partners: [{ partnerId: 7, partnerName: "Cedar Shop", subscriptionId: 5, subscriptionName: "ERP" }],
            callers: [
              { partnerId: 7, partnerName: "Cedar Shop", documentId: 10, documentName: "Order" },
              { partnerId: 8, partnerName: "Palm Shop", documentId: 10, documentName: "Order" },
            ],
            routes: [route(1, 5), route(2, 6), route(3, 6, [8])],
          },
        ],
        totalCount: 1,
      }),
    ),
  );

  const { apiGatewayAttachments } = await subscriptionMethods.getSubscription(6);

  expect(apiGatewayAttachments.map((a) => a.partnerName)).toEqual(["Cedar Shop", "Palm Shop"]);
});
