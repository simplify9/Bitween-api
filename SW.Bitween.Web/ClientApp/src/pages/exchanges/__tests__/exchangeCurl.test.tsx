import { screen, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { apiPath, renderApp } from "../../../__tests__/support/renderApp";

/** "Copy cURL", from the exchange panel. What goes in a command is the C# suite's business (ExchangeCurlTests). */

const ID = "3f2a9c1e-0000-4000-8000-000000000003";
const NONE = { result: [], totalCount: 0 };
const ROW = {
  id: ID, subscriptionId: 12, subscriptionName: "Orders in", documentId: 3, documentName: "SHIPMENT_ORDER",
  mapperId: null, status: true, exception: null, finishedOn: "2026-09-24T08:00:02Z", startedOn: "2026-09-24T08:00:00Z",
  inputFileName: "input.json", outputFileName: null, responseFileName: null,
  inputFileSize: 20, outputFileSize: 0, responseFileSize: 0, inputKey: "in-1", outputKey: null, responseKey: null,
  promotedProperties: {}, retryFor: null, aggregationXchangeId: null, responseBad: false, correlationId: null,
  partnerId: null, scheduledRetryOn: null, hasRetry: false,
};
const SENT = "curl --request POST 'https://erp.example.com/orders' \\\n  --header 'ApiKey: YOUR_API_KEY' \\\n  --data-raw '{\"id\":7}'";
const RECEIVED = "curl --request POST 'https://bitween.example/api/gateway/orders/async'";

const open = async (curl: object) => {
  const { user } = renderApp(`/exchanges?group=flat&ids=${ID}`, {
    handlers: [
      http.get(apiPath("/xchanges"), () => HttpResponse.json({ result: [ROW], totalCount: 1 })),
      http.get(apiPath("/bitweendocs"), () => HttpResponse.json({ key: "in-1", data: '{"id":7}' })),
      http.get(apiPath("/subscriptions"), () => HttpResponse.json(NONE)),
      http.get(apiPath("/partners"), () => HttpResponse.json(NONE)),
      http.get(apiPath("/documents"), () => HttpResponse.json(NONE)),
      http.get(apiPath("/xchanges/summary"), () =>
        HttpResponse.json({ counts: { processing: 0, success: 1, badResponse: 0, failed: 0 }, buckets: [], bucketMinutes: 0 }),
      ),
      http.get(apiPath("/xchanges/curl"), ({ request }) => {
        expect(new URL(request.url).searchParams.get("id")).toBe(ID);
        return HttpResponse.json(curl);
      }),
    ],
  });
  await user.click(await screen.findByRole("button", { name: "Copy cURL" }));
  return { user, dialog: within(await screen.findByRole("dialog", { name: "cURL for this exchange" })) };
};

describe("Copy cURL", () => {
  it("shows the delivery first, the call that came in beside it, and copies the one shown", async () => {
    const { user, dialog } = await open({
      sent: { command: SENT, reason: null, notes: ["Bitween signs in first."] },
      received: { command: RECEIVED, reason: null, notes: [] },
    });
    expect((await dialog.findByLabelText("cURL command")).textContent).toBe(SENT);
    expect(dialog.getByText(/Keys and passwords are left out/)).toBeVisible();
    expect(dialog.getByText("Bitween signs in first.")).toBeVisible();
    expect(dialog.getByText(/sends the document to the partner again/)).toBeVisible();

    await user.click(dialog.getByRole("radio", { name: "Into Bitween" }));
    expect(dialog.getByText(/into Bitween again, as a new exchange/)).toBeVisible();
    await user.click(dialog.getByRole("button", { name: "Copy" }));
    expect(await dialog.findByRole("button", { name: "Copied" })).toBeVisible();
    expect(await navigator.clipboard.readText()).toBe(RECEIVED);
  });

  it("says why when there is no request, and offers nothing to copy", async () => {
    const reason = "It is delivered by NativeSftpUploadHandler, and only the built-in HTTP handler's requests can be shown as cURL.";
    const { dialog } = await open({ sent: { command: null, reason, notes: [] }, received: null });
    expect(await dialog.findByText(reason)).toBeVisible();
    expect(dialog.queryByRole("button", { name: "Copy" })).not.toBeInTheDocument();
    expect(dialog.queryByRole("radiogroup")).not.toBeInTheDocument();
  });
});
