import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { expect, it } from "vitest";
import { apiPath } from "../../../__tests__/support/renderApp";
import { server } from "../../../__tests__/support/server";
import type { SubscriptionRow } from "../../../api";
import { WiredHealthBadge } from "../shared";

const row = (id: number) => ({ id, enabled: true, paused: false, consecutiveFailures: 0 }) as SubscriptionRow;

/** A delivery's own failure count is kept only where Auto-pause is set, so most failing ones have none. */
it("counts a subscription whose last 7 days failed, though its own failure count says 0", async () => {
  server.use(
    http.get(apiPath("/metrics/subscriptions"), () =>
      HttpResponse.json({ since: null, days: 7, subscriptions: [{ subscriptionId: 1, status: "failing" }, { subscriptionId: 2, status: "healthy" }] }),
    ),
  );
  render(
    <QueryClientProvider client={new QueryClient()}>
      <WiredHealthBadge rows={[row(1), row(2)]} empty="No routes" />
    </QueryClientProvider>,
  );

  expect(await screen.findByText("1 failing")).toBeVisible();
});
