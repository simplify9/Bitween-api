import { screen } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { apiPath, renderApp } from "../../../__tests__/support/renderApp";

/**
 * A partner's own sync answers, on every gateway it calls. Saved with its details, and sent only when
 * changed here, so a save of the details alone never clears them.
 */
const empty = { result: [], totalCount: 0 };

const openPartner = (syncAnswers: unknown) => {
  const writes: Record<string, unknown>[] = [];
  const rendered = renderApp("/partners/7", {
    handlers: [
      http.get(apiPath("/partners/7"), () =>
        HttpResponse.json({
          name: "Acme",
          apiCredentials: [],
          adapterProperties: {},
          secretProperties: [],
          portalAccess: {},
          syncAnswers,
        }),
      ),
      http.post(apiPath("/partners/7"), async ({ request }) => {
        writes.push((await request.json()) as Record<string, unknown>);
        return HttpResponse.json(null);
      }),
      ...["/partners", "/apigateways", "/busgateways", "/xchanges", "/subscriptions", "/audit"].map((p) =>
        http.get(apiPath(p), () => HttpResponse.json(empty)),
      ),
    ],
  });
  return { ...rendered, writes };
};

describe("a partner's sync answers", () => {
  it("shows what it sets, follows each gateway for the rest, and saves a change with the partner", async () => {
    const { user, writes } = openPartner({ includeErrorDetail: true, longestWaitSeconds: null });

    const include = await screen.findByRole("combobox", { name: "Include the error in failed answers" }, { timeout: 5000 });
    expect(include).toHaveValue("true");
    expect(screen.getByRole("option", { name: "As each gateway" })).toBeInTheDocument();
    expect(screen.getByRole("spinbutton", { name: "Longest sync wait" })).toHaveValue(null);
    expect(screen.getByText("as each gateway")).toBeVisible();

    await user.type(screen.getByRole("spinbutton", { name: "Longest sync wait" }), "45");
    await user.click(screen.getByRole("button", { name: /^Save/ }));

    await expect.poll(() => writes.length).toBe(1);
    expect(writes[0].syncAnswers).toEqual({ includeErrorDetail: true, longestWaitSeconds: 45 });
  });

  it("is left out of a save that didn't change it", async () => {
    const { user, writes } = openPartner({ includeErrorDetail: false, longestWaitSeconds: 30 });

    const name = await screen.findByRole("textbox", { name: "Name" }, { timeout: 5000 });
    await user.clear(name);
    await user.type(name, "Acme Ltd");
    await user.click(screen.getByRole("button", { name: /^Save/ }));

    await expect.poll(() => writes.length).toBe(1);
    expect(writes[0]).not.toHaveProperty("syncAnswers");
  });
});
