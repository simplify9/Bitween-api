import { cleanup, screen, waitFor } from "@testing-library/react";
import { delay, http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { apiPath, renderApp } from "../../../__tests__/support/renderApp";
import { SUBSCRIPTION_ID, mapperBackend } from "./editorHarness";

/** A `GET /xchanges` row of the subscription, with a received document to try the mapping on. */
const RECENT = {
  id: "3f2a9c1e-0000-4000-8000-000000000009", subscriptionId: SUBSCRIPTION_ID, subscriptionName: "Mapper cases",
  documentId: 3, documentName: "SHIPMENT_ORDER", mapperId: "NativeMapper", status: true, exception: null,
  finishedOn: "2026-11-24T08:00:02Z", startedOn: "2026-11-24T08:00:00Z",
  inputFileName: "orders.json", outputFileName: null, responseFileName: null,
  inputFileSize: 20, outputFileSize: 0, responseFileSize: 0, inputKey: "in-9", outputKey: null, responseKey: null,
  promotedProperties: {}, retryFor: null, aggregationXchangeId: null, responseBad: null, correlationId: null,
  partnerId: null, scheduledRetryOn: null, hasRetry: false,
};

describe("a recent exchange as the mapping's sample", { timeout: 20000 }, () => {
  it("is picked from the subscription's recent exchanges and fills the sample with what it received", async () => {
    const asked: string[] = [];
    const { user } = renderApp(`/subscriptions/${SUBSCRIPTION_ID}/mapper`, {
      handlers: [
        http.get(apiPath("/xchanges"), ({ request }) => {
          asked.push(new URL(request.url).search);
          return HttpResponse.json({ result: [RECENT], totalCount: 1 });
        }),
        http.get(apiPath("/bitweendocs"), () => HttpResponse.json({ key: "in-9", data: '{"order":{"id":"A9"}}' })),
        ...mapperBackend().handlers,
      ],
    });

    await user.click(await screen.findByRole("combobox", { name: "Use a recent exchange as the sample" }, { timeout: 5000 }));
    await user.click(await screen.findByRole("option", { name: /orders\.json/ }));

    await waitFor(() => expect(screen.getByRole("textbox", { name: "Sample source document" })).toHaveValue('{"order":{"id":"A9"}}'));
    expect(asked.some((q) => q.includes(String(SUBSCRIPTION_ID)))).toBe(true);
  });

  it("isn't offered to a role that can't see exchanges", async () => {
    renderApp(`/subscriptions/${SUBSCRIPTION_ID}/mapper`, {
      as: { permissions: ["subscriptions.view", "subscriptions.edit"] },
      handlers: mapperBackend().handlers,
    });
    expect(await screen.findByRole("textbox", { name: "Sample source document" }, { timeout: 5000 })).toBeVisible();
    expect(screen.queryByRole("combobox", { name: "Use a recent exchange as the sample" })).not.toBeInTheDocument();
  });

  it("loads a sample picked from a list it had already read, as when the editor is opened again", async () => {
    const handlers = [
      http.get(apiPath("/xchanges"), () => HttpResponse.json({ result: [RECENT], totalCount: 1 })),
      http.get(apiPath("/bitweendocs"), ({ request }) =>
        HttpResponse.json({ key: "in-9", data: new URL(request.url).searchParams.get("documentKey") === "in-9" ? '{"order":{"id":"A9"}}' : "wrong" }),
      ),
      ...mapperBackend().handlers,
    ];
    const first = renderApp(`/subscriptions/${SUBSCRIPTION_ID}/mapper`, { handlers });
    await first.user.click(await screen.findByRole("combobox", { name: "Use a recent exchange as the sample" }, { timeout: 5000 }));
    await first.user.click(await screen.findByRole("option", { name: /orders\.json/ }));
    await waitFor(() => expect(screen.getByRole("textbox", { name: "Sample source document" })).toHaveValue('{"order":{"id":"A9"}}'));

    // Back and in again, in the same app: the list comes from what was read, and still loads.
    await first.user.click(screen.getByRole("button", { name: "Back" }));
    await first.router.navigate(`/subscriptions/${SUBSCRIPTION_ID}/mapper`);
    await first.user.click(await screen.findByRole("combobox", { name: "Use a recent exchange as the sample" }, { timeout: 5000 }));
    await first.user.click(await screen.findByRole("option", { name: /orders\.json/ }));
    await waitFor(() => expect(screen.getByRole("textbox", { name: "Sample source document" })).toHaveValue('{"order":{"id":"A9"}}'));
    cleanup();
  });

  it("keeps the sample picked last when an earlier pick answers after it", async () => {
    const SECOND = { ...RECENT, id: "3f2a9c1e-0000-4000-8000-000000000010", inputKey: "in-10", inputFileName: "later.json" };
    const { user } = renderApp(`/subscriptions/${SUBSCRIPTION_ID}/mapper`, {
      handlers: [
        http.get(apiPath("/xchanges"), () => HttpResponse.json({ result: [RECENT, SECOND], totalCount: 2 })),
        http.get(apiPath("/bitweendocs"), async ({ request }) => {
          const key = new URL(request.url).searchParams.get("documentKey");
          // The first pick is the slow one.
          if (key === "in-9") await delay(400);
          return HttpResponse.json({ key, data: key === "in-9" ? '{"pick":"first"}' : '{"pick":"second"}' });
        }),
        ...mapperBackend().handlers,
      ],
    });
    await user.click(await screen.findByRole("combobox", { name: "Use a recent exchange as the sample" }, { timeout: 5000 }));
    await user.click(await screen.findByRole("option", { name: /orders\.json/ }));
    await user.click(screen.getByRole("button", { name: /show the choices/ }));
    await user.click(await screen.findByRole("option", { name: /later\.json/ }));

    await waitFor(() => expect(screen.getByRole("textbox", { name: "Sample source document" })).toHaveValue('{"pick":"second"}'));
    await delay(600);
    expect(screen.getByRole("textbox", { name: "Sample source document" })).toHaveValue('{"pick":"second"}');
  });

  it("says when the recent exchanges couldn't be read, and pasting by hand still works", async () => {
    const { user } = renderApp(`/subscriptions/${SUBSCRIPTION_ID}/mapper`, {
      handlers: [
        // Only the picker's own request, ten of the latest: the editor reads this subscription's exchanges too.
        http.get(apiPath("/xchanges"), ({ request }) =>
          new URL(request.url).searchParams.get("size") === "10" ? new HttpResponse(null, { status: 500 }) : HttpResponse.json({ result: [], totalCount: 0 }),
        ),
        ...mapperBackend().handlers,
      ],
    });
    expect(await screen.findByText(/recent exchanges couldn't be loaded/, {}, { timeout: 5000 })).toBeVisible();
    expect(screen.getByRole("button", { name: "Try again" })).toBeVisible();
    await user.type(screen.getByRole("textbox", { name: "Sample source document" }), "x");
    expect(screen.getByRole("textbox", { name: "Sample source document" })).toHaveValue("x");
  });
});
