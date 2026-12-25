import { screen } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";
import { apiPath, renderApp } from "../../../__tests__/support/renderApp";

// jsdom has neither, and the new job opens on its canvas, which uses both.
Element.prototype.scrollTo ??= () => {};
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

// The job's own page is a chunk of its own, and takes a moment to arrive the first time.
vi.mock("../ScheduledJobPage", async (original) => {
  await new Promise((done) => setTimeout(done, 300));
  return original();
});

/**
 * A new scheduled job opens on its canvas before it exists, as a new gateway does: a name, the type it
 * reads, its source and its schedule. It is made off - it has no routes yet - and its page takes over in
 * place, to add them.
 */
const empty = { result: [], totalCount: 0 };
const shipment = {
  id: 3,
  code: "SHIPMENT",
  name: "Shipment",
  documentFormat: "Json",
  busEnabled: false,
  promotedProperties: [],
  usedByCount: 0,
  retiredOn: null,
};

describe("a new scheduled job", () => {
  it("is made off from a name, a type, a source and a schedule, and opens to add its routes", async () => {
    const sent: Record<string, unknown>[] = [];
    const { user, router } = renderApp("/scheduled-jobs/new", {
      handlers: [
        http.get(apiPath("/adapters/Catalog"), () =>
          HttpResponse.json([
            {
              key: "NativeHttpReceiver",
              native: true,
              versions: [],
              startupValues: { Url: { optional: false, default: null, private: false, description: null } },
            },
          ]),
        ),
        http.get(apiPath("/documents"), () => HttpResponse.json({ result: [shipment], totalCount: 1 })),
        http.post(apiPath("/scheduledjobs"), async ({ request }) => {
          sent.push((await request.json()) as Record<string, unknown>);
          return HttpResponse.json(9);
        }),
        http.get(apiPath("/scheduledjobs/9"), () => new HttpResponse(null, { status: 404 })),
        ...["/datasources/Providers"].map((p) => http.get(apiPath(p), () => HttpResponse.json([]))),
        ...["/globaladaptervaluessets", "/partners", "/connections", "/subscriptions", "/busgateways"].map((p) =>
          http.get(apiPath(p), () => HttpResponse.json(empty)),
        ),
      ],
    });

    // No delivery, mapper or notifications here any more: those belong to its routes.
    expect(await screen.findByRole("heading", { name: "New scheduled job", level: 1 }, { timeout: 5000 })).toBeVisible();
    expect(screen.getByText("Not created yet")).toBeVisible();

    await user.type(screen.getByLabelText("Name"), "Acme pickup");
    await user.click(screen.getByRole("combobox", { name: "Information type" }));
    await user.click(await screen.findByRole("option", { name: /Shipment/ }));
    await user.click(screen.getByRole("combobox", { name: "receiver adapter" }));
    await user.click(await screen.findByRole("option", { name: /NativeHttpReceiver|HTTP/ }));
    await user.type(await screen.findByLabelText(/^URL|^Url/), "https://acme.example/feed");
    const create = screen.getByRole("button", { name: "Create" });
    await user.click(create);

    // It is made, and its page still loads behind this one: a second click must not make a second job.
    await expect.poll(() => sent.length).toBe(1);
    while (router.state.location.pathname === "/scheduled-jobs/new" || create.isConnected) {
      await user.click(create);
      await new Promise((done) => setTimeout(done, 5));
    }
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      name: "Acme pickup",
      documentId: 3,
      receiverId: "NativeHttpReceiver",
      receiverProperties: [{ key: "Url", value: "https://acme.example/feed" }],
      inactive: true,
    });
    await expect.poll(() => router.state.location.pathname).toBe("/scheduled-jobs/9");
  });

  it("asks before leaving what was filled in", async () => {
    const { user, router } = renderApp("/scheduled-jobs/new", {
      handlers: [
        ...["/adapters/Catalog", "/datasources/Providers"].map((p) => http.get(apiPath(p), () => HttpResponse.json([]))),
        ...["/documents", "/partners", "/datasources", "/subscriptions"].map((p) =>
          http.get(apiPath(p), () => HttpResponse.json(empty)),
        ),
      ],
    });
    await user.type(await screen.findByLabelText("Name", undefined, { timeout: 5000 }), "Acme pickup");

    await user.click(screen.getByRole("button", { name: "Cancel" }));

    expect(await screen.findByRole("dialog", { name: "Leave without saving?" })).toBeVisible();
    expect(router.state.location.pathname).toBe("/scheduled-jobs/new");
  });
});
