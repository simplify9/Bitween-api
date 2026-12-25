import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { renderApp } from "../../../__tests__/support/renderApp";

describe("pages reached by their address", () => {
  it("says up front that no reset can be emailed", async () => {
    renderApp("/forgot-password", { as: null, config: { passwordResetAvailable: false } });
    expect(await screen.findByText(/can't email password resets/)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Send reset link" })).not.toBeInTheDocument();
  });

  it("claims a shipped password only when the change is forced", async () => {
    renderApp("/change-password");
    expect(await screen.findByText("Pick a new password for your account.")).toBeVisible();
    expect(screen.queryByText(/publicly known/)).not.toBeInTheDocument();
  });
});
