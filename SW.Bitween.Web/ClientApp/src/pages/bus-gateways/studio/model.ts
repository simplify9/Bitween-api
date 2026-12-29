import { Filter, ShieldCheck, Workflow, type LucideIcon } from "lucide-react";
import type {
  BusGatewayRow,
  InformationTypeRow,
  SubscriptionRow,
  MatchGroup,
  MatchNode,
  PartnerMatch,
} from "../../../api";
import { conditionLines, matchSummary } from "../../../lib/match";
import { STAGES, type StageId } from "../../subscriptions/studio/stages";
import { stageDirty, type Draft as SubscriptionDraft } from "../../subscriptions/studio/model";
import type { StudioRoute } from "./kind";

export type { SubscriptionDraft };

/**
 * The studio's nodes. Three of them are a subscription's own pipeline stages and
 * keep their names from the subscription studio, because they are the same thing
 * - a route that opened "Delivery" and a subscription page that opened
 * "Delivery" have to be editing the same field.
 *
 * A route's validator runs in each delivery the route starts, on every kind of
 * entry point; an API gateway's answering route also runs it at the door.
 */
export type BusNodeId =
  | "checks"
  | "route"
  | "subscription"
  | Extract<StageId, "validation" | "transformation" | "delivery" | "response">;

/** The steps of a route's subscription the canvas draws, in order. */
export type PipelineNode = Extract<BusNodeId, "validation" | "transformation" | "delivery" | "response">;

export const BUS_NODES: Record<BusNodeId, { label: string; description: string; icon: LucideIcon }> = {
  route: {
    label: "Route",
    description: "Which of those messages this route picks up, and whose values it runs with.",
    icon: Filter,
  },
  checks: {
    label: "Checks",
    description: "What everything arriving here is checked against, before any route runs.",
    icon: ShieldCheck,
  },
  subscription: {
    label: "Subscription",
    description: "Its name, running state, health, versions, history, notifications, lane and retry policy.",
    icon: Workflow,
  },
  validation: STAGES.validation,
  transformation: STAGES.transformation,
  delivery: STAGES.delivery,
  // "Then" here: it is what happens after the delivery, which may be a response subscription
  // or a message on the bus.
  response: { ...STAGES.response, label: "Then", description: "What happens after the delivery: a response subscription, or a message on the bus." },
};

/** Which record a node writes to - the studio saves the two separately. */
export const OWNER: Record<BusNodeId, "gateway" | "route" | "subscription"> = {
  checks: "gateway",
  route: "route",
  subscription: "subscription",
  validation: "subscription",
  transformation: "subscription",
  delivery: "subscription",
  response: "subscription",
};

/**
 * Which subscription fields each node owns, so a node can carry an unsaved dot.
 * The three pipeline nodes defer to the subscription studio's own map - one list
 * per field, wherever the field is edited.
 */
export const SUBSCRIPTION_NODE_FIELDS: Partial<Record<BusNodeId, (keyof SubscriptionDraft)[]>> = {
  // Everything its panels edit that belongs to no pipeline step. Not `enabled`: on and off
  // apply at once, from the running-state control, never through the save bar.
  subscription: [
    "name",
    "workGroupId",
    "retryPolicyId",
    "categoryId",
    "autoPauseAfterFailures",
    "expectTraffic",
    "notifications",
    "runOnBadResponses",
  ],
};

export const nodeDirty = (
  node: BusNodeId,
  draft: SubscriptionDraft,
  saved: SubscriptionDraft,
): boolean => {
  const own = SUBSCRIPTION_NODE_FIELDS[node];
  if (own) return own.some((f) => JSON.stringify(draft[f]) !== JSON.stringify(saved[f]));
  if (node === "validation" || node === "transformation" || node === "delivery" || node === "response")
    return stageDirty(node, draft, saved);
  return false;
};

/** The three questions a route answers, and its label. `partner` mirrors the pickers: "none" is a real answer. */
export interface RouteDraft {
  /** "" for no name - the canvas then shows the filter. */
  name: string;
  matchExpression: MatchGroup | null;
  partner: number | "none";
  /** Scheduled job only, instead of a partner: each item runs as the one that has its value. */
  partnerMatch: PartnerMatch | null;
  subscriptionId: number | null;
  /** API gateway only: the partners it is for; empty is every caller. */
  callers: number[];
  /** API gateway only: its result answers a /sync call from its callers. */
  answersCaller: boolean;
  /** API gateway only: kept, but runs nothing. */
  inactive: boolean;
  /** API gateway only: what its subscription carries - what a new one is made for, and its filter reads. */
  informationTypeId: number | null;
  /** Takes what no other route took; its filter is then empty. */
  fallback: boolean;
  /** Scheduled job only: the item names it takes, e.g. returns_*. "" takes every name. */
  namePattern: string;
  /** API gateway only: on save, routes answering any of its callers stop answering. */
  takeAnswer?: boolean;
}

export const routeDraftOf = (r: StudioRoute): RouteDraft => ({
  name: r.name ?? "",
  matchExpression: structuredClone(r.matchExpression),
  partner: r.partnerId ?? "none",
  partnerMatch: r.partnerMatch ? { ...r.partnerMatch } : null,
  subscriptionId: r.subscriptionId,
  callers: [...(r.callers ?? [])],
  answersCaller: r.answersCaller ?? false,
  inactive: r.inactive ?? false,
  informationTypeId: r.informationTypeId ?? null,
  fallback: r.fallback,
  namePattern: r.namePattern ?? "",
});

/**
 * A route being added. It exists only in the studio's state until saved, which is
 * what lets the canvas draw it exactly like a real one - a modal asking the same
 * three questions would have hidden the diagram the answers are about.
 */
export const NEW_ROUTE: RouteDraft = {
  name: "",
  matchExpression: null,
  partner: "none",
  partnerMatch: null,
  subscriptionId: null,
  callers: [],
  answersCaller: false,
  inactive: false,
  informationTypeId: null,
  fallback: false,
  namePattern: "",
};

/** The partner a route finds by a value, in a few words: "the partner with its vesselId". */
export const partnerMatchText = (match: PartnerMatch): string =>
  match.documentProperty ? `the partner with its ${match.documentProperty}` : "the partner with a value of the item";

export const routeDirty = (draft: RouteDraft, saved: RouteDraft): boolean =>
  JSON.stringify(draft) !== JSON.stringify(saved);

/**
 * A filter in words. `matchSummary` says "All messages" for an empty filter, which
 * is right in a table of many types but reads as a different answer sitting inches
 * from the node that says the same thing - so the studio picks one phrase.
 *
 * Paths read as the promoted property's name where there is one. A path no property
 * carries (an array path, say) loses its `$.` and keeps the rest - "$.items[*].nozzleId"
 * was the whole first line of a route card, and the part that says anything is the end.
 */
export const conditionText = (
  expr: MatchGroup | null,
  properties: { key: string; path: string }[] = [],
  every = "Every message",
): string => {
  if (!expr || expr.children.length === 0) return every;
  const named = new Map(properties.map((p) => [p.path, p.key]));
  const rename = (node: MatchNode): MatchNode =>
    "path" in node
      ? { ...node, path: named.get(node.path) ?? node.path.replace(/^\$\.?/, "") }
      : { ...node, children: node.children.map(rename) };
  return matchSummary(rename(expr) as MatchGroup);
};

/** A route's filter as card lines, paths read as their property names where there is one. */
export const conditionLinesOf = (expr: MatchGroup | null, properties: { key: string; path: string }[] = []) => {
  const named = new Map(properties.map((p) => [p.path, p.key]));
  return conditionLines(expr, (path) => named.get(path) ?? path.replace(/^\$\.?/, ""));
};

/** Which routes a message reaches: a fallback only gets what no other route took. */
export const offeredText = (routes: { fallback: boolean }[]) => {
  const fallbacks = routes.filter((r) => r.fallback).length;
  const rest = routes.length - fallbacks;
  if (fallbacks === 0) return `${routes.length}, all offered every message`;
  return `${rest} ${rest === 1 ? "route" : "routes"} offered every message, ${fallbacks} fallback`;
};

/** What a fallback route says instead of a filter: it has none of its own. */
export const OTHERWISE = "Otherwise";

/** What a route card leads with: its name, or its filter when it has none. */
export const routeTitle = (
  route: { name: string | null; matchExpression: MatchGroup | null; fallback?: boolean },
  properties: { key: string; path: string }[] = [],
  every = "Every message",
): string =>
  route.name?.trim() || (route.fallback ? OTHERWISE : conditionText(route.matchExpression, properties, every));

/**
 * The route that is already the fallback for any of the same callers - only one may be. Routes with
 * no callers list (every caller, or a kind without callers) share their scope with every route. On
 * an API gateway, "every caller" is every caller of the route's information type, so routes of two
 * types never share one.
 */
export const otherFallback = <
  R extends { id: number; fallback: boolean; callers?: number[]; informationTypeId?: number | null; name: string | null; matchExpression: MatchGroup | null },
>(
  routes: R[],
  routeId: number | "new",
  callers: number[],
  informationTypeId: number | null = null,
): R | undefined => {
  const mine = new Set(callers);
  return routes.find(
    (r) =>
      r.id !== routeId &&
      r.fallback &&
      (informationTypeId == null || r.informationTypeId == null || r.informationTypeId === informationTypeId) &&
      ((r.callers ?? []).length === 0 || mine.size === 0 || r.callers!.some((c) => mine.has(c))),
  );
};

/**
 * Who picks up a response published on the bus.
 *
 * Publishing goes through `BusService`, which maps a message type name to the one
 * information type carrying it (the column is unique) and submits a filter
 * exchange for that type. `FilterService` then evaluates **every** bus-gateway
 * route bound to that type - not just this gateway's - so the answer spans
 * gateways, and saying otherwise would under-report the fan-out.
 */
export interface BusListener {
  gatewayId: number;
  gatewayName: string;
  routeId: number;
  subscriptionId: number;
  subscriptionName: string;
  condition: string;
}

export interface BusDestination {
  informationType?: InformationTypeRow;
  listeners: BusListener[];
}

export function busDestination(
  messageTypeName: string,
  informationTypes: InformationTypeRow[],
  gateways: BusGatewayRow[],
): BusDestination {
  const informationType = informationTypes.find(
    (t) => (t.busMessageTypeName ?? "").toLowerCase() === messageTypeName.toLowerCase(),
  );
  if (!informationType) return { listeners: [] };
  const listeners = gateways
    .filter((g) => g.informationTypeId === informationType.id)
    .flatMap((g) =>
      g.routes.map((r) => ({
        gatewayId: g.id,
        gatewayName: g.name,
        routeId: r.id,
        subscriptionId: r.subscriptionId,
        subscriptionName: r.subscriptionName,
        condition: routeTitle(r),
      })),
    );
  return { informationType, listeners };
}

/** Health of the subscription behind a route, for the list and the rolled-up chain cards. */
export type RouteHealth = "ok" | "failing" | "disabled" | "paused" | "unknown";

/** `failing` is what the last 7 days say: the row counts failures only where Auto-pause is set. */
export function routeHealth(row: SubscriptionRow | undefined, failing = false): RouteHealth {
  if (!row) return "unknown";
  if (!row.enabled) return "disabled";
  if (row.paused) return "paused";
  if (failing || row.consecutiveFailures > 0) return "failing";
  return "ok";
}

export const HEALTH_LABEL: Record<RouteHealth, string> = {
  ok: "Healthy",
  failing: "Failing",
  disabled: "Disabled",
  paused: "Paused",
  unknown: "-",
};

export const HEALTH_DOT: Record<RouteHealth, string> = {
  ok: "bg-ok-600",
  failing: "bg-danger-600",
  disabled: "bg-ink-300",
  paused: "bg-warn-400",
  unknown: "bg-ink-200",
};

/** What each dot means, for hovering - `HEALTH_LABEL` alone is a single word with no context. */
export const HEALTH_TITLE: Record<RouteHealth, string> = {
  ok: "Healthy - enabled, unpaused, and at least 90% of its last 7 days succeeded.",
  failing: "Enabled and unpaused, but its latest runs failed, or fewer than 90% succeeded in the last 7 days.",
  disabled: "Turned off - this route's subscription won't run, even if the filter matches.",
  paused: "Held without being disabled - matches still route here, but nothing runs until unpaused.",
  unknown: "No subscription data available for this route yet.",
};

/** The canvas's search and filters. Routes they leave out are faded, not hidden. */
export type RouteStateFilter = "all" | "failing" | "held";

export interface RouteFilters {
  query: string;
  /** A partner id, "none" for routes with no partner, or "" for any. */
  partner: string;
  state: RouteStateFilter;
}

export const NO_FILTERS: RouteFilters = { query: "", partner: "", state: "all" };
