import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Check, Plus, Trash2, X } from "lucide-react";
import {
  api,
  type CallerChecks,
  type CheckRule,
  type EntryChecks,
  type EntryChecksTestResult,
  type EntryKind,
} from "../../../api";
import { Badge, Button, FormError } from "../../../components/ui/basics";
import { Field, TextInput } from "../../../components/ui/forms";
import { SegmentedControl } from "../../../components/ui/SegmentedControl";
import { SearchSelect } from "../../../components/ui/SearchSelect";
import { MatchExpressionEditor } from "../../../components/config/MatchExpressionEditor";
import type { ChecksType } from "./checks";

/**
 * Rules a document must meet: a condition each, built like a route's filter, and what the sender is
 * told when it isn't met. The same editor for an entry point's rules and a caller's own.
 */
export function RulesEditor({
  rules,
  onChange,
  type,
  disabled,
  idPrefix,
}: {
  rules: CheckRule[];
  onChange: (rules: CheckRule[]) => void;
  type: ChecksType;
  disabled: boolean;
  idPrefix: string;
}) {
  const set = (i: number, patch: Partial<CheckRule>) => onChange(rules.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  return (
    <div className="space-y-3">
      {rules.length === 0 && <p className="text-[13px] text-ink-500">No rules.</p>}
      {rules.map((rule, i) => (
        <div key={i} className="space-y-2 rounded-lg border border-ink-200 bg-white p-3" aria-label={`Rule ${i + 1}`} role="group">
          <div className="flex items-start justify-between gap-3">
            <p className="text-[12px] font-medium tracking-wide text-ink-500 uppercase">Rule {i + 1}</p>
            {!disabled && (
              <button
                type="button"
                className="rounded p-1 text-ink-400 hover:bg-ink-100 hover:text-danger-600"
                title="Remove this rule"
                aria-label={`Remove rule ${i + 1}`}
                onClick={() => onChange(rules.filter((_, j) => j !== i))}
              >
                <Trash2 className="size-4" />
              </button>
            )}
          </div>
          <Field label="Must meet" hint="The condition every document must meet to get in.">
            <MatchExpressionEditor
              value={rule.expression}
              onChange={(expression) => set(i, { expression })}
              properties={type.properties}
              disabled={disabled}
              informationTypeId={type.id}
              format={type.format}
              wording={{ empty: "No condition yet.", add: "Add a condition" }}
            />
          </Field>
          <Field label="Message" htmlFor={`${idPrefix}-message-${i}`} hint="What the sender is told when a document doesn't meet it.">
            <TextInput
              id={`${idPrefix}-message-${i}`}
              value={rule.message}
              maxLength={500}
              disabled={disabled}
              placeholder={`Rule ${i + 1} isn't met`}
              onChange={(e) => set(i, { message: e.target.value })}
              className="max-w-xl"
            />
          </Field>
        </div>
      ))}
      {!disabled && (
        <Button
          size="sm"
          title="A condition every document must meet, and the message for one that doesn't"
          onClick={() => onChange([...rules, { expression: null, message: "" }])}
        >
          <Plus className="size-4" /> Add rule
        </Button>
      )}
    </div>
  );
}

/**
 * The entry point's checks: its schema switch and its rules, edited here and saved from the one save
 * bar; and a sample tried against them, edits included, before anything is saved.
 */
export function ChecksPanel({
  checks,
  onChange,
  disabled,
  type,
  entryKind,
  entryId,
  arrivals,
  callers,
}: {
  checks: EntryChecks;
  onChange: (checks: EntryChecks) => void;
  disabled: boolean;
  type: ChecksType;
  entryKind: EntryKind;
  entryId: number;
  /** "calls", "messages", "items". */
  arrivals: string;
  /** An API gateway's callers, to test as one, with their own checks. */
  callers?: { partnerId: number; partnerName: string; checks: CallerChecks }[];
}) {
  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <div className="space-y-5">
        <Field
          label="Schema"
          hint={
            type.hasSchema
              ? `${type.name}'s schema, checked on every one of these ${arrivals} unless switched off here.`
              : `${type.name} has no schema, so there is nothing to check here. Add one on the information type.`
          }
        >
          <SegmentedControl<"on" | "off">
            label="Check the schema"
            value={checks.schemaCheck ? "on" : "off"}
            disabled={disabled}
            onChange={(v) => onChange({ ...checks, schemaCheck: v === "on" })}
            options={[
              { value: "on", label: "Checked", title: "Documents that don't match the schema are refused" },
              { value: "off", label: "Off", title: "Documents get in whether they match the schema or not" },
            ]}
          />
          {!checks.schemaCheck && type.hasSchema && (
            <p role="status" className="mt-2 rounded-lg bg-warn-100 px-2.5 py-2 text-[12px] text-warn-700">
              {`${arrivals[0].toUpperCase()}${arrivals.slice(1)} that don't match ${type.name}'s schema get in here. Other entry points still check it.`}
            </p>
          )}
        </Field>
        <Field label="Rules" hint={`Every one of these ${arrivals} must meet them, before any route runs.`}>
          <RulesEditor rules={checks.rules} onChange={(rules) => onChange({ ...checks, rules })} type={type} disabled={disabled} idPrefix="entry-rule" />
        </Field>
      </div>
      <SampleTest checks={checks} entryKind={entryKind} entryId={entryId} callers={callers} />
    </div>
  );
}

/** Tries a pasted document against the checks as edited, and says how each went and where it comes from. */
function SampleTest({
  checks,
  entryKind,
  entryId,
  callers,
}: {
  checks: EntryChecks;
  entryKind: EntryKind;
  entryId: number;
  callers?: { partnerId: number; partnerName: string; checks: CallerChecks }[];
}) {
  const [data, setData] = useState("");
  const [partner, setPartner] = useState("");
  const caller = callers?.find((c) => String(c.partnerId) === partner) ?? null;
  const input = { entryKind, entryId, partnerId: caller?.partnerId ?? null, data, checks, callerChecks: caller?.checks ?? null };
  const test = useMutation({ mutationFn: (sent: typeof input): Promise<EntryChecksTestResult> => api.testEntryChecks(sent) });
  // A verdict is for what was tested: an edit to the sample, the caller or the checks puts it away,
  // and one that comes back after such an edit never shows against the new inputs.
  const current = JSON.stringify(test.variables) === JSON.stringify(input);
  const result = current ? test.data : undefined;
  return (
    <div className="space-y-3 rounded-xl border border-ink-200 bg-ink-50/60 p-4">
      <div>
        <p className="text-sm font-medium text-ink-800">Test a sample</p>
        <p className="text-[12px] text-ink-500">Paste a document to see which checks it passes, with your edits. Nothing is saved or sent.</p>
      </div>
      {callers && callers.length > 0 && (
        <div title="Test it as this caller, with its own checks">
          <SearchSelect
            aria-label="Test as caller"
            value={partner}
            placeholder="As: any caller"
            clearLabel="As: any caller"
            onChange={setPartner}
            options={callers.map((c) => ({ value: String(c.partnerId), label: c.partnerName }))}
          />
        </div>
      )}
      <textarea
        aria-label="Sample document"
        value={data}
        rows={6}
        onChange={(e) => setData(e.target.value)}
        placeholder='{"awb": "AWB-1"}'
        className="w-full rounded-md border-ink-200 bg-white font-mono text-[12px] text-ink-900 focus:border-focus-400 focus:ring-2 focus:ring-focus-100 focus:outline-none"
      />
      <Button size="sm" busy={test.isPending && current} disabled={!data.trim()} onClick={() => test.mutate(input)} title="Check the sample now">
        Test
      </Button>
      <FormError>{current ? test.error?.message : undefined}</FormError>
      {result && (
        <div className="space-y-2" aria-live="polite">
          <p className={`text-sm font-medium ${result.passed ? "text-ok-700" : "text-danger-700"}`}>
            {result.passed ? "It gets in." : "It would be refused."}
          </p>
          {result.outcomes.length === 0 && <p className="text-[13px] text-ink-500">There is nothing to check.</p>}
          <ul className="space-y-1.5">
            {result.outcomes.map((o, i) => (
              <li key={i} className="flex items-start gap-2 text-[13px]">
                {o.passed ? (
                  <Check className="mt-0.5 size-4 shrink-0 text-ok-600" aria-label="Passed" />
                ) : (
                  <X className="mt-0.5 size-4 shrink-0 text-danger-600" aria-label="Failed" />
                )}
                <span className="min-w-0">
                  <span className="text-ink-800">{o.check}</span>{" "}
                  <Badge title="Where this check comes from">{o.from}</Badge>
                  {o.isSchema &&
                    o.errors.map((e, j) => (
                      <span key={j} className="block text-[12px] text-danger-700">
                        {e}
                      </span>
                    ))}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
