import { screen, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { apiPath, renderApp } from "../../../__tests__/support/renderApp";

const none = { result: [], totalCount: 0 };

/** A work group's numbers are refused beside their field, never quietly changed. */
describe("the values of a new work group", () => {
  it("are kept as typed and refused where they can't work", async () => {
    const { user } = renderApp("/work-groups", {
      as: { permissions: ["workgroups.view", "workgroups.create"] },
      handlers: [
        http.get(apiPath("/workgroups"), () => HttpResponse.json(none)),
        http.get(apiPath("/subscriptions"), () => HttpResponse.json(none)),
      ],
    });
    await user.click((await screen.findAllByRole("button", { name: "New work group" }, { timeout: 5000 }))[0]);
    const dialog = within(await screen.findByRole("dialog"));
    const create = dialog.getByRole("button", { name: "Create work group" });
    await user.type(dialog.getByLabelText("Name"), "Lane");

    const busName = dialog.getByLabelText("Bus message name");
    await user.clear(busName);
    await user.type(busName, "has space");
    expect(busName).toHaveValue("has space");
    expect(dialog.getByText("No spaces.")).toBeVisible();
    expect(create).toBeDisabled();
    await user.clear(busName);
    await user.type(busName, "lane");
    expect(create).toBeEnabled();

    const prefetch = dialog.getByLabelText("Prefetch");
    for (const value of ["100000", "10.5", "0"]) {
      await user.clear(prefetch);
      await user.type(prefetch, value);
      expect(prefetch).toHaveValue(Number(value));
      expect(dialog.getByText("A whole number from 1 to 65535.")).toBeVisible();
      expect(create).toBeDisabled();
    }
    await user.clear(prefetch);
    await user.type(prefetch, "10");
    expect(create).toBeEnabled();

    await user.type(dialog.getByLabelText("Parallel exchanges"), "999");
    expect(dialog.getByText("Only 10 run at once on each node: the prefetch caps it.")).toBeVisible();
  });
});
