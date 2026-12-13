import { screen, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { apiPath, renderApp } from "../../../__tests__/support/renderApp";
import { SUBSCRIPTION_ID, mapperBackend } from "./editorHarness";

/** A `GET /xchanges` row of the subscription with a received document, as recentSamples.test has it. */
const RECENT = {
  id: "3f2a9c1e-0000-4000-8000-000000000011", subscriptionId: SUBSCRIPTION_ID, subscriptionName: "Mapper cases",
  documentId: 3, documentName: "SHIPMENT_ORDER", mapperId: "NativeJSONMapper", status: true, exception: null,
  finishedOn: "2026-12-07T10:32:12Z", startedOn: "2026-12-07T10:32:10Z",
  inputFileName: "manual.json", outputFileName: null, responseFileName: null,
  inputFileSize: 20, outputFileSize: 40, responseFileSize: 0, inputKey: "in-11", outputKey: "out-11", responseKey: null,
  promotedProperties: {}, retryFor: null, aggregationXchangeId: null, responseBad: null, correlationId: null,
  partnerId: 7, scheduledRetryOn: null, hasRetry: false,
};

describe("checking the rules against exchanges", { timeout: 20000 }, () => {
  it("runs the unsaved rules on the chosen exchanges and lists where they differ", async () => {
    const asked: { mappingRules: string; subscriptionId: number; xchangeIds: string[] }[] = [];
    const { user } = renderApp(`/subscriptions/${SUBSCRIPTION_ID}/mapper`, {
      handlers: [
        http.get(apiPath("/xchanges"), () => HttpResponse.json({ result: [RECENT], totalCount: 1 })),
        http.post(apiPath("/mappingchecks"), async ({ request }) => {
          asked.push((await request.json()) as (typeof asked)[number]);
          return HttpResponse.json({
            error: null,
            results: [
              {
                xchangeId: RECENT.id,
                startedOn: RECENT.startedOn,
                outcome: "different",
                differences: [{ target: "codInclTax", reason: "the exchange sent the number 99.17999999999999, the rules write the number 99.18" }],
                ruleErrors: [],
                error: null,
              },
            ],
          });
        }),
        ...mapperBackend().handlers,
      ],
    });

    await user.click(await screen.findByRole("button", { name: "Check against exchanges" }, { timeout: 5000 }));
    expect(await screen.findByRole("checkbox", { name: /manual\.json/ })).toBeChecked();
    await user.click(screen.getByRole("button", { name: "Check 1 exchange" }));

    expect(await screen.findByText("Different")).toBeVisible();
    expect(screen.getByText(/codInclTax: the exchange sent the number 99\.17999999999999/)).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent("0 the same · 1 different · 0 failing");
    await waitFor(() => expect(asked).toHaveLength(1));
    expect(asked[0].subscriptionId).toBe(SUBSCRIPTION_ID);
    expect(asked[0].xchangeIds).toEqual([RECENT.id]);
    expect(JSON.parse(asked[0].mappingRules)).toMatchObject({ version: 1, fields: [] });
  });

  it("isn't offered to a role that can't see exchanges", async () => {
    renderApp(`/subscriptions/${SUBSCRIPTION_ID}/mapper`, {
      as: { permissions: ["subscriptions.view", "subscriptions.edit"] },
      handlers: mapperBackend().handlers,
    });
    expect(await screen.findByRole("button", { name: "Save" }, { timeout: 5000 })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Check against exchanges" })).not.toBeInTheDocument();
  });
});
