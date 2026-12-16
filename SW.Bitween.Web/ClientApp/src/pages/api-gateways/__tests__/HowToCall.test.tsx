import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { caller, openGateway, openSection } from "./gatewayHarness";

/**
 * How a partner proves who it is, on the gateway's page. That the server holds to each way is
 * ApiGatewayTests; the page is where an admin comes back to look it up, so it is spelled out
 * there rather than only in the popup that shows a new key once.
 */
const JWT = { method: "Jwt", issuer: "https://login.acme.example", audience: "bitween", partnerClaim: null };

describe("an API gateway's page", () => {
  it("shows every way a partner can send its key", async () => {
    const { user } = openGateway();
    await openSection(user, "How partners call it");

    const ways = within(await screen.findByLabelText("Ways to send the key"));

    expect(ways.getByText("partnerkey: <key>")).toBeVisible();
    expect(ways.getByText("Authorization: Bearer <key>")).toBeVisible();
    expect(ways.getByText(/username: <the key's name>\s+password: <key>/)).toBeVisible();
    // The gateway splits the username off at the first colon, so such a key name can never match.
    expect(ways.getByText("Basic auth")).toHaveAttribute("title", expect.stringContaining("colon"));
  });

  it("on a gateway taking tokens, says what the token must carry, and nothing about keys", async () => {
    const { user } = openGateway({ authentication: { ...JWT, partnerClaim: "client_id" } });
    await openSection(user, "How partners call it");

    const token = within(await screen.findByLabelText("What the token must carry"));

    expect(token.getByText("https://login.acme.example")).toBeVisible();
    expect(token.getByText("bitween")).toBeVisible();
    expect(token.getByText("client_id")).toBeVisible();
    expect(screen.queryByLabelText("Ways to send the key")).not.toBeInTheDocument();
  });

  it("flags callers that no token can name", async () => {
    openGateway({
      authentication: JWT,
      callers: [
        caller(1, "Acme", { partnerLoginIdentity: "acme-orders" }),
        caller(2, "Globex", { partnerLoginIdentity: null }),
      ],
    });

    // Callers is the section the gateway opens on.
    const globex = (await screen.findByRole("link", { name: "Globex" }, { timeout: 5000 })).closest("tr")!;
    expect(within(globex).getByText("No identity")).toBeVisible();
    const acme = screen.getByRole("link", { name: "Acme" }).closest("tr")!;
    expect(within(acme).queryByText("No identity")).not.toBeInTheDocument();
  });

  it("switching to tokens asks for a login server and audience, and says who it cuts off", async () => {
    const { user, posts } = openGateway();
    await openSection(user, "How partners call it");

    expect(await screen.findByText("Example call")).toBeVisible();
    expect(screen.queryByText(/with your unsaved changes/)).not.toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText("Partners send"), "Jwt");
    // The instructions now describe a call the gateway won't take until this is saved.
    expect(screen.getByText(/with your unsaved changes/)).toBeVisible();
    // Moving to tokens cuts off every partner still calling with a key.
    expect(screen.getByText(/Partners calling with API keys will get 401s/)).toBeVisible();

    // Not saveable until the login server and audience are given.
    expect(screen.getByRole("button", { name: "Save changes" })).toBeDisabled();
    expect(screen.getAllByText(/A full https:\/\/ address/).length).toBeGreaterThan(0);

    await user.type(screen.getByLabelText("Login server"), "https://login.acme.example");
    await user.type(screen.getByLabelText("Audience"), "bitween");
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    await expect.poll(() => posts.length).toBe(1);
    expect(posts[0].authentication).toEqual({
      method: "Jwt",
      keyHeader: "",
      issuer: "https://login.acme.example",
      audience: "bitween",
      partnerClaim: "",
    });
  });

  it("shows the key header in effect, and a gateway can name its own", async () => {
    const { user, posts } = openGateway({
      authentication: { method: "PartnerKey", keyHeader: "X-Old-Key", issuer: null, audience: null, partnerClaim: null },
      defaultKeyHeader: "X-Api-Key",
    });
    await openSection(user, "How partners call it");

    const ways = within(await screen.findByLabelText("Ways to send the key"));
    expect(ways.getByText("X-Old-Key: <key>")).toBeVisible();
    // Empty would follow the system-wide name.
    expect(screen.getByLabelText("Key header")).toHaveAttribute("placeholder", "X-Api-Key");

    await user.clear(screen.getByLabelText("Key header"));
    await user.type(screen.getByLabelText("Key header"), "X-Orders-Key");
    expect(ways.getByText("X-Orders-Key: <key>")).toBeVisible();
    // Partners already sending the old custom name are cut off; partnerkey keeps working.
    expect(screen.getByText(/Partners sending their key in X-Old-Key will get 401s/)).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await expect.poll(() => posts.length).toBe(1);
    expect((posts[0].authentication as Record<string, unknown>).keyHeader).toBe("X-Orders-Key");
  });
});
