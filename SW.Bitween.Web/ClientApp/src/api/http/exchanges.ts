import type { ApiClient } from "../client";
import type {
  ArrivalKind,
  ArrivalRow,
  ArrivalStatus,
  BulkRetryPlan,
  BulkRetrySelection,
  ExchangeBreakdown,
  ExchangeCurl,
  ExchangeQuery,
  NegatableExchangeFilter,
  ExchangeRow,
  ExchangeStatus,
  ExportFilesCheck,
  Paged,
  RetryTree,
  ScheduledRetryQuery,
  ScheduledRetryRow,
} from "../types";
import { partnerMethods } from "./partners";
import { ApiRequestError } from "../types";
import { get, post, request } from "./request";
import { searchyQueryString } from "./searchQuery";

// --- backend shapes (camelCase over the wire) ---
interface SearchyResponse<T> {
  result: T[];
  totalCount: number;
}
interface RawXchangeRow {
  id: string;
  subscriptionId: number | null;
  subscriptionName: string | null;
  documentId: number;
  documentName: string;
  mapperId: string | null;
  status: boolean | null;
  exception: string | null;
  finishedOn: string | null;
  startedOn: string;
  inputFileName: string | null;
  outputFileName: string | null;
  responseFileName: string | null;
  inputFileSize: number;
  outputFileSize: number;
  responseFileSize: number;
  inputKey: string | null;
  outputKey: string | null;
  responseKey: string | null;
  promotedProperties: Record<string, string | null> | null;
  sourceXchangeId?: string | null;
  sourceValues?: Record<string, string | null> | null;
  retryFor: string | null;
  /** Absent from servers that predate arrivals. */
  arrivalId?: string | null;
  aggregationXchangeId: string | null;
  responseBad: boolean | null;
  correlationId: string | null;
  partnerId: number | null;
  scheduledRetryOn: string | null;
  hasRetry: boolean;
  /** Absent from servers that predate it. */
  warning?: string | null;
  /** Signed links to the files; what a partner's people read them by, having no storage keys. */
  inputUrl?: string | null;
  outputUrl?: string | null;
  responseUrl?: string | null;
}

interface RawArrivalRow {
  id: string;
  kind: ArrivalKind;
  entryId: number | null;
  entryName: string | null;
  documentId: number;
  documentName: string | null;
  partnerId: number | null;
  partnerName: string | null;
  receivedOn: string;
  inputName: string | null;
  inputSize: number;
  correlationId: string | null;
  status: ArrivalStatus;
  deliveries: number;
  failed: number;
  badResponse: number;
  processing: number;
  onHold: number;
  xchangeId?: string | null;
}

const toArrivalRow = ({ documentId, documentName, xchangeId, ...raw }: RawArrivalRow): ArrivalRow => ({
  ...raw,
  xchangeId: xchangeId ?? null,
  informationTypeId: documentId,
  informationTypeCode: documentName,
});

interface RawRetryNode {
  id: string;
  retryFor: string | null;
  promotedProperties: Record<string, string | null> | null;
  startedOn: string;
  finishedOn: string | null;
  status: boolean | null;
  responseBad: boolean | null;
  exception: string | null;
  manualRetry: boolean;
  scheduledRetryOn: string | null;
  retryBlockedReason: string | null;
}

interface RawRetryTree {
  rootId: string;
  nodes: RawRetryNode[];
  truncated: boolean;
}

interface RawBulkRetryPlan {
  selected: number;
  willRetry: number;
  limit: number;
  maxSelection: number;
  overLimit: boolean;
  targets: string[] | null;
  stoppedAfter?: number | null;
  substitutedCount?: number;
  skippedCount?: number;
  substituted: { selectedId: string; retryId: string }[] | null;
  skipped: { id: string; reason: string }[] | null;
  properties: Record<string, Record<string, string | null>> | null;
}

interface RawDelayedRetryRow {
  id: string;
  on: string;
  held?: boolean;
  subscriptionId: number | null;
  subscriptionName: string | null;
  documentId: number;
  documentName: string;
  exception: string | null;
  startedOn: string;
  promotedProperties: Record<string, string | null> | null;
  retryPolicyId: number | null;
  retryPolicyName: string | null;
}

/**
 * The backend has no real ExchangeStatus enum - it's derived from two
 * nullable booleans. `status == null` while still running; once set, a bad
 * *response* (the handler delivered but the receiver answered with an error)
 * is distinct from an outright failure.
 */
export const deriveStatus = (raw: Pick<RawXchangeRow, "status" | "responseBad">): ExchangeStatus =>
  raw.status === null ? "processing" : !raw.status ? "failed" : raw.responseBad ? "badResponse" : "success";

const STATUS_FILTER: Record<ExchangeStatus, number> = {
  processing: 0,
  success: 1,
  badResponse: 2,
  failed: 3,
};

/**
 * A row as the page reads it. For a partner's people (`portal`), a file is opened by its signed link,
 * since storage keys are ours and never sent to them.
 */
const toExchangeRow = (raw: RawXchangeRow, partnerNameById: Map<number, string>, portal = false): ExchangeRow => ({
  id: raw.id,
  status: deriveStatus(raw),
  subscriptionId: raw.subscriptionId,
  subscriptionName: raw.subscriptionName,
  informationTypeId: raw.documentId,
  informationTypeCode: raw.documentName,
  partnerId: raw.partnerId,
  partnerName: raw.partnerId !== null ? (partnerNameById.get(raw.partnerId) ?? null) : null,
  startedOn: raw.startedOn,
  finishedOn: raw.finishedOn,
  correlationId: raw.correlationId,
  arrivalId: raw.arrivalId ?? null,
  retryFor: raw.retryFor,
  hasRetry: raw.hasRetry,
  aggregationXchangeId: raw.aggregationXchangeId,
  scheduledRetryOn: raw.scheduledRetryOn,
  exception: raw.exception,
  warning: raw.warning ?? null,
  promotedProperties: raw.promotedProperties,
  sourceXchangeId: raw.sourceXchangeId ?? null,
  sourceValues: raw.sourceValues ?? null,
  mapperSkipped: raw.mapperId === null,
  // Existence is keyed off `*Key` (backend only emits one once the file actually
  // has bytes), not the file name, since gateway/manually created exchanges have
  // no name yet content still exists.
  files: {
    input: fileRef(portal ? raw.inputUrl : raw.inputKey, raw.inputFileName, raw.inputFileSize, "input"),
    mapped: fileRef(portal ? raw.outputUrl : raw.outputKey, raw.outputFileName, raw.outputFileSize, "mapped"),
    handled: fileRef(portal ? raw.responseUrl : raw.responseKey, raw.responseFileName, raw.responseFileSize, "handled"),
  },
});

const fileRef = (key: string | null | undefined, name: string | null | undefined, size: number | null | undefined, fallback: string) =>
  key ? { name: name ?? fallback, size: size ?? 0, key } : null;

const toScheduledRetryRow = (raw: RawDelayedRetryRow): ScheduledRetryRow => ({
  id: raw.id,
  on: raw.on,
  held: raw.held ?? false,
  subscriptionId: raw.subscriptionId,
  subscriptionName: raw.subscriptionName,
  informationTypeId: raw.documentId,
  informationTypeCode: raw.documentName,
  exception: raw.exception,
  startedOn: raw.startedOn,
  promotedProperties: raw.promotedProperties,
  retryPolicyId: raw.retryPolicyId,
  retryPolicyName: raw.retryPolicyName,
});

/**
 * The backend's date-`Range` filter (rule 21) is unconditionally broken: its
 * shared parser (`SearchyFilter.cs`, SW-PrimitiveTypes) does `DateTime.Parse`
 * with no `DateTimeStyles`, which can only produce `Local` or `Unspecified`
 * `Kind` - Npgsql then refuses to bind it to a `timestamptz` column and the
 * whole search 500s, regardless of what the client sends. Two scalar
 * comparisons (`GreaterThanOrEquals`/`LessThanOrEquals`, rules 6/8) go
 * through a different code path and work correctly - use those instead.
 */
/**
 * Just the filters, without paging - what "select all matching" sends, so a bulk retry acts on
 * the same set the list was showing rather than on the 25 rows that happened to be on screen.
 */
function buildExchangeFilters(query: ExchangeQuery): URLSearchParams {
  const params = new URLSearchParams();
  const not = (filter: NegatableExchangeFilter) => query.not?.includes(filter) ?? false;
  const oneOf = (field: string, values: number[] | undefined, negated: boolean) => {
    if (!values?.length) return;
    // "is none of" is one "is not" (rule 2) per value, all of which have to hold.
    if (negated) for (const v of values) params.append("filter", `${field}:2:${v}`);
    else if (values.length === 1) params.append("filter", `${field}:1:${values[0]}`);
    else params.append("filter", `${field}:9:numeric|${values.join("|")}`);
  };

  if (query.status) params.append("filter", `StatusFilter:1:${STATUS_FILTER[query.status]}`);
  oneOf("SubscriptionId", query.subscriptionIds, not("subscription"));
  oneOf("PartnerId", query.partnerIds, not("partner"));
  oneOf("DocumentId", query.informationTypeIds, not("informationType"));
  if (query.ids?.trim()) {
    const ids = query.ids.split(/[\s,|]+/).filter(Boolean);
    params.append("filter", `Id:4:text|${ids.join("|")}`);
  }
  // The server turns this into the same Id filter above, from the run's own record of what it
  // created - so a run of any size is one short parameter rather than every id in the URL.
  if (query.receiveAttemptId !== undefined)
    params.append("filter", `ReceiveAttemptId:1:${query.receiveAttemptId}`);
  if (query.correlationId?.trim()) params.append("filter", `CorrelationId:1:${query.correlationId.trim()}`);
  if (query.arrivalId?.trim()) params.append("filter", `ArrivalId:1:${query.arrivalId.trim()}`);
  // The deliveries of every arrival on a page of the grouped list, in one read.
  if (query.arrivalIds?.length)
    params.append(
      "filter",
      query.arrivalIds.length === 1 ? `ArrivalId:1:${query.arrivalIds[0]}` : `ArrivalId:9:text|${query.arrivalIds.join("|")}`,
    );
  if (query.latest) params.append("filter", "LatestOnly:1:true");
  // Each named property carries its own key and text, so the server looks for the text inside that
  // key's value, and every one has to hold. Text to find in any property has no key to pair with.
  // Rule 2 turns each of the server's own filters round.
  for (const p of query.properties ?? []) {
    const text = p.text?.trim();
    if (p.key) params.append("filter", `PromotedProperty:${p.negated ? 2 : text ? 4 : 1}:${p.key}${text ? `:${text}` : ""}`);
    else if (text) params.append("filter", `PromotedPropertiesRaw:${p.negated ? 2 : 4}:${text}`);
  }
  if (query.errorContains?.trim())
    params.append("filter", `ErrorContains:${not("error") ? 2 : 4}:${query.errorContains.trim()}`);
  if (query.isRetry) params.append("filter", `IsRetry:${not("retry") ? 2 : 1}:true`);
  if (query.scheduledRetry) params.append("filter", `HasScheduledRetry:${not("scheduled") ? 2 : 1}:true`);
  if (query.aggregated) params.append("filter", `Aggregated:${not("aggregated") ? 2 : 1}:true`);
  if (query.from) params.append("filter", `StartedOn:6:${query.from}`);
  if (query.to) params.append("filter", `StartedOn:8:${query.to}`);
  return params;
}

function buildExchangeQuery(query: ExchangeQuery): string {
  const params = buildExchangeFilters(query);
  params.set("page", String(Math.floor(query.offset / query.limit)));
  params.set("size", String(query.limit));
  return searchyQueryString(params);
}

function buildScheduledRetryQuery(query: ScheduledRetryQuery): string {
  const params = new URLSearchParams();
  if (query.subscriptionId !== undefined) params.append("filter", `SubscriptionId:1:${query.subscriptionId}`);
  if (query.informationTypeId !== undefined) params.append("filter", `DocumentId:1:${query.informationTypeId}`);
  if (query.exception?.trim()) params.append("filter", `Exception:4:${query.exception.trim()}`);
  if (query.from) params.append("filter", `On:6:${query.from}`);
  if (query.to) params.append("filter", `On:8:${query.to}`);
  params.set("page", String(Math.floor(query.offset / query.limit)));
  params.set("size", String(query.limit));
  return searchyQueryString(params);
}

/**
 * A selection as the bulk endpoints take it. The filters go over as the same `Field:Rule:Value`
 * the list itself sends, and the backend re-runs them - the client never has to enumerate ids it
 * has not loaded. A list, not a query string: a firewall in front of Bitween can take `filter=`
 * in a body for the HTML attribute of that name, and refuse the request as cross-site scripting.
 */
const selectionBody = (selection: BulkRetrySelection) => {
  if ("ids" in selection) return { ids: selection.ids };

  // With no filters set, "everything" still has to go over as a filter: an empty one reads as no
  // filter at all, and the selection would fall back to the ticked ids, which are none. Asking for
  // every attempt, not only the newest, matches everything without narrowing it.
  const filters = buildExchangeFilters(selection.matching).getAll("filter");
  if (!filters.length) filters.push("LatestOnly:1:false");
  return { filters, excludeIds: selection.excludeIds };
};

/**
 * Both bulk-retry endpoints take the same request, so the preview cannot describe a different
 * selection than the retry acts on.
 */
async function postBulkRetry(
  url: string,
  selection: BulkRetrySelection,
  reset: boolean,
  background: string,
): Promise<BulkRetryPlan> {
  // In the background when it takes long, where the retry takes the whole selection at once.
  const plan = await request<RawBulkRetryPlan>(url, {
    method: "POST",
    body: { ...selectionBody(selection), reason: "Bulk retry", reset },
    background,
  });
  return {
    selected: plan.selected,
    willRetry: plan.willRetry,
    limit: plan.limit,
    maxSelection: plan.maxSelection,
    overLimit: plan.overLimit,
    targets: plan.targets ?? [],
    stoppedAfter: plan.stoppedAfter ?? null,
    // From a server older than these totals, the lists are whole.
    substitutedCount: plan.substitutedCount ?? plan.substituted?.length ?? 0,
    skippedCount: plan.skippedCount ?? plan.skipped?.length ?? 0,
    substituted: plan.substituted ?? [],
    skipped: plan.skipped ?? [],
    properties: plan.properties ?? {},
  };
}

async function partnerNameMap(): Promise<Map<number, string>> {
  const partners = await partnerMethods.listPartners();
  return new Map(partners.map((p) => [p.id, p.name]));
}

export const exchangeMethods = {
  /** A file of a partner's exchange, by the signed link their list carries. */
  async readExchangeFileLink(url: string): Promise<string> {
    const res = await fetch(url, { credentials: "include" });
    if (!res.ok) throw new ApiRequestError(res.status === 404 ? "NOT_FOUND" : "FILE_UNAVAILABLE", "This file couldn't be read.");
    return res.text();
  },

  async getExchangeDocument(key: string): Promise<string> {
    const res = await get<{ data: string; key: string }>(`/bitweendocs?documentKey=${encodeURIComponent(key)}`);
    return res.data;
  },

  /**
   * A page of exchanges and how many match. With `count: false` the total is left out, as 0, so the
   * rows come back without waiting for it: the Exchanges page has its total from the status counts.
   */
  async searchExchanges(
    query: ExchangeQuery,
    {
      count = true,
      portal = false,
      partnerNames = true,
    }: {
      count?: boolean;
      portal?: boolean;
      /** Off for a list that shows no partner, so reading it doesn't take the right to list partners. */
      partnerNames?: boolean;
    } = {},
  ): Promise<Paged<ExchangeRow>> {
    const path = portal ? "/portal/xchangesearch" : "/xchanges";
    const [res, partnerNameById] = await Promise.all([
      get<SearchyResponse<RawXchangeRow>>(`${path}?${buildExchangeQuery(query)}${count ? "" : "&count=false"}`),
      // A partner's people see only their own, and may not list partners.
      portal || !partnerNames ? Promise.resolve(new Map<number, string>()) : partnerNameMap(),
    ]);
    return { result: res.result.map((r) => toExchangeRow(r, partnerNameById, portal)), total: res.totalCount };
  },

  /**
   * The list grouped by arrival: the arrivals any of whose exchanges match the filter, newest first.
   * The Success tab means every delivery succeeded. Refused with `ARRIVALS_NOT_READY` while the
   * server is still building what it finds them by.
   */
  async searchArrivals(query: ExchangeQuery, { count = false }: { count?: boolean } = {}): Promise<Paged<ArrivalRow>> {
    const res = await get<SearchyResponse<RawArrivalRow>>(`/arrivals?${buildExchangeQuery(query)}${count ? "" : "&count=false"}`);
    return { result: res.result.map(toArrivalRow), total: res.totalCount };
  },

  async getArrival(id: string): Promise<ArrivalRow> {
    return toArrivalRow(await get<RawArrivalRow>(`/arrivals/${encodeURIComponent(id)}`));
  },

  /**
   * The status counts and volume over time behind the list's tabs and chart. The status is left
   * out of the filter on purpose: the tabs are the choice between statuses, so each needs its
   * count under every other filter.
   */
  async getExchangeBreakdown(query: ExchangeQuery, { portal = false }: { portal?: boolean } = {}): Promise<ExchangeBreakdown> {
    const params = buildExchangeFilters({ ...query, status: undefined });
    const path = portal ? "/portal/xchangesummary" : "/xchanges/summary";
    const res = await get<ExchangeBreakdown>(`${path}${params.toString() ? `?${searchyQueryString(params)}` : ""}`);
    return {
      counts: {
        processing: res.counts?.processing ?? null,
        success: res.counts?.success ?? null,
        badResponse: res.counts?.badResponse ?? null,
        failed: res.counts?.failed ?? null,
      },
      buckets: res.buckets ?? [],
      bucketMinutes: res.bucketMinutes ?? 0,
      counting: res.counting ?? false,
    };
  },

  explainExchange(
    xchangeId: string,
    signal?: AbortSignal,
  ): Promise<{ summary: string; cause: string; fix: string; model: string | null; sent: string }> {
    return request("/xchangeexplanations", { method: "POST", body: { xchangeId }, signal });
  },

  async retryExchange(id: string, { reset }: { reset: boolean }): Promise<{ id: string }> {
    await post(`/xchanges/${id}/retry`, { reason: "Manual retry", reset });
    // Retry.cs returns null - look up the retry it just created (the newest
    // xchange with retryFor == id) for a real id to hand back to the caller.
    const res = await get<SearchyResponse<RawXchangeRow>>(
      `/xchanges?filter=${encodeURIComponent(`RetryFor:1:${id}`)}&sort=StartedOn:2&size=1`,
    );
    return { id: res.result[0]?.id ?? id };
  },

  getExchangeCurl(id: string): Promise<ExchangeCurl> {
    return get<ExchangeCurl>(`/xchanges/curl?id=${encodeURIComponent(id)}`);
  },

  /**
   * Every attempt related to one exchange. Worth asking for only when the row says there is
   * something to see - `retryFor` or `hasRetry` - since most exchanges have neither.
   */
  async getRetryTree(id: string, { portal = false }: { portal?: boolean } = {}): Promise<RetryTree> {
    const raw = await get<RawRetryTree>(`${portal ? "/portal" : "/xchanges"}/retrytree?id=${encodeURIComponent(id)}`);
    return {
      rootId: raw.rootId,
      truncated: raw.truncated,
      attempts: (raw.nodes ?? []).map((n) => ({
        id: n.id,
        retryFor: n.retryFor,
        promotedProperties: n.promotedProperties,
        startedOn: n.startedOn,
        finishedOn: n.finishedOn,
        status: deriveStatus(n),
        exception: n.exception,
        manualRetry: n.manualRetry,
        scheduledRetryOn: n.scheduledRetryOn,
        retryBlockedReason: n.retryBlockedReason,
      })),
    };
  },

  /** What a bulk retry would do, so it can be shown before anyone commits to it. */
  previewBulkRetry(selection: BulkRetrySelection, { reset, portal = false }: { reset: boolean; portal?: boolean }): Promise<BulkRetryPlan> {
    return postBulkRetry(`${portal ? "/portal" : "/xchanges"}/bulkretrypreview`, selection, reset, "Bulk retry: working out what runs");
  },

  /** Runs the retry and reports what it actually did, in the same shape as the preview. */
  bulkRetryExchanges(selection: BulkRetrySelection, { reset, portal = false }: { reset: boolean; portal?: boolean }): Promise<BulkRetryPlan> {
    return postBulkRetry(`${portal ? "/portal" : "/xchanges"}/bulkretry`, selection, reset, "Bulk retry");
  },

  /**
   * The selected exchanges' files as one zip, built by the server in the background and kept there; the
   * answer is a link the browser downloads it from, straight to disk.
   */
  async exportExchangeFiles(selection: BulkRetrySelection): Promise<{ url: string }> {
    const { id } = await request<{ id: string }>("/xchanges/export", {
      method: "POST",
      body: selectionBody(selection),
      background: "Exporting exchange files",
      wait: 0,
      leaveAnswer: true,
    });
    return exchangeMethods.linkToBackgroundFile(id);
  },

  /** A link to a background request's file; when it has none, the reason it ended without one. */
  async linkToBackgroundFile(id: string): Promise<{ url: string }> {
    try {
      return await post<{ url: string }>(`/background/${id}/link`);
    } catch (e) {
      // Refused, failed or cancelled before it had anything: what it answered says why.
      if (e instanceof ApiRequestError && e.code === "BACKGROUND_NO_FILE") await request(`/background/${id}/result`);
      throw e;
    }
  },

  checkExchangeFilesExport(selection: BulkRetrySelection): Promise<ExportFilesCheck> {
    return post<ExportFilesCheck>("/xchanges/export/check", selectionBody(selection));
  },

  async askExchanges(question: string, signal?: AbortSignal) {
    const res = await request<{ query: string; answer: string; notes?: string[]; model?: string | null; sent: string }>(
      "/xchangequeries",
      { method: "POST", body: { question, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }, signal },
    );
    return { query: res.query, answer: res.answer, notes: res.notes ?? [], model: res.model ?? null, sent: res.sent };
  },

  async createExchange(input: {
    target: "subscription" | "informationType";
    subscriptionId?: number;
    informationTypeId?: number;
    data: string;
  }): Promise<{ arrivalId: string }> {
    const res = await post<{ arrivalId: string }>("/xchanges", {
      option: input.target === "subscription" ? "SubscriberId" : "DocumentId",
      subscriberId: input.target === "subscription" ? input.subscriptionId : null,
      documentId: input.target === "informationType" ? input.informationTypeId : null,
      data: input.data,
    });
    // One arrival, however many exchanges it led to.
    return { arrivalId: res.arrivalId };
  },

  async searchScheduledRetries(query: ScheduledRetryQuery): Promise<Paged<ScheduledRetryRow>> {
    const res = await get<SearchyResponse<RawDelayedRetryRow>>(`/delayedretries?${buildScheduledRetryQuery(query)}`);
    return { result: res.result.map(toScheduledRetryRow), total: res.totalCount };
  },

  async runScheduledRetryNow(id: string): Promise<void> {
    await post(`/delayedretries/${id}/runnow`, {});
  },
} satisfies Partial<ApiClient>;
