import { screen, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { apiPath, renderApp } from "../../../__tests__/support/renderApp";

/** All subscriptions › New subscription: asks what starts it, and goes where that is created. */
const none = { result: [], totalCount: 0 };

describe("New subscription", () => {
  it("asks what starts it and goes where that kind is created", async () => {
    const { user, router } = renderApp("/subscriptions", {
      handlers: [
        ...["/subscriptions", "/documents", "/partners", "/apigateways", "/busgateways"].map((p) =>
          http.get(apiPath(p), () => HttpResponse.json(none)),
        ),
        // Where "On a schedule" lands: the new job page, which reads the receivers it offers.
        ...["/adapters/Catalog", "/datasources/Providers"].map((p) => http.get(apiPath(p), () => HttpResponse.json([]))),
      ],
    });

    // Offered in the header, and in the empty list.
    await screen.findByText("No subscriptions yet", undefined, { timeout: 5000 });
    const buttons = screen.getAllByRole("button", { name: "New subscription" });
    expect(buttons).toHaveLength(2);
    await user.click(buttons[0]);

    const dialog = await screen.findByRole("dialog", { name: "What starts it?" });
    expect(within(dialog).getAllByRole("button").map((b) => b.querySelector("span span")?.textContent).filter(Boolean)).toEqual([
      "A partner calls Bitween",
      "On a schedule",
      "A message arrives on the bus",
      "Another subscription's response",
      "Rolling exchanges up",
    ]);
    // A route goes on a job: one there is, or a new one, asked in the same dialog.
    await user.click(within(dialog).getByRole("button", { name: /On a schedule/ }));
    const which = await screen.findByRole("dialog", { name: "Which scheduled job?" });
    expect(await within(which).findByText("No scheduled jobs yet.")).toBeVisible();
    await user.click(within(which).getByRole("button", { name: "New scheduled job" }));
    expect(router.state.location.pathname).toBe("/scheduled-jobs/new");
  });

  it("opens a gateway there is with a new route started on it", async () => {
    const { user, router } = renderApp("/subscriptions", {
      handlers: [
        http.get(apiPath("/apigateways"), () =>
          HttpResponse.json({ result: [{ id: 4, name: "Orders inbound", urlName: "orders", inactive: false, callers: [], routes: [], attachments: [] }], totalCount: 1 }),
        ),
        ...["/subscriptions", "/documents", "/partners", "/busgateways"].map((p) =>
          http.get(apiPath(p), () => HttpResponse.json(none)),
        ),
      ],
    });

    await screen.findByText("No subscriptions yet", undefined, { timeout: 5000 });
    await user.click(screen.getAllByRole("button", { name: "New subscription" })[0]);
    await user.click(within(await screen.findByRole("dialog", { name: "What starts it?" })).getByRole("button", { name: /A partner calls Bitween/ }));
    const which = await screen.findByRole("dialog", { name: "Which API gateway?" });
    await user.click(await within(which).findByRole("button", { name: /Orders inbound/ }));
    expect(router.state.location.pathname).toBe("/api-gateways/4");
    expect(router.state.location.search).toBe("?route=new&node=route");
  });
});
