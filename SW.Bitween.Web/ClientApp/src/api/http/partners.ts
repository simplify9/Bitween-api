import type { ApiClient } from "../client";
import {
  ApiRequestError,
  type MatchGroup,
  type Paged,
  type Partner,
  type PartnerDetail,
  type PartnerRouteUse,
  type PartnerRow,
  type PortalAccessLevel,
  type SyncAnswerSettings,
  type SyncErrorDetail,
} from "../types";
import { exchangeMethods } from "./exchanges";
import { gatewayMethods } from "./gateways";
import { scheduledJobMethods } from "./scheduledJobs";
import { matchSummary } from "../../lib/match";
import { enrichment, get, post, request } from "./request";
import { buildListQuery, SEARCHY_RULE } from "./searchQuery";

// The built-in SYSTEM partner (Partner.SystemId) can't be renamed or deleted.
const SYSTEM_PARTNER_ID = 1;

// --- backend shapes (camelCase over the wire) ---
interface SearchyResponse<T> {
  result: T[];
  totalCount: number;
}
interface RawPartnerRow {
  id: number;
  name: string;
  subscriptionsCount: number;
  keys: number;
  propertyKeys: string[] | null;
}
interface RawKeyAndValue {
  key: string;
  value: string;
}
interface RawPartnerDetail {
  name: string;
  apiCredentials: RawKeyAndValue[] | null;
  adapterProperties: Record<string, string> | null;
  secretProperties: string[] | null;
  loginIdentity?: string | null;
  changesNeedApproval?: boolean;
  portalAccess?: Record<string, PortalAccessLevel> | null;
  syncAnswers?: { errorDetail?: SyncErrorDetail | null; longestWaitSeconds?: number | null } | null;
  /** By key name: when a gateway last let a call through with it. */
  keysLastUsedOn?: Record<string, string> | null;
}

// GET masks keys as `<first-5>...(hidden)`; recover the visible prefix.
const MASK_SUFFIX = "...(hidden)";
const keyPrefixOf = (masked: string): string =>
  masked.endsWith(MASK_SUFFIX) ? masked.slice(0, -MASK_SUFFIX.length) : masked;

async function requireDetail(id: number): Promise<RawPartnerDetail> {
  const d = await get<RawPartnerDetail | null>(`/partners/${id}`);
  if (!d) throw new ApiRequestError("NOT_FOUND", "This partner no longer exists.");
  return d;
}

/**
 * `POST /partners/{id}` REPLACES the whole credential set, so every write must
 * carry the full list. The backend matches credentials by name and keeps the
 * stored secret, so re-sending the masked values is safe (verified against the
 * live DB); omitting one revokes it. `mutate` produces the next list.
 */
async function writePartner(
  id: number,
  d: RawPartnerDetail,
  patch: {
    name?: string;
    adapterProperties?: Record<string, string>;
    secretProperties?: string[];
    loginIdentity?: string | null;
    portalAccess?: Record<string, PortalAccessLevel>;
    syncAnswers?: SyncAnswerSettings;
  },
  mutate: (creds: RawKeyAndValue[]) => RawKeyAndValue[] = (c) => c,
): Promise<Partner> {
  const name = patch.name ?? d.name;
  // Secrets read back as SECRET_SENTINEL, and sending the sentinel means "keep what is
  // stored" - so a write that changes only the name carries the masks through untouched
  // and the stored values are never overwritten with dots.
  const adapterProperties = patch.adapterProperties ?? d.adapterProperties ?? {};
  const secretProperties = patch.secretProperties ?? d.secretProperties ?? [];
  // Update copies every field it is sent, so leaving this out - as issuing or revoking a key
  // does - would clear the identity and cut the partner off from every gateway taking tokens.
  const loginIdentity = patch.loginIdentity !== undefined ? patch.loginIdentity : (d.loginIdentity ?? null);
  const apiCredentials = mutate((d.apiCredentials ?? []).map((c) => ({ key: c.key, value: c.value })));
  // Left out when unchanged: the server keeps what it has, so issuing a key never touches it.
  await post(`/partners/${id}`, {
    name,
    adapterProperties,
    secretProperties,
    loginIdentity,
    apiCredentials,
    ...(patch.portalAccess ? { portalAccess: patch.portalAccess } : {}),
    // Left out when not changed here, like portal access: the server keeps the partner's own.
    ...(patch.syncAnswers ? { syncAnswers: patch.syncAnswers } : {}),
  });
  return {
    id,
    name,
    adapterProperties,
    secretProperties,
    loginIdentity,
    isSystem: id === SYSTEM_PARTNER_ID,
    createdOn: "",
  };
}

/** What every kind of route has, for a partner's list of the routes it goes through. */
const routeUse = (r: { id: number; name: string | null; subscriptionName: string; matchExpression: MatchGroup | null; fallback: boolean }) => ({
  routeId: r.id,
  name: r.name,
  subscriptionName: r.subscriptionName,
  matchExpression: r.matchExpression,
  fallback: r.fallback,
});

export const partnerMethods = {
  async listPartners(): Promise<PartnerRow[]> {
    const res = await get<SearchyResponse<RawPartnerRow>>("/partners");
    return (res.result ?? []).map((p) => ({
      id: p.id,
      name: p.name,
      // The list endpoint sends property names, never their values - they can be
      // secrets. Anything needing values must fetch the partner's detail.
      adapterProperties: {},
      secretProperties: [],
      propertyKeys: p.propertyKeys ?? [],
      isSystem: p.id === SYSTEM_PARTNER_ID,
      createdOn: "",
      credentialCount: p.keys,
      usedByCount: p.subscriptionsCount,
    }));
  },

  async searchPartners(query: { search: string; offset: number; limit: number }): Promise<Paged<PartnerRow>> {
    const qs = buildListQuery({
      filters: [["Name", SEARCHY_RULE.contains, query.search.trim()]],
      offset: query.offset,
      limit: query.limit,
    });
    const res = await get<SearchyResponse<RawPartnerRow>>(`/partners?${qs}`);
    return {
      total: res.totalCount,
      result: (res.result ?? []).map((p) => ({
        id: p.id,
        name: p.name,
        adapterProperties: {},
        secretProperties: [],
        propertyKeys: p.propertyKeys ?? [],
        isSystem: p.id === SYSTEM_PARTNER_ID,
        createdOn: "",
        credentialCount: p.keys,
        usedByCount: p.subscriptionsCount,
      })),
    };
  },

  /** Light single-field fetch for the mapper editor's test-partner selector - avoids getPartner's gateway/exchange lookups. */
  async getPartnerAdapterProperties(id: number): Promise<Record<string, string>> {
    const d = await requireDetail(id);
    return d.adapterProperties ?? {};
  },

  async getPartner(id: number): Promise<PartnerDetail> {
    // Only the partner itself is required. The rest come from areas a role that can see partners
    // may not be allowed into, and without them the page still has everything it edits.
    const [d, apiGateways, busGateways, jobs, recentExchanges] = await Promise.all([
      requireDetail(id),
      enrichment(gatewayMethods.listApiGateways(), []),
      enrichment(gatewayMethods.listBusGateways(), []),
      enrichment(scheduledJobMethods.listScheduledJobs(), []),
      enrichment(exchangeMethods.searchExchanges({ partnerIds: [id], offset: 0, limit: 8 }), { result: [], total: 0 }),
    ]);
    return {
      id,
      name: d.name,
      adapterProperties: d.adapterProperties ?? {},
      secretProperties: d.secretProperties ?? [],
      loginIdentity: d.loginIdentity ?? null,
      changesNeedApproval: d.changesNeedApproval ?? false,
      portalAccess: d.portalAccess ?? {},
      syncAnswers: {
        errorDetail: d.syncAnswers?.errorDetail ?? null,
        longestWaitSeconds: d.syncAnswers?.longestWaitSeconds ?? null,
      },
      isSystem: id === SYSTEM_PARTNER_ID,
      createdOn: "",
      apiCredentials: (d.apiCredentials ?? []).map((c) => ({
        name: c.key,
        keyPrefix: keyPrefixOf(c.value),
        createdOn: "",
        lastUsedOn: d.keysLastUsedOn?.[c.key] ?? null,
      })),
      apiGateways: apiGateways
        // A caller now; an attachment as older gateways had it.
        .filter((g) => g.callers.some((c) => c.partnerId === id) || g.attachments.some((a) => a.partnerId === id))
        .map((g) => ({ gatewayId: g.id, gatewayName: g.name, urlName: g.urlName })),
      busGatewayRoutes: busGateways.flatMap((g) =>
        g.routes
          .filter((r) => r.partnerId === id)
          .map((r) => ({ gatewayId: g.id, gatewayName: g.name, matchExpression: matchSummary(r.matchExpression) })),
      ),
      routes: [
        ...apiGateways.flatMap((g) => {
          const caller = g.callers.find((c) => c.partnerId === id);
          return g.routes.flatMap((r): PartnerRouteUse[] => {
            // Named, or for every caller of the type this one sends.
            const forIt = !!caller && (r.callers.length ? r.callers.includes(id) : r.informationTypeId === caller.informationTypeId);
            if (!forIt && r.partnerId !== id) return [];
            const use = { entryKind: "apiGateway", entryId: g.id, entryName: g.name, answers: forIt && r.answersCaller } as const;
            return [{ ...use, ...routeUse(r), as: forIt ? "caller" : "runsAs", off: r.inactive }];
          });
        }),
        ...busGateways.flatMap((g) =>
          g.routes
            .filter((r) => r.partnerId === id)
            .map((r): PartnerRouteUse => ({ entryKind: "busGateway", entryId: g.id, entryName: g.name, ...routeUse(r), as: "runsAs", answers: false, off: false })),
        ),
        ...jobs.flatMap((j) =>
          j.routes
            .filter((r) => r.partnerId === id)
            .map((r): PartnerRouteUse => ({ entryKind: "scheduledJob", entryId: j.id, entryName: j.name, ...routeUse(r), as: "runsAs", answers: false, off: r.inactive })),
        ),
      ],
      recentExchanges: recentExchanges.result.map((x) => ({
        id: x.id,
        informationTypeCode: x.informationTypeCode,
        status: x.status,
        on: x.startedOn,
        promotedProperties: x.promotedProperties,
      })),
    };
  },

  async createPartner({
    name,
    adapterProperties = {},
    secretProperties = [],
    loginIdentity = null,
  }: {
    name: string;
    adapterProperties?: Record<string, string>;
    secretProperties?: string[];
    loginIdentity?: string | null;
  }): Promise<Partner> {
    // One call: Partners/Create applies AdapterProperties in the same transaction
    // as the insert, so a partner is never created without the values its adapters
    // are about to resolve.
    const id = await post<number>("/partners", { name, adapterProperties, secretProperties, loginIdentity });
    return { id, name, adapterProperties, secretProperties, loginIdentity, isSystem: false, createdOn: "" };
  },

  async updatePartner(
    id: number,
    changes: {
      name?: string;
      adapterProperties?: Record<string, string>;
      secretProperties?: string[];
      loginIdentity?: string | null;
      portalAccess?: Record<string, PortalAccessLevel>;
      syncAnswers?: SyncAnswerSettings;
    },
  ): Promise<Partner> {
    return writePartner(id, await requireDetail(id), changes);
  },

  async deletePartner(id: number): Promise<void> {
    await request(`/partners/${id}`, { method: "DELETE" });
  },

  async addPartnerCredential(id: number, name: string): Promise<{ key: string }> {
    const key = await get<string>("/partners/generatekey");
    const d = await requireDetail(id);
    if ((d.apiCredentials ?? []).some((c) => c.key.toLowerCase() === name.trim().toLowerCase()))
      throw new ApiRequestError("NAME_TAKEN", "This partner already has a key with that name.");
    await writePartner(id, d, {}, (creds) => [...creds, { key: name.trim(), value: key }]);
    return { key };
  },

  async revokePartnerCredential(id: number, name: string): Promise<void> {
    const d = await requireDetail(id);
    await writePartner(id, d, {}, (creds) => creds.filter((c) => c.key !== name));
  },
} satisfies Partial<ApiClient>;
