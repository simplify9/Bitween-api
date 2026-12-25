import { useState } from "react";
import { ArrowRight, Check, Copy } from "lucide-react";
import type { BulkRetryPlan, ExchangeRow, ExchangeStatus } from "../../api";
import { Badge, Button } from "../../components/ui/basics";
import { PromotedProps } from "../../components/config/shared";
import { namesSomething } from "../../components/config/subscriptionLabels";
import { Checkbox } from "../../components/ui/forms";
import { Dialog } from "../../components/ui/overlays";
import { STATUS_LABELS, journeyStages } from "./journey";
import { timeUntil } from "../../lib/dates";

export function StatusBadge({ status }: { status: ExchangeStatus }) {
  const tone =
    status === "success"
      ? ("ok" as const)
      : status === "failed"
        ? ("danger" as const)
        : status === "badResponse"
          ? ("warn" as const)
          : ("neutral" as const);
  return <Badge tone={tone}>{STATUS_LABELS[status]}</Badge>;
}

/** A retry a group holds is stored as due in the year 9999 (`DelayedRetry.HeldOn`): no time to count down to. */
export const isHeldRetry = (on: string) => new Date(on).getUTCFullYear() >= 9999;

export function AutoRetryBadge({ on, title }: { on: string; title?: string }) {
  return isHeldRetry(on) ? (
    <Badge tone="warn" title="Its retry is held until the subscription succeeds">
      Held
    </Badge>
  ) : (
    <Badge tone="warn" title={title}>
      Auto-retry {timeUntil(on)}
    </Badge>
  );
}

/**
 * Beside the status of an exchange with a warning: delivered, while a file of it could not be
 * stored. The whole warning is on hover; the drawer spells it out.
 */
export function WarningBadge({ warning }: { warning: string | null }) {
  if (!warning) return null;
  return (
    <Badge tone="warn" title={warning}>
      File not stored
    </Badge>
  );
}

// --- The pipeline journey ---

export type StageState = "done" | "bad" | "failed" | "skipped" | "running" | "notReached";

export interface JourneyStage {
  key: "Input" | "Mapped" | "Handled";
  label: string;
  state: StageState;
  note?: string;
}


const STRIP_COLORS: Record<StageState, string> = {
  done: "bg-ok-600",
  bad: "bg-warn-400",
  failed: "bg-danger-600",
  skipped: "bg-ink-200",
  running: "journey-running",
  notReached: "bg-ink-100",
};

/** Compact three-segment pipeline indicator for list rows. */
export function JourneyStrip({ x }: { x: ExchangeRow }) {
  const stages = journeyStages(x);
  return (
    <span className="inline-flex w-24 items-center gap-0.5" aria-hidden>
      {stages.map((s) => (
        <span
          key={s.key}
          title={`${s.label}: ${s.note ?? s.state}`}
          className={`h-1.5 flex-1 first:rounded-l-full last:rounded-r-full ${STRIP_COLORS[s.state]}`}
        />
      ))}
    </span>
  );
}

/** A full exchange id - mono, never truncated, click to copy. */
export function XchangeId({ id, className = "" }: { id: string; className?: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async (e: React.MouseEvent) => {
    e.stopPropagation();
    await navigator.clipboard.writeText(id);
    setCopied(true);
    setTimeout(() => setCopied(false), 1400);
  };
  return (
    <button
      onClick={copy}
      title="Copy exchange id"
      className={`group inline-flex items-center gap-1 font-mono text-xs text-ink-700 hover:text-ink-900 ${className}`}
    >
      {id}
      {copied ? (
        <Check className="size-3 text-ok-600" aria-hidden />
      ) : (
        <Copy className="size-3 text-ink-300 opacity-0 transition-opacity group-hover:opacity-100" aria-hidden />
      )}
    </button>
  );
}

/**
 * How the plan lists name an exchange: the promoted properties the exchange list names it by,
 * and enough of the id to tell two of them apart.
 *
 * The id stays because a substitution puts two exchanges side by side, and an information type
 * whose promoted paths resolved to nothing gives both of them the same chips - "trackingNo= →
 * trackingNo=" says which fields exist and nothing about which exchanges these are.
 */
function ExchangeIdentity({
  id,
  properties,
}: {
  id: string;
  properties: Record<string, string | null> | null;
}) {
  // Properties that carry no values name nothing, so they are left out entirely rather than
  // shown as a row of empty chips next to an identical row of empty chips.
  if (!namesSomething(properties))
    return (
      <span className="min-w-0 truncate font-mono text-[11px] text-ink-500" title={id}>
        {id}
      </span>
    );

  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <PromotedProps properties={properties} max={2} />
      <span className="shrink-0 font-mono text-[11px] text-ink-500" title={id}>
        {id.slice(0, 8)}…
      </span>
    </span>
  );
}

/** The rest of a list the plan names only the first of: a selection of hundreds of thousands. */
function MoreNotListed({ listed, count }: { listed: number; count: number }) {
  if (count <= listed) return null;
  return (
    <li className="text-[11px] text-ink-500" title="The plan names the first ones only">
      …and {(count - listed).toLocaleString()} more
    </li>
  );
}

/**
 * Shared confirm for single and bulk retries - carries the "reset adapter properties" choice
 * that decides whether the retry re-resolves config.
 *
 * A bulk retry also passes the `plan` the server worked out for the same selection, because a
 * selection is rarely just itself: exchanges already retried hand over to their newest attempt,
 * ones that have since succeeded drop out, and two selections in one chain come to the same
 * attempt. All of that is shown before anyone commits, since a retry cannot be taken back.
 *
 * A bulk retry runs in the background once it takes more than a few seconds, so the dialog can be
 * closed while it runs; `progress` says how far it has got meanwhile, as the header does.
 */
export function RetryDialog({
  count,
  plan,
  planLoading = false,
  busy,
  progress = null,
  error = null,
  onConfirm,
  onResetChange,
  chooseReset = true,
  onClose,
}: {
  count: number;
  /** Bulk retries only - a single retry has nothing to resolve. */
  plan?: BulkRetryPlan | null;
  planLoading?: boolean;
  busy: boolean;
  /** A bulk retry under way in the background: the attempts dealt with so far, of all that will run. */
  progress?: { done: number; total: number } | null;
  /** Why the retry stopped, when it did. */
  error?: string | null;
  onConfirm: (reset: boolean) => void;
  /**
   * Bulk retries only: the plan depends on this choice - re-resolving properties is impossible
   * for an exchange whose subscription is gone - so the caller has to be able to ask again.
   */
  onResetChange?: (reset: boolean) => void;
  /** Whether the current settings may be chosen instead of the captured ones; a partner's always uses them. */
  chooseReset?: boolean;
  onClose: () => void;
}) {
  const [reset, setReset] = useState(false);
  const bulk = count !== 1;
  const nothingToDo = plan != null && !plan.overLimit && plan.willRetry === 0;
  // Several ticked attempts of one chain come to the same newest one, and the plan says so once
  // for each. Listed once here, and not as something that "runs instead" when it is skipped.
  const skipped = plan ? [...new Map(plan.skipped.map((s) => [s.id, s])).values()] : [];
  const skippedCount = plan ? plan.skippedCount - (plan.skipped.length - skipped.length) : 0;
  const skippedIds = new Set(skipped.map((s) => s.id));
  const substituted = plan ? plan.substituted.filter((s) => !skippedIds.has(s.retryId)) : [];
  const substitutedCount = plan ? plan.substitutedCount - (plan.substituted.length - substituted.length) : 0;

  return (
    <Dialog
      title={count === 1 ? "Retry this exchange?" : `Retry ${count.toLocaleString()} exchanges?`}
      onClose={onClose}
    >
      <div className="space-y-4">
        {plan?.overLimit ? (
          <p className="text-sm text-ink-600">
            {plan.selected.toLocaleString()} exchanges match this filter, which is more than the{" "}
            {plan.maxSelection.toLocaleString()} one retry can work through. Narrow the filter - by
            status, partner or date - and retry the rest after.
          </p>
        ) : (
          <>
            <p className="text-sm text-ink-600">
              {bulk && planLoading
                ? "Working out what will run…"
                : plan
                  ? plan.willRetry === 0
                    ? "Nothing here can be retried."
                    : `${plan.willRetry.toLocaleString()} ${
                        plan.willRetry === 1 ? "exchange" : "exchanges"
                      } will run again - the original input document goes back through the pipeline as a new exchange.`
                  : `The original input document${count === 1 ? "" : "s"} will run through the pipeline again as ${
                      count === 1 ? "a new exchange" : "new exchanges"
                    }.`}
            </p>

            {plan != null && plan.willRetry > plan.limit && !progress && (
              <p className="text-sm text-ink-600">
                A retry this size runs in the background. You can close this and keep working: the top bar
                shows how far it has got, with Cancel.
              </p>
            )}

            {progress && (
              <div>
                <p className="text-sm text-ink-700">
                  {progress.done.toLocaleString()} of {progress.total.toLocaleString()} done… You can close this:
                  it carries on, and the top bar has Cancel.
                </p>
                <div
                  role="progressbar"
                  aria-label="How far it has got"
                  aria-valuemin={0}
                  aria-valuemax={progress.total}
                  aria-valuenow={progress.done}
                  className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-ink-100"
                >
                  <div
                    className="h-full rounded-full bg-ink-700 transition-[width]"
                    style={{ width: `${progress.total ? (progress.done / progress.total) * 100 : 0}%` }}
                  />
                </div>
              </div>
            )}

            {plan != null && substitutedCount > 0 && (
              <div className="rounded-lg border border-ink-200 bg-ink-50/60 px-3 py-2">
                <p className="text-[13px] text-ink-700">
                  <strong className="font-semibold">{substitutedCount.toLocaleString()}</strong> of
                  these {substitutedCount === 1 ? "has" : "have"} already been retried. An
                  exchange is only retried once, so{" "}
                  {substitutedCount === 1 ? "its newest attempt runs" : "their newest attempts run"}{" "}
                  instead.
                </p>
                <details className="mt-1.5">
                  <summary className="cursor-pointer text-xs font-medium text-ink-500 hover:text-ink-700">
                    Show which
                  </summary>
                  <ul className="mt-1.5 max-h-40 space-y-1.5 overflow-y-auto">
                    {substituted.map((s) => (
                      <li key={s.selectedId} className="flex items-center gap-1.5">
                        <ExchangeIdentity id={s.selectedId} properties={plan.properties[s.selectedId] ?? null} />
                        <ArrowRight className="size-3 shrink-0 text-ink-500" aria-hidden />
                        <ExchangeIdentity id={s.retryId} properties={plan.properties[s.retryId] ?? null} />
                      </li>
                    ))}
                    <MoreNotListed listed={substituted.length} count={substitutedCount} />
                  </ul>
                </details>
              </div>
            )}

            {plan != null && skippedCount > 0 && (
              <div className="rounded-lg border border-ink-200 bg-ink-50/60 px-3 py-2">
                <p className="text-[13px] text-ink-700">
                  <strong className="font-semibold">{skippedCount.toLocaleString()}</strong>{" "}
                  will be skipped.
                </p>
                <details className="mt-1.5">
                  <summary className="cursor-pointer text-xs font-medium text-ink-500 hover:text-ink-700">
                    Show why
                  </summary>
                  <ul className="mt-1.5 max-h-40 space-y-1 overflow-y-auto">
                    {skipped.map((s) => (
                      <li key={s.id} className="flex flex-wrap items-center gap-1.5 text-[11px] text-ink-600">
                        <ExchangeIdentity id={s.id} properties={plan.properties[s.id] ?? null} />
                        <span>- {s.reason}</span>
                      </li>
                    ))}
                    <MoreNotListed listed={skipped.length} count={skippedCount} />
                  </ul>
                </details>
              </div>
            )}

            {/* Not once it's under way: it keeps the choice it started with. */}
            {!progress && chooseReset && (
              <Checkbox
                label="Re-resolve adapter properties"
                description="Use the subscription's current configuration instead of the values captured when the exchange first ran."
                checked={reset}
                onChange={(e) => {
                  setReset(e.target.checked);
                  onResetChange?.(e.target.checked);
                }}
              />
            )}
          </>
        )}

        {error && (
          <p role="alert" className="rounded-lg border border-danger-200 bg-danger-50 px-3 py-2 text-sm text-danger-800">
            {error}
          </p>
        )}

        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            {plan?.overLimit || nothingToDo || error || progress ? "Close" : "Cancel"}
          </Button>
          {/* Not again after a failure: the plan it would repeat is out of date by what was already done. */}
          {!plan?.overLimit && !nothingToDo && !error && !progress && (
            <Button variant="primary" busy={busy} disabled={planLoading} onClick={() => onConfirm(reset)}>
              Retry
            </Button>
          )}
        </div>
      </div>
    </Dialog>
  );
}
