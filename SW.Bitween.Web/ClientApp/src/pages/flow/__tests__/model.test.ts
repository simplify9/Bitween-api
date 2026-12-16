import { describe, expect, it } from "vitest";
import type { BusGatewayRow, InformationTypeRow, ScheduledJob, SubscriptionInfo } from "../../../api";
import { buildFlowGraph } from "../model";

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
});
