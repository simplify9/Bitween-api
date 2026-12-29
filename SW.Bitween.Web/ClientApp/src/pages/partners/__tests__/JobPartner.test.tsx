import { screen } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { expect, it } from "vitest";
import { apiPath, renderApp } from "../../../__tests__/support/renderApp";
import { page } from "../../../__tests__/support/listPage";

/**
 * A scheduled job can find the partner by a value in each item, so nothing names the partner itself.
 * It used to read as unused, with every property "safe to change or remove".
 */
it.each([
  ["finds the partner by one of its values", "jobPartnerIds"],
  ["reads that value of every partner", "readPartnerIds"],
])("lists a job that %s as a use of it", async (_, partners) => {
  renderApp("/partners/7", {
    handlers: [
      http.get(apiPath("/partners/generatekey"), () => HttpResponse.json("7f3a9c1e5b24d8")),
      http.get(apiPath("/partners/7"), () =>
        HttpResponse.json({ name: "NORTH STAR", apiCredentials: [], adapterProperties: { "Vessel ID": "42", Unused: "x" }, secretProperties: [] }),
      ),
      http.get(apiPath("/subscriptions"), () =>
        HttpResponse.json(
          page([
            {
              id: 3, name: "Orders to accounting", type: "Receiving", documentId: 1, partnerId: null, [partners]: [7],
              handlerProperties: [], mapperProperties: [], receiverProperties: [], validatorProperties: [],
              references: { globals: [], partnerProperties: ["vessel id"] },
            },
          ]),
        ),
      ),
      ...["/partners", "/apigateways", "/busgateways", "/xchanges", "/audit"].map((p) => http.get(apiPath(p), () => HttpResponse.json(page([])))),
    ],
  });

  // In "Used by", and beside the property the job reads.
  expect(await screen.findAllByRole("link", { name: /Orders to accounting/ })).toHaveLength(2);
  expect(screen.getAllByText(/safe to change or remove/)).toHaveLength(1);
});
