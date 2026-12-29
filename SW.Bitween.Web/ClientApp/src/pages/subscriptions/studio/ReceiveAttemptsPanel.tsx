import { useState } from "react";
import { Link } from "react-router";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUpRight, Check, ChevronDown, ChevronRight, Copy } from "lucide-react";
import { api, type ReceiveAttemptRow, type ReceiveOutcome } from "../../../api";
import { Badge, Button, EmptyState, FormError, LoadingBlock } from "../../../components/ui/basics";
import { Can } from "../../../auth/guards";
import { ConfirmDialog } from "../../../components/ui/overlays";
import { Select } from "../../../components/ui/forms";
import { Pagination } from "../../../components/ui/Pagination";
import { Table } from "../../../components/ui/Table";
import { PromotedProps } from "../../../components/config/shared";
import { StatusBadge } from "../../exchanges/shared";
import { formatDateTime, timeAgo } from "../../../lib/dates";
import { keys } from "../../../api/queryKeys";
import { summarizeException } from "../../../lib/exceptionSummary";

const PAGE_SIZE = 25;

/**
 * Both scheduled types write into the same history, so this panel serves both - but a
 * receiver "checks for new data" and an aggregation "rolls up what its source produced",
 * and one set of words cannot honestly describe both. The outcomes underneath are the
 * same three; only what they mean to a person changes.
 */
export type AttemptKind = "receiving" | "aggregation";

const WORDING: Record<
  AttemptKind,
  {
    description: string;
    empty: string;
    emptyHint: string;
    exchangeHeader: string;
    exchangeHint: string;
    resultHint: string;
    failed: string;
    failedHint: string;
    nothing: string;
    nothingHint: string;
    outcomes: { value: string; label: string }[];
  }
> = {
  receiving: {
    description: "Every time the job checked its source - what it found, and which route each item went to.",
    empty: "No checks recorded yet",
    emptyHint: "The job hasn't checked its source since this history started being kept.",
    exchangeHeader: "Exchange",
    exchangeHint: "The exchanges this run created, one per document it received.",
    resultHint: "What the run found when it checked its source.",
    failed: "Couldn't check",
    failedHint: "The run could not reach or read its source - no documents were received.",
    nothing: "Nothing new",
    nothingHint: "Checked for new data - there was nothing to receive this time.",
    outcomes: [
      { value: "", label: "All" },
      { value: "Failed", label: "Couldn't check" },
      { value: "NoNewData", label: "Nothing new" },
      { value: "Received", label: "Received data" },
    ],
  },
  aggregation: {
    description: "Every time this aggregation ran - whether it had anything to collect, and the exchange it produced.",
    empty: "No runs recorded yet",
    emptyHint: "This aggregation hasn't run since this history started being kept.",
    exchangeHeader: "Roll-up",
    exchangeHint: "The single exchange this run produced. Opening it also lists everything it collected.",
    resultHint: "Whether the run found anything outstanding to roll up.",
    failed: "Couldn't run",
    failedHint: "The run threw before it finished - nothing was rolled up.",
    nothing: "Nothing to roll up",
    nothingHint: "Ran, but the source had no new successful exchanges waiting. No exchange is created for an empty period.",
    outcomes: [
      { value: "", label: "All" },
      { value: "Failed", label: "Couldn't run" },
      { value: "NoNewData", label: "Nothing to roll up" },
      { value: "Received", label: "Rolled up" },
    ],
  },
};

function CopyErrorButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={async (e) => {
        e.stopPropagation();
        await navigator.clipboard.writeText(text);
        setCopied(true);
        setTimeout(() => setCopied(false), 1400);
      }}
      title="Copy full error"
      aria-label={copied ? "Copied" : "Copy full error"}
      className="shrink-0 rounded p-0.5 text-ink-500 hover:bg-ink-100 hover:text-ink-700"
    >
      {copied ? <Check className="size-3" /> : <Copy className="size-3" />}
    </button>
  );
}

/** A run that names the items it could not take: what that was, and why, per item. */
const ITEMS = /^SW\.Bitween\.(ReceiverPartlyFailed|NoRouteForItems)Exception: (\d+) item\(s\) ([^\n]*):\n/;

function itemsNotTaken(error: string): { label: string; message: string } | null {
  const text = error.replace(/\r\n/g, "\n");
  const m = ITEMS.exec(text);
  if (!m) return null;
  const count = Number(m[2]);
  const rest = text.slice(m[0].length).split("\n");
  const trace = rest.findIndex((line) => /^\s*(at |---)/.test(line));
  const what =
    m[1] === "ReceiverPartlyFailed" ? "left at the source" : m[3].includes("skipped") ? "skipped: no route" : "left: no route";
  return {
    label: `${count} item${count === 1 ? "" : "s"} ${what}`,
    message: rest.slice(0, trace < 0 ? rest.length : trace).filter(Boolean).join("; "),
  };
}

/** The message in plain words; the whole record, trace and all, only when opened or copied. */
function ErrorText({ text, message }: { text: string; message: string }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <span className="flex items-start gap-1">
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setExpanded((v) => !v);
        }}
        aria-label={expanded ? "Collapse error" : "Expand error"}
        aria-expanded={expanded}
        className="mt-0.5 shrink-0 text-ink-500 hover:text-ink-700"
      >
        {expanded ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}
      </button>
      {expanded ? (
        <pre className="max-h-48 max-w-md overflow-auto font-mono text-[11px] whitespace-pre-wrap text-danger-700">
          {text}
        </pre>
      ) : (
        <span className="block max-w-md truncate text-[12px] text-danger-700" title={message}>
          {message}
        </span>
      )}
      <CopyErrorButton text={text} />
    </span>
  );
}

function AttemptResult({ attempt, kind }: { attempt: ReceiveAttemptRow; kind: AttemptKind }) {
  const w = WORDING[kind];
  if (attempt.outcome === "Failed") {
    const items = attempt.errorMessage ? itemsNotTaken(attempt.errorMessage) : null;
    return (
      <span className="flex flex-col items-start gap-0.5">
        <Badge tone="danger" title={items ? "The run failed for these. Anything else it read was taken as usual." : w.failedHint}>
          {items?.label ?? w.failed}
        </Badge>
        {attempt.errorMessage && (
          <ErrorText
            text={attempt.errorMessage}
            message={items?.message || summarizeException(attempt.errorMessage).summary}
          />
        )}
      </span>
    );
  }
  const unrouted = attempt.unrouted.length > 0 && (
    <Badge tone="warn" title={`No route took these, so they weren't delivered: ${attempt.unrouted.join(", ")}`}>
      {attempt.unrouted.length} with no route
    </Badge>
  );
  if (attempt.outcome === "NoNewData")
    return unrouted ? <span className="flex flex-col items-start gap-0.5">{unrouted}</span> : <Badge title={w.nothingHint}>{w.nothing}</Badge>;
  // No count for an aggregation: the attempt holds the one roll-up it made, not the number
  // of exchanges that went into it - saying "Rolled up 1" would be a plain lie. The link in
  // the next column opens the roll-up together with everything it collected.
  if (kind === "aggregation")
    return (
      <span className="text-ink-800" title="Collected everything outstanding into one exchange.">
        Rolled up
      </span>
    );
  return (
    <span className="flex flex-col items-start gap-0.5">
      <span className="text-ink-800" title="Each delivery is one item taken by one route, so an item two routes took counts twice.">
        {attempt.exchanges.length} deliver{attempt.exchanges.length === 1 ? "y" : "ies"}
      </span>
      {unrouted}
    </span>
  );
}

/**
 * A single poll can pick up dozens of documents, and each one is a line here. Uncapped,
 * one busy run makes a row taller than the screen while its When and Result cells stay
 * two short lines - so the column is capped and the rest is one click away.
 */
const EXCHANGES_SHOWN = 5;

function AttemptExchanges({
  attemptId,
  exchanges,
}: {
  attemptId: number;
  exchanges: ReceiveAttemptRow["exchanges"];
}) {
  if (exchanges.length === 0) return <span className="text-ink-500">-</span>;

  const hidden = exchanges.length - EXCHANGES_SHOWN;
  return (
    <span className="flex flex-col items-start gap-1">
      {exchanges.slice(0, EXCHANGES_SHOWN).map((x) => (
        <Link
          key={x.id}
          to={`/exchanges?ids=${encodeURIComponent(x.id)}`}
          onClick={(e) => e.stopPropagation()}
          className="flex items-center gap-1.5 hover:opacity-70"
        >
          <PromotedProps properties={x.promotedProperties} fallbackId={x.id} />
          <StatusBadge status={x.status} />
          {x.subscriptionName && (
            <span className="text-[11px] text-ink-500" title="The route's subscription it went to">
              → {x.subscriptionName}
            </span>
          )}
        </Link>
      ))}
      {hidden > 0 && (
        // One parameter whatever the run picked up: the server reads the run's own list of the
        // exchanges it created, so this never has to spell them into the URL.
        <Link
          to={`/exchanges?receiveAttemptId=${attemptId}`}
          onClick={(e) => e.stopPropagation()}
          className="flex items-center gap-1 text-[11px] font-medium link"
        >
          View all {exchanges.length} in Exchanges
          <ArrowUpRight className="size-3" />
        </Link>
      )}
    </span>
  );
}

/**
 * Every time a Receiving subscription checked for new data - replaces the old pairing of
 * the scheduler's own run history (Quartz vocabulary an operator has no reason to know,
 * and which always reports success even when the receive step itself failed) next to a
 * capped 8-row exchange glance. One row per run regardless of what it found, so a poll
 * that couldn't even connect shows up here just as much as one that produced an exchange -
 * "Exchanges" as a title would undersell the rows that have none.
 */
/**
 * Where a receiver that keeps a bookmark last got to - the next run takes only what came after it -
 * with a way to forget it and take everything again. Shown only when there is one.
 */
export function BookmarkLine({ subscriptionId, scheduledJobId }: { subscriptionId: number; scheduledJobId?: number }) {
  const queryClient = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const key = [...keys.subscriptions.bookmark(subscriptionId), scheduledJobId ?? null];
  const bookmark = useQuery({
    queryKey: key,
    queryFn: () => api.getBookmark(subscriptionId, scheduledJobId),
  });
  const forget = useMutation({
    mutationFn: () => api.forgetBookmark(subscriptionId, scheduledJobId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: keys.subscriptions.bookmark(subscriptionId) }),
  });
  const b = bookmark.data;
  if (!b?.value) return null;
  return (
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-ink-200 bg-ink-50 px-3 py-2 text-[13px]">
      <span className="min-w-0 text-ink-600">
        Next run starts after <code className="font-mono text-xs break-all text-ink-800">{b.value}</code>
        {b.updatedOn && <span className="text-ink-500"> · moved {timeAgo(b.updatedOn)}</span>}
      </span>
      <Can permission="subscriptions.operate">
        <Button className="!h-7 text-[12px]" onClick={() => setConfirming(true)}>Forget bookmark</Button>
      </Can>
      <FormError>{forget.error?.message}</FormError>
      {confirming && (
        <ConfirmDialog
          title="Forget the bookmark?"
          body="The next run takes everything the source has again, from the beginning, so records already received will be received again."
          confirmLabel="Forget bookmark"
          onConfirm={async () => {
            await forget.mutateAsync();
          }}
          onClose={() => setConfirming(false)}
        />
      )}
    </div>
  );
}

export function ReceiveAttemptsPanel({
  subscriptionId,
  scheduledJobId,
  kind,
}: {
  subscriptionId: number;
  /** A scheduled job's own runs, which every one of its routes shares. */
  scheduledJobId?: number;
  kind: AttemptKind;
}) {
  const w = WORDING[kind];
  const [outcome, setOutcome] = useState<ReceiveOutcome | null>(null);
  const [offset, setOffset] = useState(0);

  const attempts = useQuery({
    queryKey: keys.subscriptions.receiveAttempts(subscriptionId, { outcome, offset, scheduledJobId }),
    queryFn: () => api.searchReceiveAttempts(subscriptionId, { outcome, offset, limit: PAGE_SIZE, scheduledJobId }),
    placeholderData: keepPreviousData,
  });

  const rows = attempts.data?.result ?? [];
  const total = attempts.data?.total ?? 0;

  return (
    <div>
      {kind === "receiving" && subscriptionId > 0 && <BookmarkLine subscriptionId={subscriptionId} scheduledJobId={scheduledJobId} />}
      <div className="mb-3 flex items-start justify-between gap-3">
        <div>
          <h2 className="text-[15px] font-semibold text-ink-900">Runs</h2>
          <p className="mt-0.5 text-[13px] text-ink-500">{w.description}</p>
        </div>
        <div className="w-44 shrink-0">
          <Select
            aria-label="Filter by result"
            className="!h-8 text-[13px]"
            value={outcome ?? ""}
            onChange={(e) => {
              setOutcome((e.target.value || null) as ReceiveOutcome | null);
              setOffset(0);
            }}
            options={w.outcomes}
          />
        </div>
      </div>

      {attempts.isPending ? (
        <LoadingBlock label="Loading runs…" />
      ) : rows.length === 0 ? (
        <EmptyState title={outcome ? "Nothing matches" : w.empty}>
          {outcome ? "Try a different filter." : w.emptyHint}
        </EmptyState>
      ) : (
        <Table
          rows={rows}
          rowKey={(a) => a.id}
          minWidth="min-w-160"
          footer={
            <Pagination offset={offset} limit={PAGE_SIZE} total={total} onOffsetChange={setOffset} />
          }
          columns={[
            {
              header: "When",
              headerTitle: "When the run started. Hover a value for the exact time.",
              cell: (a) => (
                <span title={formatDateTime(a.startedOn)} className="text-ink-800">
                  {timeAgo(a.startedOn)}
                </span>
              ),
            },
            {
              header: "Result",
              headerTitle: w.resultHint,
              cell: (a) => <AttemptResult attempt={a} kind={kind} />,
            },
            {
              header: w.exchangeHeader,
              headerTitle: w.exchangeHint,
              cell: (a) => <AttemptExchanges attemptId={a.id} exchanges={a.exchanges} />,
            },
          ]}
        />
      )}
    </div>
  );
}
