import { screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { apiPath, renderApp } from "../../../__tests__/support/renderApp";
import { backend, sub } from "./subscriptionBackend";

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;
// The canvas scrolls, which jsdom has no notion of.
Element.prototype.scrollTo ??= () => {};
Element.prototype.scrollIntoView ??= () => {};

/**
 * A scheduled job still marked running by a run that died skips every run that comes due. The page
 * says so, and someone who may operate it can clear the mark.
 */
describe("a scheduled job stuck as running", () => {
  it("says every run is skipped and clears the mark when asked", async () => {
    let stuck = true;
    let cleared = 0;
    const { handlers } = backend([
      sub({ type: "Receiving", isRunning: true, receiverId: "NativeHttpReceiver", schedules: [{ recurrence: "Hourly", days: 0, hours: 0, minutes: 5, backwards: false }] }),
    ]);
    const { user } = renderApp("/subscriptions/10", {
      handlers: [
        http.get(apiPath("/subscriptions/schedulehealth"), () =>
          HttpResponse.json([{ subscriptionId: 10, scheduleCount: 1, triggerCount: 1, state: "Normal", nextFireOn: null, stuck }]),
        ),
        http.post(apiPath("/subscriptions/10/clearrunning"), () => {
          cleared++;
          stuck = false;
          return HttpResponse.json({ id: 10, cleared: true });
        }),
        // A scheduled job's page also lists its recent receive attempts: none here.
        http.get(apiPath("/subscriptions/receiveattempts"), () => HttpResponse.json({ result: [], totalCount: 0 })),
        ...handlers,
      ],
    });

    expect(await screen.findByText("Every scheduled run is being skipped.", undefined, { timeout: 5000 })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Clear the running mark" }));

    await waitFor(() => expect(cleared).toBe(1));
    await waitFor(() => expect(screen.queryByText("Every scheduled run is being skipped.")).not.toBeInTheDocument());
  });
});

describe("a stuck aggregation", () => {
  const roll = () =>
    sub({ type: "Aggregation", name: "Daily manifest", isRunning: true, aggregationForId: 11, partnerId: 1, schedules: [] });

  it("says Stuck rather than Running on its page, and clears the mark when asked", async () => {
    let stuck = true;
    let cleared = 0;
    const { handlers } = backend([roll()]);
    const { user } = renderApp("/aggregations/10", {
      handlers: [
        http.get(apiPath("/subscriptions/schedulehealth"), () =>
          HttpResponse.json([{ subscriptionId: 10, scheduleCount: 1, triggerCount: 1, state: "Normal", nextFireOn: null, stuck }]),
        ),
        http.post(apiPath("/subscriptions/10/clearrunning"), () => {
          cleared++;
          stuck = false;
          return HttpResponse.json({ id: 10, cleared: true });
        }),
        http.get(apiPath("/subscriptions/receiveattempts"), () => HttpResponse.json({ result: [], totalCount: 0 })),
        ...handlers,
      ],
    });

    expect(await screen.findByText(/Stuck: every run is skipped/, undefined, { timeout: 5000 })).toBeVisible();
    expect(screen.queryByText("Running now")).toBeNull();
    expect(screen.getByRole("button", { name: /Roll up now/ })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Clear" }));

    await waitFor(() => expect(cleared).toBe(1));
    await waitFor(() => expect(screen.queryByText(/Stuck: every run is skipped/)).not.toBeInTheDocument());
  });

  it("is read again after Roll up now until the run is done", async () => {
    let asked = 0;
    const { handlers } = backend([roll()]);
    const { user } = renderApp("/aggregations/10", {
      handlers: [
        http.get(apiPath("/subscriptions/10"), () => {
          // Due from the moment it was asked, until the run has moved it to tomorrow.
          const done = asked > 0 && Date.now() - asked > 2500;
          const due = new Date(Date.now() + (done || asked === 0 ? 15 * 3600_000 : -60_000)).toISOString();
          return HttpResponse.json({ ...roll(), isRunning: false, aggregateOn: due });
        }),
        http.post(apiPath("/subscriptions/10/aggregatenow"), () => {
          asked = Date.now();
          return new HttpResponse(null, { status: 204 });
        }),
        http.get(apiPath("/subscriptions/schedulehealth"), () => HttpResponse.json([])),
        http.get(apiPath("/subscriptions/receiveattempts"), () => HttpResponse.json({ result: [], totalCount: 0 })),
        ...handlers,
      ],
    });

    await user.click(await screen.findByRole("button", { name: /Roll up now/ }, { timeout: 5000 }));
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Roll up now" }));

    expect(await screen.findByText(/overdue/, undefined, { timeout: 5000 })).toBeVisible();
    expect(await screen.findByText("Next run in 15h", undefined, { timeout: 8000 })).toBeVisible();
  }, 20000);
});

