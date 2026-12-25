import { screen } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { apiPath, renderApp } from "../../../__tests__/support/renderApp";

/** A scheduled job's own page: what a run says went wrong, a stuck job, and the no-route choices. */

// jsdom has neither, and the canvas uses both.
Element.prototype.scrollTo ??= () => {};
Element.prototype.scrollIntoView ??= () => {};
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const noRows = { result: [], totalCount: 0 };

const job = (fields: Record<string, unknown> = {}) => ({
  id: 1,
  name: "Stock files",
  documentId: 3,
  receiverId: "NativeSftpReceiver",
  receiverVersion: null,
  receiverProperties: [],
  dataSourceId: null,
  schedules: [{ recurrence: "Hourly", days: 0, hours: 0, minutes: 15, backwards: false }],
  inactive: false,
  whenNoRoute: "Leave",
  receiveOn: null,
  isRunning: false,
  consecutiveFailures: 0,
  lastException: null,
  routes: [],
  ...fields,
});

const backend = (fields: Record<string, unknown> = {}, { health = [] as unknown[], attempts = [] as unknown[] } = {}) => [
  http.get(apiPath("/scheduledjobs/1"), () => HttpResponse.json(job(fields))),
  http.get(apiPath("/subscriptions/schedulehealth"), () => HttpResponse.json(health)),
  http.get(apiPath("/subscriptions/receiveattempts"), () =>
    HttpResponse.json({ result: attempts, totalCount: attempts.length }),
  ),
  ...["/adapters/Catalog", "/datasources/Providers", "/subscriptions/lastruns"].map((p) =>
    http.get(apiPath(p), () => HttpResponse.json([])),
  ),
  ...["/documents", "/partners", "/subscriptions", "/audit", "/apigateways", "/busgateways", "/xchanges", "/datasources"].map(
    (p) => http.get(apiPath(p), () => HttpResponse.json(noRows)),
  ),
];

describe("a scheduled job's page", () => {
  it("says what a run left behind, without the class name or the trace until opened", async () => {
    const attempts = [
      {
        id: 4,
        startedOn: new Date().toISOString(),
        finishedOn: new Date().toISOString(),
        outcome: "Failed",
        errorMessage:
          "SW.Bitween.ReceiverPartlyFailedException: 1 item(s) could not be received and were left at the source:\n" +
          "stock_locked.json: Permission denied\n   at SW.Bitween.ReceivingJob.RunReceiver() in /src/ReceivingJob.cs:line 250",
        exchanges: [],
      },
    ];
    const { user } = renderApp("/scheduled-jobs/1", { handlers: backend({}, { attempts }) });

    await user.click(await screen.findByRole("tab", { name: "Runs" }, { timeout: 5000 }));
    expect(await screen.findByText("1 item left at the source")).toBeVisible();
    expect(screen.getByText("stock_locked.json: Permission denied")).toBeVisible();
    expect(screen.queryByText(/ReceiverPartlyFailedException|at SW\.Bitween/)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Expand error" }));
    expect(screen.getByText(/at SW\.Bitween\.ReceivingJob/)).toBeVisible();
  });

  it("says only Stuck of a stuck job, and doesn't offer a run it would skip", async () => {
    const health = [{ scheduledJobId: 1, subscriptionId: null, stuck: true, errored: false, notScheduled: false }];
    renderApp("/scheduled-jobs/1", { handlers: backend({ isRunning: true }, { health }) });

    expect(await screen.findByText(/Stuck: every run is skipped/, {}, { timeout: 5000 })).toBeVisible();
    expect(screen.queryByText("Running now")).toBeNull();
    expect(screen.getByRole("button", { name: /Receive now/ })).toBeDisabled();
  });

  it("says for a database that an unmatched row is in the way until it is dropped", async () => {
    const { user } = renderApp("/scheduled-jobs/1", {
      handlers: backend({ receiverId: "bitween.db.postgresql", dataSourceId: 2 }),
    });

    await user.click(await screen.findByRole("tab", { name: "When no route matches" }, { timeout: 5000 }));
    expect(screen.getByText(/once such rows fill a whole batch nothing after them is received/)).toBeVisible();
    expect(screen.queryByText(/reads forward/)).toBeNull();
  });
});
