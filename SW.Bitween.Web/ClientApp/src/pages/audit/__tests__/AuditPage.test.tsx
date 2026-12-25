import { act, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { apiPath, renderApp } from "../../../__tests__/support/renderApp";
import { auditRow, auditTrail } from "./trail";

/**
 * The trail page. Which rows a filter returns is `Audit/Search.cs`'s business; what's left here
 * is that each filter reaches the query, and what the page does with the answer.
 */
const members = http.get(apiPath("/accounts"), () => HttpResponse.json({ result: [], totalCount: 0 }));

/** One save that touched two rows - a partner and its key - beside an unrelated one. */
const ROWS = [
  auditRow({ entityName: "Partner", entityKey: "42", correlationId: "save-a", sequence: 0 }),
  auditRow({ entityName: "ApiCredential", entityKey: "42:primary", correlationId: "save-a", sequence: 1 }),
  auditRow({ entityName: "WorkGroup", entityKey: "7", correlationId: "save-b" }),
];

describe("the audit trail page", () => {
  it("filters, groups one save, and clears", async () => {
    const trail = auditTrail(ROWS);
    const { user, router } = renderApp("/audit", { handlers: [trail.handler, members] });

    expect(await screen.findByRole("heading", { name: "Audit trail" })).toBeVisible();
    expect(await screen.findByText("Work group")).toBeVisible();

    // Narrowing to this one row proves the entity filters reach the query, not just the URL.
    await act(() => router.navigate("/audit?entityName=Partner&entityKey=42"));
    await waitFor(() => expect(screen.queryByText("Work group", { selector: "td *" })).not.toBeInTheDocument());
    expect(trail.asked.at(-1)?.get("entityName")).toBe("Partner");
    expect(trail.asked.at(-1)?.get("entityKey")).toBe("42");
    expect(screen.getByRole("row", { name: /Partner/ })).toBeVisible();
    expect(screen.getByRole("link", { name: "42" })).toHaveAttribute("href", "/partners/42");

    // "Saved together" pivots to the correlation id - every row one SaveChanges wrote.
    await user.click(screen.getAllByRole("button", { name: "Saved together" })[0]);
    expect(router.state.location.search).toMatch(/correlationId=save-a/);
    expect(await screen.findByText("Showing one save only")).toBeVisible();
    expect(trail.asked.at(-1)?.get("correlationId")).toBe("save-a");
    // The filters it was opened from are dropped: they would leave out the key saved with the partner.
    expect(await screen.findByRole("row", { name: /API key/ })).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(router.state.location.pathname).toBe("/audit");
    expect(router.state.location.search).toBe("");
  });

  it("opens a service account's own page from its name, and a member's from theirs", async () => {
    const trail = auditTrail([
      auditRow({ entityName: "Partner", entityKey: "1", userId: "31", userDisplayName: "Deploys", byServiceAccount: true }),
      auditRow({ entityName: "Partner", entityKey: "2", userId: "7", userDisplayName: "Rana" }),
    ]);
    renderApp("/audit", { handlers: [trail.handler, members] });
    expect(await screen.findByRole("link", { name: "Deploys" })).toHaveAttribute("href", "/team/service-accounts/31");
    expect(screen.getByRole("link", { name: "Rana" })).toHaveAttribute("href", "/team/members/7");
  });

  it("asks for whole days on the viewer's own clock", async () => {
    const trail = auditTrail(ROWS);
    renderApp("/audit?from=2026-12-22&to=2026-12-23", { handlers: [trail.handler, members] });
    await screen.findByText("Work group");
    // A bare date is midnight UTC to the server, which left the whole of the last day out.
    expect(trail.asked.at(-1)?.get("from")).toBe(new Date(2026, 11, 22).toISOString());
    expect(trail.asked.at(-1)?.get("to")).toBe(new Date(2026, 11, 23, 23, 59, 59, 999).toISOString());
  });

  it("says what happened in people's words, and folds the scheduler's repeats", async () => {
    const nextRun = (i: number) =>
      auditRow({
        entityName: "Subscription",
        entityKey: "16",
        correlationId: `tick-${i}`,
        state: "Modified",
        userId: "scheduled-job",
        userDisplayName: null,
        changes: { ReceiveOn: { old: null, new: `2026-09-20T1${i}:00:00Z` } },
      });
    const trail = auditTrail([nextRun(3), nextRun(2), nextRun(1), ...ROWS]);
    const { user } = renderApp("/audit", { handlers: [trail.handler, members] });

    const run = await screen.findByRole("row", { name: /Scheduler, 3 times/ });
    expect(run).toHaveTextContent("Changed");
    expect(run).toHaveTextContent("Next run");
    expect(screen.getAllByRole("row", { name: /Created/ })).toHaveLength(ROWS.length);
    expect(screen.queryByText("Added")).not.toBeInTheDocument();

    await user.click(within(run).getByRole("button", { name: "Show each" }));
    expect(screen.getAllByRole("row", { name: /Next run/ })).toHaveLength(4);
  });

  // Number("bad") is NaN, which used to go out on the wire as offset=NaN.
  it.each(["bad", "-5"])("doesn't break on a junk offset of %s in the URL", async (offset) => {
    const trail = auditTrail(ROWS);
    renderApp(`/audit?offset=${offset}`, { handlers: [trail.handler, members] });

    expect(await screen.findByRole("heading", { name: "Audit trail" })).toBeVisible();
    expect(await screen.findByText(/Showing 1[--]/)).toBeVisible();
    expect(trail.asked.map((q) => q.get("offset"))).toEqual(["0"]);
  });
});

describe("the member filter for a role that only reads the trail", () => {
  it("offers the people on screen, without asking for the member list", async () => {
    const trail = auditTrail([auditRow({ entityName: "Partner", entityKey: "2", userId: "7", userDisplayName: "Rana" })]);
    // No handler for GET /accounts: asking for it fails the test.
    const { user, router } = renderApp("/audit", { as: { permissions: ["audit.view"] }, handlers: [trail.handler] });

    await user.click(await screen.findByRole("combobox", { name: "Filter by member" }, { timeout: 5000 }));
    await user.click(await screen.findByRole("option", { name: "Rana" }));
    await waitFor(() => expect(router.state.location.search).toContain("userId=7"));
  });
});
