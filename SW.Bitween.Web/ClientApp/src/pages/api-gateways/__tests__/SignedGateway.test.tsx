import { screen, within } from "@testing-library/react";
import type { JsonBodyType } from "msw";
import { describe, expect, it } from "vitest";
import { openGateway as open, openSection } from "./gatewayHarness";

/**
 * A gateway that takes signed calls (webhooks), on its page. That the server holds to the signature
 * is SignedGatewayTests; this is the admin's side: setting it up and reading back how to call it.
 */
const KEYS = {
  method: "PartnerKey",
  keyHeader: null,
  issuer: null,
  audience: null,
  partnerClaim: null,
};
const SIGNED = {
  method: "Signature",
  keyHeader: null,
  issuer: null,
  audience: null,
  partnerClaim: null,
  signatureHeader: "X-Hook-Signature",
  signatureScheme: "TimestampedHmacSha256",
  signatureSecretProperty: "WebhookSecret",
  signatureToleranceSeconds: null,
};

const openGateway = async (authentication: JsonBodyType) => {
  const rendered = open({ name: "Hooks", urlName: "hooks", authentication });
  await openSection(rendered.user, "How partners call it");
  return rendered;
};

describe("a gateway taking signed calls", () => {
  it("shows its signature settings and how a caller signs, and nothing about keys", async () => {
    await openGateway(SIGNED);

    expect(await screen.findByLabelText("Signature header")).toHaveValue(
      "X-Hook-Signature",
    );
    expect(screen.getByLabelText("Signature format")).toHaveValue(
      "TimestampedHmacSha256",
    );
    expect(screen.getByLabelText("Secret property")).toHaveValue(
      "WebhookSecret",
    );
    expect(screen.getByLabelText("Tolerance (seconds)")).toHaveAttribute(
      "placeholder",
      "300",
    );

    expect(
      screen.getByText(/X-Hook-Signature: t=<unix seconds>,v1=/),
    ).toBeVisible();
    expect(screen.getByText(/API keys and tokens are refused/)).toBeVisible();
    expect(screen.queryByLabelText("Ways to send the key")).toBeNull();
    expect(screen.queryByLabelText("Key header")).toBeNull();
  });

  it("hides the tolerance for a plain signature, which carries no time", async () => {
    const { user } = await openGateway(SIGNED);

    await user.selectOptions(
      await screen.findByLabelText("Signature format"),
      "HmacSha256",
    );

    expect(screen.queryByLabelText("Tolerance (seconds)")).toBeNull();
    expect(
      screen.getByText(
        /X-Hook-Signature: <hex or base64 HMAC-SHA256 of the body>/,
      ),
    ).toBeVisible();
  });

  it("drops a tolerance left behind when switching to the plain format, so it can't block the save", async () => {
    const { user, posts } = await openGateway(SIGNED);

    await user.type(await screen.findByLabelText("Tolerance (seconds)"), "0");
    expect(
      screen.getAllByText("Between 1 second and a day.").length,
    ).toBeGreaterThan(0);
    await user.selectOptions(
      screen.getByLabelText("Signature format"),
      "HmacSha256",
    );
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    await expect.poll(() => posts.length).toBe(1);
    expect(
      (posts[0].authentication as Record<string, unknown>)
        .signatureToleranceSeconds,
    ).toBeNull();
  });

  it("won't save a signed gateway missing its header or secret property", async () => {
    const { user, posts } = await openGateway(KEYS);

    await user.selectOptions(
      await screen.findByLabelText("Partners send"),
      "Signature",
    );
    expect(screen.getByRole("button", { name: "Save changes" })).toBeDisabled();

    expect(posts).toHaveLength(0);
    expect(
      screen.getAllByText(/Required: the header the signature comes in/).length,
    ).toBeGreaterThan(0);
    expect(
      screen.getByText(
        /Required: the partner property holding the shared secret/,
      ),
    ).toBeVisible();
  });

  it("moves a key gateway to signed calls, warning that keys stop working", async () => {
    const { user, posts } = await openGateway(KEYS);

    await user.selectOptions(
      await screen.findByLabelText("Partners send"),
      "Signature",
    );
    await user.type(
      screen.getByLabelText("Signature header"),
      "X-Hook-Signature",
    );
    await user.type(screen.getByLabelText("Secret property"), "WebhookSecret");
    await user.type(screen.getByLabelText("Tolerance (seconds)"), "600");
    // Said before the save: the keys partners hold stop working.
    expect(within(screen.getByRole("list", { name: "Who this cuts off" })).getByText(/Partners calling with API keys will get 401s/)).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    await expect.poll(() => posts.length).toBe(1);
    expect(posts[0].authentication).toEqual({
      method: "Signature",
      keyHeader: "",
      issuer: "",
      audience: "",
      partnerClaim: "",
      signatureHeader: "X-Hook-Signature",
      signatureScheme: "TimestampedHmacSha256",
      signatureSecretProperty: "WebhookSecret",
      signatureToleranceSeconds: 600,
    });
  });

  it("keeps sending a key gateway's authentication as it always did", async () => {
    const { user, posts } = await openGateway(KEYS);

    await user.type(await screen.findByLabelText("Key header"), "X-Api-Key");
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    await expect.poll(() => posts.length).toBe(1);
    expect(Object.keys(posts[0].authentication as object)).not.toContain(
      "signatureHeader",
    );
  });
});
