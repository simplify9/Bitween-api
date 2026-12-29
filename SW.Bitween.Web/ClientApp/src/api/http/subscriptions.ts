import type { ApiClient } from "../client";
import {
  ApiRequestError,
  type AggregationTarget,
  type ExpectTraffic,
  type SourcePaths,
  type Subscription,
  type SubscriptionDetail,
  type SubscriptionInfo,
  type SubscriptionLastRun,
  type SubscriptionRow,
  type SubscriptionRun,
  type SubscriptionType,
  type InformationTypeRow,
  type MirrorListFilter,
  type ThenStep,
  type Paged,
  type PartnerRow,
  type ReceiveAttemptRow,
  type ReceiveOutcome,
  type Schedule,
  type ScheduleHealth,
  type SubscriptionNotification,
  type SubscriptionRevision,
  type SubscriptionRevisionDetail,
} from "../types";
import { schedulesSummary } from "../../lib/schedules";
import { documentMethods } from "./documents";
import { deriveStatus, exchangeMethods } from "./exchanges";
import { gatewayMethods } from "./gateways";
import { partnerMethods } from "./partners";
import { referencesFrom, type RawReferences } from "./references";
import { get, post, request } from "./request";
import { buildListQuery, SEARCHY_RULE, SEARCHY_SORT } from "./searchQuery";
import { toMatchGroup, toRawMatchExpression, type RawMatchSpec } from "./matchExpression";
import {
  thenBody,
  toKvArray,
  toThenSteps,
  toRawSchedules,
  type RawKeyAndValue,
  type RawSchedule,
  type RawThenStep,
} from "./subscriptionBody";

// --- backend shapes (camelCase over the wire) ---
interface SearchyResponse<T> {
  result: T[];
  totalCount: number;
}

interface RawReceiveAttemptExchange {
  id: string;
  status: boolean | null;
  responseBad: boolean | null;
  promotedProperties: Record<string, string> | null;
  subscriptionName?: string | null;
}
interface RawReceiveAttempt {
  id: number;
  startedOn: string;
  finishedOn: string;
  // Enums may arrive as the numeric value or the name, depending on the endpoint.
  outcome: number | string;
  errorMessage: string | null;
  exchanges: RawReceiveAttemptExchange[];
  unrouted?: string[] | null;
}
const RECEIVE_OUTCOME_BY_NUM: Record<number, ReceiveOutcome> = {
  0: "Failed",
  1: "NoNewData",
  2: "Received",
};
const toReceiveOutcome = (o: number | string): ReceiveOutcome =>
  typeof o === "number" ? (RECEIVE_OUTCOME_BY_NUM[o] ?? "Failed") : (o as ReceiveOutcome);

interface RawSubscription {
  id?: number;
  name: string;
  documentId: number;
  partnerId: number | null;
  aggregationForId: number | null;
  type: string;
  handlerId: string | null;
  mapperId: string | null;
  receiverId: string | null;
  /** The connection this subscription's adapters run through. Null for adapters that need none. */
  dataSourceId: number | null;
  validatorId: string | null;
  inactive: boolean;
  temporary: boolean;
  categoryId: number | null;
  handlerProperties: RawKeyAndValue[] | null;
  mapperProperties: RawKeyAndValue[] | null;
  receiverProperties: RawKeyAndValue[] | null;
  validatorProperties: RawKeyAndValue[] | null;
  /** List rows only: what the withheld adapter properties reference. */
  references?: RawReferences | null;
  /** List rows only: the partners its scheduled job runs it as. */
  jobPartnerIds?: number[] | null;
  /** List rows only: the partners it reads a value of. */
  readPartnerIds?: number[] | null;
  documentFilter: RawKeyAndValue[] | null;
  matchExpression: RawMatchSpec | null;
  workGroupId: number | null;
  retryPolicyId: number | null;
  customRetryPolicy: unknown | null;
  schedules: RawSchedule[] | null;
  responseSubscriptionId: number | null;
  then?: RawThenStep[] | null;
  responseMessageTypeName: string | null;
  runOnBadResponses?: boolean;
  notifications?: SubscriptionNotification[] | null;
  receiveOn: string | null;
  aggregateOn: string | null;
  pausedOn: string | null;
  pausedAutomatically?: boolean;
  autoPauseAfterFailures?: number | null;
  expectTraffic?: ExpectTraffic | null;
  quietSince?: string | null;
  receiverVersion?: string | null;
  validatorVersion?: string | null;
  mapperVersion?: string | null;
  handlerVersion?: string | null;
  isRunning: boolean | null;
  consecutiveFailures: number;
  /** A scheduled job's subscription only: its deliveries' failures, where consecutiveFailures is the job's runs. */
  deliveryFailures?: number;
  lastException: string | null;
  aggregationTarget?: AggregationTarget;
}

const SUB_TYPE_BY_NUM: Record<number, SubscriptionType> = {
  1: "Internal",
  2: "ApiCall",
  4: "Receiving",
  8: "Aggregation",
  16: "GatewayApiCall",
  32: "BusGateway",
  64: "Response",
};
const SUBSCRIPTION_TYPES: SubscriptionType[] = [
  "Receiving",
  "GatewayApiCall",
  "BusGateway",
  "Internal",
  "ApiCall",
  "Aggregation",
  "Response",
];
/** Enums serialize as their C# member name string, but guard the numeric case too. */
const toSubscriptionType = (t: number | string): SubscriptionType =>
  typeof t === "number"
    ? (SUB_TYPE_BY_NUM[t] ?? "Internal")
    : (SUBSCRIPTION_TYPES.find((k) => k.toLowerCase() === t.toLowerCase()) ?? "Internal");

// Empty-valued properties are dropped: an adapter property with no value means
// "not set", and keeping it would make a freshly-cleared field compare unequal to
// stored data that never had the key - leaving the Save bar up after an undo.
const toRecord = (kvs: RawKeyAndValue[] | null): Record<string, string> =>
  Object.fromEntries((kvs ?? []).filter((kv) => kv.value !== "").map((kv) => [kv.key, kv.value]));

const toSchedules = (raw: RawSchedule[] | null): Schedule[] =>
  (raw ?? []).map((s) => ({
    recurrence: s.recurrence,
    days: s.days,
    hours: s.hours,
    minutes: s.minutes,
    backwards: s.backwards,
  }));

/**
 * When the schedule fires next. The two scheduled types keep it in different columns -
 * `ReceiveOn` for Receiving, `AggregateOn` for Aggregation - and only ever one of them is
 * set, so taking whichever exists lets every screen read one field.
 */
const nextRunOf = (raw: RawSubscription): string | null => raw.receiveOn ?? raw.aggregateOn ?? null;

function toSubscription(raw: RawSubscription, idOverride?: number): Subscription {
  return {
    id: raw.id ?? idOverride!,
    name: raw.name,
    type: toSubscriptionType(raw.type),
    informationTypeId: raw.documentId,
    partnerId: raw.partnerId,
    enabled: !raw.inactive,
    pausedOn: raw.pausedOn ?? null,
    pausedAutomatically: raw.pausedAutomatically ?? false,
    receiverVersion: raw.receiverVersion ?? null,
    validatorVersion: raw.validatorVersion ?? null,
    mapperVersion: raw.mapperVersion ?? null,
    handlerVersion: raw.handlerVersion ?? null,
    autoPauseAfterFailures: raw.autoPauseAfterFailures ?? null,
    expectTraffic: raw.expectTraffic ?? null,
    quietSince: raw.quietSince ?? null,
    workGroupId: raw.workGroupId ?? null,
    categoryId: raw.categoryId ?? null,
    retryPolicyId: raw.retryPolicyId ?? null,
    customRetryGroups: customRetryGroups(raw.customRetryPolicy),
    receiverId: raw.receiverId ?? null,
    receiverProperties: toRecord(raw.receiverProperties),
    validatorId: raw.validatorId ?? null,
    validatorProperties: toRecord(raw.validatorProperties),
    mapperId: raw.mapperId ?? null,
    mapperProperties: toRecord(raw.mapperProperties),
    handlerId: raw.handlerId ?? null,
    handlerProperties: toRecord(raw.handlerProperties),
    dataSourceId: raw.dataSourceId ?? null,
    matchExpression: toMatchGroup(raw.matchExpression),
    schedules: toSchedules(raw.schedules),
    then: toThenSteps(raw.then),
    responseMessageTypeName: raw.responseMessageTypeName ?? null,
    runOnBadResponses: raw.runOnBadResponses ?? false,
    notifications: raw.notifications ?? [],
    aggregationForId: raw.aggregationForId ?? null,
    aggregationTarget: raw.aggregationTarget ?? "Input",
    isRunning: raw.isRunning ?? false,
    nextReceiveOn: nextRunOf(raw),
    consecutiveFailures: raw.consecutiveFailures ?? 0,
    lastException: raw.lastException ?? null,
    // Subscription has no CreatedOn column on the backend.
    createdOn: "",
  };
}

async function fetchRaw(id: number): Promise<RawSubscription> {
  const raw = await get<RawSubscription | null>(`/subscriptions/${id}`);
  if (!raw) throw new ApiRequestError("NOT_FOUND", "This subscription no longer exists.");
  return raw;
}

async function fetchAllRaw(): Promise<RawSubscription[]> {
  const res = await get<SearchyResponse<RawSubscription>>("/subscriptions");
  return res.result ?? [];
}

type UpdatableFields = Partial<
  Pick<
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
  >
>;

/**
 * POST /subscriptions/{id} replaces the whole record, and Update.cs's model
 * (SubscriptionUpdate) carries several fields this UI never shows (categoryId,
 * temporary, …) - omitting them would silently reset them to their type
 * default. So every write reads the current full record first
 * and splices `changes` on top of it, mirroring writePartner()'s pattern.
 *
 * Secret adapter property values arrive masked as the literal string
 * "__private__" (Get.cs's PrivateSentinel); passed straight through unedited,
 * Update.cs's own merge logic restores the real stored value - this file
 * never needs to know about the sentinel itself.
 */
/** How many rule groups an inline retry policy has; null when there is none. */
function customRetryGroups(policy: unknown): number | null {
  if (!policy || typeof policy !== "object") return null;
  const groups = (policy as { groups?: unknown[]; Groups?: unknown[] }).groups ?? (policy as { Groups?: unknown[] }).Groups;
  return Array.isArray(groups) ? groups.length : 0;
}

async function applyChanges(id: number, current: RawSubscription, changes: UpdatableFields): Promise<void> {
  await post(`/subscriptions/${id}`, {
    name: changes.name ?? current.name,
    documentId: current.documentId,
    partnerId: current.partnerId,
    aggregationForId: current.aggregationForId,
    categoryId: changes.categoryId !== undefined ? changes.categoryId : current.categoryId,
    inactive: changes.enabled !== undefined ? !changes.enabled : current.inactive,
    workGroupId: changes.workGroupId !== undefined ? changes.workGroupId : current.workGroupId,
    retryPolicyId: changes.retryPolicyId !== undefined ? changes.retryPolicyId : current.retryPolicyId,
    // This UI assigns named policies only. A policy written on the subscription itself, through
    // the API, is kept unless a different named one is chosen: sending null for it, as every
    // save used to, erased it on a rename.
    customRetryPolicy:
      changes.retryPolicyId !== undefined && changes.retryPolicyId !== current.retryPolicyId
        ? null
        : (current.customRetryPolicy ?? null),
    receiverId: changes.receiverId !== undefined ? changes.receiverId : current.receiverId,
    receiverProperties: toKvArray(changes.receiverProperties ?? toRecord(current.receiverProperties)),
    validatorId: changes.validatorId !== undefined ? changes.validatorId : current.validatorId,
    validatorProperties: toKvArray(changes.validatorProperties ?? toRecord(current.validatorProperties)),
    mapperId: changes.mapperId !== undefined ? changes.mapperId : current.mapperId,
    mapperProperties: toKvArray(changes.mapperProperties ?? toRecord(current.mapperProperties)),
    handlerId: changes.handlerId !== undefined ? changes.handlerId : current.handlerId,
    handlerProperties: toKvArray(changes.handlerProperties ?? toRecord(current.handlerProperties)),
    dataSourceId: changes.dataSourceId !== undefined ? changes.dataSourceId : current.dataSourceId,
    documentFilter: current.documentFilter ?? [],
    matchExpression:
      changes.matchExpression !== undefined ? toRawMatchExpression(changes.matchExpression) : current.matchExpression,
    schedules: changes.schedules !== undefined ? toRawSchedules(changes.schedules) : (current.schedules ?? []),
    // The steps as read come back unchanged unless they were changed, and the link read with them
    // stays what it was - the server takes the steps whenever they differ from what it has.
    then: changes.then !== undefined ? thenBody(changes.then) : (current.then ?? []),
    responseSubscriptionId: current.responseSubscriptionId,
    responseMessageTypeName:
      changes.responseMessageTypeName !== undefined ? changes.responseMessageTypeName : current.responseMessageTypeName,
    runOnBadResponses: changes.runOnBadResponses ?? current.runOnBadResponses ?? false,
    // Pins carried over like the rest: left out, the update would unpin every adapter.
    receiverVersion: changes.receiverVersion !== undefined ? changes.receiverVersion : (current.receiverVersion ?? null),
    validatorVersion: changes.validatorVersion !== undefined ? changes.validatorVersion : (current.validatorVersion ?? null),
    mapperVersion: changes.mapperVersion !== undefined ? changes.mapperVersion : (current.mapperVersion ?? null),
    handlerVersion: changes.handlerVersion !== undefined ? changes.handlerVersion : (current.handlerVersion ?? null),
    // Carried over like the rest: left out, the update would switch auto-pause off.
    autoPauseAfterFailures:
      changes.autoPauseAfterFailures !== undefined
        ? changes.autoPauseAfterFailures
        : (current.autoPauseAfterFailures ?? null),
    // The same: left out, the update would drop the expectation. quietSince is the server's alone.
    expectTraffic: changes.expectTraffic !== undefined ? changes.expectTraffic : (current.expectTraffic ?? null),
    notifications: changes.notifications ?? current.notifications ?? [],
    temporary: current.temporary,
    aggregationTarget:
      changes.aggregationTarget !== undefined ? changes.aggregationTarget : current.aggregationTarget,
    pausedOn: current.pausedOn,
    receiveOn: current.receiveOn,
    aggregateOn: current.aggregateOn,
    consecutiveFailures: current.consecutiveFailures,
    lastException: current.lastException,
  });
}

function toSubscriptionRow(
  raw: RawSubscription,
  infoTypeById: Map<number, InformationTypeRow>,
  partnerById: Map<number, PartnerRow>,
): SubscriptionRow {
  const type = toSubscriptionType(raw.type);
  const infoType = infoTypeById.get(raw.documentId);
  const partner = raw.partnerId !== null ? partnerById.get(raw.partnerId) : undefined;
  const schedules = toSchedules(raw.schedules);
  return {
    id: raw.id!,
    name: raw.name,
    type,
    informationTypeId: raw.documentId,
    informationTypeCode: infoType?.code ?? infoType?.name ?? "",
    // Gateway-derived partners (GatewayApiCall/BusGateway) land in Batch 3.
    partners: partner ? [{ id: partner.id, name: partner.name }] : [],
    enabled: !raw.inactive,
    paused: raw.pausedOn !== null,
    isRunning: raw.isRunning ?? false,
    consecutiveFailures: raw.consecutiveFailures ?? 0,
    deliveryFailures: raw.deliveryFailures ?? raw.consecutiveFailures ?? 0,
    lastException: raw.lastException ?? null,
    // Search.cs attaches these from a second query (the joined projection can't
    // translate Schedule.On). Still left unset rather than "No schedule" for the
    // types that never have one, so the column stays blank instead of lying.
    scheduleSummary:
      schedules.length > 0 && (type === "Receiving" || type === "Aggregation")
        ? schedulesSummary(schedules)
        : undefined,
    nextReceiveOn: nextRunOf(raw),
    aggregationForId: raw.aggregationForId ?? null,
    aggregationTarget: raw.aggregationTarget ?? "Input",
    createdOn: "",
  };
}

export const subscriptionMethods = {
  async listSubscriptions(): Promise<SubscriptionInfo[]> {
    const rows = await fetchAllRaw();
    return rows.map((raw) => ({
      id: raw.id!,
      name: raw.name,
      type: toSubscriptionType(raw.type),
      partnerIds: raw.partnerId !== null ? [raw.partnerId] : [],
      jobPartnerIds: raw.jobPartnerIds ?? [],
      readPartnerIds: raw.readPartnerIds ?? [],
      informationTypeId: raw.documentId,
      workGroupId: raw.workGroupId ?? null,
      categoryId: raw.categoryId ?? null,
      retryPolicyId: raw.retryPolicyId ?? null,
      handlerId: raw.handlerId ?? null,
      adapterUses: (
        [
          ["receiver", raw.receiverId, raw.receiverVersion],
          ["validator", raw.validatorId, raw.validatorVersion],
          ["mapper", raw.mapperId, raw.mapperVersion],
          ["handler", raw.handlerId, raw.handlerVersion],
        ] as const
      )
        .filter(([, adapterId]) => !!adapterId)
        .map(([kind, adapterId, version]) => ({ kind, adapterId: adapterId!, version: version ?? null })),
      responseMessageTypeName: raw.responseMessageTypeName ?? null,
      then: toThenSteps(raw.then).map(({ subscriptionId, passOn }) => ({ subscriptionId, passOn })),
      // The list withholds adapter property values, so it says what they reference instead.
      ...referencesFrom(raw.references),
    }));
  },

  async listSubscriptionRows(): Promise<SubscriptionRow[]> {
    // Names only dress the rows up: without the permission to read them, the rows still come.
    const [rows, infoTypes, partners] = await Promise.all([
      fetchAllRaw(),
      documentMethods.listInformationTypes().catch(() => []),
      partnerMethods.listPartners().catch(() => []),
    ]);
    const infoTypeById = new Map(infoTypes.map((t) => [t.id, t]));
    const partnerById = new Map(partners.map((p) => [p.id, p]));
    return rows.map((raw) => toSubscriptionRow(raw, infoTypeById, partnerById));
  },

  async searchSubscriptionRows(query: {
    search: string;
    type: SubscriptionType | null;
    informationTypeId?: number | null;
    partnerId?: number | null;
    categoryId?: number | null;
    inactive?: boolean | null;
    /** On a mirror: only those prod has too, or only those whose test says this. */
    mirror?: MirrorListFilter | null;
    offset: number;
    limit: number;
  }): Promise<Paged<SubscriptionRow>> {
    const qs = buildListQuery({
      filters: [
        ["Name", SEARCHY_RULE.contains, query.search.trim()],
        ["Type", SEARCHY_RULE.equalsTo, query.type ?? ""],
        ["DocumentId", SEARCHY_RULE.equalsTo, query.informationTypeId ?? ""],
        ["PartnerId", SEARCHY_RULE.equalsTo, query.partnerId ?? ""],
        ["CategoryId", SEARCHY_RULE.equalsTo, query.categoryId ?? ""],
        ["Inactive", SEARCHY_RULE.equalsTo, query.inactive == null ? "" : String(query.inactive)],
        ["Mirror", SEARCHY_RULE.equalsTo, query.mirror ?? ""],
      ],
      sort: ["Name", SEARCHY_SORT.asc],
      offset: query.offset,
      limit: query.limit,
    });
    const [res, infoTypes, partners] = await Promise.all([
      get<SearchyResponse<RawSubscription>>(`/subscriptions?${qs}`),
      documentMethods.listInformationTypes(),
      partnerMethods.listPartners(),
    ]);
    const infoTypeById = new Map(infoTypes.map((t) => [t.id, t]));
    const partnerById = new Map(partners.map((p) => [p.id, p]));
    return {
      total: res.totalCount,
      result: (res.result ?? []).map((raw) => toSubscriptionRow(raw, infoTypeById, partnerById)),
    };
  },

  async getSubscription(id: number): Promise<SubscriptionDetail> {
    const [raw, apiGateways, busGateways, recentExchanges] = await Promise.all([
      fetchRaw(id),
      gatewayMethods.listApiGateways(),
      gatewayMethods.listBusGateways(),
      exchangeMethods.searchExchanges({ subscriptionIds: [id], offset: 0, limit: 8 }),
    ]);
    const infoType = await documentMethods.getInformationType(raw.documentId).catch(() => null);
    return {
      ...toSubscription(raw, id),
      informationTypeCode: infoType?.code ?? infoType?.name ?? "",
      informationTypeName: infoType?.name ?? "",
      apiGatewayAttachments: apiGateways.flatMap((g) =>
        g.attachments
          .filter((a) => a.subscriptionId === id)
          .map((a) => ({
            gatewayId: g.id,
            gatewayName: g.name,
            urlName: g.urlName,
            partnerId: a.partnerId,
            partnerName: a.partnerName,
          })),
      ),
      busGatewayRoutes: busGateways.flatMap((g) =>
        g.routes
          .filter((r) => r.subscriptionId === id)
          .map((r) => ({ gatewayId: g.id, gatewayName: g.name, partnerId: r.partnerId, partnerName: r.partnerName })),
      ),
      recentExchanges: recentExchanges.result.map((x) => ({
        id: x.id,
        partnerName: x.partnerName ?? undefined,
        informationTypeCode: x.informationTypeCode,
        status: x.status,
        on: x.startedOn,
        promotedProperties: x.promotedProperties,
      })),
      // Populated once notifiers are wired.
      watchingNotifiers: [],
    };
  },

  async createSubscription(input: {
    type: SubscriptionType;
    name: string;
    /**
     * Ignored for Aggregation - the backend constructor forces the built-in
     * "Aggregation Document" whatever the caller sends, so there is nothing to pick.
     */
    informationTypeId: number;
    /** Required by the types that carry their own partner - Internal, ApiCall and Aggregation. */
    partnerId?: number | null;
    /** Aggregation only: whose exchanges get rolled up. Required, and fixed once created. */
    aggregationForId?: number | null;
    /** Aggregation only: which file of each collected exchange the roll-up links to. */
    aggregationTarget?: AggregationTarget;
    receiverId?: string | null;
    receiverProperties?: Record<string, string>;
    validatorId?: string | null;
    validatorProperties?: Record<string, string>;
    mapperId?: string | null;
    mapperProperties?: Record<string, string>;
    handlerId?: string | null;
    handlerProperties?: Record<string, string>;
    schedules?: Schedule[];
    /** Which lane it runs in. The API has always taken it; no create page used to ask. */
    workGroupId?: number | null;
    /** The connection its adapters go through, when one of them needs a data source. */
    dataSourceId?: number | null;
    retryPolicyId?: number | null;
    then?: ThenStep[];
    responseMessageTypeName?: string | null;
    runOnBadResponses?: boolean;
    notifications?: SubscriptionNotification[];
    enabled?: boolean;
  }): Promise<Subscription> {
    // One call, one transaction. This used to be a POST followed by a PATCH,
    // because create accepted only the name/type/document - and since the POST
    // committed on its own, a rejected PATCH left an empty subscription behind.
    const id = await post<number>("/subscriptions", {
      name: input.name,
      documentId: input.informationTypeId,
      type: input.type,
      partnerId: input.partnerId ?? null,
      aggregationForId: input.aggregationForId ?? null,
      aggregationTarget: input.aggregationTarget ?? "Input",
      receiverId: input.receiverId ?? null,
      receiverProperties: toKvArray(input.receiverProperties ?? {}),
      validatorId: input.validatorId ?? null,
      validatorProperties: toKvArray(input.validatorProperties ?? {}),
      mapperId: input.mapperId ?? null,
      mapperProperties: toKvArray(input.mapperProperties ?? {}),
      handlerId: input.handlerId ?? null,
      handlerProperties: toKvArray(input.handlerProperties ?? {}),
      documentFilter: [],
      // Undefined rather than [] when there is no schedule: an empty array on a
      // Receiving subscription is rejected, and a job created without one is a
      // legitimate (if idle) thing to have.
      schedules: input.schedules?.length ? toRawSchedules(input.schedules) : undefined,
      workGroupId: input.workGroupId ?? null,
      dataSourceId: input.dataSourceId ?? null,
      retryPolicyId: input.retryPolicyId ?? null,
      customRetryPolicy: null,
      then: thenBody(input.then ?? []),
      responseMessageTypeName: input.responseMessageTypeName ?? null,
      runOnBadResponses: input.runOnBadResponses ?? false,
      notifications: input.notifications ?? [],
      inactive: !(input.enabled ?? false),
    });
    return toSubscription(await fetchRaw(id), id);
  },

  async updateSubscription(id: number, changes: UpdatableFields): Promise<Subscription> {
    const current = await fetchRaw(id);
    await applyChanges(id, current, changes);
    return toSubscription(await fetchRaw(id), id);
  },

  async deleteSubscription(id: number): Promise<void> {
    await request(`/subscriptions/${id}`, { method: "DELETE" });
  },

  async pauseSubscription(id: number, paused: boolean): Promise<Subscription> {
    await post(`/subscriptions/${id}/pause`, { paused });
    return toSubscription(await fetchRaw(id), id);
  },

  /** Clears a running flag a dead run left behind, so the next scheduled run starts. */
  async clearRunning(id: number): Promise<{ cleared: boolean }> {
    return post<{ cleared: boolean }>(`/subscriptions/${id}/clearrunning`, {});
  },

  async receiveNow(id: number): Promise<Subscription> {
    await post(`/subscriptions/${id}/receivenow`, {});
    return toSubscription(await fetchRaw(id), id);
  },

  async aggregateNow(id: number): Promise<Subscription> {
    await post(`/subscriptions/${id}/aggregatenow`, {});
    return toSubscription(await fetchRaw(id), id);
  },

  listSubscriptionRevisions(id: number): Promise<SubscriptionRevision[]> {
    return get<SubscriptionRevision[]>(`/subscriptions/history?subscriptionId=${id}`);
  },

  getSubscriptionRevision(id: number, number: number): Promise<SubscriptionRevisionDetail> {
    return get<SubscriptionRevisionDetail>(`/subscriptions/revision?subscriptionId=${id}&number=${number}`);
  },

  /** The subscription as it reads now, raw, for comparing a revision with. */
  async getSubscriptionConfiguration(id: number): Promise<Record<string, unknown>> {
    return (await fetchRaw(id)) as unknown as Record<string, unknown>;
  },

  /**
   * Saves a revision's configuration as the subscription: an ordinary save, so it is checked as
   * any save is and becomes a revision of its own. What a save can't change, and whether the
   * subscription is active, are kept as they are now.
   */
  async restoreSubscriptionRevision(id: number, number: number): Promise<void> {
    const [current, revision] = await Promise.all([
      fetchRaw(id),
      get<SubscriptionRevisionDetail>(`/subscriptions/revision?subscriptionId=${id}&number=${number}`),
    ]);
    // Sent as null it is kept, so one without it says so with an empty one.
    const partnerMatch = revision.configuration.partnerMatch ?? {};
    await post(`/subscriptions/${id}`, {
      ...revision.configuration,
      partnerMatch,
      documentId: current.documentId,
      // Its route runs as a partner or finds one, not both.
      partnerId: Object.keys(partnerMatch).length > 0 ? null : current.partnerId,
      aggregationForId: current.aggregationForId,
      inactive: current.inactive,
      // A revision from before Then steps has only the link: it is the steps it had.
      then:
        revision.configuration.then ??
        (revision.configuration.responseSubscriptionId != null
          ? [{ subscriptionId: revision.configuration.responseSubscriptionId, passOn: "Reply" }]
          : []),
      newResponseSubscription: null,
    });
  },

  listSubscriptionRuns(id: number, limit = 20): Promise<SubscriptionRun[]> {
    return get<SubscriptionRun[]>(`/subscriptions/runs?subscriptionId=${id}&limit=${limit}`);
  },

  getBookmark(subscriptionId: number, scheduledJobId?: number): Promise<{ value: string | null; updatedOn: string | null }> {
    const job = scheduledJobId ? `&scheduledJobId=${scheduledJobId}` : "";
    return get<{ value: string | null; updatedOn: string | null }>(`/subscriptions/bookmark?subscriptionId=${subscriptionId}${job}`);
  },

  /** A job's bookmark is its own: name the job when one subscription runs for more than one. */
  async forgetBookmark(subscriptionId: number, scheduledJobId?: number): Promise<void> {
    await post(`/subscriptions/${subscriptionId}/forgetbookmark`, scheduledJobId ? { scheduledJobId } : {});
  },

  async searchReceiveAttempts(
    subscriptionId: number,
    query: { outcome: ReceiveOutcome | null; offset: number; limit: number; scheduledJobId?: number },
  ): Promise<Paged<ReceiveAttemptRow>> {
    const params = new URLSearchParams({
      subscriptionId: String(subscriptionId),
      offset: String(query.offset),
      limit: String(query.limit),
    });
    if (query.scheduledJobId !== undefined) params.set("scheduledJobId", String(query.scheduledJobId));
    if (query.outcome) params.set("outcome", query.outcome);
    const res = await get<SearchyResponse<RawReceiveAttempt>>(`/subscriptions/receiveattempts?${params.toString()}`);
    return {
      total: res.totalCount,
      result: (res.result ?? []).map((a) => ({
        id: a.id,
        startedOn: a.startedOn,
        finishedOn: a.finishedOn,
        outcome: toReceiveOutcome(a.outcome),
        errorMessage: a.errorMessage,
        exchanges: a.exchanges.map((x) => ({
          id: x.id,
          status: deriveStatus(x),
          promotedProperties: x.promotedProperties,
          subscriptionName: x.subscriptionName ?? null,
        })),
        unrouted: a.unrouted ?? [],
      })),
    };
  },

  getSourcePaths(subscriptionId: number): Promise<SourcePaths> {
    return get<SourcePaths>(`/subscriptions/sourcepaths?subscriptionId=${subscriptionId}`);
  },

  // Both of these used to rename the wire's `subscriptionId` onto an `integrationId` field;
  // now that the field carries the wire's own name, the rows come back already shaped.
  async listLastRuns(): Promise<SubscriptionLastRun[]> {
    return get<SubscriptionLastRun[]>("/subscriptions/lastruns");
  },

  async listScheduleHealth(): Promise<ScheduleHealth[]> {
    return get<ScheduleHealth[]>("/subscriptions/schedulehealth");
  },
} satisfies Partial<ApiClient>;
