import { screen } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { apiPath, renderApp } from "../../../__tests__/support/renderApp";

/**
 * A partner's own sync answers on one gateway: an empty value says which level it follows - the
 * partner, then the gateway, then Settings - and a save that keeps the subscription changes it in place.
 */
const empty = { result: [], totalCount: 0 };

const open = (partnerReadable = true) => {
  const posts: { path: string; body: Record<string, unknown> }[] = [];
  const record = (path: string) =>
    http.post(apiPath(path), async ({ request }) => {
      posts.push({ path, body: (await request.json()) as Record<string, unknown> });
      return HttpResponse.json(null);
    });
  const rendered = renderApp("/api-gateways/15/attachments/7", {
    handlers: [
      http.get(apiPath("/apigateways/15"), () =>
        HttpResponse.json({
          id: 15,
          name: "Orders",
          urlName: "orders",
          inactive: false,
          failureAnswer: "Accurate",
          authentication: null,
          defaultKeyHeader: "partnerkey",
          syncAnswers: { errorDetail: null, longestWaitSeconds: 60 },
          defaultSyncAnswers: { errorDetail: "None", longestWaitSeconds: 300 },
          partners: [
            {
              partnerId: 7,
              subscriptionId: 40,
              partnerName: "Acme",
              subscriptionName: "Acme orders",
              syncAnswers: { errorDetail: null, longestWaitSeconds: null },
            },
          ],
        }),
      ),
      http.get(apiPath("/partners/7"), () =>
        partnerReadable ? HttpResponse.json({
          name: "Acme",
          apiCredentials: [],
          adapterProperties: {},
          secretProperties: [],
          syncAnswers: { errorDetail: "DestinationAnswer", longestWaitSeconds: null },
        }) : HttpResponse.json({ error: "forbidden" }, { status: 403 }),
      ),
      http.get(apiPath("/subscriptions/40"), () => HttpResponse.json({ id: 40, name: "Acme orders", type: 4 })),
      record("/apigateways/15/updatepartner"),
      record("/apigateways/15/removepartner"),
      record("/apigateways/15/addpartner"),
      ...["/subscriptions", "/documents", "/partners", "/apigateways", "/busgateways", "/xchanges", "/audit"].map((p) =>
        http.get(apiPath(p), () => HttpResponse.json(empty)),
      ),
    ],
  });
  return { ...rendered, posts };
};

describe("a partner's sync answers on one gateway", () => {
  it("says where each empty value comes from, and saves in place when the subscription stays", async () => {
    const { user, posts } = open();

    const include = await screen.findByRole("combobox", { name: "Error in failed answers" }, { timeout: 5000 });
    // The partner sets this one; the gateway sets the wait.
    expect(screen.getByRole("option", { name: "What the destination answered (as the partner)" })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "What the destination answered" })).not.toBeInTheDocument();
    expect(screen.getByRole("spinbutton", { name: "Longest sync wait" })).toHaveAttribute("placeholder", "60");
    expect(screen.getByText("as the gateway")).toBeVisible();

    await user.selectOptions(include, "Not included");
    await user.click(screen.getByRole("button", { name: "Save" }));

    await expect.poll(() => posts.length).toBe(1);
    expect(posts[0]).toEqual({
      path: "/apigateways/15/updatepartner",
      body: { partnerId: 7, subscriptionId: 40, syncAnswers: { errorDetail: "None", longestWaitSeconds: null } },
    });
  });

  it("doesn't pass the gateway's values off as inherited when the partner can't be read", async () => {
    open(false);

    await screen.findByRole("combobox", { name: "Error in failed answers" }, { timeout: 5000 });
    expect(screen.getByRole("option", { name: "As the partner or above" })).toBeInTheDocument();
    expect(screen.getByRole("spinbutton", { name: "Longest sync wait" })).toHaveAttribute("placeholder", "");
  });
});
