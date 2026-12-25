import { http, HttpResponse } from "msw";
import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { apiPath, renderApp } from "../../../__tests__/support/renderApp";
import { backend, sub } from "./subscriptionBackend";

/**
 * The running state in the header: one control for what used to be Pause and Disable, each move
 * still confirmed, and the rare actions behind "More actions".
 */

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;
// A scheduled type opens on a canvas, which scrolls; jsdom has no notion of it.
Element.prototype.scrollTo ??= () => {};
Element.prototype.scrollIntoView ??= () => {};

/** The backend, plus every write in the order it arrived. */
function withPause(subject: ReturnType<typeof sub>) {
  const { handlers, saves } = backend([subject]);
  const writes: string[] = [];
  return {
    writes,
    saves,
    handlers: [
      // The wanted state is always sent: an empty body would toggle, undoing an auto-pause.
      http.post(apiPath(`/subscriptions/${subject.id}/pause`), async ({ request }) => {
        const body = (await request.json()) as { paused?: boolean };
        writes.push(body.paused === true ? "pause" : `pause:${String(body.paused)}`);
        return HttpResponse.json(null);
      }),
      http.post(apiPath(`/subscriptions/${subject.id}`), async ({ request }) => {
        const body = (await request.json()) as Record<string, unknown>;
        saves.push(body);
        writes.push(body.inactive ? "off" : "on");
        return new HttpResponse(null, { status: 204 });
      }),
      ...handlers,
    ],
  };
}

/** What a scheduled type's page reads besides. */
const quiet = [
  http.get(apiPath("/subscriptions/schedulehealth"), () => HttpResponse.json([])),
  http.get(apiPath("/subscriptions/receiveattempts"), () => HttpResponse.json({ result: [], totalCount: 0 })),
];

describe("a subscription's running state", () => {
  it("says what the current state means", async () => {
    const { handlers } = withPause(sub({ pausedOn: "2026-10-01T10:00:00Z" }));
    renderApp("/subscriptions/10", { handlers });

    expect(await screen.findByRole("radio", { name: "Paused" })).toBeChecked();
    expect(screen.getByText(/Paused: keeps accepting work and holds every exchange/)).toBeVisible();
  });

  it("pauses through the confirm, and nothing before it", async () => {
    const { handlers, writes } = withPause(sub());
    const { user } = renderApp("/subscriptions/10", { handlers });

    await user.click(await screen.findByRole("radio", { name: "Paused" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Pause this subscription?" }));
    expect(writes).toEqual([]);
    await user.click(dialog.getByRole("button", { name: "Pause" }));

    await waitFor(() => expect(writes).toEqual(["pause"]));
  });

  it("from Off to Paused holds first, so nothing slips through between the two writes", async () => {
    const { handlers, writes } = withPause(sub({ inactive: true }));
    const { user } = renderApp("/subscriptions/10", { handlers });

    expect(await screen.findByRole("radio", { name: "Off" })).toBeChecked();
    await user.click(screen.getByRole("radio", { name: "Paused" }));
    await user.click(
      within(await screen.findByRole("dialog", { name: "Turn this subscription on, paused?" })).getByRole("button", {
        name: "Turn on",
      }),
    );

    await waitFor(() => expect(writes).toEqual(["pause", "on"]));
  });

  it.each(["Receiving", "Aggregation"])("offers no Paused where a pause holds nothing (%s)", async (type) => {
    const { handlers } = withPause(sub({ type }));
    renderApp("/subscriptions/10", { handlers: [...quiet, ...handlers] });

    expect(await screen.findByRole("radio", { name: "Running" })).toBeChecked();
    expect(screen.queryByRole("radio", { name: "Paused" })).toBeNull();
  });

  it("says of one already paused there that nothing is held, and lets it be resumed", async () => {
    const { handlers, writes } = withPause(sub({ type: "GatewayApiCall", pausedOn: "2026-10-01T10:00:00Z" }));
    const { user } = renderApp("/subscriptions/10", { handlers: [...quiet, ...handlers] });

    expect(await screen.findByRole("radio", { name: "Paused" })).toBeChecked();
    expect(screen.getByText(/Nothing is held/)).toBeVisible();
    expect(screen.queryByText(/holds every exchange/)).toBeNull();
    await user.click(screen.getByRole("radio", { name: "Running" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Resume this subscription?" }));
    expect(dialog.queryByText(/releases its held exchanges/)).toBeNull();
    await user.click(dialog.getByRole("button", { name: "Resume" }));
    await waitFor(() => expect(writes).toEqual(["pause:false"]));
  });

  it("says of one called by id that only what a Then step hands it is held", async () => {
    const { handlers, writes } = withPause(sub({ type: "ApiCall" }));
    const { user } = renderApp("/subscriptions/10", { handlers: [...quiet, ...handlers] });

    await user.click(await screen.findByRole("radio", { name: "Paused" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Pause this subscription?" }));
    expect(dialog.getByText(/holds what a Then step hands it, while its own calls go ahead/)).toBeVisible();
    await user.click(dialog.getByRole("button", { name: "Pause" }));
    await waitFor(() => expect(writes).toEqual(["pause"]));
  });

  it("offers the aggregation and Delete behind More actions", async () => {
    const { handlers } = withPause(sub());
    const { user, router } = renderApp("/subscriptions/10", { handlers });

    await user.click(await screen.findByRole("button", { name: "More actions" }));
    expect(await screen.findByRole("menuitem", { name: "Delete" })).toBeVisible();
    await user.click(screen.getByRole("menuitem", { name: "Create an aggregation of this" }));

    await waitFor(() => expect(router.state.location.pathname).toBe("/aggregations/new"));
  });
});
