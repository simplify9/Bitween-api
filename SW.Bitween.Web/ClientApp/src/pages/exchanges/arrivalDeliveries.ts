import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { api, type ArrivalRow, type ExchangeRow, type Paged } from "../../api";
import { keys } from "../../api/queryKeys";
import { activeFilterCount, readQuery, viewSearch } from "./exchangeFilters";

/** Most exchanges read for one page of arrivals: enough for every delivery of 25 arrivals, mostly. */
const PAGE_DELIVERIES = 250;

export interface ArrivalDeliveries {
  /** Each arrival's exchanges, latest attempts only: its deliveries, and a routing step if it had one. */
  byArrival: ReadonlyMap<string, ExchangeRow[]>;
  /** The read is capped for the whole page: when it is full, an arrival may be missing some deliveries. */
  capped: boolean;
  /**
   * What ticking an arrival selects: of its deliveries, those the filter matches. An arrival is listed
   * when any of its exchanges match, so on the Failed tab one can hold deliveries that succeeded.
   */
  tickable: (a: ArrivalRow) => string[];
  /** Whether the filter matches this exchange, so "all matching" covers it. */
  matches: (id: string) => boolean;
  /** What "Select all on this page" ticks. */
  pageIds: string[];
  /** Everything above has been read for the arrivals on screen. */
  ready: boolean;
}

/**
 * Every delivery of the arrivals on a page, in one read, so each row says what it led to - its values,
 * its routes, the error that failed it - without being opened, and can be ticked for a bulk action.
 */
export function useArrivalDeliveries(
  rows: ArrivalRow[],
  searchParams: URLSearchParams,
  { selectable, refreshMs }: { selectable: boolean; refreshMs: number },
): ArrivalDeliveries {
  const ids = rows.filter((r) => !r.xchangeId && r.status !== "NoRoute").map((r) => r.id);
  const read = {
    refetchInterval: (q: { state: { status: string; data?: unknown } }) =>
      q.state.status === "error" && q.state.data === undefined ? (false as const) : refreshMs || (false as const),
    // A new arrival changes what is asked for: the others keep their deliveries, and ticks, meanwhile.
    placeholderData: keepPreviousData,
  };
  const deliveries = useQuery({
    queryKey: keys.exchanges.search(`arrivalIds=${ids.join(",")}`),
    queryFn: () => api.searchExchanges({ arrivalIds: ids, latest: true, offset: 0, limit: PAGE_DELIVERIES }, { count: false }),
    enabled: ids.length > 0,
    ...read,
  });
  // The page's own filter over the same arrivals. With no filter they all match, so nothing is asked.
  const filtered = activeFilterCount(searchParams) > 0;
  const filter = viewSearch(searchParams);
  const readMatching = (latestOnly: boolean, enabled: boolean) => ({
    queryKey: [...keys.exchanges.search(`arrivalIds=${ids.join(",")}`), latestOnly ? "matchingLatest" : "matching", filter],
    queryFn: () =>
      api.searchExchanges(
        { ...readQuery(searchParams), ...(latestOnly && { latest: true }), arrivalIds: ids, offset: 0, limit: PAGE_DELIVERIES },
        { count: false },
      ),
    enabled: enabled && selectable && filtered && ids.length > 0,
    ...read,
    // Kept for a new arrival only: another filter's matches would tick exchanges this one leaves out.
    placeholderData: (previous: Paged<ExchangeRow> | undefined, query: { queryKey: readonly unknown[] } | undefined) =>
      query?.queryKey.at(-1) === filter ? previous : undefined,
  });
  const matching = useQuery(readMatching(false, true));
  // Earlier attempts match too, and enough of them fill that read before it reaches every delivery.
  // The latest attempts, which are what an arrival ticks, are then read on their own.
  const full = (matching.data?.result.length ?? 0) >= PAGE_DELIVERIES;
  const matchingLatest = useQuery(readMatching(true, full));

  const byArrival = new Map<string, ExchangeRow[]>();
  for (const x of deliveries.data?.result ?? []) {
    if (!x.arrivalId) continue;
    byArrival.set(x.arrivalId, [...(byArrival.get(x.arrivalId) ?? []), x]);
  }
  // An exchange from before arrivals is a row of its own, listed because it matches.
  const matched = new Set([
    ...rows.flatMap((r) => (r.xchangeId ? [r.xchangeId] : [])),
    ...(matching.data?.result ?? []).map((x) => x.id),
    ...((full && matchingLatest.data?.result) || []).map((x) => x.id),
  ]);
  const matches = (id: string) => !filtered || matched.has(id);
  const tickable = (a: ArrivalRow) =>
    a.xchangeId
      ? [a.xchangeId]
      : (byArrival.get(a.id) ?? [])
          // A routing step is only worth ticking when it failed, which is when its row shows it.
          .filter((x) => (x.subscriptionId !== null || x.status === "failed") && matches(x.id))
          .map((x) => x.id);
  const done = (q: { isSuccess: boolean; isPlaceholderData: boolean }) => q.isSuccess && !q.isPlaceholderData;
  return {
    byArrival,
    capped: (deliveries.data?.result.length ?? 0) >= PAGE_DELIVERIES,
    tickable,
    matches,
    pageIds: rows.flatMap(tickable),
    ready: ids.length === 0 || (done(deliveries) && (!filtered || (done(matching) && (!full || done(matchingLatest))))),
  };
}
