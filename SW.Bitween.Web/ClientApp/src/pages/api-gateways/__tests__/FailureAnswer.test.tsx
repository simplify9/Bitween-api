import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { openGateway as open, openSection } from "./gatewayHarness";

/**
 * What a sync caller is told when a delivery fails: shown in the gateway's What /sync answers, read
 * back from the gateway, and saved from the page's save bar with everything else.
 */
const openGateway = async (failureAnswer?: "Accurate" | "Legacy") => {
  const rendered = open({ failureAnswer: failureAnswer ?? null });
  await openSection(rendered.user, "What /sync answers");
  return rendered;
};

describe("what /sync answers", () => {
  it("on a gateway with clear answers, lists them and leaves them alone on an unrelated save", async () => {
    const { user, posts } = await openGateway("Accurate");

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
    // A rename alone writes the name, and nothing it didn't change.
    expect(posts[0]).toMatchObject({ name: "Orders inbound", urlName: "orders" });
    expect(posts[0]).not.toHaveProperty("syncAnswers");
  });

  it("on an old gateway, says failures answer 400 and switches it to clear answers on save", async () => {
    const { user, posts } = await openGateway();

    const answers = within(await screen.findByLabelText("What /sync answers", {}, { timeout: 5000 }));
    expect(answers.getByText("No detail, even when it will be retried.")).toBeVisible();
    expect(answers.queryByText("502")).not.toBeInTheDocument();
    // A 400 with no body has nowhere to carry the error; the wait still applies.
    expect(screen.queryByRole("combobox", { name: "Error in failed answers" })).not.toBeInTheDocument();
    expect(screen.getByRole("spinbutton", { name: "Longest sync wait" })).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Switch to clear answers" }));
    expect(screen.getByText(/Unsaved: failed-delivery answers/)).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    await expect.poll(() => posts.length).toBe(1);
    expect(posts[0]).toMatchObject({ name: "Orders", urlName: "orders", inactive: false, failureAnswer: "Accurate" });
  });

  it("sets the gateway's own sync answers, saved with the page, and refuses a wait out of range", async () => {
    const { user, posts } = await openGateway("Accurate");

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
    const { user, posts } = await openGateway("Accurate");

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

  it("can go back to 400", async () => {
    const { user, posts } = await openGateway("Accurate");

    await user.click(await screen.findByRole("button", { name: "Answer failed deliveries with 400 instead" }, { timeout: 5000 }));
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    await expect.poll(() => posts.length).toBe(1);
    expect(posts[0]).toMatchObject({ failureAnswer: "Legacy" });
  });

  it("sets what a call no route takes is answered, for every caller", async () => {
    const { user, posts } = await openGateway("Accurate");

    await user.click(await screen.findByRole("checkbox", { name: /No route runs/ }, { timeout: 5000 }));
    await user.clear(screen.getByRole("spinbutton", { name: "Status" }));
    await user.type(screen.getByRole("spinbutton", { name: "Status" }), "200");
    await user.click(screen.getByRole("textbox", { name: "Body" }));
    await user.paste('{"accepted":false}');
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    await expect.poll(() => posts.length).toBe(1);
    expect(posts[0].answers).toEqual({ noRoute: { status: 200, body: '{"accepted":false}' }, unanswered: null });
  });
});
