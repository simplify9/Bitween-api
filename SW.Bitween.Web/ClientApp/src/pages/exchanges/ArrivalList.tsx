import { clickableRow, clickableRowClass } from "../../components/ui/clickableRow";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, ChevronRight } from "lucide-react";
import { api, type ArrivalKind, type ArrivalRow, type ArrivalStatus, type ExchangeRow, type ExchangeStatus } from "../../api";
import { keys } from "../../api/queryKeys";
import { Badge, LoadError } from "../../components/ui/basics";
import { ExceptionLine } from "../../components/ui/Exception";
import { PromotedProps } from "../../components/config/shared";
import { formatDateTime, timeAgo } from "../../lib/dates";
import { ExchangeList, PipelineCell, type ListSelection } from "./ExchangeList";
import { OurPageLink } from "./exchangeSource";
import type { ArrivalDeliveries } from "./arrivalDeliveries";
import { routeName } from "./routing";
import { STATUS_LABELS } from "./journey";
import { StatusBadge } from "./shared";

/** Delivery chips one row shows before "and N more". */
const CHIPS = 4;

const DOT: Record<ExchangeStatus, string> = {
  success: "bg-ok-600",
  failed: "bg-danger-600",
  badResponse: "bg-warn-600",
  processing: "bg-focus-500",
};
/** The bad ones first: what someone scanning the list is looking for. */
const WORST: Record<ExchangeStatus, number> = { failed: 0, badResponse: 1, processing: 2, success: 3 };

/** Most deliveries one arrival lists under it; past this, its link opens all of them on the flat list. */
const DELIVERIES_SHOWN = 50;

const STATUS: Record<ArrivalStatus, { label: string; tone: "ok" | "danger" | "warn" | "neutral"; title: string }> = {
  Failed: { label: "Failed", tone: "danger", title: "At least one delivery failed, on its latest attempt." },
  BadResponse: { label: "Bad response", tone: "warn", title: "Delivered, but at least one destination answered with an error." },
  OnHold: { label: "On hold", tone: "neutral", title: "At least one delivery waits for a paused subscription." },
  Processing: { label: "Processing", tone: "neutral", title: "At least one delivery is still running." },
  Success: { label: "Success", tone: "ok", title: "Every delivery succeeded." },
  NoRoute: { label: "No route", tone: "warn", title: "Nothing matched it, so it went nowhere." },
};

const KIND: Record<ArrivalKind, string> = {
  ApiGateway: "API gateway call",
  InternalBus: "Bus message",
  Broker: "Broker message",
  ScheduledJob: "Picked up by a scheduled job",
  PartnerEndpoint: "Partner endpoint call",
  ByHand: "Created by hand",
  Rehearsal: "Mirror rehearsal",
  Exchange: "Exchange from before arrivals",
};

/** Where an arrival's entry point lives, for a link to it. */
function entryPath(a: ArrivalRow): string | null {
  if (a.entryId === null) return null;
  if (a.kind === "ApiGateway") return `/api-gateways/${a.entryId}`;
  if (a.kind === "Broker") return `/bus-gateways/${a.entryId}`;
  if (a.kind === "ScheduledJob") return `/scheduled-jobs/${a.entryId}`;
  if (a.kind === "Exchange") return `/subscriptions/${a.entryId}`;
  return null;
}

export function ArrivalStatusBadge({ status }: { status: ArrivalStatus }) {
  const s = STATUS[status];
  return (
    <Badge tone={s.tone} title={s.title}>
      {s.label}
    </Badge>
  );
}

/** "3 deliveries, 1 failed": the counts worth reading, the bad ones in their colour. */
export function DeliveryCounts({ a }: { a: ArrivalRow }) {
  if (a.xchangeId && a.deliveries === 0)
    return (
      <span className="text-[13px] text-ink-500" title="An exchange that ran no subscription, such as a bus document's routing step.">
        No subscription
      </span>
    );
  const parts: { text: string; className: string }[] = [];
  if (a.failed) parts.push({ text: `${a.failed} failed`, className: "text-danger-700" });
  if (a.badResponse) parts.push({ text: `${a.badResponse} bad response`, className: "text-warn-700" });
  if (a.onHold) parts.push({ text: `${a.onHold} on hold`, className: "text-ink-600" });
  if (a.processing) parts.push({ text: `${a.processing} running`, className: "text-ink-600" });
  return (
    <span className="text-[13px] text-ink-700">
      {a.deliveries === 1 ? "1 delivery" : `${a.deliveries} deliveries`}
      {parts.map((p) => (
        <span key={p.text} className={p.className}>
          , {p.text}
        </span>
      ))}
    </span>
  );
}

/** A tick over several exchanges: a dash when only some of them are ticked. */
function TickAll({
  ids,
  selection,
  onChange,
  label,
  title,
  disabled,
}: {
  ids: string[];
  selection: ListSelection;
  onChange: () => void;
  label: string;
  title: string;
  disabled?: boolean;
}) {
  const ticked = ids.filter(selection.isSelected).length;
  return (
    <input
      type="checkbox"
      aria-label={label}
      title={title}
      disabled={disabled}
      className="size-3.5 cursor-pointer accent-crimson-600"
      ref={(el) => {
        if (el) el.indeterminate = ticked > 0 && ticked < ids.length;
      }}
      checked={ids.length > 0 && ticked === ids.length}
      onChange={onChange}
    />
  );
}

/**
 * The list grouped by arrival: one row per call, message or file that came in, opening to the
 * exchanges it led to. Those are the ordinary exchange rows, so opening, ticking and retrying them
 * work as on the flat list.
 */
export function ArrivalList({
  rows,
  deliveries,
  expanded,
  onToggle,
  openId,
  onOpen,
  selection,
  refreshMs,
  compact = false,
}: {
  rows: ArrivalRow[];
  deliveries: ArrivalDeliveries;
  expanded: ReadonlySet<string>;
  onToggle: (id: string) => void;
  openId: string | null;
  onOpen: (id: string) => void;
  selection: ListSelection;
  /** The page's live refresh, so an opened arrival's exchanges keep up with its header. 0 is paused. */
  refreshMs: number;
  /**
   * The detail panel is beside the list: From and Received fold into the other cells, as the flat
   * list folds its columns, so what is left has room rather than wrapping into a column of fragments.
   */
  compact?: boolean;
}) {
  const head = "px-3 py-2 font-medium";
  const cell = "px-3 py-2.5 align-top";
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead>
          <tr className="border-b border-ink-100 text-[11px] font-medium tracking-wide text-ink-500 uppercase">
            <th className="w-16 py-2.5 pl-4">
              {selection.enabled && (
                <TickAll
                  ids={deliveries.pageIds}
                  selection={selection}
                  onChange={selection.toggleAllOnPage}
                  label="Select all on this page"
                  title="Select every exchange on this page that matches the filter, to retry them or export their files."
                  disabled={!deliveries.ready || deliveries.pageIds.length === 0}
                />
              )}
            </th>
            <th className={head} title="What came in: the file's name, or its information type, and how it arrived.">
              Arrival
            </th>
            {!compact && (
              <th className={head} title="The entry point it came through, and the partner it came from when known.">
                From
              </th>
            )}
            <th
              className={head}
              title="Where it went: each delivery's route and how it went, worst first, latest attempt of each. Click one to open it."
            >
              Deliveries
            </th>
            <th className={head} title="The worst of its deliveries: one failure makes the arrival Failed.">
              Status
            </th>
            {!compact && (
              <th className="py-2 pr-4 pl-3 text-right font-medium" title="When it came in.">
                Received
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {rows.map((a) => {
            const isOpen = expanded.has(a.id);
            const entry = entryPath(a);
            return (
              <ArrivalRowView
                key={a.id}
                a={a}
                exchanges={deliveries.byArrival.get(a.id)}
                capped={deliveries.capped}
                tickable={deliveries.tickable(a)}
                isOpen={isOpen}
                onToggle={() => onToggle(a.id)}
                cell={cell}
                entry={entry}
                openId={openId}
                onOpen={onOpen}
                selection={selection}
                refreshMs={refreshMs}
                compact={compact}
              />
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function ArrivalRowView({
  a,
  exchanges,
  capped,
  tickable,
  isOpen,
  onToggle,
  cell,
  entry,
  openId,
  onOpen,
  selection,
  refreshMs,
  compact,
}: {
  a: ArrivalRow;
  /** Its exchanges' latest attempts, once read: the deliveries, and a routing step if it had one. */
  exchanges: ExchangeRow[] | undefined;
  /** The page's read hit its cap, so this arrival's deliveries may not all be in `exchanges`. */
  capped: boolean;
  /** What its checkbox ticks: its exchanges that match the filter. */
  tickable: string[];
  isOpen: boolean;
  onToggle: () => void;
  cell: string;
  entry: string | null;
  openId: string | null;
  onOpen: (id: string) => void;
  selection: ListSelection;
  refreshMs: number;
  compact: boolean;
}) {
  const delivered = (exchanges ?? [])
    .filter((x) => x.subscriptionId !== null)
    .sort((x, y) => WORST[x.status] - WORST[y.status]);
  const routingFailed = (exchanges ?? []).find((x) => x.subscriptionId === null && x.status === "failed");
  // One delivery and nothing else: the row is that exchange, opened in one click, as on the flat list.
  const only = delivered.length === 1 && a.deliveries === 1 && a.onHold === 0 && !routingFailed ? delivered[0] : null;
  // An exchange from before arrivals has nothing under it either: its row opens the exchange itself.
  const single = a.xchangeId ?? only?.id ?? null;
  const isShown = single ? openId === single : isOpen;
  // Some missing: the chips and the error line could leave out the worst one, so the counts stand in.
  const partial = capped && delivered.length < a.deliveries - a.onHold;
  const values = delivered.find((x) => Object.values(x.promotedProperties ?? {}).some((v) => !!v))?.promotedProperties;
  // One delivery can be ticked by hand whether or not the filter matches it, as on the flat list -
  // unless everything matching is selected, which it is then no part of.
  const tickIds = !selection.enabled ? [] : only ? [only.id].filter((id) => selection.selectable?.(id) ?? true) : tickable;
  const problem = partial ? routingFailed : routingFailed ?? delivered.find((x) => x.exception && (x.status === "failed" || x.status === "badResponse"));
  return (
    <>
      <tr
        data-arrival-id={a.id}
        // A row that opens its exchange has no button of its own, so the row takes the keyboard.
        {...(single ? clickableRow(() => onOpen(single)) : { onClick: onToggle })}
        aria-expanded={single ? undefined : isOpen}
        aria-label={single ? `Open exchange ${single}` : undefined}
        className={`cursor-pointer border-b border-ink-50 transition-colors ${single ? clickableRowClass : ""} ${isShown ? "bg-ink-50/70" : "hover:bg-ink-50/60"}`}
      >
        <td className="py-2.5 pl-4 align-top" onClick={tickIds.length > 0 ? (e) => e.stopPropagation() : undefined}>
          <span className="flex items-center gap-1">
            {tickIds.length > 0 ? (
              <span className="flex h-5 items-center">
                <TickAll
                  ids={tickIds}
                  selection={selection}
                  onChange={() => toggleTogether(selection, tickIds)}
                  label={single ? `Select ${single}` : `Select the deliveries of ${a.inputName || a.id}`}
                  title={
                    single
                      ? "Select this exchange"
                      : partial
                        ? `Select the ${tickIds.length} of its deliveries read for this page`
                        : tickIds.length < delivered.length
                          ? `Select its ${tickIds.length} ${tickIds.length === 1 ? "delivery" : "deliveries"} matching the filter`
                          : `Select all ${tickIds.length} of its deliveries`
                  }
                />
              </span>
            ) : (
              <span className="w-3.5" />
            )}
            {!single && (
              <button
                type="button"
                aria-label={isOpen ? "Hide its deliveries" : "Show its deliveries"}
                title={isOpen ? "Hide its deliveries" : "Show its deliveries"}
                onClick={(e) => {
                  e.stopPropagation();
                  onToggle();
                }}
                className="rounded p-0.5 text-ink-500 hover:bg-ink-100 hover:text-ink-800"
              >
                {isOpen ? <ChevronDown className="size-4" aria-hidden /> : <ChevronRight className="size-4" aria-hidden />}
              </button>
            )}
          </span>
        </td>
        {/* Beside the open exchange it takes what the other columns leave, however long the error. */}
        <td className={`${cell} ${compact ? "w-full max-w-0" : "max-w-[24rem]"}`}>
          <span className="flex min-w-0 flex-col gap-0.5">
            {values ? (
              <PromotedProps properties={values} fallbackId={a.id} />
            ) : (
              <span className="truncate font-medium text-ink-800" title={a.inputName ?? undefined}>
                {a.inputName || a.informationTypeCode || "Document"}
              </span>
            )}
            <span className="flex flex-wrap items-center gap-x-1.5 text-xs text-ink-500">
              <span>{KIND[a.kind]}</span>
              {a.informationTypeCode && (
                <OurPageLink
                  to={`/information-types/${a.informationTypeId}`}
                  onClick={(e) => e.stopPropagation()}
                  className="font-mono text-[11px] text-ink-600 hover:link"
                >
                  {a.informationTypeCode}
                </OurPageLink>
              )}
              {values && a.inputName && <span className="truncate" title={a.inputName}>· {a.inputName}</span>}
              {compact && a.entryName && a.entryName !== KIND[a.kind] && (
                <span className="truncate" title="The entry point it came through, and the partner it came from">
                  · {a.entryName}
                  {a.partnerName && ` · ${a.partnerName}`}
                </span>
              )}
            </span>
            {problem?.exception && (
              <ExceptionLine
                text={problem.exception}
                icon
                className={`max-w-full font-mono text-[11.5px] ${problem.status === "badResponse" ? "text-warn-700" : "text-danger-700"}`}
              />
            )}
          </span>
        </td>
        {!compact && (
          <td className={`${cell} text-[13px]`}>
            <span className="flex flex-col gap-0.5">
              {entry && a.entryName ? (
                <OurPageLink to={entry} onClick={(e) => e.stopPropagation()} className="font-medium text-ink-800 hover:link">
                  {a.entryName}
                </OurPageLink>
              ) : (
                <span className="text-ink-700">{a.entryName ?? "-"}</span>
              )}
              {a.partnerName && (
                <OurPageLink
                  to={`/partners/${a.partnerId}`}
                  onClick={(e) => e.stopPropagation()}
                  className="text-xs text-ink-500 hover:link"
                >
                  {a.partnerName}
                </OurPageLink>
              )}
            </span>
          </td>
        )}
        <td className={cell}>
          {only ? (
            <span className="flex flex-col gap-0.5 text-[13px]">
              <span className="font-medium text-ink-800">{routeName(only)}</span>
              {only.partnerName && only.partnerName !== a.partnerName && (
                <span className="text-xs text-ink-500">Runs as {only.partnerName}</span>
              )}
            </span>
          ) : delivered.length > 1 && !partial ? (
            <DeliveryChips deliveries={delivered} onOpen={onOpen} />
          ) : (
            <DeliveryCounts a={a} />
          )}
        </td>
        <td className={cell}>
          <span className="flex flex-col items-start gap-1.5">
            {only ? (
              <>
                <StatusBadge status={only.status} />
                <PipelineCell x={only} />
              </>
            ) : (
              <ArrivalStatusBadge status={a.status} />
            )}
            {compact && (
              <span className="text-xs text-ink-500 tabular-nums" title={`Received ${formatDateTime(a.receivedOn)}`}>
                {timeAgo(a.receivedOn)}
              </span>
            )}
          </span>
        </td>
        {!compact && (
          <td className="py-2.5 pr-4 pl-3 text-right align-top whitespace-nowrap">
            <span className="text-ink-700 tabular-nums" title={formatDateTime(a.receivedOn)}>
              {timeAgo(a.receivedOn)}
            </span>
          </td>
        )}
      </tr>
      {isOpen && !single && (
        <tr className="border-b border-ink-100 bg-ink-50/40">
          <td />
          <td colSpan={compact ? 3 : 5} className="py-2 pr-4">
            <Deliveries arrival={a} openId={openId} onOpen={onOpen} selection={selection} refreshMs={refreshMs} />
          </td>
        </tr>
      )}
    </>
  );
}

/**
 * Where each of an arrival's deliveries went and how it went, worst first: a dot and the route's name,
 * each opening its exchange. So "ERP ✓ · System C ✗" reads without opening the arrival.
 */
function DeliveryChips({ deliveries, onOpen }: { deliveries: ExchangeRow[]; onOpen: (id: string) => void }) {
  const shown = deliveries.slice(0, CHIPS);
  const more = deliveries.length - shown.length;
  return (
    <span className="flex flex-col items-start gap-1">
      {shown.map((x) => (
        <button
          key={x.id}
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onOpen(x.id);
          }}
          title={`${routeName(x)}: ${STATUS_LABELS[x.status]}. Open this delivery.`}
          aria-label={`Open the ${routeName(x)} delivery: ${STATUS_LABELS[x.status]}`}
          className="flex max-w-56 items-center gap-1.5 rounded px-1 text-left text-[13px] text-ink-700 hover:bg-ink-100"
        >
          <span className={`size-2 shrink-0 rounded-full ${DOT[x.status]}`} aria-hidden />
          <span className="truncate">{routeName(x)}</span>
        </button>
      ))}
      {more > 0 && <span className="px-1 text-xs text-ink-500">and {more} more</span>}
    </span>
  );
}

/** Ticks them all, or unticks them when every one already is. */
function toggleTogether(selection: ListSelection, ids: string[]) {
  const allTicked = ids.every(selection.isSelected);
  ids.filter((id) => selection.isSelected(id) === allTicked).forEach(selection.toggle);
}

/** The exchanges one arrival led to, newest first, as ordinary exchange rows. */
function Deliveries({
  arrival,
  openId,
  onOpen,
  selection,
  refreshMs,
}: {
  arrival: ArrivalRow;
  openId: string | null;
  onOpen: (id: string) => void;
  selection: ListSelection;
  refreshMs: number;
}) {
  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: keys.exchanges.search(`arrivalId=${arrival.id}`),
    queryFn: () => api.searchExchanges({ arrivalId: arrival.id, offset: 0, limit: DELIVERIES_SHOWN }, { count: false }),
    // With the page, so a delivery that finishes shows here as it does in the header above.
    refetchInterval: (q) => (q.state.status === "error" && q.state.data === undefined ? false : refreshMs || false),
  });
  if (isLoading) return <p className="px-3 py-2 text-[13px] text-ink-500">Loading its exchanges…</p>;
  if (isError) return <LoadError error={error} what="its exchanges" onRetry={() => void refetch()} />;
  const rows = data?.result ?? [];
  if (rows.length === 0)
    return (
      <p className="px-3 py-2 text-[13px] text-ink-500">
        {arrival.onHold > 0 ? "Its deliveries are on hold, waiting for a paused subscription." : "It led to no exchanges."}
      </p>
    );
  const pageIds = rows.map((r) => r.id).filter((id) => selection.selectable?.(id) ?? true);
  const allTicked = pageIds.every((id) => selection.isSelected(id));
  return (
    <div className="rounded-lg border border-ink-100 bg-white">
      <ExchangeList
        rows={rows}
        openId={openId}
        onOpen={onOpen}
        compact
        selection={{
          ...selection,
          enabled: selection.enabled && pageIds.length > 0,
          allOnPage: allTicked,
          toggleAllOnPage: () => toggleTogether(selection, pageIds),
        }}
      />
      {rows.length === DELIVERIES_SHOWN && (
        <p className="border-t border-ink-100 px-3 py-2 text-[13px] text-ink-500">
          Showing the first {DELIVERIES_SHOWN}.{" "}
          <OurPageLink to={`/exchanges?arrivalId=${encodeURIComponent(arrival.id)}`} className="text-ink-800 hover:link">
            See all of them
          </OurPageLink>
        </p>
      )}
    </div>
  );
}
