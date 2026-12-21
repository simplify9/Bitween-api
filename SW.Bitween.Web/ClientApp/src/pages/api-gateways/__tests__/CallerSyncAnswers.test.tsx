import { screen, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { apiPath } from "../../../__tests__/support/renderApp";
import { caller, openGateway } from "./gatewayHarness";

/**
 * A caller's own answers on one gateway: an empty value says which level it follows - the partner,
 * then the gateway, then Settings - and the dialog saves the caller on its own.
 */
const open = (partnerReadable = true) => {
  const saved: Record<string, unknown>[] = [];
  const rendered = openGateway(
    {
      failureAnswer: "Accurate",
      syncAnswers: { errorDetail: null, longestWaitSeconds: 60 },
      callers: [caller(7, "Acme")],
    },
    [
      http.get(apiPath("/partners/7"), () =>
        partnerReadable
          ? HttpResponse.json({
              name: "Acme",
              apiCredentials: [],
              adapterProperties: {},
              secretProperties: [],
              syncAnswers: { errorDetail: "DestinationAnswer", longestWaitSeconds: null },
            })
          : HttpResponse.json({ error: "forbidden" }, { status: 403 }),
      ),
      http.post(apiPath("/apigateways/15/updatecaller"), async ({ request }) => {
        saved.push((await request.json()) as Record<string, unknown>);
        return HttpResponse.json(null);
      }),
    ],
  );
  return { ...rendered, saved };
};

describe("a caller's answers on one gateway", () => {
  it("says where each empty value comes from, and saves the caller", async () => {
    const { user, saved } = open();

    await user.click(await screen.findByRole("button", { name: "Edit Acme" }, { timeout: 5000 }));
    const dialog = within(await screen.findByRole("dialog", { name: "Acme on this gateway" }));
    const include = await dialog.findByRole("combobox", { name: "Error in failed answers" });
    // The partner sets this one; the gateway sets the wait.
    expect(dialog.getByRole("option", { name: "What the destination answered (as the partner)" })).toBeInTheDocument();
    expect(dialog.getByRole("spinbutton", { name: "Longest sync wait" })).toHaveAttribute("placeholder", "60");

    await user.selectOptions(include, "Not included");
    await user.click(dialog.getByRole("checkbox", { name: /No route runs/ }));
    await user.clear(dialog.getByRole("spinbutton", { name: "Status" }));
    await user.type(dialog.getByRole("spinbutton", { name: "Status" }), "200");
    await user.click(dialog.getByRole("textbox", { name: "Body" }));
    await user.paste('{"accepted":false}');
    await user.click(dialog.getByRole("button", { name: "Save" }));

    await expect.poll(() => saved.length).toBe(1);
    expect(saved[0]).toEqual({
      partnerId: 7,
      documentId: 3,
      syncAnswers: { errorDetail: "None", longestWaitSeconds: null },
      answers: { noRoute: { status: 200, body: '{"accepted":false}' }, unanswered: null },
      // Untouched: what it had, which is nothing of its own.
      checks: { schemaCheck: null, rulesMode: "Same", rules: [] },
    });
  });

  it("doesn't pass the gateway's values off as inherited when the partner can't be read", async () => {
    const { user } = open(false);

    await user.click(await screen.findByRole("button", { name: "Edit Acme" }, { timeout: 5000 }));
    const dialog = within(await screen.findByRole("dialog", { name: "Acme on this gateway" }));
    await dialog.findByRole("combobox", { name: "Error in failed answers" });
    expect(dialog.getByRole("option", { name: "As the partner or above" })).toBeInTheDocument();
    expect(dialog.getByRole("spinbutton", { name: "Longest sync wait" })).toHaveAttribute("placeholder", "");
  });

  it("switches the schema off for this caller only, with a warning, and saves it with the caller", async () => {
    const { user, saved } = open();

    await user.click(await screen.findByRole("button", { name: "Edit Acme" }, { timeout: 5000 }));
    const dialog = within(await screen.findByRole("dialog", { name: "Acme on this gateway" }));
    const schema = within(dialog.getByRole("radiogroup", { name: "Schema for this caller" }));
    expect(schema.getByRole("radio", { name: "As the gateway (checked)" })).toBeChecked();
    await user.click(schema.getByRole("radio", { name: "Off" }));
    expect(dialog.getByRole("status")).toHaveTextContent("Other callers keep their existing checks");

    await user.click(within(dialog.getByRole("radiogroup", { name: "Rules for this caller" })).getByRole("radio", { name: "None" }));
    await user.click(dialog.getByRole("button", { name: "Save" }));

    await expect.poll(() => saved.length).toBe(1);
    expect(saved[0].checks).toEqual({ schemaCheck: false, rulesMode: "None", rules: [] });
  });
});

describe("the callers table", () => {
  it("says which callers have checks of their own", async () => {
    openGateway({
      callers: [
        caller(7, "Acme"),
        caller(8, "Globex", { checks: { schemaCheck: false, rulesMode: "None", rules: [] } }),
      ],
    });

    const globex = (await screen.findByText("Globex", {}, { timeout: 5000 })).closest("tr")!;
    expect(within(globex).getByText("schema off, no rules")).toBeVisible();
    const acme = screen.getByText("Acme").closest("tr")!;
    expect(within(acme).getAllByText("The gateway's")).toHaveLength(2);
  });
});
