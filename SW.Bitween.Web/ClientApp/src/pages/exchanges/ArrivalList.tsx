import { clickableRow, clickableRowClass } from "../../components/ui/clickableRow";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, ChevronRight } from "lucide-react";
import { api, type ArrivalKind, type ArrivalRow, type ArrivalStatus } from "../../api";
import { keys } from "../../api/queryKeys";
import { Badge, LoadError } from "../../components/ui/basics";
import { formatDateTime, timeAgo } from "../../lib/dates";
import { ExchangeList, type ListSelection } from "./ExchangeList";
import { OurPageLink } from "./exchangeSource";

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

/**
 * The list grouped by arrival: one row per call, message or file that came in, opening to the
 * exchanges it led to. Those are the ordinary exchange rows, so opening, ticking and retrying them
 * work as on the flat list.
 */
export function ArrivalList({
  rows,
  expanded,
  onToggle,
  openId,
  onOpen,
  selection,
  refreshMs,
}: {
  rows: ArrivalRow[];
  expanded: ReadonlySet<string>;
  onToggle: (id: string) => void;
  openId: string | null;
  onOpen: (id: string) => void;
  selection: ListSelection;
  /** The page's live refresh, so an opened arrival's exchanges keep up with its header. 0 is paused. */
  refreshMs: number;
}) {
  const head = "px-3 py-2 font-medium";
  const cell = "px-3 py-2.5 align-top";
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead>
          <tr className="border-b border-ink-100 text-[11px] font-medium tracking-wide text-ink-500 uppercase">
            <th className="w-10 py-2.5 pl-4" aria-label="Open" />
            <th className={head} title="What came in: the file's name, or its information type, and how it arrived.">
              Arrival
            </th>
            <th className={head} title="The entry point it came through, and the partner it came from when known.">
              From
            </th>
            <th className={head} title="The exchanges it led to that ran a subscription, latest attempt of each.">
              Deliveries
            </th>
            <th className={head} title="The worst of its deliveries: one failure makes the arrival Failed.">
              Status
            </th>
            <th className="py-2 pr-4 pl-3 text-right font-medium" title="When it came in.">
              Received
            </th>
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
                isOpen={isOpen}
                onToggle={() => onToggle(a.id)}
                cell={cell}
                entry={entry}
                openId={openId}
                onOpen={onOpen}
                selection={selection}
                refreshMs={refreshMs}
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
  isOpen,
  onToggle,
  cell,
  entry,
  openId,
  onOpen,
  selection,
  refreshMs,
}: {
  a: ArrivalRow;
  isOpen: boolean;
  onToggle: () => void;
  cell: string;
  entry: string | null;
  openId: string | null;
  onOpen: (id: string) => void;
  selection: ListSelection;
  refreshMs: number;
}) {
  // An exchange from before arrivals has nothing under it: its row opens the exchange itself.
  const single = a.xchangeId;
  const isShown = single ? openId === single : isOpen;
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
        <td className="py-2.5 pl-4 align-top">
          {single ? (
            <span
              className="mt-1.5 ml-1.5 block size-1.5 rounded-full bg-ink-300"
              title="An exchange from before arrivals were recorded. Click the row to open it."
            />
          ) : (
            <button
              type="button"
              aria-label={isOpen ? "Hide its deliveries" : "Show its deliveries"}
              title={isOpen ? "Hide its deliveries" : "Show its deliveries"}
              onClick={(e) => {
                e.stopPropagation();
                onToggle();
              }}
              className="mt-0.5 rounded p-0.5 text-ink-500 hover:bg-ink-100 hover:text-ink-800"
            >
              {isOpen ? <ChevronDown className="size-4" aria-hidden /> : <ChevronRight className="size-4" aria-hidden />}
            </button>
          )}
        </td>
        <td className={`${cell} max-w-[24rem]`}>
          <span className="flex min-w-0 flex-col gap-0.5">
            <span className="truncate font-medium text-ink-800" title={a.inputName ?? undefined}>
              {a.inputName || a.informationTypeCode || "Document"}
            </span>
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
            </span>
          </span>
        </td>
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
        <td className={cell}>
          <DeliveryCounts a={a} />
        </td>
        <td className={cell}>
          <ArrivalStatusBadge status={a.status} />
        </td>
        <td className="py-2.5 pr-4 pl-3 text-right align-top whitespace-nowrap">
          <span className="text-ink-700 tabular-nums" title={formatDateTime(a.receivedOn)}>
            {timeAgo(a.receivedOn)}
          </span>
        </td>
      </tr>
      {isOpen && !single && (
        <tr className="border-b border-ink-100 bg-ink-50/40">
          <td />
          <td colSpan={5} className="py-2 pr-4">
            <Deliveries arrival={a} openId={openId} onOpen={onOpen} selection={selection} refreshMs={refreshMs} />
          </td>
        </tr>
      )}
    </>
  );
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
  const pageIds = rows.map((r) => r.id);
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
          allOnPage: allTicked,
          toggleAllOnPage: () => pageIds.filter((id) => selection.isSelected(id) === allTicked).forEach(selection.toggle),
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
