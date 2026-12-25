import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUp, Download, Pause, Play, Plus, RefreshCw, RotateCcw, TriangleAlert, X } from "lucide-react";
import {
  api,
  type ApiRequestError,
  type ArrivalRow,
  type Paged,
  type BulkRetrySelection,
  type ExchangeBreakdown,
  type ExchangeStatus,
  type ExportFilesCheck,
} from "../../api";
import { Can } from "../../auth/guards";
import { useSessionCan } from "../../auth/useSessionCan";
import { PageHeader } from "../../components/layout/PageHeader";
import { useBackgroundProgress } from "../../lib/useBackground";
import { followDownload } from "../../lib/saveFile";
import { Button, EmptyState, LoadError, LoadingBlock } from "../../components/ui/basics";
import { ConfirmDialog } from "../../components/ui/overlays";
import { openDialogs } from "../../components/ui/dialogStack";
import { useSubscriptionsCache } from "../../components/config/lookups";
import { timeAgo } from "../../lib/dates";
import { keys } from "../../api/queryKeys";
import { NONE } from "../../lib/none";
import { RetryDialog } from "./shared";
import { useExchangeSource } from "./exchangeSource";
import { ExchangeList, type ListSelection } from "./ExchangeList";
import { ArrivalList } from "./ArrivalList";
import { useArrivalDeliveries, type ArrivalDeliveries } from "./arrivalDeliveries";
import { ExchangeDetailPanel } from "./ExchangeDetailPanel";
import { AskedLine, type AskedQuestion } from "./AskExchanges";
import { QueryBar, type FilterOptions } from "./QueryBar";
import { StatusTabs } from "./StatusTabs";
import { VolumeChart } from "./VolumeChart";
import {
  COUNT_CAP,
  PAGE_SIZE,
  activeFilterCount,
  allCount,
  filterSignature,
  hasTimeFilter,
  idsIn,
  keepCounted,
  readQuery,
  timeSentence,
  toLocalInput,
  viewSearch,
  withParams,
  type ParamChanges,
} from "./exchangeFilters";

/**
 * The most exchanges one files export takes: `XchangeExportController.MaxInBackground` on the server,
 * since the export is carried on in the background.
 */
const EXPORT_LIMIT = 50_000;

/** How often the counts and the chart are asked for again while the server is still working them out. */
const COUNTING_MS = 15_000;

const exchangesCount = (n: number) => (n === 1 ? "1 exchange" : `${n.toLocaleString()} exchanges`);

/** Why some of an export's exchanges come without files; said before it downloads. */
function filesGoneText({ count, withoutFiles, keptDays }: ExportFilesCheck): string {
  const kept = keptDays === null ? "" : ` (${keptDays} days)`;
  if (withoutFiles >= count)
    return count === 1
      ? `The selected exchange is older than storage keeps files${kept}, so there's nothing to export.`
      : `All ${exchangesCount(count)} selected are older than storage keeps files${kept}, so there's nothing to export.`;
  return `${withoutFiles.toLocaleString()} of the ${exchangesCount(count)} selected ${
    withoutFiles === 1 ? "is" : "are"
  } older than storage keeps files${kept}, so the zip won't have ${withoutFiles === 1 ? "its" : "their"} files.`;
}

const REFRESH_OPTIONS = [
  { value: "0", label: "Paused" },
  { value: "5000", label: "every 5s" },
  { value: "15000", label: "every 15s" },
  { value: "60000", label: "every 1m" },
];

/** Typing in a field, or a dialog on top: the page's single-key shortcuts stand aside. */
const shortcutsBlocked = (e: KeyboardEvent) => {
  if (e.metaKey || e.ctrlKey || e.altKey || openDialogs.length > 0) return true;
  const t = e.target as HTMLElement | null;
  return !!t?.closest?.("input, textarea, select, [contenteditable=true], [role=listbox], [role=menu]");
};

export function ExchangesPage() {
  const source = useExchangeSource();
  const { partner } = source;
  const [searchParams, setSearchParams] = useSearchParams();
  const query = useMemo(() => readQuery(searchParams), [searchParams]);
  /**
   * One row per arrival rather than per exchange. The default, unless the link names exchanges
   * (`ids`, or one arrival's `arrivalId`): those show as they are. `group` says otherwise either way.
   * Ours only: a partner's list has no arrivals.
   */
  const groupParam = searchParams.get("group");
  const wantGrouped =
    !partner &&
    (groupParam === "arrival" || (groupParam !== "flat" && !searchParams.has("ids") && !searchParams.has("arrivalId")));
  const [refreshMs, setRefreshMs] = useState(15_000);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  /**
   * "Select all matching" holds the filter rather than a list of ids, so a selection is not
   * limited to the 25 rows one page happened to load. Unticking a row in this mode records an
   * exclusion instead of removing an id.
   */
  const [allMatching, setAllMatching] = useState(false);
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const [bulkConfirm, setBulkConfirm] = useState(false);
  /** Mirrors the confirm dialog's own choice, because the plan depends on it. */
  const [bulkReset, setBulkReset] = useState(false);
  const [bulkResult, setBulkResult] = useState<string | null>(null);
  /** The last question asked, shown while its filter is the page's. */
  const [asked, setAsked] = useState<AskedQuestion | null>(null);
  const queryClient = useQueryClient();

  const apply = useCallback(
    (changes: ParamChanges, opts?: { resetOffset?: boolean }) =>
      setSearchParams((prev) => withParams(prev, changes, opts), { replace: true }),
    [setSearchParams],
  );

  // A relative range ("last hour") is worked out each time the list is asked for, so a live list
  // keeps showing the last hour rather than the hour before the page was opened.
  // The rows alone, so they show as soon as they're found: how many match comes with the status
  // counts below, which can take far longer to work out on a busy instance.
  // The same filters, as arrivals. Refreshed like the flat list: a failure with nothing to show
  // isn't asked again until Try again.
  const arrivals = useQuery({
    queryKey: keys.exchanges.arrivals(viewSearch(searchParams) + `&offset=${query.offset}`),
    queryFn: () => api.searchArrivals(readQuery(searchParams)),
    enabled: wantGrouped,
    refetchInterval: (q) =>
      // Not ready yet is asked again each minute, so grouping comes on by itself once the index is built.
      (q.state.error as ApiRequestError | null)?.code === "ARRIVALS_NOT_READY"
        ? 60_000
        : q.state.status === "error" && q.state.data === undefined
          ? false
          : refreshMs || false,
    placeholderData: keepPreviousData,
  });
  // Refused for a few minutes after an upgrade, while its index is built: the flat list stands in.
  const arrivalsNotReady = (arrivals.error as ApiRequestError | null)?.code === "ARRIVALS_NOT_READY";
  const grouped = wantGrouped && !arrivalsNotReady;
  const { data, isLoading, isFetching, isPlaceholderData, isError, error, dataUpdatedAt, refetch } = useQuery({
    queryKey: keys.exchanges.search(viewSearch(searchParams) + `&offset=${query.offset}`),
    queryFn: () => source.searchExchanges(readQuery(searchParams), { count: false }),
    // A list that failed with nothing to show waits for Try again: asked every 15s, a timeout kept
    // the database busy with the same query for as long as the page stayed open.
    refetchInterval: (q) => (q.state.status === "error" && q.state.data === undefined ? false : refreshMs || false),
    placeholderData: keepPreviousData,
    enabled: !grouped,
  });
  // A link to one arrival - Send in lands on one - opens it, so what it led to shows at once.
  const [expandedArrivals, setExpandedArrivals] = useState<Set<string>>(() => {
    const one = searchParams.get("arrivalId");
    return new Set(one ? [one] : []);
  });
  const toggleArrival = (id: string) =>
    setExpandedArrivals((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  // Loads someone is waiting on: a changed filter or page (the old rows stay up meanwhile), or the
  // Refresh button. Not the background ticks of live refresh, which would dim the list every 15s.
  const [refreshing, setRefreshing] = useState(false);
  // The rows on screen are still the last view's. Of the list on screen: the other one's query is off,
  // and can be left holding another view's rows.
  const lastViewsRows = grouped ? arrivals.isPlaceholderData : isPlaceholderData;
  const reloading = lastViewsRows || refreshing;

  // --- counts and volume ---
  // With a time filter, one request answers both. Without one the list covers all time, which
  // the counts follow, while the chart shows the last 24 hours and says so - a histogram of
  // "all time" is one bar.
  //
  // What takes too long to count is finished on the server, so while any of it is still coming
  // these ask again every 15 seconds, live refresh or not.
  const timed = hasTimeFilter(searchParams);
  const breakdownKey = viewSearch(withParams(searchParams, { status: null }));
  const askAgain = (q: { state: { data?: { counting: boolean } } }) =>
    refreshMs || (q.state.data?.counting ? COUNTING_MS : false);
  // A number, once in, stays while a later answer is still counting it: see keepCounted.
  const keepNumbers = (previous: unknown, next: unknown) =>
    keepCounted(previous as ExchangeBreakdown | undefined, next as ExchangeBreakdown);
  const breakdown = useQuery({
    queryKey: keys.exchanges.breakdown(breakdownKey),
    queryFn: () => source.getExchangeBreakdown(readQuery(searchParams)),
    refetchInterval: askAgain,
    placeholderData: keepPreviousData,
    structuralSharing: keepNumbers,
    retry: false,
  });
  // No chart for a partner's people, yet: the list and its counts are what they came for.
  const chartParams = timed || partner ? null : withParams(searchParams, { range: "24h", status: null });
  const chartBreakdown = useQuery({
    queryKey: keys.exchanges.breakdown(chartParams ? viewSearch(chartParams) : ""),
    queryFn: () => source.getExchangeBreakdown(readQuery(chartParams!)),
    enabled: !!chartParams,
    refetchInterval: askAgain,
    placeholderData: keepPreviousData,
    structuralSharing: keepNumbers,
    retry: false,
  });
  const volume = partner ? undefined : timed ? breakdown.data : chartBreakdown.data;

  // Now, rather than at the next tick - or at all, paused. The counts and the chart come along so
  // they never disagree with the rows. The chart's query is off when the list is timed, and a
  // refetch would run it anyway, against no parameters.
  const refresh = () => {
    setRefreshing(true);
    // The list on screen: the flat one's query is off while grouped, but refetch would run it anyway.
    // Grouped, the rows also read their deliveries (and an opened arrival its exchanges) by arrival id.
    const deliveries = () =>
      queryClient.refetchQueries({
        predicate: (q) => q.queryKey[0] === "exchanges" && q.queryKey[1] === "search" && String(q.queryKey[2]).startsWith("arrivalId"),
      });
    void Promise.all([
      grouped ? Promise.all([arrivals.refetch(), deliveries()]) : refetch(),
      breakdown.refetch(),
      chartParams ? chartBreakdown.refetch() : null,
    ]).finally(() => setRefreshing(false));
  };
  const rangeEndsNow = !searchParams.get("to") && searchParams.get("range") !== "yesterday";

  // What the filters pick from. A partner's people may list neither our subscriptions nor our
  // information types, so theirs come from the portal: only what runs for them.
  const canPortalSubscriptions = useSessionCan("portal-subscriptions.view");
  const staffSubscriptions = useSubscriptionsCache(!partner).data;
  const portalSubscriptions = useQuery({
    queryKey: keys.portal.subscriptions,
    queryFn: () => api.listPortalSubscriptions(),
    enabled: partner && canPortalSubscriptions,
  }).data;
  const subscriptions = partner
    ? (portalSubscriptions ?? []).map((s) => ({ id: Number(s.id), name: s.name }))
    : (staffSubscriptions ?? []);
  const partners =
    useQuery({ queryKey: keys.partners.list, queryFn: () => api.listPartners(), enabled: !partner }).data ?? [];
  const staffInfoTypes = useQuery({
    queryKey: keys.informationTypes.list,
    queryFn: () => api.listInformationTypes(),
    enabled: !partner,
  }).data;
  const portalInfoTypes = useQuery({
    queryKey: keys.portal.informationTypes,
    queryFn: () => api.listPortalInformationTypes(),
    enabled: partner,
  }).data;
  const infoTypes = (partner ? portalInfoTypes : staffInfoTypes) ?? NONE;

  /**
   * Every promoted key any information type declares, with the types that declare it.
   * Read off the list already fetched for the information-type filter, so offering the
   * keys costs nothing - and picking from real names beats remembering how one was spelled.
   *
   * Narrowed to the picked information types when there are some: a short list of their own keys
   * beats the whole catalogue with a disambiguating line on every row. Not when they are turned
   * round, since the list is then everything but them.
   */
  const pickedTypes = query.not?.includes("informationType") ? undefined : query.informationTypeIds;
  const onePickedType = pickedTypes?.length === 1;
  const propertyKeyOptions = useMemo(() => {
    const scoped = pickedTypes ? infoTypes.filter((t) => pickedTypes.includes(t.id)) : infoTypes;
    const owners = new Map<string, { type: string; path: string }[]>();
    for (const t of scoped)
      for (const p of t.promotedProperties ?? []) {
        const carriers = owners.get(p.key) ?? [];
        const type = t.code ?? t.name;
        if (!carriers.some((c) => c.type === type)) carriers.push({ type, path: p.path });
        owners.set(p.key, carriers);
      }
    return [...owners.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, carriers]) => ({
        value: key,
        label: key,
        // A second line rather than text beside the name: these run long enough
        // ("InventoryTransactionPosted") that sharing one line left the name with no room at
        // all. Dropped once a type is picked above - naming it again on every row says nothing.
        sublabel: onePickedType ? undefined : carriers.map((c) => c.type).join(", "),
        // What the key actually reads out of the payload. The thing you want when a filter
        // comes back empty and you can't tell whether the key or the value is wrong.
        title: carriers.map((c) => `${c.type}: ${c.path}`).join("\n"),
      }));
  }, [infoTypes, pickedTypes, onePickedType]);

  const filterOptions: FilterOptions = {
    subscriptions: subscriptions
      .map((i) => ({ value: String(i.id), label: i.name }))
      .sort((a, b) => a.label.localeCompare(b.label)),
    partners: partners.map((p) => ({ value: String(p.id), label: p.name })),
    informationTypes: infoTypes.map((t) => ({ value: String(t.id), label: t.name, code: t.code })),
    propertyKeys: propertyKeyOptions,
  };
  const lookups = {
    subscriptionName: (id: number) => subscriptions.find((s) => s.id === id)?.name,
    partnerName: (id: number) => partners.find((p) => p.id === id)?.name,
    informationTypeName: (id: number) => infoTypes.find((t) => t.id === id)?.name,
  };

  const filterCount = activeFilterCount(searchParams);
  // None while grouped: the flat query is off then, and its cached rows are another view's - j and k
  // walked them, opening exchanges that weren't on screen.
  const rows = grouped ? [] : (data?.result ?? []);
  // How many match: the selected status's count, or every status's together - none while they're
  // still being counted, still the last filter's, or the rows on screen are still the last view's.
  const counts = breakdown.isPlaceholderData || lastViewsRows ? undefined : breakdown.data?.counts;
  const total = counts && (query.status ? (counts[query.status] ?? undefined) : allCount(counts));
  const totalIsCapped = total !== undefined && total > COUNT_CAP;

  // --- the open exchange ---
  // In the URL, so a link can open one. A link to a single exchange (`?ids=<id>`, as the
  // dashboard and the scheduled retries list make) opens it straight away: that is what it was
  // followed for.
  const singleId = (() => {
    const ids = query.ids ? idsIn(query.ids) : null;
    return ids?.length === 1 ? ids[0] : null;
  })();
  // "-" is a closed panel that stays closed: without it, closing an exchange that a single-id
  // link opened would open it again on the next render.
  const openParam = searchParams.get("open");
  const openId =
    openParam === "-" ? null : (openParam ?? (singleId && rows.some((r) => r.id === singleId) ? singleId : null));
  const openOnPage = rows.find((r) => r.id === openId);
  // Opened from a link, or kept open while the page moved on: fetched on its own.
  const openElsewhere = useQuery({
    queryKey: keys.exchanges.search(`open=${openId}`),
    queryFn: () => source.searchExchanges({ ids: openId!, offset: 0, limit: 10 }),
    // Grouped, the flat list never loads: waiting for it left the panel empty.
    enabled: !!openId && !openOnPage && (grouped || !isLoading),
  });
  const openRow = openOnPage ?? openElsewhere.data?.result.find((r) => r.id === openId) ?? null;
  const openIndex = openOnPage ? rows.indexOf(openOnPage) : -1;
  const setOpen = useCallback(
    (id: string | null) => apply({ open: id ?? (singleId ? "-" : null) }, { resetOffset: false }),
    [apply, singleId],
  );
  const toggleOpen = (id: string) => setOpen(openId === id ? null : id);

  // --- selection ---
  const toggle = (set: Set<string>, id: string) => {
    const next = new Set(set);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  };
  const toggleSelected = (id: string) =>
    allMatching ? setExcluded((prev) => toggle(prev, id)) : setSelected((prev) => toggle(prev, id));
  const clearSelection = () => {
    setSelected(new Set());
    setExcluded(new Set());
    setAllMatching(false);
  };
  const deliveries = useArrivalDeliveries(grouped ? (arrivals.data?.result ?? []) : [], searchParams, {
    selectable: source.canSelect,
    refreshMs,
  });
  // An opened arrival shows all its exchanges, some outside the filter that "all matching" stands for.
  const selectable = (id: string) => !allMatching || !grouped || deliveries.matches(id);
  const isSelected = (id: string) => (allMatching ? !excluded.has(id) && selectable(id) : selected.has(id));
  /** The exchanges this page shows, or an arrival's on it that match the filter. */
  const pageIds = grouped ? deliveries.pageIds : rows.map((r) => r.id);
  const allOnPageSelected = pageIds.length > 0 && pageIds.every(isSelected);
  const listSelection: ListSelection = {
    enabled: source.canSelect,
    isSelected,
    toggle: toggleSelected,
    selectable,
    allOnPage: allOnPageSelected,
    toggleAllOnPage: () => {
      // In "all matching" mode the box stands for the whole filter, so clearing it drops the whole
      // selection rather than excluding one page's rows.
      if (allMatching) return clearSelection();
      setSelected((prev) => {
        const next = new Set(prev);
        if (allOnPageSelected) pageIds.forEach((id) => next.delete(id));
        else pageIds.forEach((id) => next.add(id));
        return next;
      });
    },
  };
  const selectedCount = allMatching ? Math.max(0, (total ?? 0) - excluded.size) : selected.size;
  // Everything matching, while how many that is isn't known: the selection stays up, and what acts on
  // it waits for the number.
  const countUnknown = allMatching && total === undefined;

  /** What the retry acts on: the ticked rows, or the filter itself minus the unticked ones. */
  const selection: BulkRetrySelection = allMatching ? { matching: query, excludeIds: [...excluded] } : { ids: [...selected] };

  /**
   * A selection means a set of exchanges, and changing the filters changes which set that is -
   * for "all matching" it would silently come to mean something else entirely. Paging is not a
   * filter, so ticking rows across pages still accumulates.
   */
  const filterKey = filterSignature(searchParams);
  useEffect(clearSelection, [filterKey]);

  // --- keyboard ---
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (shortcutsBlocked(e)) return;
      if (e.key === "Escape" && openId) {
        setOpen(null);
        return;
      }
      if (rows.length === 0) return;
      if (e.key === "j" || e.key === "k") {
        e.preventDefault();
        const at = openIndex < 0 ? (e.key === "j" ? 0 : rows.length - 1) : openIndex + (e.key === "j" ? 1 : -1);
        const next = rows[Math.max(0, Math.min(rows.length - 1, at))];
        setOpen(next.id);
        document.querySelector(`[data-row-id="${next.id}"]`)?.scrollIntoView?.({ block: "nearest" });
      } else if (e.key === "x" && openId && !partner) {
        e.preventDefault();
        toggleSelected(openId);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  });

  // --- while paused: how much has arrived since ---
  const newest = rows[0]?.startedOn;
  const watchNew = refreshMs === 0 && query.offset === 0 && !!newest;
  const since = useQuery({
    queryKey: keys.exchanges.newSince(viewSearch(searchParams) + newest),
    queryFn: () => {
      const after = new Date(new Date(newest!).getTime() + 1);
      const from = query.from && new Date(query.from) > after ? query.from : after.toISOString();
      return source.searchExchanges({ ...readQuery(searchParams), from, offset: 0, limit: 1 });
    },
    enabled: watchNew,
    refetchInterval: watchNew ? 15_000 : false,
  });
  const newCount = watchNew ? (since.data?.total ?? 0) : 0;

  // --- bulk retry ---
  /**
   * What the retry would do, asked for while the confirm is open. A selection is rarely just
   * itself - anything already retried hands over to its newest attempt - so this is shown
   * before anyone commits rather than reported afterwards.
   */
  const { data: plan, isFetching: planLoading } = useQuery({
    queryKey: keys.exchanges.bulkRetryPreview(JSON.stringify({ selection, reset: bulkReset })),
    queryFn: () => source.previewBulkRetry(selection, bulkReset),
    enabled: bulkConfirm && selectedCount > 0,
    staleTime: 30_000,
  });

  /** How far a retry under way in the background has got, as the header has it. */
  const bulkProgress = useBackgroundProgress(source.bulkRetryRequest);
  /**
   * The run the open confirm belongs to. Closing it moves this on, so a run that ends afterwards
   * reports what it did but can't close a confirm opened since, or clear a selection made since.
   */
  const bulkRun = useRef(0);

  const bulkRetry = useMutation({
    // One request for the whole selection, carried on in the background when it takes long.
    mutationFn: (reset: boolean) => source.bulkRetry(selection, reset),
    onMutate: () => ({ run: ++bulkRun.current }),
    onSuccess: (done, _reset, started) => {
      if (started?.run === bulkRun.current) {
        setBulkConfirm(false);
        setBulkReset(false);
        clearSelection();
      }
      setBulkResult(
        `${done.willRetry.toLocaleString()} retr${done.willRetry === 1 ? "y" : "ies"} started` +
          (done.substitutedCount > 0 ? `, ${done.substitutedCount.toLocaleString()} continuing an existing chain` : "") +
          (done.skippedCount > 0 ? `, ${done.skippedCount.toLocaleString()} skipped` : "") +
          (done.stoppedAfter != null
            ? `. Cancelled after ${done.stoppedAfter.toLocaleString()}; the rest were not retried`
            : "") +
          ".",
      );
      void queryClient.invalidateQueries({ queryKey: keys.exchanges.all });
    },
    // The list changed as far as the retry got.
    onError: () => void queryClient.invalidateQueries({ queryKey: keys.exchanges.all }),
  });

  // Asked first, so someone hears that some exchanges are past the files storage keeps before choosing to
  // download, rather than from a list inside the zip. Nothing missing: it downloads straight away.
  const [exportCheck, setExportCheck] = useState<ExportFilesCheck | null>(null);
  const [nothingToExport, setNothingToExport] = useState<string | null>(null);
  const checkExport = useMutation({
    mutationFn: () => api.checkExchangeFilesExport(selection),
    onMutate: () => setNothingToExport(null),
    onSuccess: (check) => {
      if (check.withoutFiles === 0) exportFiles.mutate();
      else if (check.withoutFiles >= check.count) setNothingToExport(filesGoneText(check));
      else setExportCheck(check);
    },
  });

  /** The zip comes back whole and is saved from memory: the endpoint needs the sign-in header, which a plain link can't send. */
  const exportFiles = useMutation({
    mutationFn: () => api.exportExchangeFiles(selection),
    // Downloaded when it's ready, whichever page the person has gone on to meanwhile.
    onSuccess: ({ url }) => followDownload(url),
  });

  const pickStatus = (status: ExchangeStatus | null) => apply({ status });
  const backAPage = () => apply({ offset: String(Math.max(0, query.offset - PAGE_SIZE)) }, { resetOffset: false });

  return (
    <div>
      <PageHeader
        title="Exchanges"
        description={
          partner
            ? "Every message that ran for your company. Open one to follow its journey and read its documents."
            : "Every message that flows through Bitween. Open one to follow its journey and read its documents."
        }
        help={partner ? PARTNER_HELP : {
          title: "What's on this page?",
          body: (
            <>
              <p>
                Each row is one <strong>exchange</strong>: a document run through a subscription. Retrying
                one creates a new exchange in the same <strong>chain</strong>, so one piece of work can show
                up as several rows. <strong>Latest attempt only</strong> hides the attempts that have since
                been retried, leaving what is still to deal with.
              </p>
              <p>
                The status buttons count exchanges under every other filter. Counts stop at 10,000; narrow
                the filters for an exact number. Drag across the volume chart, or click a bar, to zoom the
                list to that stretch of time.
              </p>
              <p>
                Select rows, or everything matching the filter, to <strong>retry</strong> them in bulk or{" "}
                <strong>export their files</strong> as a zip. Exchanges older than storage keeps files come
                without them.
              </p>
            </>
          ),
        }}
        actions={
          <>
            <LiveControl
              refreshMs={refreshMs}
              onChange={setRefreshMs}
              updatedAt={grouped ? arrivals.dataUpdatedAt : dataUpdatedAt}
              stale={grouped ? arrivals.isError && !!arrivals.data : isError && !!data}
              onRefresh={refresh}
              fetching={grouped ? arrivals.isFetching : isFetching}
            />
            <Can permission="exchanges.operate">
              <Link to="/exchanges/new" title="Send a document into Bitween by hand, as if it had arrived.">
                <Button variant="primary">
                  <Plus className="size-4" aria-hidden />
                  Send in
                </Button>
              </Link>
            </Can>
          </>
        }
      />

      <div className="flex flex-col gap-3.5">
        <StatusTabs
          status={query.status}
          counts={breakdown.data?.counts}
          onPick={pickStatus}
          latest={!!query.latest}
          onToggleLatest={() => apply({ latest: query.latest ? null : "1" })}
          grouped={grouped}
          onToggleGrouped={
            // Not while the server can't group yet: the note under the tabs says so instead.
            partner || arrivalsNotReady
              ? undefined
              : () => {
                  // The two lists page differently, so a selection carried across would count
                  // exchanges that aren't on screen.
                  clearSelection();
                  apply({ group: grouped ? "flat" : "arrival" });
                }
          }
        />

        <QueryBar searchParams={searchParams} apply={apply} options={filterOptions} lookups={lookups} onAsked={setAsked} />

        {asked && asked.search === viewSearch(searchParams) && (
          <AskedLine asked={asked} total={total ?? 0} counting={isLoading || reloading || total === undefined} onDismiss={() => setAsked(null)} />
        )}

        {volume && volume.buckets.length > 0 && (
          <VolumeChart
            buckets={volume.buckets}
            bucketMinutes={volume.bucketMinutes}
            caption={timed ? timeSentence(searchParams) : "in the last 24 hours"}
            endsNow={timed ? rangeEndsNow : true}
            onSelect={(from, to) => apply({ range: null, from: toLocalInput(from), to: toLocalInput(to) })}
          />
        )}

        {bulkResult && (
          <p role="status" className="flex items-center justify-between gap-2 rounded-lg bg-ok-100 px-3 py-2 text-sm text-ok-600">
            {bulkResult}
            <button type="button" onClick={() => setBulkResult(null)} aria-label="Dismiss" className="rounded p-0.5 hover:bg-ok-200">
              <X className="size-3.5" aria-hidden />
            </button>
          </p>
        )}

        {newCount > 0 && (
          <button
            type="button"
            onClick={() => void queryClient.invalidateQueries({ queryKey: keys.exchanges.all })}
            className="inline-flex items-center gap-2 self-center rounded-full bg-ink-900 px-3.5 py-1.5 text-[13px] font-medium text-ink-50 hover:bg-ink-800"
          >
            <ArrowUp className="size-3.5" aria-hidden />
            {newCount > COUNT_CAP ? `${COUNT_CAP.toLocaleString()}+` : newCount.toLocaleString()} new exchange
            {newCount === 1 ? "" : "s"} since you paused. Show them
          </button>
        )}

        <div className="flex items-start gap-4">
          <div className="flex min-w-0 flex-1 flex-col gap-3">
            {arrivalsNotReady && (
              <p
                className="rounded-lg border border-ink-100 bg-ink-50 px-3 py-2 text-[13px] text-ink-600"
                title="Grouping needs an index that Bitween builds in the background after an upgrade."
              >
                Showing every exchange on its own for now. Grouping by arrival starts in a few minutes, once Bitween has
                finished getting it ready.
              </p>
            )}
            {grouped ? (
              <GroupedList
                arrivals={arrivals}
                offset={query.offset}
                filtered={filterCount > 0}
                expanded={expandedArrivals}
                onToggle={toggleArrival}
                openId={openId}
                onOpen={toggleOpen}
                deliveries={deliveries}
                selection={listSelection}
                onFlat={() => {
                  clearSelection();
                  apply({ group: "flat" });
                }}
                refreshMs={refreshMs}
                onPage={(offset) => apply({ offset: String(offset) }, { resetOffset: false })}
              />
            ) : isLoading ? (
              <LoadingBlock />
            ) : isError && !data ? (
              /* Without it, a list that couldn't be read said "No exchanges match", as if there were none. */
              <LoadError error={error} what="the exchanges" onRetry={() => void refetch()} />
            ) : rows.length === 0 ? (
              /* An empty page and an empty search are different problems. This branch replaces the
                 table, paging footer and all, so a page past the end of the list would otherwise
                 leave nothing to click back to. Reachable two ways: a hand-typed ?offset=, and Next
                 past the count cap, where a last page that happens to be full still enables it. */
              <EmptyState
                title={query.offset > 0 ? "Nothing on this page" : "No exchanges match"}
                action={
                  query.offset > 0 ? (
                    <Button onClick={backAPage}>Back a page</Button>
                  ) : filterCount > 0 ? (
                    <span className="flex flex-wrap justify-center gap-2">
                      {timed && searchParams.get("range") !== "30d" && (
                        <Button size="sm" onClick={() => apply({ range: "30d", from: null, to: null })}>
                          Widen to the last 30 days
                        </Button>
                      )}
                      {query.status && (
                        <Button size="sm" onClick={() => apply({ status: null })}>
                          Any status
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="ghost"
                        // The filters only: a flat list stays flat.
                        onClick={() => setSearchParams(withParams(new URLSearchParams(), { group: searchParams.get("group") }), { replace: true })}
                      >
                        Clear all filters
                      </Button>
                    </span>
                  ) : undefined
                }
              >
                {query.offset > 0
                  ? "The list ends before this page."
                  : filterCount > 0
                    ? "Try removing some filters - or widen the time range."
                    : "Traffic will show up here as soon as a subscription processes something."}
              </EmptyState>
            ) : (
              <div className="relative rounded-xl border border-ink-200 bg-white" aria-busy={reloading}>
                {reloading && (
                  <div className="absolute inset-x-0 top-0 z-10 h-0.5 animate-pulse bg-crimson-500" title="Loading…" />
                )}
                <div className={`transition-opacity ${reloading ? "opacity-50" : ""}`}>
                  <ExchangeList
                    rows={rows}
                    openId={openId}
                    onOpen={toggleOpen}
                    compact={!!openRow}
                    selection={listSelection}
                  />
                </div>

                {/* - paging - */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-ink-100 px-4 py-2.5 text-[13px] text-ink-500">
                  <span>
                    Showing {query.offset + 1}-{query.offset + rows.length}
                    {total === undefined ? (
                      <span title="Still counting how many match" className="animate-pulse">
                        {" "}
                        of …
                      </span>
                    ) : (
                      <>
                        {" "}
                        of{" "}
                        {totalIsCapped ? (
                          <span title={`More than ${COUNT_CAP.toLocaleString()} match - narrow the filters for an exact count`}>
                            {COUNT_CAP.toLocaleString()}+
                          </span>
                        ) : (
                          total.toLocaleString()
                        )}
                      </>
                    )}
                  </span>
                  <span className="flex items-center gap-3">
                    <span className="hidden text-xs text-ink-500 lg:inline">
                      <Kbd>J</Kbd> <Kbd>K</Kbd> move · <Kbd>X</Kbd> select · <Kbd>Esc</Kbd> close
                    </span>
                    <span className="flex gap-1.5">
                      <Button size="sm" disabled={query.offset === 0} onClick={backAPage}>
                        Previous
                      </Button>
                      <Button
                        size="sm"
                        /* Past the cap the total no longer says where the end is, so fall back to "was this
                           page full" - otherwise Next would dead-end at row 10,000 - as while it is still
                           being counted, when the number on screen may be one kept from an earlier answer.
                           Otherwise the total is exact, so Next stops on the true last page. */
                        disabled={
                          total === undefined || totalIsCapped || breakdown.data?.counting
                            ? rows.length < PAGE_SIZE
                            : query.offset + PAGE_SIZE >= total
                        }
                        onClick={() => apply({ offset: String(query.offset + PAGE_SIZE) }, { resetOffset: false })}
                      >
                        Next
                      </Button>
                    </span>
                  </span>
                </div>
              </div>
            )}

            {/* - bulk action bar - */}
            {(selectedCount > 0 || countUnknown) && (
              <div className="sticky bottom-4 z-20 space-y-2 rounded-xl bg-ink-950 px-4 py-2.5 text-ink-100 shadow-xl">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm">
                    <strong className="font-semibold text-white">
                      {countUnknown ? (
                        <span title="Still counting how many match" className="animate-pulse">
                          …
                        </span>
                      ) : totalIsCapped && allMatching ? (
                        `${COUNT_CAP.toLocaleString()}+`
                      ) : (
                        selectedCount.toLocaleString()
                      )}
                    </strong>{" "}
                    selected
                    {allMatching && <span className="text-ink-300"> - everything this filter matches</span>}
                    {allMatching && excluded.size > 0 && <span className="text-ink-300">, {excluded.size} unticked</span>}
                  </span>
                  <span className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={clearSelection}
                      className="h-8 rounded-lg px-3 text-[13px] text-ink-200 hover:bg-white/10"
                    >
                      Clear
                    </button>
                    {source.canExport && (
                    <Button
                      size="sm"
                      className="!border-ink-700 !bg-ink-900 !text-ink-50 hover:!bg-ink-800 disabled:!text-ink-500"
                      busy={checkExport.isPending || exportFiles.isPending}
                      disabled={countUnknown || selectedCount > EXPORT_LIMIT}
                      onClick={() => checkExport.mutate()}
                      title={
                        countUnknown
                          ? "Waits until how many match is counted"
                          : selectedCount > EXPORT_LIMIT
                            ? `One export takes at most ${EXPORT_LIMIT.toLocaleString()} exchanges. Narrow the filter or tick fewer rows.`
                            : "Download the input, mapped and handled files of the selected exchanges as one zip, a folder per exchange"
                      }
                    >
                      <Download className="size-3.5" aria-hidden />
                      Export files
                    </Button>
                    )}
                    {source.canRetry && (
                      <Button
                        size="sm"
                        variant="primary"
                        disabled={countUnknown}
                        title={countUnknown ? "Waits until how many match is counted" : undefined}
                        onClick={() => setBulkConfirm(true)}
                      >
                        <RotateCcw className="size-3.5" aria-hidden />
                        Retry selected…
                      </Button>
                    )}
                  </span>
                </div>

                {(checkExport.error ?? exportFiles.error ?? nothingToExport) && (
                  <p role="alert" className="flex items-start gap-1 text-[13px] text-danger-300">
                    <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                    <span>{(checkExport.error ?? exportFiles.error)?.message ?? nothingToExport}</span>
                  </p>
                )}

                {/* The whole page is ticked but there is more behind it - the one moment where
                    "select all matching" is what someone actually wants, so it is offered there
                    rather than living permanently in the toolbar. */}
                {!allMatching && allOnPageSelected && total !== undefined && total > pageIds.length && (
                  <p className="text-[13px] text-ink-300">
                    {grouped
                      ? `Only the ${deliveries.capped ? "first " : ""}${exchangesCount(pageIds.length)} on this page. `
                      : `Only the ${rows.length} rows on this page. `}
                    <button
                      type="button"
                      onClick={() => {
                        setAllMatching(true);
                        setSelected(new Set());
                        setExcluded(new Set());
                      }}
                      className="font-medium text-white underline decoration-ink-400 underline-offset-3 hover:decoration-crimson-300"
                    >
                      Select all {totalIsCapped ? `${COUNT_CAP.toLocaleString()}+` : total.toLocaleString()} matching this filter
                    </button>
                  </p>
                )}
              </div>
            )}
          </div>

          {openRow && (
            <ExchangeDetailPanel
              x={openRow}
              onClose={() => setOpen(null)}
              onPrevious={openIndex > 0 ? () => setOpen(rows[openIndex - 1].id) : undefined}
              onNext={openIndex >= 0 && openIndex < rows.length - 1 ? () => setOpen(rows[openIndex + 1].id) : undefined}
            />
          )}
        </div>
      </div>

      {exportCheck && (
        <ConfirmDialog
          title="Some files are gone"
          body={filesGoneText(exportCheck)}
          confirmLabel={`Export the other ${exchangesCount(exportCheck.count - exportCheck.withoutFiles)}`}
          confirmVariant="primary"
          onConfirm={async () => {
            await exportFiles.mutateAsync();
          }}
          onClose={() => setExportCheck(null)}
        />
      )}

      {bulkConfirm && (
        <RetryDialog
          // The plan's count once it's in: the page's own stops at 10,000.
          count={plan?.selected ?? selectedCount}
          chooseReset={source.canChooseReset}
          plan={plan ?? null}
          planLoading={planLoading}
          busy={bulkRetry.isPending}
          progress={bulkRetry.isPending ? bulkProgress : null}
          error={bulkRetry.error?.message ?? null}
          onConfirm={(reset) => bulkRetry.mutate(reset)}
          onResetChange={setBulkReset}
          onClose={() => {
            // Closing doesn't stop a retry under way: it carries on, and the header has Cancel.
            bulkRun.current++;
            setBulkConfirm(false);
            if (bulkRetry.isError) bulkRetry.reset();
            // The dialog starts unticked each time it opens, so the mirrored copy has to as well.
            setBulkReset(false);
          }}
        />
      )}
    </div>
  );
}

const PARTNER_HELP = {
  title: "What's on this page?",
  body: (
    <>
      <p>
        Each row is one <strong>exchange</strong>: a message that ran for your company. Retrying one creates a new
        exchange in the same <strong>chain</strong>, so one piece of work can show up as several rows.{" "}
        <strong>Latest attempt only</strong> hides the attempts that have since been retried.
      </p>
      <p>
        The status buttons count your exchanges under every other filter. Search by a value your documents carry, such
        as an order number, to find one.
      </p>
    </>
  ),
};

function Kbd({ children }: { children: string }) {
  return <kbd className="rounded border border-ink-200 bg-ink-50 px-1 font-mono text-[11px] text-ink-600">{children}</kbd>;
}

/**
 * How often the list refreshes itself, and the pause. Paused, the rows stay where they are while
 * someone reads them, and the page counts what arrives instead of shifting it in underneath them.
 */
function LiveControl({
  refreshMs,
  onChange,
  updatedAt,
  stale,
  onRefresh,
  fetching,
}: {
  refreshMs: number;
  onChange: (ms: number) => void;
  updatedAt: number;
  /** The last refresh failed, so the rows on screen are older than they look. */
  stale: boolean;
  onRefresh: () => void;
  fetching: boolean;
}) {
  const [lastLive, setLastLive] = useState(15_000);
  const live = refreshMs > 0;
  return (
    <span className="inline-flex h-9.5 items-stretch overflow-hidden rounded-full border border-ink-200 bg-white">
      <label
        className="flex items-center gap-2 pr-1 pl-3 text-[13px] text-ink-700"
        title={
          stale
            ? `The last refresh failed. This list is from ${timeAgo(new Date(updatedAt).toISOString())}.`
            : live && updatedAt
              ? `Refreshed ${timeAgo(new Date(updatedAt).toISOString())}`
              : undefined
        }
      >
        <span
          className={`size-2 rounded-full ${stale ? "bg-warn-400" : live ? "animate-pulse bg-ok-600" : "bg-ink-300"}`}
          aria-hidden
        />
        {/* Paused, the picker itself says so; saying it twice read as a stutter. */}
        {stale ? (
          <span role="status" className="font-semibold text-warn-700">
            Couldn't refresh
          </span>
        ) : (
          live && <span className="font-semibold">Live</span>
        )}
        <select
          aria-label="Refresh interval"
          value={String(refreshMs)}
          onChange={(e) => {
            const ms = Number(e.target.value);
            if (ms > 0) setLastLive(ms);
            onChange(ms);
          }}
          className="cursor-pointer border-0 bg-transparent py-0 pr-1 text-[13px] text-ink-500 focus:ring-0 focus:outline-none"
        >
          {REFRESH_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </label>
      <button
        type="button"
        onClick={() => onChange(live ? 0 : lastLive)}
        aria-label={live ? "Pause live updates" : "Resume live updates"}
        className="flex w-9 items-center justify-center border-l border-ink-100 text-ink-600 hover:bg-ink-50"
      >
        {live ? <Pause className="size-3.5" aria-hidden /> : <Play className="size-3.5" aria-hidden />}
      </button>
      <button
        type="button"
        onClick={onRefresh}
        aria-label="Refresh"
        title="Load the latest exchanges now"
        className="flex w-9 items-center justify-center border-l border-ink-100 text-ink-600 hover:bg-ink-50"
      >
        <RefreshCw className={`size-3.5 ${fetching ? "animate-spin" : ""}`} aria-hidden />
      </button>
    </span>
  );
}


/** The list grouped by arrival, with its own paging: the exchange counts don't say how many arrivals there are. */
function GroupedList({
  arrivals,
  offset,
  filtered,
  deliveries,
  expanded,
  onToggle,
  openId,
  onOpen,
  selection,
  onFlat,
  onPage,
  refreshMs,
}: {
  arrivals: { data?: Paged<ArrivalRow>; isLoading: boolean; isError: boolean; error: Error | null; isPlaceholderData: boolean; refetch: () => unknown };
  offset: number;
  filtered: boolean;
  deliveries: ArrivalDeliveries;
  expanded: ReadonlySet<string>;
  onToggle: (id: string) => void;
  openId: string | null;
  onOpen: (id: string) => void;
  selection: ListSelection;
  onFlat: () => void;
  onPage: (offset: number) => void;
  /** The page's live refresh, for the opened arrivals' exchanges. 0 is paused. */
  refreshMs: number;
}) {
  if (arrivals.isLoading) return <LoadingBlock />;
  if (arrivals.isError && !arrivals.data)
    return <LoadError error={arrivals.error} what="the arrivals" onRetry={() => void arrivals.refetch()} />;
  const rows = arrivals.data?.result ?? [];
  if (rows.length === 0)
    return (
      <EmptyState
        title={offset > 0 ? "Nothing on this page" : "Nothing matches"}
        action={
          offset > 0 ? (
            <Button onClick={() => onPage(Math.max(0, offset - PAGE_SIZE))}>Back a page</Button>
          ) : (
            <Button onClick={onFlat}>Show the flat list</Button>
          )
        }
      >
        {offset > 0 ? "The list ends before this page." : filtered ? "Try removing some filters." : "Nothing has come in yet."}
      </EmptyState>
    );
  return (
    <div className="relative rounded-xl border border-ink-200 bg-white" aria-busy={arrivals.isPlaceholderData}>
      {arrivals.isPlaceholderData && <div className="absolute inset-x-0 top-0 z-10 h-0.5 animate-pulse bg-crimson-500" title="Loading…" />}
      <div className={`transition-opacity ${arrivals.isPlaceholderData ? "opacity-50" : ""}`}>
        <ArrivalList
          rows={rows}
          deliveries={deliveries}
          expanded={expanded}
          onToggle={onToggle}
          openId={openId}
          onOpen={onOpen}
          selection={selection}
          refreshMs={refreshMs}
          compact={!!openId}
        />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-ink-100 px-4 py-2.5 text-[13px] text-ink-500">
        <span title="One row per thing that came in. Exchanges from before arrivals were recorded are listed on their own.">
          Arrivals {offset + 1}-{offset + rows.length}
        </span>
        <span className="flex gap-1.5">
          <Button size="sm" disabled={offset === 0} onClick={() => onPage(Math.max(0, offset - PAGE_SIZE))}>
            Previous
          </Button>
          <Button size="sm" disabled={rows.length < PAGE_SIZE} onClick={() => onPage(offset + PAGE_SIZE)}>
            Next
          </Button>
        </span>
      </div>
    </div>
  );
}
