import { screen, within, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { apiPath, renderApp } from "../../../__tests__/support/renderApp";
import { server } from "../../../__tests__/support/server";

/**
 * The exchange drawer's Raw/Formatted toggle.
 *
 * Laying a payload out and colouring it are pinned in src/lib/__tests__/documentPreview.test.ts
 * and documentHighlight.test.ts; this is about the drawer asking for neither once Raw is on.
 */

const EXCHANGE_ID = "3f2a9c1e-0000-4000-8000-000000000001";

/** One line, no spaces: how a partner sends it. */
const MINIFIED_JSON = `{"order":{"customer":"Ali","line":[{"sku":"A1"}]}}`;

/** What the drawer fetches per stage, keyed by the row's `*Key`. */
const DOCUMENTS: Record<string, string> = {
  "in-1": MINIFIED_JSON,
  "out-1": `{"who":"Ali"}`,
};

/** GET /xchanges: `RawXchangeRow` in src/api/http/exchanges.ts. Received and mapped, not yet handled. */
const EXCHANGE = {
  id: EXCHANGE_ID,
  subscriptionId: 12,
  subscriptionName: "Orders in",
  documentId: 3,
  documentName: "SHIPMENT_ORDER",
  mapperId: "NativeMapper",
  status: null,
  exception: null,
  finishedOn: null,
  startedOn: "2026-09-24T08:00:00Z",
  inputFileName: "input.json",
  outputFileName: "mapped.json",
  responseFileName: null,
  inputFileSize: MINIFIED_JSON.length,
  outputFileSize: 13,
  responseFileSize: 0,
  inputKey: "in-1",
  outputKey: "out-1",
  responseKey: null,
  promotedProperties: {},
  retryFor: null,
  aggregationXchangeId: null,
  responseBad: null,
  correlationId: null,
  partnerId: null,
  scheduledRetryOn: null,
  hasRetry: false,
};

const NONE = { result: [], totalCount: 0 };

const EXPIRED_FILE = Symbol("expired");

/** What Bitween.Docs answers for a file the bucket's retention rule has already deleted. */
const EXPIRED =
  "This file was deleted by the storage retention policy: files under temp30/ are kept 30 days, and this exchange started on 2026-08-01.";

function openExchanges(documents: Record<string, string | typeof EXPIRED_FILE> = DOCUMENTS) {
  return renderApp(`/exchanges?group=flat&ids=${EXCHANGE_ID}`, {
    handlers: [
      http.get(apiPath("/xchanges"), () => HttpResponse.json({ result: [EXCHANGE], totalCount: 1 })),
      http.get(apiPath("/bitweendocs"), ({ request }) => {
        const key = new URL(request.url).searchParams.get("documentKey")!;
        return documents[key] === EXPIRED_FILE
          ? HttpResponse.json({ FILE_EXPIRED: [EXPIRED] }, { status: 400 })
          : HttpResponse.json({ key, data: documents[key] });
      }),
      // The filters' options, none of which this is about.
      http.get(apiPath("/subscriptions"), () => HttpResponse.json(NONE)),
      http.get(apiPath("/partners"), () => HttpResponse.json(NONE)),
      http.get(apiPath("/documents"), () => HttpResponse.json(NONE)),
      http.get(apiPath("/xchanges/summary"), () =>
        HttpResponse.json({ counts: { processing: 0, success: 0, badResponse: 0, failed: 1 }, buckets: [], bucketMinutes: 0 }),
      ),
    ],
  });
}

describe("an exchange's document", () => {
  it("shows the bytes as they arrived, uncoloured, under Raw", async () => {
    // The Raw toggle's whole promise is that nothing has been done to the document. Colour is a
    // claim about its structure, and the pane was making that claim on both sides of the
    // toggle - including for a payload that never parsed, where the parts a grammar still
    // recognises would come out looking fine.
    const { user } = openExchanges();

    // A link to one exchange opens it: nothing to click.
    await screen.findByRole("complementary", { name: `Exchange ${EXCHANGE_ID}` });
    // The drawer opens on the furthest stage with a document, which here is the mapped one.
    // Raw is a promise about what arrived, so ask for that.
    await user.click(screen.getByTitle("Show the Input document"));

    // Formatted is the default, and it parsed, so it is coloured.
    const pane = () => document.querySelector<HTMLElement>(".doc-hl-dark")!;
    await waitFor(() => expect(pane()).toHaveTextContent('"customer"'));
    expect(pane().querySelector(".hljs-attr")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Raw" }));

    // The same document, one line again, and no token spans anywhere in it.
    expect(pane()).toHaveTextContent(MINIFIED_JSON, { normalizeWhitespace: false });
    expect(pane().querySelectorAll("span")).toHaveLength(0);
  });

  it("says a file was deleted by the retention policy rather than that it failed", async () => {
    let asked = 0;
    openExchanges({ ...DOCUMENTS, "out-1": EXPIRED_FILE } as never);
    server.events.on("request:start", ({ request }) => {
      if (request.url.includes("documentKey=out-1")) asked++;
    });

    // The drawer opens on the mapped stage, whose file the bucket has already deleted.
    expect(await screen.findByText(EXPIRED)).toBeVisible();
    expect(screen.queryByText("Failed to load this document.")).not.toBeInTheDocument();
    // Asked once: a deleted file stays deleted, so there's nothing to retry.
    expect(asked).toBe(1);
    server.events.removeAllListeners();
  });

  it("says a document couldn't be read, rather than showing the error as the document", async () => {
    const { user } = openExchanges();
    let broken = true;
    server.use(
      http.get(apiPath("/bitweendocs"), () =>
        broken ? new HttpResponse("boom", { status: 500 }) : HttpResponse.json({ key: "out-1", data: "{}" }),
      ),
    );

    // Asked a few times before it gives up.
    const alert = await screen.findByRole("alert", {}, { timeout: 12_000 });
    expect(alert).toHaveTextContent("Couldn't read this document.");
    broken = false;
    await user.click(within(alert).getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(document.querySelector(".doc-hl-dark")).toBeInTheDocument());
  }, 20_000);

});
