import { describe, expect, it } from "vitest";
import type { BusGatewayRow, InformationTypeRow, ScheduledJob, SubscriptionInfo } from "../../../api";
import { buildFlowGraph, downstreamOf } from "../model";

const subscription = (id: number, name: string, fields: Partial<SubscriptionInfo> = {}): SubscriptionInfo => ({
  id,
  name,
  type: "Internal",
  partnerIds: [],
  informationTypeId: 1,
  workGroupId: null,
  categoryId: null,
  retryPolicyId: null,
  handlerId: "smtp",
  adapterUses: [],
  responseMessageTypeName: null,
  then: [],
  partnerPropKeys: [],
  globals: [],
  ...fields,
});

describe("the flow map's model", () => {
  it("names the subscriptions it leaves off, so the page can list them", () => {
    const graph = buildFlowGraph({
      apiGateways: [],
      busGateways: [],
      informationTypes: [],
      subscriptions: [
        subscription(1, "Nightly export"),
        // Hands its response to another, so both are drawn.
        subscription(2, "Orders in", { then: [{ subscriptionId: 3, passOn: "Reply" }] }),
        subscription(3, "Orders out"),
      ],
    });

    expect(graph.omitted.map((s) => s.name)).toEqual(["Nightly export"]);
  });

  it("draws a scheduled job as an entry point running its routes, and its hand-offs from it", () => {
    const job = {
      id: 4,
      name: "Aramex SFTP pickup",
      informationTypeId: 1,
      receiverId: "NativeSftpReceiver",
      dataSourceId: null,
      routes: [{ subscriptionId: 10 }, { subscriptionId: 11 }],
    } as unknown as ScheduledJob;
    const graph = buildFlowGraph({
      apiGateways: [],
      busGateways: [],
      scheduledJobs: [job],
      informationTypes: [],
      subscriptions: [
        subscription(10, "Save to ERP", { type: "Receiving", then: [{ subscriptionId: 12, passOn: "Original" }] }),
        subscription(11, "Returns system", { type: "Receiving" }),
        subscription(12, "Map to System B", { type: "Response" }),
      ],
    });

    const node = graph.nodes.find((n) => n.id === "sj:4");
    expect(node).toMatchObject({ kind: "job", detail: "SFTP folder · 2 routes", href: "/scheduled-jobs/4" });
    expect(graph.edges).toContainEqual(expect.objectContaining({ from: "sj:4", kind: "handsOff" }));
    // Its routes' subscriptions are drawn as the job, so none is left off.
    expect(graph.omitted.map((s) => s.name)).toEqual([]);
  });

  it("draws a bus gateway on a customer's broker as fed by it, not by the internal bus", () => {
    const type = { id: 1, name: "Shipment", code: "SHIPMENT", busEnabled: true, busMessageTypeName: "shipment" } as InformationTypeRow;
    const gateway = (id: number, dataSourceId: number | null) =>
      ({ id, name: `Gateway ${id}`, informationTypeId: 1, informationTypeCode: "SHIPMENT", routes: [], dataSourceId, dataSourceName: dataSourceId ? "Aramex broker" : null }) as unknown as BusGatewayRow;
    const graph = buildFlowGraph({
      apiGateways: [],
      busGateways: [gateway(1, null), gateway(2, 9)],
      informationTypes: [type],
      subscriptions: [],
    });

    expect(graph.edges.filter((e) => e.kind === "listens").map((e) => e.to)).toEqual(["busgw:1"]);
    expect(graph.nodes.find((n) => n.id === "busgw:2")?.detail).toBe("0 routes · from Aramex broker");
  });

  it("marks a switched-off gateway, and doesn't count it as listening", () => {
    const listener = (id: number, inactive: boolean) =>
      ({ id, name: `Listener ${id}`, informationTypeId: 1, inactive, dataSourceId: null, routes: [{ subscriptionId: 10 }] }) as unknown as BusGatewayRow;
    const type = { id: 1, name: "Order", code: "ORDER", busEnabled: true, busMessageTypeName: "order.made" } as unknown as InformationTypeRow;
    const map = (...busGateways: BusGatewayRow[]) =>
      buildFlowGraph({ apiGateways: [], busGateways, informationTypes: [type], subscriptions: [subscription(10, "Save")] }).nodes;

    const off = map(listener(1, true));
    expect(off.find((n) => n.id === "busgw:1")).toMatchObject({ off: true });
    expect(off.find((n) => n.id === "msg:1")?.warning).toMatch(/switched off/);
    expect(map(listener(1, true), listener(2, false)).find((n) => n.id === "msg:1")?.warning).toBeUndefined();
  });

  it("adds up a job's routes for its last 24 hours, and marks the path into a failing one", () => {
    const job = {
      id: 4,
      name: "Aramex SFTP pickup",
      informationTypeId: 1,
      receiverId: "NativeSftpReceiver",
      dataSourceId: null,
      routes: [{ subscriptionId: 10 }, { subscriptionId: 11 }],
    } as unknown as ScheduledJob;
    const graph = buildFlowGraph({
      apiGateways: [],
      busGateways: [],
      scheduledJobs: [job],
      informationTypes: [],
      subscriptions: [
        subscription(10, "Save to ERP", { type: "Receiving", then: [{ subscriptionId: 12, passOn: "Original" }] }),
        subscription(11, "Returns system", { type: "Receiving" }),
        subscription(12, "Map to System B", { type: "Response" }),
      ],
      stats: new Map([
        [10, { total: 100, failed: 2, badResponse: 1 }],
        [11, { total: 20, failed: 0, badResponse: 0 }],
        [12, { total: 98, failed: 5, badResponse: 0 }],
      ]),
    });

    expect(graph.nodes.find((n) => n.id === "sj:4")?.stats).toEqual({ total: 120, failed: 3 });
    expect(graph.nodes.find((n) => n.id === "int:12")?.stats).toEqual({ total: 98, failed: 5 });
    expect(graph.edges.find((e) => e.from === "sj:4" && e.to === "int:12")?.failing).toBe(true);
  });

  it("focuses on one node and everything after it", () => {
    const graph = buildFlowGraph({
      apiGateways: [],
      busGateways: [],
      informationTypes: [],
      subscriptions: [
        subscription(2, "Orders in", { then: [{ subscriptionId: 3, passOn: "Reply" }] }),
        subscription(3, "Orders out", { then: [{ subscriptionId: 4, passOn: "Reply" }] }),
        subscription(4, "Confirm"),
        subscription(5, "Elsewhere", { then: [{ subscriptionId: 6, passOn: "Reply" }] }),
        subscription(6, "Elsewhere out"),
      ],
    });

    expect(downstreamOf(graph, "int:3").nodes.map((n) => n.title).sort()).toEqual(["Confirm", "Orders out"]);
  });
});
