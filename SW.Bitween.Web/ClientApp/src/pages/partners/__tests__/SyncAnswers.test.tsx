import { screen, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { apiPath, renderApp } from "../../../__tests__/support/renderApp";

/**
 * A partner's own sync answers, on every gateway it calls. Saved with its details, and sent only when
 * changed here, so a save of the details alone never clears them.
 */
const empty = { result: [], totalCount: 0 };

const openPartner = (syncAnswers: unknown, afterApproval?: unknown) => {
  const writes: Record<string, unknown>[] = [];
  let current = syncAnswers;
  const rendered = renderApp("/partners/7", {
    handlers: [
      http.get(apiPath("/partners/7"), () =>
        HttpResponse.json({
          name: "Acme",
          apiCredentials: [],
          adapterProperties: {},
          secretProperties: [],
          portalAccess: {},
          syncAnswers: current,
        }),
      ),
      // Ticking approval refetches the partner; another admin may have changed it meanwhile.
      http.post(apiPath("/partners/7/approval"), () => {
        if (afterApproval) current = afterApproval;
        return new HttpResponse(null, { status: 204 });
      }),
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
    const { user, writes } = openPartner({ errorDetail: "DestinationAnswer", longestWaitSeconds: null });

    const include = await screen.findByRole("combobox", { name: "Error in failed answers" }, { timeout: 5000 });
    expect(include).toHaveValue("DestinationAnswer");
    // What each gateway says isn't known here, so all three are offered beside it.
    expect(within(include).getAllByRole("option").map((o) => o.textContent)).toEqual([
      "As each gateway",
      "Not included",
      "What the destination answered",
      "Full error message",
    ]);
    expect(screen.getByRole("option", { name: "As each gateway" })).toBeInTheDocument();
    expect(screen.getByRole("spinbutton", { name: "Longest sync wait" })).toHaveValue(null);
    expect(screen.getByText("as each gateway")).toBeVisible();

    await user.type(screen.getByRole("spinbutton", { name: "Longest sync wait" }), "45");
    await user.click(screen.getByRole("button", { name: /^Save/ }));

    await expect.poll(() => writes.length).toBe(1);
    expect(writes[0].syncAnswers).toEqual({ errorDetail: "DestinationAnswer", longestWaitSeconds: 45 });
  });

  it("is left out of a save that didn't change it", async () => {
    const { user, writes } = openPartner({ errorDetail: "None", longestWaitSeconds: 30 });

    const name = await screen.findByRole("textbox", { name: "Name" }, { timeout: 5000 });
    await user.clear(name);
    await user.type(name, "Acme Ltd");
    await user.click(screen.getByRole("button", { name: /^Save/ }));

    await expect.poll(() => writes.length).toBe(1);
    expect(writes[0]).not.toHaveProperty("syncAnswers");
  });

  it("doesn't send back values another admin changed since the page loaded", async () => {
    const { user, writes } = openPartner(
      { errorDetail: "None", longestWaitSeconds: 30 },
      { errorDetail: "FullMessage", longestWaitSeconds: 60 },
    );

    await user.click(await screen.findByRole("checkbox", { name: /Their changes need our approval/ }, { timeout: 5000 }));
    const name = screen.getByRole("textbox", { name: "Name" });
    await user.clear(name);
    await user.type(name, "Acme Ltd");
    await user.click(screen.getByRole("button", { name: /^Save/ }));

    await expect.poll(() => writes.some((w) => "name" in w)).toBe(true);
    expect(writes.find((w) => "name" in w)).not.toHaveProperty("syncAnswers");
  });
});
