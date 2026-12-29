import { screen, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { apiPath, renderApp } from "../../../__tests__/support/renderApp";

/** A key is revoked by its name, so one named with only spaces was stored nameless and stayed for good. */
const empty = { result: [], totalCount: 0 };

const openPartner = (keys: string[], writes: { apiCredentials: { key: string }[] }[] = []) =>
  renderApp("/partners/7", {
    handlers: [
      http.get(apiPath("/partners/7"), () =>
        HttpResponse.json({
          name: "Acme",
          apiCredentials: keys.map((key) => ({ key, value: "11111...(hidden)" })),
          adapterProperties: {},
          secretProperties: [],
          loginIdentity: null,
        }),
      ),
      http.post(apiPath("/partners/7"), async ({ request }) => {
        writes.push((await request.json()) as { apiCredentials: { key: string }[] });
        return HttpResponse.json(null);
      }),
      ...["/partners", "/apigateways", "/busgateways", "/xchanges", "/subscriptions", "/audit"].map((p) =>
        http.get(apiPath(p), () => HttpResponse.json(empty)),
      ),
    ],
  });

describe("an API key's name", () => {
  it("can't be only spaces", async () => {
    const { user } = openPartner([]);
    await user.click(await screen.findByRole("button", { name: "New key" }, { timeout: 5000 }));
    await user.type(screen.getByLabelText("Key name"), "   ");
    expect(screen.getByRole("button", { name: "Generate key" })).toBeDisabled();
  });

  it("can be revoked even when a key has none", async () => {
    const writes: { apiCredentials: { key: string }[] }[] = [];
    const { user } = openPartner([""], writes);
    await user.click(await screen.findByRole("button", { name: "Revoke" }, { timeout: 5000 }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Revoke key" }));
    await expect.poll(() => writes.length).toBe(1);
    expect(writes[0].apiCredentials).toEqual([]);
  });
});
