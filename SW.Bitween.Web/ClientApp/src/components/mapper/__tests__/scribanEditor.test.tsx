import { screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { expect, it } from "vitest";
import { apiPath, renderApp } from "../../../__tests__/support/renderApp";
import { fill, mapperBackend, SUBSCRIPTION_ID } from "../../nativeMapper/__tests__/editorHarness";

// jsdom lays nothing out, and the template box measures its text.
Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;

/** The older template editor: a subscription kept on it is still edited here. */
const at = `/subscriptions/${SUBSCRIPTION_ID}/mapper?mapper=NativeJSONMapper`;

function open(preview: object = { outputJson: "{}" }) {
  const backend = mapperBackend({ mapperProperties: { ScribanTemplate: '{ "id": {{ order.id | json }} }' } });
  const app = renderApp(at, {
    handlers: [
      http.post(apiPath("/mappers"), () => HttpResponse.json(preview)),
      http.get(apiPath("/globaladaptervaluessets"), () => HttpResponse.json({ result: [], totalCount: 0 })),
      ...backend.handlers,
    ],
  });
  return { ...app, backend };
}

const typeTemplate = async (user: ReturnType<typeof open>["user"], template: string) => {
  await user.click(await screen.findByRole("button", { name: /Manual/ }, { timeout: 5000 }));
  await fill(user, await screen.findByRole("textbox"), template);
};

it("asks before Back drops an unsaved template", async () => {
  const { user, router } = open();
  await typeTemplate(user, "{{ order.id }}");

  await user.click(screen.getByRole("button", { name: "Back" }));

  const dialog = await screen.findByRole("dialog", { name: "Leave without saving?" });
  await user.click(within(dialog).getByRole("button", { name: "Stay on this page" }));
  expect(router.state.location.pathname).toBe(`/subscriptions/${SUBSCRIPTION_ID}/mapper`);
});

it("does not store a template that can't be read, and says why", async () => {
  const { user, backend } = open({ error: "Template parse error: Invalid token found `}`" });
  await typeTemplate(user, "{ {{ order.id | json }, }");

  await user.click(screen.getByRole("button", { name: "Save" }));

  expect(await screen.findByRole("alert")).toHaveTextContent("Not saved. Template parse error: Invalid token");
  expect(backend.saves).toHaveLength(0);
});

it("stores a template whose sample alone fails it", async () => {
  const { user, backend } = open({ error: "Unexpected end of JSON" });
  await typeTemplate(user, "{{ order.id }}");

  await user.click(screen.getByRole("button", { name: "Save" }));

  await waitFor(() => expect(backend.saves).toHaveLength(1));
});
