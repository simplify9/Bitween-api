import type { ApiClient } from "../client";
import type {
  InformationType,
  InformationTypeDetail,
  InformationTypeFormat,
  InformationTypeRow,
  SubscriptionType,
  Paged,
} from "../types";
import { exchangeMethods } from "./exchanges";
import { gatewayMethods } from "./gateways";
import { enrichment, get, post, request } from "./request";
import { buildListQuery, SEARCHY_RULE } from "./searchQuery";

interface SearchyResponse<T> {
  result: T[];
  totalCount: number;
}
interface RawKeyAndValue {
  key: string;
  value: string;
}
/** Seeded by the model - mirrors Document.AggregationDocumentId on the backend. */
const AGGREGATION_DOCUMENT_ID = 10001;

interface RawDocument {
  id: number;
  code: string | null;
  name: string;
  documentFormat: InformationTypeFormat;
  busEnabled: boolean;
  busMessageTypeName: string | null;
  duplicateInterval: number;
  /** Absent from servers that predate it. */
  dropDuplicates?: boolean;
  duplicatesLastWeek?: number;
  duplicatesDroppedLastWeek?: number;
  disregardsUnfilteredMessages: boolean;
  promotedProperties: RawKeyAndValue[] | null;
  validationSchema?: string | null;
  /** Counted by the backend - see DocumentRow.UsedByCount. */
  usedByCount: number;
  retiredOn: string | null;
}
interface RawSubscriptionRef {
  id: number;
  name: string;
  type: number | string;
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
/** Enums may arrive as the numeric value or the name in any case. */
const toSubscriptionType = (t: number | string): SubscriptionType => {
  if (typeof t === "number") return SUB_TYPE_BY_NUM[t] ?? "Internal";
  return SUBSCRIPTION_TYPES.find((k) => k.toLowerCase() === t.toLowerCase()) ?? "Internal";
};

async function fetchSubscriptionsByDocument(documentId: number): Promise<RawSubscriptionRef[]> {
  const res = await get<SearchyResponse<RawSubscriptionRef>>(
    `/subscriptions?filter=${encodeURIComponent(`DocumentId:1:${documentId}`)}`,
  );
  return res.result ?? [];
}

const toInformationType = (d: RawDocument): InformationType => ({
  id: d.id,
  code: d.code ?? undefined,
  name: d.name,
  format: d.documentFormat,
  busEnabled: d.busEnabled,
  busMessageTypeName: d.busMessageTypeName ?? undefined,
  duplicateIntervalMinutes: d.duplicateInterval,
  dropDuplicates: d.dropDuplicates ?? false,
  duplicatesLastWeek: d.duplicatesLastWeek,
  duplicatesDroppedLastWeek: d.duplicatesDroppedLastWeek,
  disregardsUnfilteredMessages: d.disregardsUnfilteredMessages,
  promotedProperties: (d.promotedProperties ?? []).map((p) => ({ key: p.key, path: p.value })),
  validationSchema: d.validationSchema ?? null,
  createdOn: "",
  retiredOn: d.retiredOn ?? null,
  isSystem: d.id === AGGREGATION_DOCUMENT_ID,
});

async function fetchDetail(id: number): Promise<InformationTypeDetail> {
  // Only the type itself is required. The rest come from areas a role that can see information
  // types may not be allowed into, and without them the page still has everything it edits.
  const [d, subs, busGateways, recentExchanges] = await Promise.all([
    get<RawDocument>(`/documents/${id}`),
    enrichment(fetchSubscriptionsByDocument(id), []),
    enrichment(gatewayMethods.listBusGateways(), []),
    enrichment(exchangeMethods.searchExchanges({ informationTypeIds: [id], offset: 0, limit: 8 }), {
      result: [],
      total: 0,
    }),
  ]);
  return {
    ...toInformationType(d),
    subscriptionSetups: subs.map((s) => ({ id: s.id, name: s.name, type: toSubscriptionType(s.type) })),
    busGateways: busGateways
      .filter((g) => g.informationTypeId === id)
      .map((g) => ({ gatewayId: g.id, gatewayName: g.name })),
    recentExchanges: recentExchanges.result.map((x) => ({
      id: x.id,
      partnerName: x.partnerName ?? undefined,
      informationTypeCode: x.informationTypeCode,
      status: x.status,
      on: x.startedOn,
      promotedProperties: x.promotedProperties,
    })),
  };
}

/** One wire shape for both create and update, so they cannot drift apart. */
const documentBody = (t: Omit<InformationType, "id" | "createdOn">) => ({
  code: t.code?.trim() || undefined,
  name: t.name,
  documentFormat: t.format,
  busEnabled: t.busEnabled,
  // Sent with the bus off too: the name is what a paused type resumes on.
  busMessageTypeName: t.busMessageTypeName || undefined,
  duplicateInterval: t.duplicateIntervalMinutes,
  dropDuplicates: t.dropDuplicates,
  disregardsUnfilteredMessages: t.disregardsUnfilteredMessages,
  promotedProperties: t.promotedProperties.map((p) => ({ key: p.key, value: p.path })),
  // Empty removes it; the server reads a missing one as "leave it alone".
  validationSchema: t.validationSchema ?? "",
});

/**
 * What to call each information type, by id: its code, or its name. The codes need `documents.view`;
 * without it the names still come, so a list that only labels its rows never fails for the lack of it.
 */
export async function informationTypeLabels(): Promise<Map<number, string>> {
  const types = await enrichment(documentMethods.listInformationTypes(), null);
  if (types) return new Map(types.map((t) => [t.id, t.code ?? t.name]));
  const names = await get<Record<string, string>>("/documents?lookup=true");
  return new Map(Object.entries(names).map(([id, name]) => [Number(id), name]));
}

type TypeList = SearchyResponse<RawDocument>;
let listRead: Promise<TypeList> | null = null;

/** One request for callers asking at the same moment: a list's rows and its filter load together. */
function readList(): Promise<TypeList> {
  if (!listRead) {
    const read = get<TypeList>("/documents");
    const done = () => {
      if (listRead === read) listRead = null;
    };
    void read.then(done, done);
    listRead = read;
  }
  return listRead;
}

/** A read begun before a change is not the answer to a read asked for after it. */
const changed = () => {
  listRead = null;
};

export const documentMethods = {
  async listInformationTypes(): Promise<InformationTypeRow[]> {
    const res = await readList();
    return (res.result ?? []).map((d) => ({ ...toInformationType(d), usedByCount: d.usedByCount }));
  },

  async searchInformationTypes(query: {
    search: string;
    format?: InformationTypeFormat | null;
    busEnabled?: boolean | null;
    offset: number;
    limit: number;
  }): Promise<Paged<InformationTypeRow>> {
    const qs = buildListQuery({
      filters: [
        ["Name", SEARCHY_RULE.contains, query.search.trim()],
        ["DocumentFormat", SEARCHY_RULE.equalsTo, query.format ?? ""],
        ["BusEnabled", SEARCHY_RULE.equalsTo, query.busEnabled == null ? "" : String(query.busEnabled)],
      ],
      offset: query.offset,
      limit: query.limit,
    });
    const res = await get<SearchyResponse<RawDocument>>(`/documents?${qs}`);
    return {
      total: res.totalCount,
      result: (res.result ?? []).map((d) => ({ ...toInformationType(d), usedByCount: d.usedByCount })),
    };
  },

  getInformationType: fetchDetail,

  async createInformationType(
    input: Omit<InformationType, "id" | "createdOn">,
  ): Promise<InformationType> {
    const id = await post<number>("/documents", documentBody(input));
    changed();
    return fetchDetail(id);
  },

  async updateInformationType(
    id: number,
    changes: Omit<InformationType, "id" | "createdOn">,
  ): Promise<InformationType> {
    await post(`/documents/${id}`, { id, ...documentBody(changes) });
    changed();
    return fetchDetail(id);
  },

  async deleteInformationType(id: number): Promise<void> {
    await request(`/documents/${id}`, { method: "DELETE" });
    changed();
  },

  async retireInformationType(id: number): Promise<{ retiredOn: string | null }> {
    // Toggles server-side, so what comes back is the state it landed in rather than
    // one this caller chose.
    const res = await post<{ retiredOn: string | null }>(`/documents/${id}/retire`, {});
    changed();
    return { retiredOn: res?.retiredOn ?? null };
  },
} satisfies Partial<ApiClient>;
