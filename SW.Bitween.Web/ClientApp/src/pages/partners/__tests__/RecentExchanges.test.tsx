import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { delay, http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { apiPath, renderApp } from "../../../__tests__/support/renderApp";

/**
 * A partner's recent exchanges are read apart from the partner. They used to be part of it, so on a
 * large database a search that ran out of time kept the whole page, API keys included, from opening.
 */
const LOADED = { timeout: 5000 };
const partner = {
  name: "Acme",
  apiCredentials: [{ key: "default", value: "abcde...(hidden)" }],
  adapterProperties: {},
  secretProperties: [],
  subscriptions: [],
  keysLastUsedOn: {},
};
const open = (exchanges: Parameters<typeof http.get>[1]) =>
  renderApp("/partners/7", {
    handlers: [
      http.get(apiPath("/partners/7"), () => HttpResponse.json(partner)),
      http.get(apiPath("/xchanges"), exchanges),
      ...["/partners", "/apigateways", "/busgateways", "/subscriptions", "/audit"].map((p) =>
        http.get(apiPath(p), () => HttpResponse.json({ result: [], totalCount: 0 })),
      ),
    ],
  });

describe("a partner's recent exchanges", () => {
  it("don't hold up the page while they load", async () => {
    open(async () => {
      await delay("infinite");
      return HttpResponse.json({ result: [], totalCount: 0 });
    });

    expect(await screen.findByRole("button", { name: "Revoke" }, LOADED)).toBeVisible();
    expect(screen.getByText("Loading recent exchanges…")).toBeVisible();
  });

  it("say they couldn't be loaded, with the rest of the page still there, and can be tried again", async () => {
    let calls = 0;
    open(() =>
      ++calls === 1
        ? new HttpResponse("<!DOCTYPE html>", { status: 504 })
        : HttpResponse.json({ result: [], totalCount: 0 }),
    );

    expect(await screen.findByText("Recent exchanges couldn't be loaded.", undefined, LOADED)).toBeVisible();
    expect(screen.getByRole("button", { name: "Revoke" })).toBeVisible();

    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("No exchanges yet.", undefined, LOADED)).toBeVisible();
  });
});
