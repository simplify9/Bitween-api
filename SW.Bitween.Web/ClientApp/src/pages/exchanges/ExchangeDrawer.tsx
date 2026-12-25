import { useMemo, useState, type ReactNode } from "react";
import { Link } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, FileText, Loader2, Play, RotateCcw } from "lucide-react";
import { api, ApiRequestError, type ExchangeDocStage, type ExchangeRow } from "../../api";
import { Badge, Button, InlineNotice, ProblemText } from "../../components/ui/basics";
import { ConfirmDialog } from "../../components/ui/overlays";
import { HighlightedDocument } from "../../components/ui/HighlightedDocument";
import { CopyButton } from "../../components/ui/CopyButton";
import { ExceptionBlock } from "../../components/ui/Exception";
import { formatDateTime, duration } from "../../lib/dates";
import { formatDocument } from "../../lib/documentPreview";
import { useSubscriptionsCache } from "../../components/config/lookups";
import { RetryDialog, type JourneyStage, AutoRetryBadge, isHeldRetry } from "./shared";
import { journeyStages } from "./journey";
import { RetryChain } from "./RetryChain";
import { ExchangeCurl } from "./ExchangeCurl";
import { ExplainFailure } from "./ExplainFailure";
import { hasRetryChain, newestAttempt, retryTreeQuery } from "./retryTree";
import { useExchangeSource } from "./exchangeSource";
import { keys } from "../../api/queryKeys";
import { ArrivalStatusBadge, DeliveryCounts } from "./ArrivalList";

const STAGE_TONES: Record<JourneyStage["state"], { ring: string; badge: ReactNode }> = {
  done: { ring: "border-ok-100", badge: <Badge tone="ok">Done</Badge> },
  bad: { ring: "border-warn-100", badge: <Badge tone="warn">Bad response</Badge> },
  failed: { ring: "border-danger-200", badge: <Badge tone="danger">Failed</Badge> },
  skipped: { ring: "border-ink-100 border-dashed", badge: <Badge>Skipped</Badge> },
  // Spinner and the focus blue, like the list's striped bar: underway, no outcome yet.
  running: {
    ring: "border-focus-400",
    badge: (
      <span className="inline-flex items-center gap-1 rounded-md bg-focus-100 px-2 py-0.5 text-xs font-medium whitespace-nowrap text-ink-800">
        <Loader2 className="size-3 animate-spin text-focus-500" aria-hidden />
        In progress
      </span>
    ),
  },
  notReached: { ring: "border-ink-100", badge: <Badge>Not reached</Badge> },
};

const kb = (bytes: number) => (bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KB`);

function MetaItem({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] font-medium tracking-wide text-ink-500 uppercase">{label}</dt>
      <dd className="mt-0.5 text-[13px] text-ink-800">{children}</dd>
    </div>
  );
}

/**
 * How much of a payload is laid out before it becomes a download instead.
 *
 * The fetch has already happened by this point, so what this avoids is not
 * transfer but wrapping a few million text nodes, which is what actually locks
 * the tab up.
 */
const MAX_PREVIEW_CHARS = 256 * 1024;

/**
 * The active stage's document.
 *
 * Worth its own component because getting it wrong took the whole page with it:
 * the drawer sits in a `<td colSpan>` of an auto-layout table, so the cell sizes
 * to its content and one 4KB line of minified JSON set the width of every row on
 * the page. `overflow-auto` never stood a chance - there was no width for it to
 * overflow. Wrapping is the fix, and laying the payload out is what makes the
 * wrapped result worth reading; `wrap-anywhere` rather than `break-words`
 * because only the former shrinks the cell's intrinsic width, which is the
 * number the table was sizing itself from.
 *
 * Copy and download always carry the payload exactly as it arrived, never the
 * laid-out version - what people paste into a ticket has to be the bytes.
 */
function DocumentPreview({
  name,
  size,
  content,
  loading,
  errored,
  errorMessage,
  onRetry,
}: {
  name: string;
  size: number;
  content: string | undefined;
  loading: boolean;
  errored: boolean;
  /**
   * The server's reason, when it gave one - above all a file the bucket's retention rule has
   * already deleted, which is expected rather than a fault and says so.
   */
  errorMessage?: string | null;
  /** Absent where asking again can't help. */
  onRetry?: () => void;
}) {
  const [raw, setRaw] = useState(false);

  const full = content ?? "";
  const clipped = full.length > MAX_PREVIEW_CHARS;
  const head = clipped ? full.slice(0, MAX_PREVIEW_CHARS) : full;
  const formatted = useMemo(() => (clipped ? null : formatDocument(head)), [clipped, head]);

  const body = loading ? "Loading…" : ((raw ? null : formatted) ?? head);

  // Some records store a size of 0, which reads as a lie sitting next to four
  // kilobytes of visible payload. Once the document is here, measure it.
  const bytes = size || (full === "" ? 0 : new Blob([full]).size);

  const download = () => {
    const url = URL.createObjectURL(new Blob([full], { type: "text/plain" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    URL.revokeObjectURL(url);
  };

  const dark = "rounded-md p-1 text-ink-400 hover:bg-white/10 hover:text-ink-100";

  return (
    <div className="overflow-hidden rounded-lg bg-ink-950">
      <div className="flex items-center gap-1.5 border-b border-white/10 px-3 py-1.5">
        <FileText className="size-3 shrink-0 text-ink-400" aria-hidden />
        <span className="truncate font-mono text-[11px] text-ink-300">{name}</span>
        <span className="shrink-0 font-mono text-[11px] text-ink-400">· {kb(bytes)}</span>
        {!loading && !errored && full !== "" && (
          <div className="ml-auto flex shrink-0 items-center gap-0.5">
            {formatted && (
              <button
                onClick={() => setRaw((r) => !r)}
                title={
                  raw
                    ? "Lay the document out over lines"
                    : "Show the document exactly as it arrived"
                }
                className="rounded-md px-1.5 py-0.5 text-[11px] font-medium text-ink-400 hover:bg-white/10 hover:text-ink-100"
              >
                {raw ? "Formatted" : "Raw"}
              </button>
            )}
            <CopyButton value={full} label="document" className={dark} />
            <button onClick={download} aria-label="Download this document" title="Download this document" className={dark}>
              <Download className="size-3.5" />
            </button>
          </div>
        )}
      </div>
      {/* Coloured only where the document is known to be the format it looks like -
          `formatted` exists because it parsed. Raw is the bytes as they arrived and
          gets no colour, which is the point of asking for it; so does a payload that
          would not parse, where colouring the parts a grammar still recognises would
          dress up the very document someone opened this drawer to find fault with. */}
      {errored && !loading ? (
        // Set apart from the document itself: a server's error text must not read as its content.
        <div role="alert" className="space-y-2 px-3 py-2.5 text-xs text-ink-100">
          {onRetry && <p className="font-medium">Couldn't read this document.</p>}
          <p className="max-h-40 overflow-y-auto text-ink-300 wrap-anywhere">
            {errorMessage ?? "Failed to load this document."}
          </p>
          {onRetry && (
            <Button size="sm" onClick={onRetry}>
              Try again
            </Button>
          )}
        </div>
      ) : (
        <HighlightedDocument
          text={body}
          format={!raw && formatted !== null ? undefined : null}
          onInk
          className="max-h-96 overflow-y-auto px-3 py-2.5 text-[11px] leading-relaxed wrap-anywhere text-ink-100"
        />
      )}
      {clipped && (
        <p className="border-t border-white/10 px-3 py-1.5 text-[11px] text-ink-400">
          Showing the first 256 KB - download the document to read the rest.
        </p>
      )}
    </div>
  );
}

const STAGE_ORDER: ExchangeDocStage[] = ["Input", "Mapped", "Handled"];

/** Answers about a document that another request won't change. */
const GONE_FOR_GOOD = new Set(["FILE_EXPIRED", "FILE_MISSING", "NOT_FOUND"]);

/**
 * The expanded exchange row: the pipeline journey with per-stage documents,
 * the failure (when there is one), full metadata and the retry actions.
 */
export function ExchangeDrawer({ x }: { x: ExchangeRow }) {
  const stages = journeyStages(x);
  const source = useExchangeSource();
  const { partner, listPath } = source;
  const canOperate = source.canRetry;
  const queryClient = useQueryClient();
  // An aggregation's exchange is the roll-up - its payload is the list of links to
  // everything it collected, so it is the one exchange worth offering that drill from. Our wiring:
  // a partner's people neither see it nor may list the subscriptions it is read from.
  const isRollUp =
    useSubscriptionsCache(!partner).data?.find((i) => i.id === x.subscriptionId)?.type === "Aggregation";

  const files: Record<ExchangeDocStage, ExchangeRow["files"]["input"]> = {
    Input: x.files.input,
    Mapped: x.files.mapped,
    Handled: x.files.handled,
  };

  // Default to the furthest stage that produced a document.
  const [stage, setStage] = useState<ExchangeDocStage>(
    [...STAGE_ORDER].reverse().find((s) => files[s]?.key) ?? "Input",
  );
  const activeKey = files[stage]?.key ?? null;
  const {
    data: activeContent,
    isLoading: activeLoading,
    isError: activeErrored,
    error: activeError,
    refetch: reread,
  } = useQuery({
    queryKey: keys.exchanges.document(activeKey),
    queryFn: () => source.readDocument(activeKey!),
    enabled: activeKey !== null,
    // A file the bucket deleted stays deleted; asking again only keeps "Loading…" up for the backoff.
    retry: (failures, error) =>
      !(error instanceof ApiRequestError && GONE_FOR_GOOD.has(error.code)) && failures < 3,
  });

  // The same query the chain below reads, so asking here costs nothing extra - and only asked
  // for at all when the row says there is a chain to read.
  const { data: chain } = useQuery({ ...retryTreeQuery(x.id, source), enabled: hasRetryChain(x) });
  const newest = chain ? newestAttempt(chain, x.id) : null;
  // The list's id filter reaches an id's own retries and roll-up only, not the attempts before it
  // or further down: the family is named in full, up to the newest of a very long chain, which would
  // make an address the server refuses.
  const attempts = chain?.attempts.slice(-150).map((a) => a.id) ?? [];
  const family = [...new Set([x.id, ...attempts, x.aggregationXchangeId ?? x.id])];

  const [confirming, setConfirming] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [startedId, setStartedId] = useState<string | null>(null);

  const invalidate = () => void queryClient.invalidateQueries({ queryKey: keys.exchanges.all });

  const retry = useMutation({
    mutationFn: (reset: boolean) => source.retryExchange(x.id, reset),
    onSuccess: ({ id }) => {
      setConfirming(false);
      setStartedId(id);
      invalidate();
    },
    onError: (e) => {
      setConfirming(false);
      setActionError(e instanceof ApiRequestError ? e.message : "The retry could not be started.");
    },
  });

  const [confirmingRunNow, setConfirmingRunNow] = useState(false);
  const runNow = useMutation({
    mutationFn: () => api.runScheduledRetryNow(x.id),
    onSuccess: () => {
      setStartedId("scheduled");
      invalidate();
      void queryClient.invalidateQueries({ queryKey: keys.scheduledRetries.all });
    },
  });

  return (
    <div className="space-y-4">
      {/* - journey: one card per stage, each opening its document below - */}
      <div>
        <div className="mb-2 flex items-center justify-between gap-2">
          <p className="text-[11px] font-medium tracking-wide text-ink-500 uppercase">Journey and documents</p>
          {!partner && <ExchangeCurl xchangeId={x.id} />}
        </div>
        <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-3">
        {stages.map((s) => {
          const tone = STAGE_TONES[s.state];
          const file = files[s.key];
          const active = !!file?.key && s.key === stage;
          return (
            <div key={s.key} className="flex min-w-0 items-stretch">
              <button
                disabled={!file?.key}
                aria-pressed={active}
                onClick={() => file?.key && setStage(s.key)}
                title={file?.key ? `Show the ${s.key} document` : (s.note ?? "No document")}
                className={`w-full min-w-0 rounded-xl border bg-white px-3 py-2 text-left transition-colors ${tone.ring} ${
                  file?.key
                    ? "cursor-pointer hover:bg-ink-50"
                    : s.state === "running"
                      ? "cursor-default bg-focus-100/40"
                      : "cursor-default bg-ink-50/50 opacity-80"
                } ${active ? "border-crimson-300 ring-2 ring-crimson-100" : ""}`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[13px] font-semibold text-ink-800">{s.label}</span>
                  {tone.badge}
                </div>
                <div className="mt-1 flex items-center gap-1 text-[11px] text-ink-500">
                  {file ? (
                    <>
                      <FileText className="size-3 shrink-0 text-ink-300" aria-hidden />
                      <span className="truncate font-mono">{file.name}</span>
                      <span className="shrink-0 text-ink-500">· {kb(file.size)}</span>
                    </>
                  ) : (
                    <span className={s.state === "running" ? "text-ink-700" : "text-ink-500"}>
                      {s.state === "running" ? `${s.note}. Its document shows here when it finishes.` : (s.note ?? "No document")}
                    </span>
                  )}
                </div>
              </button>
            </div>
          );
        })}
        </div>
      </div>

      {/* - active stage document - */}
      {activeKey && (
        <DocumentPreview
          name={files[stage]?.name ?? "document"}
          size={files[stage]?.size ?? 0}
          content={activeContent}
          loading={activeLoading}
          errored={activeErrored}
          errorMessage={activeError instanceof ApiRequestError ? activeError.message : null}
          onRetry={
            activeError instanceof ApiRequestError && GONE_FOR_GOOD.has(activeError.code) ? undefined : () => void reread()
          }
        />
      )}

      {/* - failure - */}
      {/* Explain sits on the error itself, where the eye already is; any viewer may ask, it changes nothing. */}
      {x.exception && (
        <ExceptionBlock
          text={x.exception}
          action={!partner && (x.status === "failed" || x.status === "badResponse") && <ExplainFailure xchangeId={x.id} />}
        />
      )}

      {/* - delivered, with a file that could not be stored - */}
      {x.warning && (
        <InlineNotice>
          <span className="block whitespace-pre-line">{x.warning}</span>
          <span className="mt-1 block text-warn-700">
            Nothing to retry: the partner has the document. Only Bitween's copy of the file is missing.
          </span>
        </InlineNotice>
      )}

      {/* - actions: right under what went wrong, where someone deciding what to do is already looking - */}
      {canOperate && (
        <div className="flex flex-wrap items-center gap-2">
          {startedId ? (
            <p className="text-[13px] text-ok-600">
              ✓ Retry started{startedId !== "scheduled" && <> - the new attempt is in the retry chain below</>}
            </p>
          ) : x.scheduledRetryOn ? (
            <>
              <AutoRetryBadge on={x.scheduledRetryOn} />
              <span className="text-[13px] text-ink-500">
                {isHeldRetry(x.scheduledRetryOn)
                  ? "until the subscription succeeds"
                  : `scheduled for ${formatDateTime(x.scheduledRetryOn)}`}
              </span>
              {/* Ours to hurry along, not a partner's. */}
              {!partner && (
                <Button size="sm" onClick={() => setConfirmingRunNow(true)}>
                  <Play className="size-3.5" aria-hidden />
                  Run now
                </Button>
              )}
            </>
          ) : (
            (x.status === "failed" || x.status === "badResponse") &&
            /* An exchange is retried at most once, so a spent one offers the way on to the
               attempt that can be retried instead of a button that would be refused. */
            (x.hasRetry ? (
              <>
                <Badge tone="neutral" title="An exchange is only retried once, so that its attempts stay a single chain">
                  Already retried
                </Badge>
                {newest && newest.id !== x.id && (
                  <Link
                    to={`${listPath}?ids=${encodeURIComponent(newest.id)}`}
                    className="text-[13px] font-medium text-ink-700 hover:link"
                  >
                    Open the newest attempt to retry from there
                  </Link>
                )}
              </>
            ) : (
              <Button size="sm" onClick={() => setConfirming(true)}>
                <RotateCcw className="size-3.5" aria-hidden />
                Retry…
              </Button>
            ))
          )}
          {actionError && <ProblemText>{actionError}</ProblemText>}
        </div>
      )}

      {/* A bad response can come without error text: then Explain has no error box to sit on. */}
      {!partner && !x.exception && (x.status === "failed" || x.status === "badResponse") && (
        <div className="flex items-center gap-2">
          <ExplainFailure xchangeId={x.id} />
        </div>
      )}

      {/* - the attempts this exchange belongs to, when it belongs to any - */}
      {hasRetryChain(x) && <RetryChain id={x.id} />}

      {/* - metadata - */}
      <dl className="grid grid-cols-2 gap-x-6 gap-y-3">
        {/* The id lives here rather than in the row: it identifies a record you
            have already found, so it earns its place next to the other
            copy-and-paste metadata, not in the scanning path. */}
        <MetaItem label="Exchange id">
          {/* One line, cut short with the whole id on hover and the copy button beside it: breaking it
              anywhere left a lone character on a line of its own. */}
          <span className="flex min-w-0 items-center gap-0.5">
            <span className="min-w-0 truncate font-mono text-xs text-ink-700" title={x.id}>
              {x.id}
            </span>
            <CopyButton value={x.id} label="exchange id" />
          </span>
        </MetaItem>
        <MetaItem label="Started">{formatDateTime(x.startedOn)}</MetaItem>
        <MetaItem label="Finished">
          {x.finishedOn ? (
            <>
              {formatDateTime(x.finishedOn)}
              <span className="text-ink-500"> · {duration(x.startedOn, x.finishedOn)}</span>
            </>
          ) : (
            "Still processing"
          )}
        </MetaItem>
        <MetaItem label="Correlation id">
          {x.correlationId ? (
            <span className="inline-flex items-center gap-0.5">
              <Link
                to={`${listPath}?correlationId=${encodeURIComponent(x.correlationId)}`}
                title="Show every exchange with this correlation id"
                className="font-mono text-xs break-all text-ink-700 hover:link"
              >
                {x.correlationId}
              </Link>
              <CopyButton value={x.correlationId} label="correlation id" />
            </span>
          ) : (
            <span className="text-ink-500">-</span>
          )}
        </MetaItem>
        {x.arrivalId && !partner && <ArrivalMeta arrivalId={x.arrivalId} listPath={listPath} />}
        <MetaItem label="Related">
          <Link
            to={`${listPath}?ids=${encodeURIComponent(family.join(","))}`}
            className="text-[13px] font-medium text-ink-700 hover:link"
          >
            {partner ? "Its retries" : <>Retries &amp; aggregation family</>}
          </Link>
        </MetaItem>
        {isRollUp && (
          <MetaItem label="Rolled up">
            {/* The Id filter matches AggregationXchangeId as well as Id, so this one
                link is already the list of everything collected into this exchange -
                what was missing was anything saying so from the roll-up's own side. */}
            <Link
              to={`/exchanges?ids=${encodeURIComponent(x.id)}`}
              title="Every exchange rolled up into this one, listed beside it."
              className="text-[13px] font-medium text-ink-700 hover:link"
            >
              The exchanges this collected
            </Link>
          </MetaItem>
        )}
        {x.aggregationXchangeId && (
          <MetaItem label="Aggregated into">
            <Link
              to={`/exchanges?ids=${encodeURIComponent(x.aggregationXchangeId)}`}
              className="font-mono text-xs text-ink-700 hover:link"
            >
              {x.aggregationXchangeId}
            </Link>
          </MetaItem>
        )}
        {x.promotedProperties && Object.keys(x.promotedProperties).length > 0 && (
          <MetaItem label="Promoted properties">
            <span className="flex flex-wrap gap-1">
              {Object.entries(x.promotedProperties).map(([k, v]) => (
                <code key={k} className="rounded bg-ink-100 px-1.5 py-0.5 font-mono text-[11px] text-ink-700">
                  {k}={v}
                </code>
              ))}
            </span>
          </MetaItem>
        )}
        {x.sourceXchangeId && (
          <MetaItem label="Response to">
            <Link
              to={`/exchanges?ids=${encodeURIComponent(x.sourceXchangeId)}`}
              title="The exchange whose delivery got the response this one runs on. Its input is the original document the source values were read from."
              className="font-mono text-xs text-ink-700 hover:link"
            >
              {x.sourceXchangeId}
            </Link>
          </MetaItem>
        )}
        {x.sourceValues && Object.keys(x.sourceValues).length > 0 && (
          <MetaItem label="Source values">
            <span
              className="flex flex-wrap gap-1"
              title="Read from the original document (the input of the exchange above), by path, when this exchange was created - what {{source.…}} and Original mapping rules use"
            >
              {Object.entries(x.sourceValues).map(([k, v]) => (
                <code key={k} className="rounded bg-ink-100 px-1.5 py-0.5 font-mono text-[11px] text-ink-700">
                  {k}={v ?? "-"}
                </code>
              ))}
            </span>
          </MetaItem>
        )}
      </dl>


      {confirming && (
        <RetryDialog
          count={1}
          chooseReset={source.canChooseReset}
          busy={retry.isPending}
          onConfirm={(reset) => retry.mutate(reset)}
          onClose={() => setConfirming(false)}
        />
      )}

      {confirmingRunNow && (
        <ConfirmDialog
          title="Run this retry now?"
          body={`The scheduled auto-retry for ${x.id} runs immediately instead of waiting for its slot.`}
          confirmLabel="Run now"
          onConfirm={() => runNow.mutateAsync()}
          onClose={() => setConfirmingRunNow(false)}
        />
      )}
    </div>
  );
}

/**
 * What the exchange came from: the call, message or file, with how all its deliveries went, and a
 * link to the list of them. Our team's only.
 */
function ArrivalMeta({ arrivalId, listPath }: { arrivalId: string; listPath: string }) {
  const { data, isError } = useQuery({
    queryKey: keys.exchanges.arrival(arrivalId),
    queryFn: () => api.getArrival(arrivalId),
    // Asked again while a delivery can still change how it went; settled ones stay as they are.
    refetchInterval: (q) => (q.state.data?.status === "Processing" || q.state.data?.status === "OnHold" ? 15_000 : false),
  });
  return (
    <MetaItem label="Arrival">
      {data ? (
        <span className="flex flex-col gap-1">
          <span className="flex flex-wrap items-center gap-1.5">
            <ArrivalStatusBadge status={data.status} />
            <DeliveryCounts a={data} />
          </span>
          <span className="text-xs text-ink-500">
            {data.entryName ?? "Came in"} · {formatDateTime(data.receivedOn)}
          </span>
          <Link
            to={`${listPath}?arrivalId=${encodeURIComponent(arrivalId)}`}
            title="Every exchange this arrival led to: its deliveries, their retries and the responses after them"
            className="text-[13px] font-medium text-ink-700 hover:link"
          >
            All its exchanges
          </Link>
        </span>
      ) : isError ? (
        <Link
          to={`${listPath}?arrivalId=${encodeURIComponent(arrivalId)}`}
          title="Its summary couldn't be loaded; the list of its exchanges may still open"
          className="text-[13px] font-medium text-ink-700 hover:link"
        >
          Couldn't load it - see its exchanges
        </Link>
      ) : (
        <span className="text-ink-500">Loading…</span>
      )}
    </MetaItem>
  );
}
