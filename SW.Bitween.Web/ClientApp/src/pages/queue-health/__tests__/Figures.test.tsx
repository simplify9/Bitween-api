import { act, screen } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { apiPath, renderApp } from "../../../__tests__/support/renderApp";
import { keys } from "../../../api/queryKeys";

/** What Queue health says of its figures: rounded, named as the table names them, and how old. */
const summary = {
  totalConsumers: 1,
  unhealthyConsumers: 1,
  disconnectedConsumers: 0,
  totalQueueDepth: 0,
  totalRetryBacklog: 0,
  totalDeadLetterBacklog: 3,
  totalIncomingRate: 0.6000000000000001,
  totalAckRate: 0,
  lastUpdatedUtc: "2026-10-08T08:00:00Z",
};

const lane = {
  name: "XchangeService",
  messageName: "34ex-dl",
  queueName: "v3.test.bitween.xchangeservice.34ex-dl",
  lane: "Work",
  title: "EX dl group",
  workGroupId: 34,
  informationTypeId: null,
  totalNodes: 1,
  processingCount: 0,
  queueCount: 0,
  retryCount: 0,
  failedCount: 3,
  priority: 0,
  prefetch: 4,
  concurrency: 4,
  incomingRate: 0,
  ackRate: 0,
  isBackpressured: false,
  healthStatus: "Critical",
};

const alert = {
  severity: "Critical",
  title: "Dead letters",
  detail: "3 messages in dead-letter queue for XchangeService / 34ex-dl.",
  queueName: `${lane.queueName}.bad`,
  timestampUtc: "2026-10-08T08:00:00Z",
};

const ops = (answers: () => boolean) =>
  Object.entries({
    summary,
    consumers: [lane],
    retries: [],
    deadletters: [],
    alerts: [alert],
    unattendedqueues: [],
    background: { jobs: [], outbox: { pending: 0, oldestPendingOn: null, failing: 0, lastError: null, publishedLastHour: 0 } },
  }).map(([path, body]) =>
    http.get(apiPath(`/ops/${path}`), () => (answers() ? HttpResponse.json(body) : new HttpResponse(null, { status: 503 }))),
  );

const config = { isRabbitMqManagementConfigured: true };

describe("queue health's figures", () => {
  it("are rounded, name a lane as the table does, and say when they stop being fresh", async () => {
    let up = true;
    const { queryClient } = renderApp("/queue-health", { config, handlers: ops(() => up) });

    expect(await screen.findByText("0.6/s", undefined, { timeout: 5000 })).toBeVisible();
    expect(screen.getByText("3 messages in dead-letter queue for EX dl group.")).toBeVisible();
    expect(screen.getByText(/Live · updated/)).toBeVisible();

    up = false;
    await act(() => queryClient.refetchQueries({ queryKey: keys.queueHealth }));
    expect(await screen.findByText(/Couldn't refresh · last updated/)).toBeVisible();
    expect(screen.queryByText(/Live · updated/)).toBeNull();
  });

  it("keep the error up while another try is under way", async () => {
    const { queryClient } = renderApp("/queue-health", { config, handlers: ops(() => false) });

    expect(await screen.findByText("Couldn't load queue statistics", undefined, { timeout: 5000 })).toBeVisible();
    act(() => void queryClient.refetchQueries({ queryKey: keys.queueHealth }));
    expect(screen.getByText("Couldn't load queue statistics")).toBeVisible();
    expect(screen.queryByText("Reading queue statistics…")).toBeNull();
  });
});
