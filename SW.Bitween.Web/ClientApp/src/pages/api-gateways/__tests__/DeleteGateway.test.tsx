import { screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { expect, it } from "vitest";
import { apiPath } from "../../../__tests__/support/renderApp";
import { gateway, openGateway } from "./gatewayHarness";

it("doesn't ask for the deleted gateway again on the way out", async () => {
  let deleted = false;
  let askedAfter = 0;
  const { user, router } = openGateway({}, [
    http.get(apiPath("/apigateways/15"), () => {
      if (deleted) askedAfter++;
      return HttpResponse.json(gateway());
    }),
    http.delete(apiPath("/apigateways/15"), () => {
      deleted = true;
      return new HttpResponse(null, { status: 204 });
    }),
  ]);

  await user.click(await screen.findByRole("button", { name: /More/ }, { timeout: 5000 }));
  await user.click(await screen.findByRole("menuitem", { name: /Delete/ }));
  const dialog = await screen.findByRole("dialog");
  const name = within(dialog).queryByRole("textbox");
  if (name) await user.type(name, "Orders");
  await user.click(within(dialog).getByRole("button", { name: "Delete gateway" }));

  await waitFor(() => expect(router.state.location.pathname).toBe("/api-gateways"));
  await new Promise((r) => setTimeout(r, 200));
  expect(askedAfter).toBe(0);
});
