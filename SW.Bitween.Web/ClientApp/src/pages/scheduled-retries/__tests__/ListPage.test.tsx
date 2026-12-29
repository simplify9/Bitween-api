import { screen, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { apiPath, renderApp } from "../../../__tests__/support/renderApp";
import { empty, page, recorded } from "../../../__tests__/support/listPage";

describe("the scheduled retries list", () => {
  it("lists the retries waiting to run", async () => {
    const retries = recorded(
      "/delayedretries",
      page([
        {
          id: "r-1",
          on: "2026-10-10T12:00:00Z",
          subscriptionId: 7,
          subscriptionName: "Push to carrier",
          documentId: 2,
          documentName: "Order",
          exception: "Carrier timed out",
          startedOn: "2026-10-10T11:00:00Z",
          promotedProperties: null,
          retryPolicyId: null,
          retryPolicyName: null,
        },
      ]),
    );
    renderApp("/scheduled-retries", { handlers: [retries.handler, ...empty("/subscriptions", "/documents")] });

    expect(await screen.findByText("Push to carrier")).toBeVisible();
    expect(screen.getByText(/Carrier timed out/)).toBeVisible();
  });

  const waiting = {
    id: "0182-abc",
    on: "2026-10-10T12:00:00Z",
    subscriptionId: 7,
    subscriptionName: "Push to carrier",
    documentId: 2,
    exception: "Carrier timed out",
    startedOn: "2026-10-10T11:00:00Z",
    promotedProperties: { OrderNumber: "PO-1" },
    retryPolicyId: null,
    retryPolicyName: null,
  };

  it("goes to the last page when asked for one past the end", async () => {
    const retries = http.get(apiPath("/delayedretries"), ({ request }) => {
      const page = Number(new URL(request.url).searchParams.get("page") ?? 0);
      return HttpResponse.json({ result: page === 0 ? [waiting] : [], totalCount: 1 });
    });
    const { router } = renderApp("/scheduled-retries?offset=500", {
      handlers: [retries, ...empty("/subscriptions", "/documents")],
    });

    expect(await screen.findByText("Push to carrier")).toBeVisible();
    expect(router.state.location.search).toBe("?offset=0");
  });

  it("asks about a run by what the message carries, not its id", async () => {
    const { user } = renderApp("/scheduled-retries", {
      handlers: [recorded("/delayedretries", page([waiting])).handler, ...empty("/subscriptions", "/documents")],
    });

    await user.click(await screen.findByRole("button", { name: "Run now" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("PO-1")).toBeVisible();
    expect(within(dialog).getByText("Push to carrier")).toBeVisible();
    expect(dialog).not.toHaveTextContent("0182-abc");
  });
});
