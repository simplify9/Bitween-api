import { screen, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { expect, it } from "vitest";
import { apiPath, renderApp } from "../../../__tests__/support/renderApp";

const empty = { result: [], totalCount: 0 };

const type = {
  id: 5,
  code: "ORDER",
  name: "Order",
  documentFormat: "Json",
  busEnabled: false,
  busMessageTypeName: null,
  duplicateInterval: 0,
  disregardsUnfilteredMessages: false,
  promotedProperties: [],
  usedByCount: 0,
  retiredOn: null,
};

const open = () =>
  renderApp("/information-types/5", {
    handlers: [
      http.get(apiPath("/documents/5"), () => HttpResponse.json(type)),
      ...["/subscriptions", "/busgateways", "/apigateways", "/xchanges", "/audit", "/partners", "/documents"].map((p) =>
        http.get(apiPath(p), () => HttpResponse.json(empty)),
      ),
    ],
  });

it("holds Save while the bus is on with no message type name", async () => {
  const { user } = open();

  const bus = await screen.findByRole("checkbox", { name: /Available on the message bus/ }, { timeout: 5000 });
  await waitFor(() => expect(bus).toBeEnabled());
  await user.click(bus);

  expect(screen.getByText("Still needs a bus message type name.")).toBeVisible();
  expect(screen.getByRole("button", { name: "Save changes" })).toBeDisabled();
});
