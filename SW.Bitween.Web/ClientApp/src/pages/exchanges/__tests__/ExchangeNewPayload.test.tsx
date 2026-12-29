import { screen, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { apiPath, renderApp } from "../../../__tests__/support/renderApp";

/** Send in checks the payload against its information type's format before sending it. */
describe("a payload typed by hand", () => {
  it("is refused while it isn't the JSON its information type expects", async () => {
    const { user } = renderApp("/exchanges/new?target=informationType", {
      handlers: [
        http.get(apiPath("/documents"), () =>
          HttpResponse.json({ result: [{ id: 3, name: "Order", code: "ORDER", documentFormat: "Json" }], totalCount: 1 }),
        ),
        http.get(apiPath("/subscriptions"), () => HttpResponse.json({ result: [], totalCount: 0 })),
      ],
    });

    await user.click(await screen.findByRole("combobox", { name: /Information type/ }, { timeout: 5000 }));
    await user.click(await screen.findByRole("option", { name: /Order/ }));
    const payload = screen.getByRole("textbox", { name: /Payload/ });
    await user.click(payload);
    await user.paste('{"a": [');

    expect(await screen.findByText(/This isn't valid JSON/)).toBeVisible();
    expect(screen.getByRole("button", { name: "Send in" })).toBeDisabled();

    await user.clear(payload);
    await user.paste('{"a": [1]}');
    expect(screen.queryByText(/This isn't valid JSON/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send in" })).toBeEnabled();
  });

  it("once sent, opens what came in, with the exchanges it led to", async () => {
    const { user, router } = renderApp("/exchanges/new?target=informationType", {
      handlers: [
        http.get(apiPath("/documents"), () =>
          HttpResponse.json({ result: [{ id: 3, name: "Order", code: "ORDER", documentFormat: "Json" }], totalCount: 1 }),
        ),
        http.get(apiPath("/subscriptions"), () => HttpResponse.json({ result: [], totalCount: 0 })),
        http.post(apiPath("/xchanges"), () => HttpResponse.json({ arrivalId: "a-77" })),
        // Where it lands: the arrivals list, opened on what was sent.
        http.get(apiPath("/arrivals"), () => HttpResponse.json({ result: [], totalCount: 0 })),
        http.get(apiPath("/xchanges/summary"), () =>
          HttpResponse.json({ counts: { processing: 0, success: 0, badResponse: 0, failed: 0 }, buckets: [], bucketMinutes: 0 }),
        ),
        http.get(apiPath("/partners"), () => HttpResponse.json({ result: [], totalCount: 0 })),
      ],
    });

    await user.click(await screen.findByRole("combobox", { name: /Information type/ }, { timeout: 5000 }));
    await user.click(await screen.findByRole("option", { name: /Order/ }));
    await user.click(screen.getByRole("textbox", { name: /Payload/ }));
    await user.paste('{"a": 1}');
    // Found once the picker's list has closed: while it is open, the rest of the page is hidden from it.
    await user.click(await screen.findByRole("button", { name: "Send in" }));

    await waitFor(() => expect(router.state.location.pathname).toBe("/exchanges"));
    const params = new URLSearchParams(router.state.location.search);
    expect(params.get("arrivalId")).toBe("a-77");
    expect(params.get("group")).toBe("arrival");
  });

  it("drops what it asked for once that has been given", async () => {
    const { user } = renderApp("/exchanges/new?target=informationType", {
      handlers: [
        http.get(apiPath("/documents"), () =>
          HttpResponse.json({ result: [{ id: 3, name: "Order", code: "ORDER", documentFormat: "Json" }], totalCount: 1 }),
        ),
        http.get(apiPath("/subscriptions"), () => HttpResponse.json({ result: [], totalCount: 0 })),
      ],
    });

    await user.click(await screen.findByRole("button", { name: "Send in" }, { timeout: 5000 }));
    expect(screen.getByText("Pick the information type to send.")).toBeVisible();

    await user.click(screen.getByRole("combobox", { name: /Information type/ }));
    await user.click(await screen.findByRole("option", { name: /Order/ }));
    expect(screen.queryByText("Pick the information type to send.")).not.toBeInTheDocument();
  });

  it("says why it was refused, whatever was typed while it was on its way", async () => {
    let refuse = () => {};
    const waiting = new Promise<void>((done) => (refuse = done));
    const { user } = renderApp("/exchanges/new?target=informationType", {
      handlers: [
        http.get(apiPath("/documents"), () =>
          HttpResponse.json({ result: [{ id: 3, name: "Order", code: "ORDER", documentFormat: "Json" }], totalCount: 1 }),
        ),
        http.get(apiPath("/subscriptions"), () => HttpResponse.json({ result: [], totalCount: 0 })),
        http.post(apiPath("/xchanges"), async () => {
          await waiting;
          return HttpResponse.json({ Data: ["No subscription takes this."] }, { status: 400 });
        }),
      ],
    });

    await user.click(await screen.findByRole("combobox", { name: /Information type/ }, { timeout: 5000 }));
    await user.click(await screen.findByRole("option", { name: /Order/ }));
    const payload = screen.getByRole("textbox", { name: /Payload/ });
    await user.click(payload);
    await user.paste('{"a": 1}');
    await user.click(await screen.findByRole("button", { name: "Send in" }));
    await user.type(payload, " ");
    refuse();

    expect(await screen.findByText(/No subscription takes this/)).toBeVisible();
  });
});
