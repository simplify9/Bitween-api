import type { ApiGatewayRow, BusGatewayRow, InformationTypeRow, ScheduledJob, SubscriptionInfo } from "../../api";
import { receiverLabel } from "../scheduled-jobs/receivers";

/**
 * The bus topology as a graph.
 *
 * Two questions a route studio structurally cannot answer, because both span
 * gateways: where does a published response actually end up, and does anything come
 * back round. Both fall out of four list calls with no new endpoint, because
 * publishing is resolved by *name*: `BusService` maps a message type name to the one
 * information type carrying it (the column is unique), and `FilterService` then
 * offers that message to every bus-gateway route bound to the type - on any gateway.
 *
 * Messages are nodes rather than edge labels on purpose. Fan-out is the whole point:
 * one message reaching five gateways is one node with five arrows, which reads at a
 * glance, where five separately-labelled arrows read as five unrelated facts. It also
 * makes the silent failure visible - a message node with nothing leaving it is a
 * response published to nobody at all.
 */

export type FlowNodeKind = "apiGateway" | "busGateway" | "job" | "subscription" | "message";

export interface FlowNode {
  id: string;
  kind: FlowNodeKind;
  title: string;
  /** What it holds, in a few words: "2 routes", "3 partners posting in". */
  detail: string;
  /** Monospace identity: a url name, an information type code, a bus message name. */
  code?: string;
  href: string;
  /**
   * Why this node needs attention. Shown on the card, not only as a tooltip - every
   * one of these is a configuration that looks finished and moves nothing.
   */
  warning?: string;
  /** Switched off: drawn, since it is still there to find, but it runs nothing. */
  off?: boolean;
  /** Its last 24 hours: what it ran, and how much of it failed. A gateway's or job's is its routes'. */
  stats?: { total: number; failed: number };
}

/** A subscription's numbers over the window the map shows. */
export interface FlowStats {
  total: number;
  failed: number;
  badResponse: number;
}

export type FlowEdgeKind = "publishes" | "listens" | "handsOff";

export interface FlowEdge {
  id: string;
  from: string;
  to: string;
  kind: FlowEdgeKind;
  /** What it leads into failed in the last 24 hours: drawn red, so a broken path stands out. */
  failing?: boolean;
}

export interface FlowGraph {
  nodes: FlowNode[];
  edges: FlowEdge[];
  /** Subscriptions with no place on the map: no gateway runs them, no response leaves them. */
  omitted: SubscriptionInfo[];
}

const JOB_TYPES = new Set(["Receiving", "Aggregation"]);

const routeWord = (n: number) => `${n} ${n === 1 ? "route" : "routes"}`;
const callerWord = (n: number) => `${n} ${n === 1 ? "caller" : "callers"}`;

export function buildFlowGraph({
  apiGateways,
  busGateways,
  scheduledJobs = [],
  informationTypes,
  subscriptions,
  stats,
}: {
  apiGateways: ApiGatewayRow[];
  busGateways: BusGatewayRow[];
  scheduledJobs?: ScheduledJob[];
  informationTypes: InformationTypeRow[];
  subscriptions: SubscriptionInfo[];
  /** By subscription, when the numbers can be read. Without them the map is the wiring only. */
  stats?: Map<number, FlowStats>;
}): FlowGraph {
  const nodes = new Map<string, FlowNode>();
  const edges: FlowEdge[] = [];
  const warn = (id: string, text: string) => {
    const node = nodes.get(id);
    if (node) node.warning = node.warning ? `${node.warning} ${text}` : text;
  };

  const subscriptionById = new Map(subscriptions.map((i) => [i.id, i]));
  const typeById = new Map(informationTypes.map((t) => [t.id, t]));

  /** Which node runs a subscription. A route is drawn as its gateway or job. */
  // Every entry point that runs it: two jobs, say, can route the same subscription.
  const runBy = new Map<number, string[]>();
  const runs = (subscriptionId: number, node: string) => {
    const list = runBy.get(subscriptionId) ?? [];
    if (!list.includes(node)) list.push(node);
    runBy.set(subscriptionId, list);
  };

  // --- Gateways always appear, even with nothing attached: an idle gateway is a
  // thing you need to be able to find, and the map is the inventory of them.
  for (const g of apiGateways) {
    nodes.set(`apigw:${g.id}`, {
      id: `apigw:${g.id}`,
      kind: "apiGateway",
      title: g.name,
      detail: `${callerWord(g.callers.length)} · ${routeWord(g.routes.length)}`,
      code: g.urlName,
      off: g.inactive,
      href: `/api-gateways/${g.id}`,
      ...(g.callers.length === 0
        ? { warning: "No partner may call it, so nothing can post to it." }
        : g.routes.length === 0
          ? { warning: "It has no routes, so every call is turned away." }
          : {}),
    });
    for (const r of g.routes) runs(r.subscriptionId, `apigw:${g.id}`);
  }

  // Jobs are entry points too: each reads its own source and hands what it finds to its routes.
  for (const j of scheduledJobs) {
    const type = typeById.get(j.informationTypeId);
    nodes.set(`sj:${j.id}`, {
      id: `sj:${j.id}`,
      kind: "job",
      title: j.name,
      detail: `${receiverLabel(j.receiverId, j.dataSourceId)} · ${routeWord(j.routes.length)}`,
      code: type?.code || type?.name,
      off: j.inactive,
      href: `/scheduled-jobs/${j.id}`,
      ...(j.routes.length === 0 ? { warning: "It has no routes, so nothing it picks up goes anywhere." } : {}),
    });
    for (const r of j.routes) runs(r.subscriptionId, `sj:${j.id}`);
  }

  for (const g of busGateways) {
    const type = typeById.get(g.informationTypeId);
    nodes.set(`busgw:${g.id}`, {
      id: `busgw:${g.id}`,
      kind: "busGateway",
      title: g.name,
      detail: routeWord(g.routes.length),
      // From the information type, not `g.informationTypeCode` - the bus gateway
      // list endpoint sends `documentName`, so that field holds the name, and the
      // gateway cards would have shown a name where every other card shows a code.
      code: type?.code || g.informationTypeCode,
      off: g.inactive,
      href: `/bus-gateways/${g.id}`,
      ...(g.dataSourceId != null ? { detail: `${routeWord(g.routes.length)} · from ${g.dataSourceName ?? "a data source"}` } : {}),
      ...(g.routes.length === 0 ? { warning: "It has no routes, so every message it receives is dropped." } : {}),
    });
    for (const r of g.routes) runs(r.subscriptionId, `busgw:${g.id}`);
  }

  // --- Every bus-enabled information type is a message node. Listed even when
  // untouched: one that nothing publishes and nothing listens for is a mistake
  // that has no other place to show up.
  const messageByName = new Map<string, string>();
  for (const t of informationTypes) {
    if (!t.busEnabled || !t.busMessageTypeName) continue;
    const id = `msg:${t.id}`;
    nodes.set(id, {
      id,
      kind: "message",
      title: t.busMessageTypeName,
      detail: t.name,
      code: t.code,
      href: `/information-types/${t.id}`,
    });
    messageByName.set(t.busMessageTypeName.toLowerCase(), id);
  }

  for (const g of busGateways) {
    // A gateway on a customer's broker reads that broker only: nothing published on Bitween's own
    // bus reaches it, so it is an entry point of its own and nothing points into it.
    if (g.dataSourceId != null) continue;
    const type = typeById.get(g.informationTypeId);
    const message = type?.busMessageTypeName ? messageByName.get(type.busMessageTypeName.toLowerCase()) : undefined;
    if (message) edges.push({ id: `listens:${g.id}`, from: message, to: `busgw:${g.id}`, kind: "listens" });
    // Bus can be switched off on a type after a gateway was bound to it, and then
    // the gateway is unreachable while still looking configured.
    else warn(`busgw:${g.id}`, `Its information type is not on the bus, so no message can reach it.`);
  }

  /** A node for a subscription no gateway runs - reached only through a response. */
  const standalone = (id: number): string | null => {
    const i = subscriptionById.get(id);
    if (!i) return null;
    const kind: FlowNodeKind = JOB_TYPES.has(i.type) ? "job" : "subscription";
    const nodeId = `${kind === "job" ? "job" : "int"}:${id}`;
    if (!nodes.has(nodeId))
      nodes.set(nodeId, {
        id: nodeId,
        kind,
        title: i.name,
        detail: typeById.get(i.informationTypeId)?.name ?? "",
        code: typeById.get(i.informationTypeId)?.code,
        href: `/subscriptions/${id}`,
      });
    return nodeId;
  };

  for (const i of subscriptions) {
    if (i.responseMessageTypeName === null && i.then.length === 0) continue;
    for (const from of runBy.get(i.id) ?? [standalone(i.id)]) {
      if (from === null) continue;

      // A response is whatever the delivery hands back, so with no delivery there is never
      // one to route: `XchangeService.RunHandler` returns null without a handler, and both
      // response paths are gated on that file being non-null. Drawing the edges anyway would
      // make the map assert a flow the runtime cannot produce - the exact kind of lie it
      // exists to catch. The subscription's own page hides these fields once the delivery is
      // cleared, which is what lets the pair drift apart unnoticed.
      if (i.handlerId === null) {
        warn(from, `${i.name} routes its response but delivers nothing, so no response is ever produced.`);
        continue;
      }

      if (i.responseMessageTypeName !== null && i.responseMessageTypeName !== "") {
        const to = messageByName.get(i.responseMessageTypeName.toLowerCase());
        if (to) edges.push({ id: `pub:${i.id}:${from}`, from, to, kind: "publishes" });
        // The hazard `ResponseFields` warns about, caught after the fact: a name no
        // information type carries is published to nobody, and never errors.
        else warn(from, `${i.name} publishes “${i.responseMessageTypeName}”, which no information type carries.`);
      }

      for (const step of i.then)
        for (const to of runBy.get(step.subscriptionId) ?? [standalone(step.subscriptionId)]) {
          // Same node on both ends means one of a gateway's routes hands off to another
          // of its own - real, but a loop drawn onto itself; its studio shows the chain.
          // One edge per node pair: two steps into the same place draw as one hand-off.
          const id = `hand:${from}:${to}`;
          if (to !== null && to !== from && !edges.some((e) => e.id === id)) edges.push({ id, from, to, kind: "handsOff" });
        }
    }
  }

  // A message nothing picks up. Distinct from one nothing publishes, which is
  // normal - plenty of traffic originates outside Bitween.
  const listening = edges.filter((e) => e.kind === "listens");
  const hasListener = new Set(listening.filter((e) => !nodes.get(e.to)?.off).map((e) => e.from));
  for (const node of nodes.values())
    if (node.kind === "message" && !hasListener.has(node.id))
      node.warning = listening.some((e) => e.from === node.id)
        ? "Every gateway that listens for this is switched off, so anything published under it is dropped."
        : "No gateway listens for this, so anything published under it is dropped.";

  // The live numbers: a gateway's or job's are its routes' subscriptions', a subscription's its own.
  if (stats) {
    const add = (node: FlowNode, s: FlowStats | undefined) => {
      if (!s) return;
      node.stats = { total: (node.stats?.total ?? 0) + s.total, failed: (node.stats?.failed ?? 0) + s.failed + s.badResponse };
    };
    for (const [subscriptionId, runners] of runBy)
      for (const nodeId of runners) {
        const node = nodes.get(nodeId);
        if (node) add(node, stats.get(subscriptionId));
      }
    for (const node of nodes.values())
      if (node.id.startsWith("int:") || node.id.startsWith("job:")) add(node, stats.get(Number(node.id.split(":")[1])));
    for (const edge of edges) edge.failing = (nodes.get(edge.to)?.stats?.failed ?? 0) > 0;
  }

  const omitted = subscriptions.filter(
    (i) => !runBy.has(i.id) && !nodes.has(`int:${i.id}`) && !nodes.has(`job:${i.id}`),
  );

  return { nodes: [...nodes.values()], edges, omitted };
}

/**
 * One node and everything after it: what it publishes, hands off to, and what picks that up, as far
 * as it goes. The map's focus, for following one path through a busy topology.
 */
export function downstreamOf(graph: FlowGraph, start: string): FlowGraph {
  const keep = new Set([start]);
  const queue = [start];
  while (queue.length) {
    const at = queue.shift()!;
    for (const e of graph.edges)
      if (e.from === at && !keep.has(e.to)) {
        keep.add(e.to);
        queue.push(e.to);
      }
  }
  return {
    nodes: graph.nodes.filter((n) => keep.has(n.id)),
    edges: graph.edges.filter((e) => keep.has(e.from) && keep.has(e.to)),
    omitted: [],
  };
}

/** Whether a message node has anything publishing into it, for its subtitle. */
export const isEntryPoint = (id: string, edges: FlowEdge[]) => !edges.some((e) => e.to === id);
