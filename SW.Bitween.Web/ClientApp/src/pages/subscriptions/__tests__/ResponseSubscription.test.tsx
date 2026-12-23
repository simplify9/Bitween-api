import { screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { apiPath, renderApp } from "../../../__tests__/support/renderApp";

/**
 * Handing a delivery's response to a response subscription, from both ends: the Response step
 * of the subscription that delivers, and the Trigger node of the response subscription itself.
 * Which targets the server accepts is SW.Bitween.IntegrationTests' business
 * (ResponseSubscriptionTests); this is what the page offers and what it sends.
 */

// A response subscription's page is the canvas, which scrolls - and jsdom has no scrolling.
Element.prototype.scrollTo ??= () => {};
Element.prototype.scrollIntoView ??= () => {};
// The picker's dropdown watches its anchor's size when it closes, which jsdom cannot measure.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const noRows = { result: [], totalCount: 0 };

type Raw = { id: number; name: string; type: string } & Record<string, unknown>;

/** RawSubscription in src/api/http/subscriptions.ts. */
const raw = (fields: Raw): Raw => ({
  documentId: 3,
  partnerId: null,
  aggregationForId: null,
  handlerId: null,
  mapperId: null,
  receiverId: null,
  dataSourceId: null,
  validatorId: null,
  inactive: false,
  temporary: false,
  categoryId: null,
  handlerProperties: [],
  mapperProperties: [],
  receiverProperties: [],
  validatorProperties: [],
  documentFilter: [],
  matchExpression: null,
  workGroupId: null,
  retryPolicyId: null,
  customRetryPolicy: null,
  schedules: [],
  responseSubscriptionId: null,
  then: [],
  responseMessageTypeName: null,
  runOnBadResponses: false,
  receiveOn: null,
  aggregateOn: null,
  pausedOn: null,
  isRunning: false,
  consecutiveFailures: 0,
  lastException: null,
  ...fields,
});

const RESPONSE = raw({ id: 20, name: "Store shipment labels", type: "Response" });
const LEGACY = raw({ id: 30, name: "Old internal intake", type: "Internal", partnerId: 7 });

/** A saved Then step handing the reply on, every time. */
const step = (id: number, subscriptionId: number) => ({ id, name: null, subscriptionId, passOn: "Reply", matchExpression: null, partnerId: null });

/** A mock backend holding `subjects`, recording what each save posts. */
function backend(subjects: Raw[]) {
  const saves: Record<string, unknown>[] = [];
  const all = [...subjects, RESPONSE, LEGACY].filter(
    (s, i, list) => list.findIndex((x) => x.id === s.id) === i,
  );
  const handlers = [
    ...all.map((s) => http.get(apiPath(`/subscriptions/${s.id}`), () => HttpResponse.json(s))),
    ...subjects.map((s) =>
      http.post(apiPath(`/subscriptions/${s.id}`), async ({ request }) => {
        saves.push((await request.json()) as Record<string, unknown>);
        return new HttpResponse(null, { status: 204 });
      }),
    ),
    http.get(apiPath("/subscriptions"), () => HttpResponse.json({ result: all, totalCount: all.length })),
    http.get(apiPath("/documents/3"), () =>
      HttpResponse.json({
        id: 3,
        code: "SHIPMENT",
        name: "Shipment",
        documentFormat: "Json",
        busEnabled: false,
        busMessageTypeName: null,
        duplicateInterval: 0,
        disregardsUnfilteredMessages: false,
        promotedProperties: [],
        usedByCount: 1,
        retiredOn: null,
      }),
    ),
    // What a subscription's overview shows below the rail - none of it matters here.
    http.post(apiPath("/subscriptions/:id/retryusage"), () => HttpResponse.json([])),
    // Nothing has delivered yet, so a response subscription has no paths to offer.
    http.get(apiPath("/subscriptions/sourcepaths"), ({ request }) =>
      HttpResponse.json({
        subscriptionId: Number(new URL(request.url).searchParams.get("subscriptionId")),
        xchangeId: null,
        receivedOn: null,
        paths: [],
      }),
    ),
    http.get(apiPath("/audit"), () => HttpResponse.json(noRows)),
    // The adapters don't matter to either node - only that the delivering one has a handler.
    ...["/adapters/Catalog", "/datasources/Providers"].map((p) => http.get(apiPath(p), () => HttpResponse.json([]))),
    ...["/apigateways", "/busgateways", "/xchanges", "/documents", "/partners", "/workgroups", "/retrypolicies"].map(
      (p) => http.get(apiPath(p), () => HttpResponse.json(noRows)),
    ),
  ];
  return { handlers, saves };
}

describe("a subscription's Then steps", () => {
  const delivering = raw({ id: 10, name: "Acme orders", type: "BusGateway", handlerId: "NativeHttpHandler" });

  it("offers only response subscriptions, and saves the step picked", async () => {
    const { handlers, saves } = backend([delivering]);
    const { user } = renderApp("/subscriptions/10?stage=response", { handlers });

    await user.click(await screen.findByRole("button", { name: /^Add/ }));
    await user.click(screen.getByRole("button", { name: /Run a response subscription/ }));
    await user.click(screen.getByRole("combobox", { name: "Then step 1: response subscription" }));
    const options = screen.getAllByRole("option").map((o) => o.textContent);
    expect(options).toContainEqual(expect.stringContaining("Store shipment labels"));
    expect(options).not.toContainEqual(expect.stringContaining("Old internal intake"));

    await user.click(screen.getByRole("option", { name: /Store shipment labels/ }));
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => expect(saves).toHaveLength(1));
    expect(saves[0].then).toEqual([expect.objectContaining({ id: null, subscriptionId: 20, passOn: "Reply", partnerId: null })]);
    // The link read with the steps goes back as it was: the server takes the steps.
    expect(saves[0].responseSubscriptionId).toBeNull();
  });

  it("adds a second step on the original file, and removes one", async () => {
    const { handlers, saves } = backend([{ ...delivering, responseSubscriptionId: 20, then: [step(1, 20)] }]);
    const { user } = renderApp("/subscriptions/10?stage=response", { handlers });

    await user.click(await screen.findByRole("button", { name: /^Add/ }));
    await user.click(screen.getByRole("button", { name: /Run a response subscription/ }));
    await user.click(screen.getByRole("combobox", { name: "Then step 2: response subscription" }));
    await user.click(screen.getByRole("option", { name: /Store shipment labels/ }));
    const second = screen.getByRole("group", { name: "Then step 2" });
    await user.click(within(second).getByRole("radio", { name: "The original file" }));
    await user.type(within(second).getByRole("textbox", { name: "Step name" }), "Archive");
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => expect(saves).toHaveLength(1));
    expect(saves[0].then).toEqual([
      expect.objectContaining({ id: 1, subscriptionId: 20, passOn: "Reply" }),
      expect.objectContaining({ id: null, subscriptionId: 20, passOn: "Original", name: "Archive" }),
    ]);

    // The mock keeps what it had, so the page reloads with the one step - and removing it saves none.
    await user.click(await screen.findByRole("button", { name: "Remove Then step 1" }));
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(saves).toHaveLength(2));
    expect(saves[1].then).toEqual([]);
  });

  it("a save of something else keeps the steps someone added since the page loaded", async () => {
    const subject = raw({ id: 21, name: "Label follow-up", type: "Response", handlerId: "NativeHttpHandler", then: [step(1, 20)] });
    const { handlers, saves } = backend([subject]);
    // Its own page: the canvas, where what it runs on is its first card's panels.
    const { user } = renderApp("/response-subscriptions/21", { handlers });
    const badResponses = await screen.findByRole("checkbox", { name: /Also run on a bad response/ });

    // Another operator adds a step while this page is open.
    subject.then = [step(1, 20), step(2, 20)];
    await user.click(badResponses);
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => expect(saves).toHaveLength(1));
    expect(saves[0].runOnBadResponses).toBe(true);
    expect(saves[0].then).toEqual([expect.objectContaining({ id: 1 }), expect.objectContaining({ id: 2 })]);
  });

  it("makes one step the fallback, with no condition, and keeps the others from being one too", async () => {
    const { handlers, saves } = backend([{ ...delivering, then: [step(1, 20), step(2, 20)] }]);
    const { user } = renderApp("/subscriptions/10?stage=response", { handlers });

    // Saved steps start folded to one line: opened to change them.
    await user.click(await screen.findByRole("button", { name: /Change Then step 2/ }));
    await user.click(screen.getByRole("button", { name: /Change Then step 1/ }));
    const second = screen.getByRole("group", { name: "Then step 2" });
    await user.click(within(second).getByRole("checkbox", { name: /Fallback/ }));

    // A fallback has no condition of its own, and only one step can be it.
    expect(within(second).queryByText("When")).not.toBeInTheDocument();
    expect(within(screen.getByRole("group", { name: "Then step 1" })).getByRole("checkbox", { name: /Fallback/ })).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(saves).toHaveLength(1));
    expect(saves[0].then).toEqual([
      expect.objectContaining({ id: 1, fallback: false }),
      expect.objectContaining({ id: 2, fallback: true, matchExpression: null }),
    ]);
  });

  it("adds publishing on the bus from the same menu, and takes it away again", async () => {
    const { handlers } = backend([delivering]);
    const { user } = renderApp("/subscriptions/10?stage=response", { handlers });

    await user.click(await screen.findByRole("button", { name: /^Add/ }));
    await user.click(screen.getByRole("button", { name: /Publish the reply on the bus/ }));
    expect(screen.getByRole("group", { name: "Publish on the bus" })).toBeVisible();

    // Once there, the menu doesn't offer it twice.
    await user.click(screen.getByRole("button", { name: /^Add/ }));
    expect(screen.queryByRole("button", { name: /Publish the reply on the bus/ })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Stop publishing on the bus" }));
    expect(screen.queryByRole("group", { name: "Publish on the bus" })).not.toBeInTheDocument();
  });

  it("keeps a legacy target already saved, and says it can't be picked again", async () => {
    const { handlers } = backend([{ ...delivering, responseSubscriptionId: 30, then: [step(1, 30)] }]);
    const { user } = renderApp("/subscriptions/10?stage=response", { handlers });

    await user.click(await screen.findByRole("button", { name: /Change Then step 1/ }));
    expect(await screen.findByRole("combobox", { name: "Then step 1: response subscription" })).toHaveValue(
      "Old internal intake",
    );
    expect(screen.getByText(/A legacy subscription\. It keeps running here/)).toBeVisible();
  });
});

describe("a response subscription's first card", () => {
  it("lists what feeds it, and saves whether a bad response counts", async () => {
    const feeder = raw({ id: 11, name: "Acme labels", type: "BusGateway", handlerId: "NativeHttpHandler", responseSubscriptionId: 20, then: [step(1, 20)] });
    const { handlers, saves } = backend([RESPONSE, feeder]);
    const { user } = renderApp("/response-subscriptions/20", { handlers });

    const feeders = await screen.findByRole("table");
    expect(within(feeders).getByRole("link", { name: "Acme labels" })).toHaveAttribute("href", "/subscriptions/11");

    await user.click(await screen.findByRole("checkbox", { name: /Also run on a bad response/ }));
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => expect(saves).toHaveLength(1));
    expect(saves[0].runOnBadResponses).toBe(true);
  });
});

describe("creating a response subscription from a Response step", () => {
  const delivering = raw({ id: 10, name: "Acme orders", type: "BusGateway", handlerId: "NativeHttpHandler" });

  it("keeps the page's unsaved edits while away, and brings them back with the new one picked", async () => {
    const { handlers } = backend([delivering]);
    const { user, router } = renderApp("/subscriptions/10?stage=response", { handlers });

    const title = await screen.findByRole("textbox", { name: "Name" });
    await user.clear(title);
    await user.type(title, "Renamed before leaving");
    await user.click(screen.getByRole("button", { name: /^Add/ }));
    await user.click(screen.getByRole("button", { name: /Run a new response subscription/ }));

    // Its own full page, told where to come back to.
    expect(router.state.location.pathname).toBe("/response-subscriptions/new");
    const back = new URLSearchParams(router.state.location.search).get("return")!;
    expect(back).toBe("/subscriptions/10?stage=response&draftKept=1");
    expect(await screen.findByRole("heading", { name: "New response subscription" })).toBeVisible();

    // What its Create does once the subscription exists.
    await router.navigate(`${back}&pickedResponse=20`);

    expect(await within(await screen.findByRole("group", { name: "Then step 1" })).findByText("Store shipment labels")).toBeVisible();
    expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue("Renamed before leaving");
    expect(screen.getByText("Unsaved changes")).toBeVisible();
    // The marks come off, so a refresh opens the saved subscription rather than restoring again.
    await waitFor(() => expect(router.state.location.search).toBe("?stage=response"));
  });
});

describe("following a response chain", () => {
  const delivering = raw({
    id: 10,
    name: "Acme orders",
    type: "BusGateway",
    handlerId: "NativeHttpHandler",
    responseSubscriptionId: 20,
    then: [step(1, 20)],
  });

  it("opens the response subscription from the Response step, and names what feeds it there", async () => {
    const { handlers } = backend([delivering]);
    const { user, router } = renderApp("/subscriptions/10?stage=response", { handlers });

    await user.click(await screen.findByRole("button", { name: "Open" }));

    await waitFor(() => expect(router.state.location.pathname).toBe("/response-subscriptions/20"));
    // Checked together: Open goes through /subscriptions/20, whose page shows the same name for a
    // moment before it moves on to this one.
    await waitFor(() => {
      // A fresh page, not the one just left with its id swapped.
      // The title and the first card's Name row both edit it.
      expect(screen.getAllByRole("textbox", { name: "Name" })[0]).toHaveValue("Store shipment labels");
      expect(screen.queryByText("Unsaved changes")).not.toBeInTheDocument();
      // And the way back up.
      expect(screen.getByRole("link", { name: "Acme orders" })).toHaveAttribute("href", "/subscriptions/10");
    });
  });

  it("saves unsaved changes first when asked to open it", async () => {
    const { handlers, saves } = backend([delivering]);
    const { user, router } = renderApp("/subscriptions/10?stage=response", { handlers });

    const title = await screen.findByRole("textbox", { name: "Name" });
    await user.clear(title);
    await user.type(title, "Renamed first");
    await user.click(screen.getByRole("button", { name: "Open" }));

    const dialog = await screen.findByRole("dialog", { name: "Save your changes first?" });
    await user.click(within(dialog).getByRole("button", { name: "Save and open" }));

    await waitFor(() => expect(router.state.location.pathname).toBe("/response-subscriptions/20"));
    expect(saves).toHaveLength(1);
    expect(saves[0].name).toBe("Renamed first");
  });
});

