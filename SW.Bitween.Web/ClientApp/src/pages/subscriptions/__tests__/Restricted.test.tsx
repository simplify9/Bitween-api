import { screen, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { apiPath, renderApp } from "../../../__tests__/support/renderApp";
import { backend, raw } from "./subscriptionBackend";

// As the server words it.
const refused = () => HttpResponse.json({ title: "Unauthorized", status: 401 }, { status: 403 });

describe("a subscription seen by a role without gateways or information types", () => {
  it("doesn't say what it couldn't read is missing", async () => {
    const mock = backend([raw({ id: 87, name: "AC orders", type: "GatewayApiCall" })]);
    renderApp("/subscriptions/87", {
      as: { permissions: ["subscriptions.view"] },
      handlers: [
        http.get(apiPath("/apigateways"), refused),
        http.get(apiPath("/busgateways"), refused),
        http.get(apiPath("/documents/3"), refused),
        http.get(apiPath("/documents"), ({ request }) =>
          new URL(request.url).searchParams.has("lookup") ? HttpResponse.json({ 3: "Order" }) : refused(),
        ),
        ...mock.handlers,
      ],
    });

    expect(await screen.findByText("You can't see gateways")).toBeVisible();
    expect(screen.queryByText("Not wired up")).not.toBeInTheDocument();
    expect(screen.queryByText(/Carries/)).not.toBeInTheDocument();
  });
});

describe("the status filter", () => {
  it("can list only what is paused", async () => {
    const asked: string[] = [];
    const { handlers } = backend([raw({ id: 87, name: "AC orders", type: "GatewayApiCall" })]);
    const { user } = renderApp("/subscriptions", {
      handlers: [
        http.get(apiPath("/subscriptions"), ({ request }) => {
          asked.push(...new URL(request.url).searchParams.getAll("filter"));
          return HttpResponse.json({ result: [], totalCount: 0 });
        }),
        ...handlers,
      ],
    });
    await user.click(await screen.findByRole("combobox", { name: "Filter by status" }));
    await user.click(await screen.findByRole("option", { name: "Paused" }));
    await waitFor(() => expect(asked).toContain("PausedOn:6:1900-01-01T00:00:00Z"));
  });
});
