import { screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";
import { apiPath, renderApp } from "../../../__tests__/support/renderApp";
import { setActingPartner } from "../../../api/http/request";

const KSA = { id: 7, name: "DHL Saudi Arabia" };
const UAE = { id: 9, name: "DHL UAE" };
const LOOK = ["portal-subscriptions.view"];

const subscriptions = (seen: (string | null)[]) =>
  http.get(apiPath("/portal/subscriptions"), ({ request }) => {
    seen.push(request.headers.get("X-Bitween-Partner"));
    return HttpResponse.json([]);
  });

describe("someone who works for more than one partner", () => {
  afterEach(() => {
    setActingPartner(null);
    vi.restoreAllMocks();
  });

  it("chooses which partner they work as, and every request after says so", async () => {
    const assign = vi.fn();
    vi.spyOn(window, "location", "get").mockReturnValue({ ...window.location, assign } as Location);
    const seen: (string | null)[] = [];
    const { user } = renderApp("/portal/subscriptions", {
      as: {
        partner: KSA,
        permissions: LOOK,
        partners: [
          { ...KSA, roleName: "Partner admin" },
          { ...UAE, roleName: "Partner viewer" },
        ],
      },
      handlers: [subscriptions(seen)],
    });

    await user.click(await screen.findByRole("button", { name: "Partner you work as" }));
    await user.click(await screen.findByRole("button", { name: /DHL UAE/ }));
    expect(assign).toHaveBeenCalled();
    expect(sessionStorage.getItem("bitween-acting-partner")).toBe(String(UAE.id));
    // Their own partner's requests carried no choice; from now on they name the other one.
    expect(seen.every((h) => h === null)).toBe(true);
  });

  it("is not offered to someone who works for one partner only", async () => {
    renderApp("/portal/subscriptions", { as: { partner: KSA, permissions: LOOK }, handlers: [subscriptions([])] });
    const nav = await screen.findByRole("navigation", { name: "Main" });
    expect(within(nav).getByRole("link", { name: "Subscriptions" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Partner you work as" })).not.toBeInTheDocument();
  });

  it("names the chosen partner on every request", async () => {
    setActingPartner(String(UAE.id));
    const seen: (string | null)[] = [];
    renderApp("/portal/subscriptions", {
      as: { partner: UAE, permissions: LOOK, partners: [{ ...KSA, roleName: null }, { ...UAE, roleName: null }] },
      handlers: [subscriptions(seen)],
    });
    await waitFor(() => expect(seen.length).toBeGreaterThan(0));
    expect(seen.every((h) => h === String(UAE.id))).toBe(true);
  });
});
