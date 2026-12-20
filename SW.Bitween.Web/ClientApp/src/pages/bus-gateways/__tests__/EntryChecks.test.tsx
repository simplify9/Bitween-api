import { screen, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { apiPath, renderApp } from "../../../__tests__/support/renderApp";
import { effectiveCheckLines } from "../studio/checks";
import { journeySummary, refusedByChecks } from "../../exchanges/journey";
import type { ExchangeRow } from "../../../api";

/**
 * An entry point's checks on screen: a card after the source listing what applies and where each check
 * comes from, a panel editing them and trying a sample, saved from the one save bar. That the server runs
 * them so is EntryCheckTests.
 */
Element.prototype.scrollTo ??= () => {};
Element.prototype.scrollIntoView ??= () => {};
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const noRows = { result: [], totalCount: 0 };

const shipment = {
  id: 3,
  code: "SHIPMENT",
  name: "Shipment",
  documentFormat: "Json",
  busEnabled: true,
  busMessageTypeName: null,
  duplicateInterval: 0,
  disregardsUnfilteredMessages: false,
  promotedProperties: [{ key: "awb", value: "$.awb" }],
  validationSchema: '{"type":"object","required":["awb"]}',
  usedByCount: 1,
  retiredOn: null,
};

const gateway = {
  id: 1,
  name: "Aramex events",
  documentId: 3,
  documentName: "Shipment",
  routesCount: 0,
  inactive: false,
  routes: [],
  dataSourceId: null,
  checks: {
    schemaCheck: true,
    rules: [{ expression: { type: "one_of", path: "$.status", values: ["DELIVERED"] }, message: "Only delivered shipments" }],
  },
};

function open() {
  const saved: unknown[] = [];
  const tested: unknown[] = [];
  const result = renderApp("/bus-gateways/1", {
    handlers: [
      http.get(apiPath("/busgateways/1"), () => HttpResponse.json(gateway)),
      http.get(apiPath("/documents"), () => HttpResponse.json({ result: [shipment], totalCount: 1 })),
      http.post(apiPath("/entrychecks/save"), async ({ request }) => {
        saved.push(await request.json());
        return HttpResponse.json(null);
      }),
      http.post(apiPath("/entrychecks"), async ({ request }) => {
        tested.push(await request.json());
        return HttpResponse.json({
          passed: false,
          outcomes: [
            { from: "Information type", check: "Schema", isSchema: true, passed: false, errors: ["Required properties are missing: awb"] },
            { from: "Aramex events", check: "Only delivered shipments", isSchema: false, passed: true, errors: [] },
          ],
        });
      }),
      ...["/adapters/Catalog", "/datasources/Providers"].map((p) => http.get(apiPath(p), () => HttpResponse.json([]))),
      ...["/busgateways", "/partners", "/subscriptions", "/audit", "/apigateways", "/xchanges"].map((p) =>
        http.get(apiPath(p), () => HttpResponse.json(noRows)),
      ),
    ],
  });
  return { ...result, saved, tested };
}

describe("an entry point's checks", () => {
  it("lists what applies on the canvas, edits it in its panel and saves it from the save bar", async () => {
    const { user, saved } = open();

    const card = await screen.findByRole("button", { name: "Checks" }, { timeout: 5000 });
    expect(within(card).getByText("Schema")).toBeVisible();
    expect(within(card).getByText("information type")).toBeVisible();
    expect(within(card).getByText("Only delivered shipments")).toBeVisible();
    expect(within(card).getByText("this gateway")).toBeVisible();

    await user.click(card);
    await user.click(within(await screen.findByRole("radiogroup", { name: "Check the schema" })).getByRole("radio", { name: "Off" }));
    expect(screen.getByRole("status")).toHaveTextContent("don't match Shipment's schema get in here");
    expect(screen.getByText(/Unsaved: the checks/)).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    await expect.poll(() => saved.length).toBe(1);
    expect(saved[0]).toEqual({
      entryKind: "busGateway",
      entryId: 1,
      checks: {
        schemaCheck: false,
        rules: [{ expression: { type: "one_of", path: "$.status", values: ["DELIVERED"] }, message: "Only delivered shipments" }],
      },
    });
  });

  it("won't save a rule without a condition", async () => {
    const { user } = open();

    await user.click(await screen.findByRole("button", { name: "Checks" }, { timeout: 5000 }));
    await user.click(await screen.findByRole("button", { name: /Add rule/ }));

    expect(screen.getByText(/Still needs a condition for every rule/)).toBeVisible();
    expect(screen.getByRole("button", { name: "Save changes" })).toBeDisabled();
  });

  it("tries a sample against the checks as edited and says where each one comes from", async () => {
    const { user, tested } = open();

    await user.click(await screen.findByRole("button", { name: "Checks" }, { timeout: 5000 }));
    await user.click(await screen.findByRole("textbox", { name: "Sample document" }));
    await user.paste('{"status":"DELIVERED"}');
    await user.click(screen.getByRole("button", { name: "Test" }));

    expect(await screen.findByText("It would be refused.")).toBeVisible();
    expect(screen.getByText("Required properties are missing: awb")).toBeVisible();
    expect(tested[0]).toMatchObject({ entryKind: "busGateway", entryId: 1, data: '{"status":"DELIVERED"}', partnerId: null });
  });
});

describe("which checks apply", () => {
  const gatewayChecks = {
    schemaCheck: true,
    rules: [{ expression: null, message: "awb is required" }],
  };
  const caller = (rulesMode: "Same" | "Add" | "Replace" | "None", schemaCheck: boolean | null = null) => ({
    partnerName: "Acme",
    checks: { schemaCheck, rulesMode, rules: [{ expression: null, message: "Only USD" }] },
  });
  const texts = (lines: { text: string; from: string }[]) => lines.map((l) => `${l.text} · ${l.from}`);

  it("are the gateway's, then a caller's as it has them", () => {
    expect(texts(effectiveCheckLines(gatewayChecks, true, "this gateway"))).toEqual([
      "Schema · information type",
      "awb is required · this gateway",
    ]);
    expect(texts(effectiveCheckLines(gatewayChecks, true, "this gateway", caller("Add")))).toEqual([
      "Schema · information type",
      "awb is required · this gateway",
      "Only USD · Acme",
    ]);
    expect(texts(effectiveCheckLines(gatewayChecks, true, "this gateway", caller("Replace", false)))).toEqual([
      "Schema off · Acme",
      "Only USD · Acme",
    ]);
    expect(texts(effectiveCheckLines(gatewayChecks, false, "this gateway", caller("None")))).toEqual([]);
  });
});

describe("a delivery the checks refused", () => {
  const row = (exception: string) => ({ status: "failed", exception }) as ExchangeRow;

  it("failed while checking, not while mapping", () => {
    const refused = row("SW.Bitween.Services.CheckFailedException: Refused by checks:\n- Only USD");
    expect(refusedByChecks(refused)).toBe(true);
    expect(journeySummary(refused)).toBe("Failed while checking");
    expect(refusedByChecks(row("The document does not match the schema of 'Shipment':\n- awb"))).toBe(true);
    expect(refusedByChecks(row("This mapper has no mapping rules configured."))).toBe(false);
  });
});
