import { screen, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { apiPath, renderApp } from "../../../__tests__/support/renderApp";

/**
 * What a sync caller is told when a delivery fails: shown under the gateway's URLs, read back from
 * the gateway, and switched on its own rather than through the page's draft.
 */
const none = (path: string) => http.get(apiPath(path), () => HttpResponse.json({ result: [], totalCount: 0 }));

const openGateway = (failureAnswer?: "Accurate" | "Legacy") => {
  const posts: Record<string, unknown>[] = [];
  const rendered = renderApp("/api-gateways/15", {
    handlers: [
      http.get(apiPath("/apigateways/15/rejections"), () =>
        HttpResponse.json({ node: "web-1:12", since: "2026-10-10T08:00:00Z", counts: {}, recent: [] }),
      ),
      http.get(apiPath("/apigateways/15"), () =>
        HttpResponse.json({ id: 15, name: "Orders", urlName: "orders", partnersCount: 0, inactive: false, partners: [], authentication: null, defaultKeyHeader: "partnerkey", failureAnswer, defaultSyncAnswers: { errorDetail: "None", longestWaitSeconds: 300 } }),
      ),
      http.post(apiPath("/apigateways/15"), async ({ request }) => {
        posts.push((await request.json()) as Record<string, unknown>);
        return new HttpResponse(null, { status: 204 });
      }),
      none("/apigateways/attachments"),
      ...["/subscriptions", "/documents", "/partners", "/workgroups", "/retrypolicies", "/audit"].map((p) => none(p)),
    ],
  });
  return { ...rendered, posts };
};

describe("what /sync answers", () => {
  it("on a gateway with clear answers, lists them and leaves them alone on an unrelated save", async () => {
    const { user, posts } = openGateway("Accurate");

    const answers = within(await screen.findByLabelText("What /sync answers", {}, { timeout: 5000 }));
    expect(answers.getByText("Couldn't be mapped")).toBeVisible();
    expect(answers.getByText("502")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Switch to clear answers" })).not.toBeInTheDocument();
    // Nothing set on the gateway: it follows Settings, and says what that comes to.
    expect(screen.getByRole("combobox", { name: "Error in failed answers" })).toHaveValue("");
    // Each meaning once: Settings' choice is the inherited option, not offered again as its own.
    expect(
      within(screen.getByRole("combobox", { name: "Error in failed answers" }))
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual(["Not included (as Settings)", "What the destination answered", "Full error message"]);
    expect(screen.getByRole("spinbutton", { name: "Longest sync wait" })).toHaveAttribute("placeholder", "300");

    const name = screen.getByRole("textbox", { name: "Name" });
    await user.clear(name);
    await user.type(name, "Orders inbound");
    await user.click(screen.getByRole("button", { name: /^Save/ }));

    await expect.poll(() => posts.length).toBe(1);
    expect(posts[0]).not.toHaveProperty("failureAnswer");
    expect(posts[0].syncAnswers).toEqual({ errorDetail: null, longestWaitSeconds: null });
  });

  it("on an old gateway, says failures answer 400 and switches it to clear answers without saving the draft", async () => {
    const { user, posts } = openGateway();

    const answers = within(await screen.findByLabelText("What /sync answers", {}, { timeout: 5000 }));
    expect(answers.getByText("No detail, even when it will be retried.")).toBeVisible();
    expect(answers.queryByText("502")).not.toBeInTheDocument();
    // A 400 with no body has nowhere to carry the error; the wait still applies.
    expect(screen.queryByRole("combobox", { name: "Error in failed answers" })).not.toBeInTheDocument();
    expect(screen.getByRole("spinbutton", { name: "Longest sync wait" })).toBeVisible();

    // A draft rename isn't saved by the switch: it applies on its own.
    const name = screen.getByRole("textbox", { name: "Name" });
    await user.clear(name);
    await user.type(name, "Not saved");

    await user.click(screen.getByRole("button", { name: "Switch to clear answers" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Switch to clear answers?" }));
    await user.click(dialog.getByRole("button", { name: "Switch" }));

    await expect.poll(() => posts.length).toBe(1);
    expect(posts[0]).toMatchObject({ name: "Orders", urlName: "orders", inactive: false, failureAnswer: "Accurate" });
  });

  it("sets the gateway's own sync answers, saved with the page, and refuses a wait out of range", async () => {
    const { user, posts } = openGateway("Accurate");

    await user.selectOptions(
      await screen.findByRole("combobox", { name: "Error in failed answers" }, { timeout: 5000 }),
      "What the destination answered",
    );
    const wait = screen.getByRole("spinbutton", { name: "Longest sync wait" });
    await user.type(wait, "901");
    // Under the field and in the save bar, like the page's other problems.
    expect((await screen.findAllByText(/1 to 900 seconds/)).length).toBeGreaterThan(0);
    await user.click(screen.getByRole("button", { name: /^Save/ }));
    expect(posts).toHaveLength(0);

    await user.clear(wait);
    await user.type(wait, "60");
    await user.click(screen.getByRole("button", { name: /^Save/ }));

    await expect.poll(() => posts.length).toBe(1);
    expect(posts[0].syncAnswers).toEqual({ errorDetail: "DestinationAnswer", longestWaitSeconds: 60 });
  });

  it("asks before showing partners the full error message, and leaves it as it was if they cancel", async () => {
    const { user, posts } = openGateway("Accurate");

    const detail = await screen.findByRole("combobox", { name: "Error in failed answers" }, { timeout: 5000 });
    await user.selectOptions(detail, "Full error message");
    let dialog = within(await screen.findByRole("dialog", { name: "Show partners the full error message?" }));
    expect(dialog.getByText(/Values marked secret are replaced/)).toBeVisible();
    await user.click(dialog.getByRole("button", { name: "Cancel" }));
    expect(detail).toHaveValue("");

    await user.selectOptions(detail, "Full error message");
    dialog = within(await screen.findByRole("dialog", { name: "Show partners the full error message?" }));
    await user.click(dialog.getByRole("button", { name: "Show the full message" }));
    expect(detail).toHaveValue("FullMessage");
    await user.click(screen.getByRole("button", { name: /^Save/ }));

    await expect.poll(() => posts.length).toBe(1);
    expect(posts[0].syncAnswers).toEqual({ errorDetail: "FullMessage", longestWaitSeconds: null });
  });

  it("can go back to 400 from More actions", async () => {
    const { user, posts } = openGateway("Accurate");

    await user.click(await screen.findByRole("button", { name: "More actions" }, { timeout: 5000 }));
    await user.click(await screen.findByRole("menuitem", { name: "Answer failed deliveries with 400" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Go back to 400 for failed deliveries?" }));
    await user.click(dialog.getByRole("button", { name: "Go back to 400" }));

    await expect.poll(() => posts.length).toBe(1);
    expect(posts[0]).toMatchObject({ failureAnswer: "Legacy" });
  });
});
