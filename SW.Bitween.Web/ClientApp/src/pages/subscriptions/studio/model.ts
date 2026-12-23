import type { Subscription, SubscriptionDetail, SubscriptionInfo, ThenStep } from "../../../api";
import type { StageId } from "./stages";

/** The editable slice of a subscription. One draft covers the whole rail. */
export type Draft = Pick<
  Subscription,
  | "name"
  | "enabled"
  | "workGroupId"
  | "categoryId"
  | "retryPolicyId"
  | "receiverId"
  | "receiverProperties"
  | "validatorId"
  | "validatorProperties"
  | "mapperId"
  | "mapperProperties"
  | "handlerId"
  | "handlerProperties"
  | "dataSourceId"
  | "matchExpression"
  | "schedules"
  | "then"
  | "responseMessageTypeName"
  | "runOnBadResponses"
  | "notifications"
  | "aggregationTarget"
  | "autoPauseAfterFailures"
  | "expectTraffic"
  | "receiverVersion"
  | "validatorVersion"
  | "mapperVersion"
  | "handlerVersion"
>;

export const draftOf = (d: SubscriptionDetail): Draft => ({
  name: d.name,
  enabled: d.enabled,
  workGroupId: d.workGroupId,
  categoryId: d.categoryId,
  retryPolicyId: d.retryPolicyId,
  receiverId: d.receiverId,
  receiverProperties: structuredClone(d.receiverProperties),
  validatorId: d.validatorId,
  validatorProperties: structuredClone(d.validatorProperties),
  mapperId: d.mapperId,
  mapperProperties: structuredClone(d.mapperProperties),
  handlerId: d.handlerId,
  handlerProperties: structuredClone(d.handlerProperties),
  dataSourceId: d.dataSourceId,
  matchExpression: structuredClone(d.matchExpression),
  schedules: structuredClone(d.schedules),
  then: structuredClone(d.then),
  responseMessageTypeName: d.responseMessageTypeName,
  runOnBadResponses: d.runOnBadResponses,
  notifications: structuredClone(d.notifications),
  aggregationTarget: d.aggregationTarget,
  autoPauseAfterFailures: d.autoPauseAfterFailures,
  expectTraffic: structuredClone(d.expectTraffic),
  receiverVersion: d.receiverVersion,
  validatorVersion: d.validatorVersion,
  mapperVersion: d.mapperVersion,
  handlerVersion: d.handlerVersion,
});

/**
 * A subscription being defined on a gateway's canvas, before it exists.
 *
 * The route already worked this way - see `NEW_ROUTE` - and a subscription is the
 * same problem one level down: asking for it in a modal hides the diagram the
 * answers are about. It lives in the studio's state until one save writes it and
 * the thing pointing at it together.
 */
export const EMPTY_SUBSCRIPTION: Draft = {
  name: "",
  enabled: true,
  workGroupId: null,
  categoryId: null,
  retryPolicyId: null,
  receiverId: null,
  receiverProperties: {},
  validatorId: null,
  validatorProperties: {},
  mapperId: null,
  mapperProperties: {},
  handlerId: null,
  handlerProperties: {},
  dataSourceId: null,
  matchExpression: null,
  schedules: [],
  then: [],
  responseMessageTypeName: null,
  runOnBadResponses: false,
  notifications: [],
  aggregationTarget: "Input",
  autoPauseAfterFailures: null,
  expectTraffic: null,
  receiverVersion: null,
  validatorVersion: null,
  mapperVersion: null,
  handlerVersion: null,
};

/** A new Then step handing the reply to this response subscription, every time. 0: not picked yet. */
export const newThenStep = (subscriptionId = 0): ThenStep => ({
  id: null,
  name: null,
  subscriptionId,
  passOn: "Reply",
  matchExpression: null,
  partnerId: null,
  fallback: false,
});

/**
 * Stands in for "the subscription being defined right here" wherever an id is
 * expected. Negative so it can never collide with a real one, and never sent to
 * the server: the save swaps it for the inline payload the gateway endpoints take.
 */
export const NEW_SUBSCRIPTION_ID = -1;

/**
 * Stands in for a response subscription being defined on a bus gateway's canvas - a fresh one
 * below every id already `taken`, so two being defined on different branches can't collide.
 * Never sent either: the save nests it under the hop that feeds it, as its Then step's
 * `newSubscription`.
 */
export const newResponseSubscriptionId = (taken: number[]) =>
  Math.min(-10, ...taken.filter((id) => id <= -10).map((id) => id - 1));
export const isNewResponseSubscriptionId = (id: number | null | undefined) =>
  id !== null && id !== undefined && id <= -10;

/**
 * Which draft fields each stage owns - only so a card can carry an unsaved dot.
 * Name, enabled, work group and retry policy belong to no stage; they live on
 * the header and the overview, and the save bar covers them.
 */
const STAGE_FIELDS: Record<StageId, (keyof Draft)[]> = {
  trigger: ["matchExpression", "runOnBadResponses"],
  source: ["receiverId", "receiverProperties", "receiverVersion", "dataSourceId"],
  schedule: ["schedules"],
  aggregation: ["aggregationTarget"],
  validation: ["validatorId", "validatorProperties", "validatorVersion"],
  transformation: ["mapperId", "mapperProperties", "mapperVersion", "dataSourceId"],
  delivery: ["handlerId", "handlerProperties", "handlerVersion", "dataSourceId"],
  response: ["then", "responseMessageTypeName"],
};

/** Whether this stage is what's making the save bar show. */
export const stageDirty = (stage: StageId, draft: Draft, saved: Draft): boolean =>
  (STAGE_FIELDS[stage] ?? []).some((f) => JSON.stringify(draft[f]) !== JSON.stringify(saved[f]));

/**
 * The one adapter property worth putting on a pipeline node: *where* the step
 * points. "NativeS3Receiver" tells an operator nothing on its own - the bucket
 * does. Adapters name these keys differently, so this walks a priority list
 * rather than trying to know every adapter.
 *
 * Secrets are excluded by construction: nothing matching key/secret/password/
 * token can be reached, whatever an adapter calls it.
 */
const LOCATION_KEYS = [
  "Url",
  "ServiceUrl",
  "Endpoint",
  "Host",
  "Server",
  "BucketName",
  "Bucket",
  "FolderName",
  "Folder",
  "Directory",
  "Path",
  "Queue",
  "Topic",
  "MessageType",
];

const SECRETISH = /key|secret|password|token|credential/i;

export const locationHint = (properties: Record<string, string>): string | undefined => {
  for (const key of LOCATION_KEYS) {
    if (SECRETISH.test(key)) continue;
    const value = properties[key];
    if (value) return value;
  }
  return undefined;
};

export interface EntryPoint {
  key: string;
  name: string;
  href: string;
  kind: string;
  partnerId: number | null;
  partnerName: string | null;
  detail: string;
}

/**
 * Both kinds of entry point in one list - what matters is "who can feed this",
 * not which of the two mechanisms does it.
 */
export const entryPointsOf = (s: SubscriptionDetail): EntryPoint[] => [
  ...s.apiGatewayAttachments.map((a) => ({
    key: `ag-${a.gatewayId}-${a.partnerId}`,
    name: a.gatewayName,
    href: `/api-gateways/${a.gatewayId}`,
    kind: "API gateway",
    partnerId: a.partnerId as number | null,
    partnerName: a.partnerName as string | null,
    detail: `/${a.urlName}`,
  })),
  ...s.busGatewayRoutes.map((r, i) => ({
    key: `bg-${r.gatewayId}-${i}`,
    name: r.gatewayName,
    href: `/bus-gateways/${r.gatewayId}`,
    kind: "Bus route",
    partnerId: r.partnerId,
    partnerName: r.partnerName,
    detail: "-",
  })),
];

/**
 * A response subscription's entry points: the subscriptions with a Then step that runs it. Nothing else ever runs one, so these are what its Trigger node lists.
 */
export const feedersOf = (id: number, subscriptions: SubscriptionInfo[] | undefined): EntryPoint[] =>
  (subscriptions ?? [])
    .filter((x) => x.then.some((t) => t.subscriptionId === id))
    .map((x) => ({
      key: `rs-${x.id}`,
      name: x.name,
      href: `/subscriptions/${x.id}`,
      kind: "Response",
      partnerId: null,
      partnerName: null,
      detail: "-",
    }));
