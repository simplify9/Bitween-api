import { useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ExternalLink, ListChecks, Loader2 } from "lucide-react";
import { api, type MappingCheckResult } from "../../api";
import { formatDateTime } from "../../lib/dates";
import { useRules } from "../../lib/nativeMapper/rulesEditorHooks";
import { toWire } from "../../lib/nativeMapper/serialize";
import { Button, FormError } from "../ui/basics";
import { Checkbox } from "../ui/forms";
import { Dialog } from "../ui/overlays";
import type { RecentSamples } from "./editorServices";

/**
 * Runs the rules as they stand, unsaved, on exchanges the subscription already processed, and says
 * where what they write differs from what each exchange sent.
 *
 * The question every change to a mapping asks - "does it still send what it sent?" - answered on real
 * messages rather than one sample. Moving a Scriban subscription is the sharpest case: its exchanges
 * hold what the template made, so rules that make the same documents are the same mapping.
 */
export function CheckExchanges({ subscriptionId, samples }: { subscriptionId: number; samples: RecentSamples }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        title="Run these rules, unsaved, on exchanges this subscription already processed, and compare with what each one sent"
        className="flex items-center gap-1 rounded-lg border border-ink-200 bg-white px-2 py-1 text-xs font-medium text-ink-600 hover:border-ink-300 hover:bg-ink-50"
      >
        <ListChecks size={12} aria-hidden /> Check against exchanges
      </button>
      {open && (
        <CheckDialog subscriptionId={subscriptionId} samples={samples} onClose={() => setOpen(false)} />
      )}
    </>
  );
}

const OUTCOMES: Record<MappingCheckResult["outcome"], { label: string; tone: string; title: string }> = {
  same: { label: "Same", tone: "bg-ok-100 text-ok-700", title: "The rules write what this exchange sent" },
  different: { label: "Different", tone: "bg-warn-100 text-warn-700", title: "The rules write something else, listed below" },
  rulesFailed: { label: "Rules fail", tone: "bg-danger-100 text-danger-700", title: "The rules can't map this exchange's input" },
  nothingToCompare: { label: "Nothing to compare", tone: "bg-ink-100 text-ink-600", title: "The rules ran, but this exchange sent nothing they can be compared with" },
  unavailable: { label: "Can't read", tone: "bg-ink-100 text-ink-600", title: "This exchange's input can't be read any more" },
};

function CheckDialog({
  subscriptionId,
  samples,
  onClose,
}: {
  subscriptionId: number;
  samples: RecentSamples;
  onClose: () => void;
}) {
  const { rules } = useRules();
  const current = useMemo(() => JSON.stringify(toWire(rules)), [rules]);

  const recent = useQuery({ queryKey: samples.key, queryFn: samples.list });
  const [picked, setPicked] = useState<Set<string> | null>(null);
  // Every recent exchange until the person chooses, so one click checks them all.
  const chosen = picked ?? new Set((recent.data ?? []).map((x) => x.id));

  const check = useMutation({
    mutationFn: (mappingRules: string) =>
      api.checkMappingRules({ mappingRules, subscriptionId, xchangeIds: [...chosen] }).then((r) => ({ ...r, mappingRules })),
  });

  const results = check.data?.results ?? [];
  const tally = (outcome: MappingCheckResult["outcome"]) => results.filter((r) => r.outcome === outcome).length;
  // What was checked is a snapshot: a rule edited since makes the answer about other rules.
  const stale = check.data !== undefined && check.data.mappingRules !== current;

  const toggle = (id: string, on: boolean) => {
    const next = new Set(chosen);
    if (on) next.add(id);
    else next.delete(id);
    setPicked(next);
  };

  return (
    <Dialog title="Check the rules against exchanges" wide onClose={onClose}>
      <div className="space-y-3 text-sm">
        <p className="text-ink-600">
          Runs the rules as they are now, unsaved, on exchanges this subscription already processed, each with its
          own partner's values. Then compares what they write with what each exchange sent. Nothing is saved or
          sent. A value edited since an exchange ran shows up as a difference too.
        </p>

        {recent.isPending && <p className="text-ink-500">Finding recent exchanges…</p>}
        {recent.error && <FormError>{(recent.error as Error).message}</FormError>}
        {recent.data?.length === 0 && <p className="text-ink-500">This subscription has no exchanges to check yet.</p>}

        {(recent.data?.length ?? 0) > 0 && (
          <fieldset className="space-y-1.5">
            <legend className="mb-1 text-[11px] font-semibold tracking-wide text-ink-500 uppercase">
              Recent exchanges
            </legend>
            {recent.data!.map((x) => (
              <Checkbox
                key={x.id}
                label={
                  <span className="font-mono text-xs">
                    {formatDateTime(x.startedOn)} <span className="text-ink-500">{x.id.slice(0, 8)}</span>{" "}
                    <span className="text-ink-500">{x.name ?? ""}</span>
                  </span>
                }
                checked={chosen.has(x.id)}
                onChange={(e) => toggle(x.id, e.target.checked)}
              />
            ))}
          </fieldset>
        )}

        <div className="flex items-center gap-2">
          <Button
            disabled={chosen.size === 0 || check.isPending}
            onClick={() => check.mutate(current)}
            title="Nothing is saved; the exchanges stay as they are"
          >
            {check.isPending ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <ListChecks size={14} aria-hidden />}
            {check.isPending ? "Checking…" : `Check ${chosen.size} ${chosen.size === 1 ? "exchange" : "exchanges"}`}
          </Button>
          {check.data && !check.data.error && (
            <p className="text-xs text-ink-600" role="status">
              {tally("same")} the same · {tally("different")} different · {tally("rulesFailed")} failing
              {tally("nothingToCompare") + tally("unavailable") > 0 &&
                ` · ${tally("nothingToCompare") + tally("unavailable")} not compared`}
            </p>
          )}
        </div>

        {check.error && <FormError>{(check.error as Error).message}</FormError>}
        {check.data?.error && <FormError>{check.data.error}</FormError>}
        {stale && (
          <p className="text-xs text-warn-700" role="status">
            The rules changed since this check. Check again to see what they write now.
          </p>
        )}

        {results.length > 0 && (
          <ul className="space-y-1.5" aria-label="Check results">
            {results.map((r) => (
              <ResultRow key={r.xchangeId} result={r} />
            ))}
          </ul>
        )}
      </div>
    </Dialog>
  );
}

function ResultRow({ result }: { result: MappingCheckResult }) {
  const outcome = OUTCOMES[result.outcome];
  const lines = [
    ...result.differences.map((d) => `${d.target}: ${d.reason}`),
    ...result.ruleErrors.map((e) => `${e.target}: ${e.reason}`),
    ...(result.error ? [result.error] : []),
  ];
  return (
    <li className="rounded border border-ink-200 px-2 py-1.5">
      <div className="flex items-center gap-2">
        <span className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${outcome.tone}`} title={outcome.title}>
          {outcome.label}
        </span>
        <span className="font-mono text-xs text-ink-700">
          {formatDateTime(result.startedOn)}{" "}
          <span className="text-ink-500" title={result.xchangeId}>
            {result.xchangeId.slice(0, 8)}
          </span>
        </span>
        <a
          href={`/exchanges?ids=${encodeURIComponent(result.xchangeId)}`}
          target="_blank"
          rel="noreferrer"
          className="ml-auto flex items-center gap-0.5 text-xs link"
          title="Open this exchange in a new tab, to see what it received and sent"
        >
          Open <ExternalLink size={11} aria-hidden />
        </a>
      </div>
      {lines.length > 0 && (
        <ul className="mt-1 space-y-0.5">
          {lines.map((line) => (
            <li key={line} className="font-mono text-[11px] text-ink-700">
              {line}
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}
