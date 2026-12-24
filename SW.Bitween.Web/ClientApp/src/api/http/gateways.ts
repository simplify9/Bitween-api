import type { ApiClient } from "../client";
import type {
  ApiGateway,
  ApiGatewayAttachment,
  ApiGatewayDetail,
  ApiGatewayRow,
  ApiGatewayRoute,
  BusGateway,
  BusGatewayDetail,
  BusGatewayRoute,
  BusGatewayRow,
  GatewayAuthentication,
  GatewayFailureAnswer,
  GatewayAuthMethod,
  GatewaySignatureScheme,
  ApiGatewayCallerInput,
  ApiGatewayRouteInput,
  GatewayAnswerSettings,
  InlineSubscriptionDraft,
  MatchGroup,
  MirrorListFilter,
  Paged,
  GatewayRejections,
  SyncAnswerSettings,
  SyncErrorDetail,
} from "../types";
import { callerChecksBody, toCallerChecks, toEntryChecks, type RawCallerChecks, type RawEntryChecks } from "./entryChecks";
import { toMatchGroup, toRawMatchExpression, type RawMatchSpec } from "./matchExpression";
import { inlineSubscriptionBody, toThenSteps, type RawThenStep } from "./subscriptionBody";
import { get, post, request } from "./request";
import { buildListQuery, SEARCHY_RULE } from "./searchQuery";

// --- backend shapes (camelCase over the wire) ---
interface SearchyResponse<T> {
  result: T[];
  totalCount: number;
}
interface RawApiGatewayPartner {
  partnerId: number;
  subscriptionId: number;
  partnerName: string;
  subscriptionName: string;
  partnerLoginIdentity?: string | null;
  ownMapping?: boolean;
  syncAnswers?: RawSyncAnswers | null;
}
interface RawGatewayAuthentication {
  method: GatewayAuthMethod;
  keyHeader: string | null;
  issuer: string | null;
  audience: string | null;
  partnerClaim: string | null;
  signatureHeader?: string | null;
  signatureScheme?: GatewaySignatureScheme | null;
  signatureSecretProperty?: string | null;
  signatureToleranceSeconds?: number | null;
}
interface RawApiGateway {
  id: number;
  name: string;
  urlName: string;
  partnersCount: number | null;
  inactive: boolean | null;
  // Search's list projection includes this too (backend change made alongside
  // this batch) - but keep it optional since Create's bare POST response has none.
  partners: RawApiGatewayPartner[] | null;
  // Only the detail endpoint sends these.
  authentication?: RawGatewayAuthentication | null;
  defaultKeyHeader?: string | null;
  failureAnswer?: GatewayFailureAnswer | null;
  syncAnswers?: RawSyncAnswers | null;
  defaultSyncAnswers?: RawSyncAnswers | null;
  answers?: RawGatewayAnswers | null;
  checks?: RawEntryChecks | null;
  callers?: {
    partnerId: number;
    partnerName: string;
    partnerLoginIdentity?: string | null;
    documentId: number;
    documentName: string;
    syncAnswers?: RawSyncAnswers | null;
    answers?: RawGatewayAnswers | null;
    checks?: RawCallerChecks | null;
  }[] | null;
  routes?: (Omit<RawBusGatewayRoute, "ownMapping"> & {
    callers?: number[] | null;
    answersCaller?: boolean;
    inactive?: boolean;
    documentId: number;
    ownMapping?: boolean;
  })[] | null;
}
interface RawGatewayAnswers {
  noRoute?: { status: number; body?: string | null } | null;
  unanswered?: { status: number; body?: string | null } | null;
}
const toGatewayAnswers = (raw: RawGatewayAnswers | null | undefined): GatewayAnswerSettings => ({
  noRoute: raw?.noRoute ? { status: raw.noRoute.status, body: raw.noRoute.body ?? null } : null,
  unanswered: raw?.unanswered ? { status: raw.unanswered.status, body: raw.unanswered.body ?? null } : null,
});
const answersBody = (a: GatewayAnswerSettings) => ({
  noRoute: a.noRoute && { status: a.noRoute.status, body: a.noRoute.body?.trim() || null },
  unanswered: a.unanswered && { status: a.unanswered.status, body: a.unanswered.body?.trim() || null },
});
interface RawSyncAnswers {
  errorDetail?: SyncErrorDetail | null;
  longestWaitSeconds?: number | null;
}
const toSyncAnswers = (raw: RawSyncAnswers | null | undefined): SyncAnswerSettings => ({
  errorDetail: raw?.errorDetail ?? null,
  longestWaitSeconds: raw?.longestWaitSeconds ?? null,
});
interface RawBusGatewayRoute {
  id: number;
  name?: string | null;
  subscriptionId: number;
  subscriptionName: string | null;
  partnerId: number | null;
  partnerName: string | null;
  matchExpression: RawMatchSpec | null;
  fallback?: boolean | null;
  ownMapping?: boolean;
  validatorId?: string | null;
  mapperId?: string | null;
  handlerId?: string | null;
  /** Where its subscription delivers, in a few words. */
  deliveryTarget?: string | null;
  then?: RawThenStep[] | null;
  responseMessageTypeName?: string | null;
}
interface RawBusGateway {
  id: number;
  name: string;
  documentId: number;
  documentName: string | null;
  routesCount: number | null;
  inactive: boolean | null;
  routes: RawBusGatewayRoute[] | null;
  // Null dataSourceId is the internal bus. Optional rather than nullable because a bare POST
  // response carries none of these.
  dataSourceId?: number | null;
  dataSourceName?: string | null;
  dataSourceState?: string | null;
  endpoint?: string | null;
  endpointProperties?: Record<string, string> | null;
  checks?: RawEntryChecks | null;
}

const apiRouteBody = (r: ApiGatewayRouteInput) => ({
  name: r.name,
  ...(r.newSubscription
    ? { newIntegration: { ...inlineSubscriptionBody(r.newSubscription), documentId: r.newSubscription.informationTypeId } }
    : { subscriptionId: r.subscriptionId }),
  callers: r.callers,
  answersCaller: r.answersCaller,
  takeAnswer: r.takeAnswer ?? false,
  inactive: r.inactive,
  fallback: r.fallback,
  partnerId: r.partnerId,
  matchExpression: toRawMatchExpression(r.matchExpression),
});

const toApiGatewayAttachment = (p: RawApiGatewayPartner): ApiGatewayAttachment => ({
  partnerId: p.partnerId,
  partnerName: p.partnerName,
  subscriptionId: p.subscriptionId,
  subscriptionName: p.subscriptionName,
  partnerLoginIdentity: p.partnerLoginIdentity ?? null,
  ownMapping: p.ownMapping ?? false,
  syncAnswers: toSyncAnswers(p.syncAnswers),
});

type RawApiRoute = NonNullable<RawApiGateway["routes"]>[number];
const toApiGatewayRoute = (r: RawApiRoute): ApiGatewayRoute => ({
  id: r.id,
  name: r.name ?? null,
  subscriptionId: r.subscriptionId,
  subscriptionName: r.subscriptionName ?? "",
  callers: r.callers ?? [],
  answersCaller: r.answersCaller ?? false,
  inactive: r.inactive ?? false,
  fallback: r.fallback ?? false,
  partnerId: r.partnerId,
  partnerName: r.partnerName,
  matchExpression: toMatchGroup(r.matchExpression),
  informationTypeId: r.documentId,
  ownMapping: r.ownMapping ?? false,
  validatorId: r.validatorId ?? null,
  mapperId: r.mapperId ?? null,
  handlerId: r.handlerId ?? null,
  deliveryTarget: r.deliveryTarget ?? null,
  then: toThenSteps(r.then).map((t, i) => ({ ...t, subscriptionName: r.then![i].subscriptionName ?? `Subscription ${t.subscriptionId}` })),
  responseMessageTypeName: r.responseMessageTypeName ?? null,
});

const toApiGatewayRow = (raw: RawApiGateway): ApiGatewayRow => ({
  id: raw.id,
  name: raw.name,
  urlName: raw.urlName,
  inactive: raw.inactive ?? false,
  createdOn: "",
  partnerCount: raw.partnersCount ?? raw.partners?.length ?? 0,
  attachments: (raw.partners ?? []).map(toApiGatewayAttachment),
  callers: (raw.callers ?? []).map((c) => ({ partnerId: c.partnerId, partnerName: c.partnerName, informationTypeId: c.documentId })),
  routes: (raw.routes ?? []).map(toApiGatewayRoute),
});

const toApiGatewayDetail = (raw: RawApiGateway): ApiGatewayDetail => ({
  id: raw.id,
  name: raw.name,
  urlName: raw.urlName,
  inactive: raw.inactive ?? false,
  createdOn: "",
  attachments: (raw.partners ?? []).map(toApiGatewayAttachment),
  answers: toGatewayAnswers(raw.answers),
  checks: toEntryChecks(raw.checks),
  callers: (raw.callers ?? []).map((c) => ({
    partnerId: c.partnerId,
    partnerName: c.partnerName,
    partnerLoginIdentity: c.partnerLoginIdentity ?? null,
    informationTypeId: c.documentId,
    informationTypeName: c.documentName,
    syncAnswers: toSyncAnswers(c.syncAnswers),
    answers: toGatewayAnswers(c.answers),
    checks: toCallerChecks(c.checks),
  })),
  routes: (raw.routes ?? []).map(toApiGatewayRoute),
  authentication: {
    method: raw.authentication?.method ?? "PartnerKey",
    keyHeader: raw.authentication?.keyHeader ?? "",
    issuer: raw.authentication?.issuer ?? "",
    audience: raw.authentication?.audience ?? "",
    partnerClaim: raw.authentication?.partnerClaim ?? "",
    signatureHeader: raw.authentication?.signatureHeader ?? "",
    signatureScheme: raw.authentication?.signatureScheme ?? "TimestampedHmacSha256",
    signatureSecretProperty: raw.authentication?.signatureSecretProperty ?? "",
    signatureToleranceSeconds: raw.authentication?.signatureToleranceSeconds ?? null,
  },
  defaultKeyHeader: raw.defaultKeyHeader ?? "partnerkey",
  failureAnswer: raw.failureAnswer ?? undefined,
  syncAnswers: toSyncAnswers(raw.syncAnswers),
  // Settings' values; an older server without them answers as it always did: no detail, 300 seconds.
  defaultSyncAnswers: {
    errorDetail: raw.defaultSyncAnswers?.errorDetail ?? "None",
    longestWaitSeconds: raw.defaultSyncAnswers?.longestWaitSeconds ?? 300,
  },
});

const toBusGatewayRoute = (r: RawBusGatewayRoute): BusGatewayRoute => ({
  id: r.id,
  name: r.name ?? null,
  subscriptionId: r.subscriptionId,
  subscriptionName: r.subscriptionName ?? "",
  partnerId: r.partnerId,
  partnerName: r.partnerName,
  matchExpression: toMatchGroup(r.matchExpression),
  fallback: r.fallback ?? false,
  ownMapping: r.ownMapping ?? false,
  mapperId: r.mapperId ?? null,
  handlerId: r.handlerId ?? null,
  deliveryTarget: r.deliveryTarget ?? null,
  then: toThenSteps(r.then).map((t, i) => ({ ...t, subscriptionName: r.then![i].subscriptionName ?? `Subscription ${t.subscriptionId}` })),
  responseMessageTypeName: r.responseMessageTypeName ?? null,
});

/** Where the gateway reads from, shared by the row and the detail shapes. */
const toSource = (raw: RawBusGateway) => ({
  dataSourceId: raw.dataSourceId ?? null,
  dataSourceName: raw.dataSourceName ?? null,
  dataSourceState: raw.dataSourceState ?? null,
  endpoint: raw.endpoint ?? null,
});

const toBusGatewayRow = (raw: RawBusGateway): BusGatewayRow => ({
  id: raw.id,
  name: raw.name,
  informationTypeId: raw.documentId,
  inactive: raw.inactive ?? false,
  createdOn: "",
  informationTypeCode: raw.documentName ?? "UNKNOWN",
  routeCount: raw.routesCount ?? raw.routes?.length ?? 0,
  routes: (raw.routes ?? []).map(toBusGatewayRoute),
  ...toSource(raw),
});

const toBusGatewayDetail = (raw: RawBusGateway): BusGatewayDetail => ({
  id: raw.id,
  name: raw.name,
  informationTypeId: raw.documentId,
  inactive: raw.inactive ?? false,
  createdOn: "",
  informationTypeCode: raw.documentName ?? "UNKNOWN",
  informationTypeName: raw.documentName ?? "Unknown",
  checks: toEntryChecks(raw.checks),
  routes: (raw.routes ?? []).map(toBusGatewayRoute),
  ...toSource(raw),
});

/** The attachment always points at a subscription that already exists - a new one is
 * created on its own page first, not inline here (unlike a bus gateway route, which
 * still creates one in the same transaction - see `AddBusRouteInput`). */
export type AttachPartnerInput = { partnerId: number; subscriptionId: number };

/**
 * A route points at a subscription that already exists, or defines one. Exactly one,
 * which the endpoint enforces - the union makes that unrepresentable rather than
 * merely wrong.
 */
export type AddBusRouteInput = {
  name: string | null;
  partnerId: number | null;
  matchExpression: MatchGroup | null;
  fallback: boolean;
} & ({ subscriptionId: number } | { newSubscription: InlineSubscriptionDraft });

/**
 * Every caller of every route, with the subscription the route runs. `attachments` isn't that: it
 * keeps the old shape of one subscription per caller, so a caller's second route is missing from it.
 */
export const routeCallers = (g: Pick<ApiGatewayRow, "routes" | "callers">) =>
  g.routes.flatMap((r) =>
    g.callers
      .filter((c) => (r.callers.length > 0 ? r.callers.includes(c.partnerId) : c.informationTypeId === r.informationTypeId))
      .map((c) => ({ partnerId: c.partnerId, partnerName: c.partnerName, subscriptionId: r.subscriptionId })),
  );

export const gatewayMethods = {
  // --- API gateways ---

  async listApiGateways(): Promise<ApiGatewayRow[]> {
    const res = await get<SearchyResponse<RawApiGateway>>("/apigateways");
    return (res.result ?? []).map(toApiGatewayRow);
  },

  async searchApiGateways(query: {
    search: string;
    inactive?: boolean | null;
    /** On a mirror: only those prod has too, or only those whose test says this. */
    mirror?: MirrorListFilter | null;
    offset: number;
    limit: number;
  }): Promise<Paged<ApiGatewayRow>> {
    const qs = buildListQuery({
      filters: [
        ["Name", SEARCHY_RULE.contains, query.search.trim()],
        ["Inactive", SEARCHY_RULE.equalsTo, query.inactive === null || query.inactive === undefined ? "" : String(query.inactive)],
        ["Mirror", SEARCHY_RULE.equalsTo, query.mirror ?? ""],
      ],
      offset: query.offset,
      limit: query.limit,
    });
    const res = await get<SearchyResponse<RawApiGateway>>(`/apigateways?${qs}`);
    return { total: res.totalCount, result: (res.result ?? []).map(toApiGatewayRow) };
  },

  getGatewayRejections(id: number): Promise<GatewayRejections> {
    return get<GatewayRejections>(`/apigateways/${id}/rejections`);
  },

  async getApiGateway(id: number): Promise<ApiGatewayDetail> {
    return toApiGatewayDetail(await get<RawApiGateway>(`/apigateways/${id}`));
  },

  /** Paged, searched view of one gateway's attachments, for the gateway page's own
   * table - `getApiGateway` keeps returning the full list, still needed by the
   * attach-partner picker's exclude list. */
  async searchGatewayAttachments(
    apiGatewayId: number,
    query: { search: string; offset: number; limit: number },
  ): Promise<Paged<ApiGatewayAttachment>> {
    const params = new URLSearchParams({
      apiGatewayId: String(apiGatewayId),
      offset: String(query.offset),
      limit: String(query.limit),
    });
    if (query.search.trim()) params.set("search", query.search.trim());
    const res = await get<SearchyResponse<RawApiGatewayPartner>>(`/apigateways/attachments?${params.toString()}`);
    return { total: res.totalCount, result: (res.result ?? []).map(toApiGatewayAttachment) };
  },

  async createApiGateway({ name, urlName }: { name: string; urlName: string }): Promise<ApiGateway> {
    const id = await post<number>("/apigateways", { name, urlName, inactive: false });
    return { id, name, urlName, inactive: false, createdOn: "" };
  },

  async updateApiGateway(
    id: number,
    changes: {
      name: string;
      urlName: string;
      inactive: boolean;
      authentication?: GatewayAuthentication;
      failureAnswer?: GatewayFailureAnswer;
      syncAnswers?: SyncAnswerSettings;
      answers?: GatewayAnswerSettings;
    },
  ): Promise<ApiGateway> {
    // Update replaces the record, so every field it accepts has to be sent back -
    // omitting `inactive` would quietly reactivate a paused gateway on a rename.
    // Authentication is the exception: left out, the gateway keeps what it has.
    await post(`/apigateways/${id}`, {
      name: changes.name,
      urlName: changes.urlName,
      inactive: changes.inactive,
      ...(changes.authentication && { authentication: changes.authentication }),
      // Left out, like authentication, the gateway keeps what it has.
      ...(changes.failureAnswer && { failureAnswer: changes.failureAnswer }),
      ...(changes.syncAnswers && { syncAnswers: changes.syncAnswers }),
      ...(changes.answers && { answers: answersBody(changes.answers) }),
    });
    return { id, name: changes.name, urlName: changes.urlName, inactive: changes.inactive, createdOn: "" };
  },

  async deleteApiGateway(id: number): Promise<void> {
    await request(`/apigateways/${id}`, { method: "DELETE" });
  },

  async attachGatewayPartner(id: number, input: AttachPartnerInput): Promise<void> {
    await post(`/apigateways/${id}/addpartner`, {
      partnerId: input.partnerId,
      subscriptionId: input.subscriptionId,
    });
  },

  async updateGatewayAttachment(
    id: number,
    input: { partnerId: number; subscriptionId: number; from: number; syncAnswers?: SyncAnswerSettings },
  ): Promise<void> {
    const syncAnswers = input.syncAnswers && { syncAnswers: input.syncAnswers };
    // Same subscription: updatepartner changes the rest in place.
    if (input.subscriptionId === input.from) {
      await post(`/apigateways/${id}/updatepartner`, { partnerId: input.partnerId, subscriptionId: input.subscriptionId, ...syncAnswers });
      return;
    }
    // Not a plain POST to updatepartner: ApiGatewayPartner's PK is the composite
    // (gatewayId, partnerId, subscriptionId), and the backend's UpdatePartner
    // handler tries to mutate subscriptionId in place on a tracked entity - EF
    // Core rejects changes to a key column. Remove-then-add sidesteps it, carrying
    // the attachment's own sync answers across.
    await post(`/apigateways/${id}/removepartner`, { partnerId: input.partnerId });
    await post(`/apigateways/${id}/addpartner`, { partnerId: input.partnerId, subscriptionId: input.subscriptionId, ...syncAnswers });
  },

  async removeGatewayAttachment(id: number, partnerId: number): Promise<void> {
    await post(`/apigateways/${id}/removepartner`, { partnerId });
  },

  async saveApiGatewayCaller(id: number, caller: ApiGatewayCallerInput, isNew: boolean): Promise<void> {
    await post(`/apigateways/${id}/${isNew ? "addcaller" : "updatecaller"}`, {
      partnerId: caller.partnerId,
      documentId: caller.informationTypeId,
      syncAnswers: caller.syncAnswers,
      answers: answersBody(caller.answers),
      ...(caller.checks ? { checks: callerChecksBody(caller.checks) } : {}),
    });
  },

  async removeApiGatewayCaller(id: number, partnerId: number): Promise<void> {
    await post(`/apigateways/${id}/removecaller`, { partnerId });
  },

  async addApiGatewayRoute(id: number, route: ApiGatewayRouteInput): Promise<void> {
    await post(`/apigateways/${id}/addroute`, apiRouteBody(route));
  },

  async updateApiGatewayRoute(id: number, routeId: number, route: ApiGatewayRouteInput): Promise<void> {
    await post(`/apigateways/${id}/updateroute`, { routeId, ...apiRouteBody(route) });
  },

  async removeApiGatewayRoute(id: number, routeId: number): Promise<void> {
    await post(`/apigateways/${id}/removeroute`, { routeId });
  },

  // --- bus gateways ---

  async listBusGateways(): Promise<BusGatewayRow[]> {
    const res = await get<SearchyResponse<RawBusGateway>>("/busgateways");
    return (res.result ?? []).map(toBusGatewayRow);
  },

  async searchBusGateways(query: {
    search: string;
    informationTypeId?: number | null;
    inactive?: boolean | null;
    /** On a mirror: only those prod has too, or only those whose test says this. */
    mirror?: MirrorListFilter | null;
    offset: number;
    limit: number;
  }): Promise<Paged<BusGatewayRow>> {
    const qs = buildListQuery({
      filters: [
        ["Name", SEARCHY_RULE.contains, query.search.trim()],
        ["DocumentId", SEARCHY_RULE.equalsTo, query.informationTypeId ?? ""],
        ["Inactive", SEARCHY_RULE.equalsTo, query.inactive == null ? "" : String(query.inactive)],
        ["Mirror", SEARCHY_RULE.equalsTo, query.mirror ?? ""],
      ],
      offset: query.offset,
      limit: query.limit,
    });
    const res = await get<SearchyResponse<RawBusGateway>>(`/busgateways?${qs}`);
    return { total: res.totalCount, result: (res.result ?? []).map(toBusGatewayRow) };
  },

  async getBusGateway(id: number): Promise<BusGatewayDetail> {
    return toBusGatewayDetail(await get<RawBusGateway>(`/busgateways/${id}`));
  },

  async createBusGateway({
    name,
    informationTypeId,
  }: {
    name: string;
    informationTypeId: number;
  }): Promise<BusGateway> {
    const id = await post<number>("/busgateways", {
      name,
      documentId: informationTypeId,
      inactive: false,
    });
    // A gateway is created on the internal bus and moved onto a broker afterwards, on its own
    // page - the source is a decision about an existing gateway, not a hurdle to creating one.
    return {
      id,
      name,
      informationTypeId,
      inactive: false,
      createdOn: "",
      dataSourceId: null,
      dataSourceName: null,
      dataSourceState: null,
      endpoint: null,
    };
  },

  async updateBusGateway(
    id: number,
    changes: { name: string; inactive: boolean; dataSourceId?: number | null; endpoint?: string | null },
  ): Promise<BusGateway> {
    // The bound information type is fixed at creation - Update.cs silently
    // ignores documentId - but the request DTO still requires a value, so
    // fetch the current one to round-trip it rather than sending a bogus 0.
    const current = await get<RawBusGateway>(`/busgateways/${id}`);

    // The source is round-tripped the same way: a caller renaming the gateway must not silently
    // move it back onto the internal bus by omitting the field.
    const dataSourceId =
      changes.dataSourceId !== undefined ? changes.dataSourceId : (current.dataSourceId ?? null);
    const endpoint =
      dataSourceId == null
        ? null
        : changes.endpoint !== undefined
          ? changes.endpoint
          : (current.endpoint ?? null);

    await post(`/busgateways/${id}`, {
      name: changes.name,
      documentId: current.documentId,
      inactive: changes.inactive,
      dataSourceId,
      endpoint,
      // They belong to the source they were set for, and nothing here edits them.
      endpointProperties: dataSourceId === (current.dataSourceId ?? null) ? (current.endpointProperties ?? {}) : {},
    });
    return {
      id,
      name: changes.name,
      informationTypeId: current.documentId,
      inactive: changes.inactive,
      createdOn: "",
      dataSourceId,
      dataSourceName: dataSourceId === (current.dataSourceId ?? null) ? (current.dataSourceName ?? null) : null,
      dataSourceState: null,
      endpoint,
    };
  },

  async deleteBusGateway(id: number): Promise<void> {
    await request(`/busgateways/${id}`, { method: "DELETE" });
  },

  async addBusRoute(id: number, input: AddBusRouteInput): Promise<void> {
    await post(`/busgateways/${id}/addroute`, {
      // Exactly one of the two, which is what the endpoint enforces. A subscription
      // defined here is created in the same transaction as the route.
      // `newIntegration` is the wire name: BusGatewayRouteCreate.NewIntegration still
      // carries the old wording, so the key sent here cannot follow this UI's rename.
      ...("newSubscription" in input
        ? { newIntegration: inlineSubscriptionBody(input.newSubscription) }
        : { subscriptionId: input.subscriptionId }),
      name: input.name,
      partnerId: input.partnerId,
      matchExpression: toRawMatchExpression(input.matchExpression),
      fallback: input.fallback,
    });
  },

  async updateBusRoute(
    id: number,
    routeId: number,
    input: { name: string | null; subscriptionId: number; partnerId: number | null; matchExpression: MatchGroup | null; fallback: boolean },
  ): Promise<void> {
    await post(`/busgateways/${id}/updateroute`, {
      routeId,
      // Empty clears it: the endpoint reads a missing name as "keep".
      name: input.name ?? "",
      subscriptionId: input.subscriptionId,
      partnerId: input.partnerId,
      matchExpression: toRawMatchExpression(input.matchExpression),
      fallback: input.fallback,
    });
  },

  async removeBusRoute(id: number, routeId: number): Promise<void> {
    await post(`/busgateways/${id}/removeroute`, { routeId });
  },
} satisfies Partial<ApiClient>;
