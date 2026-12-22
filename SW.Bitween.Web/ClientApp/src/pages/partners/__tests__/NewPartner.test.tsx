import { screen, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { apiPath, renderApp } from "../../../__tests__/support/renderApp";

/**
 * A partner made from the list stays in its dialog, its keys section ready, as the dialog promises:
 * issuing a key is the next thing almost everyone does, and a jump to another page loses the thread.
 */
const empty = { result: [], totalCount: 0 };

describe("a new partner from the list", () => {
  it("stays in the dialog once created, with its keys ready", async () => {
    const { user, router } = renderApp("/partners", {
      handlers: [
        http.post(apiPath("/partners"), () => HttpResponse.json(9)),
        http.get(apiPath("/partners/9"), () =>
          HttpResponse.json({ name: "Aramex", apiCredentials: [], adapterProperties: {}, secretProperties: [], loginIdentity: null }),
        ),
        ...["/partners", "/apigateways", "/busgateways", "/xchanges", "/subscriptions", "/audit"].map((p) =>
          http.get(apiPath(p), () => HttpResponse.json(empty)),
        ),
      ],
    });

    await user.click(await screen.findByRole("button", { name: /New partner/ }, { timeout: 5000 }));
    const dialog = within(screen.getByRole("dialog"));
    await user.type(dialog.getAllByRole("textbox", { name: "Name" })[0], "Aramex");
    await user.click(dialog.getByRole("button", { name: "Create partner" }));

    expect(await within(screen.getByRole("dialog")).findByRole("button", { name: /New key/ })).toBeVisible();
    expect(router.state.location.pathname).toBe("/partners");
  });
});
