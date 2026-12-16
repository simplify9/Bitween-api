import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight, ChevronDown, ChevronRight, Plus, Radio, X } from "lucide-react";
import { api, type SubscriptionType, type ThenPassOn, type ThenStep } from "../../../api";
import { useSessionCan } from "../../../auth/useSessionCan";
import { Checkbox, Field, TextInput } from "../../../components/ui/forms";
import { SegmentedControl } from "../../../components/ui/SegmentedControl";
import { MatchExpressionEditor } from "../../../components/config/MatchExpressionEditor";
import { Button } from "../../../components/ui/basics";
import { Menu, MenuItem } from "../../../components/ui/overlays";
import { thenStepWhen } from "../../../lib/match";
import { CodeBadge } from "../../../components/ui/Panel";
import { SubscriptionStatusBadges, TypeBadge } from "../../../components/config/shared";
import { useSubscriptionRowsById, useSubscriptionsCache } from "../../../components/config/lookups";
import { SearchSelect } from "../../../components/ui/SearchSelect";
import { InformationTypeDialog } from "../../../components/config/InformationTypeDialog";
import { busMessageNameProblem } from "../../../lib/busMessageName";
import { keys } from "../../../api/queryKeys";
import { newThenStep } from "./model";

/** A subscription a Then step can run, as the pickers list them. */
export interface ThenCandidate {
  id: number;
  name: string;
  type: SubscriptionType;
  /** The information type it runs on: what its condition reads, and whether it can take the original file. */
  informationTypeId?: number;
}

/**
 * The Then stage's body: what runs after the delivery.
 *
 * Shared by the studio pages and every create page so the node means the same thing wherever it
 * appears - the create rails would otherwise be one node shorter than the edit rail.
 *
 * One list of what happens after the delivery, added from one menu: Then steps, each running a
 * response subscription on the reply or on the original file, and publishing the reply on the bus.
 * They are different mechanisms underneath, but to someone reading the panel they are all "and
 * then", so they sit together rather than as three controls in three places.
 */
export function ResponseFields({
  handlerId,
  then,
  responseMessageTypeName,
  onChange,
  disabled,
  candidates,
  informationTypeId,
  idPrefix = "resp",
  onNewResponseSubscription,
  onOpenResponseSubscription,
  openStep,
}: {
  /** Nothing is delivered without a handler, so there is nothing to follow. */
  handlerId: string | null;
  then: ThenStep[];
  responseMessageTypeName: string | null;
  onChange: (patch: { then?: ThenStep[]; responseMessageTypeName?: string | null }) => void;
  disabled: boolean;
  /** Every other subscription. Only the Response ones can be picked; the rest name a saved target. */
  candidates: ThenCandidate[];
  /** This subscription's own information type: the original file's. Unknown allows either. */
  informationTypeId?: number | null;
  idPrefix?: string;
  /**
   * Adds a step running a new response subscription, the way this page makes new things: the bus
   * gateway draws its cards on the canvas, every other page opens its create page and comes back.
   * Left out, nothing is offered.
   */
  onNewResponseSubscription?: () => void;
  /** Opens a step's response subscription, to see or change it and follow its own steps on. */
  onOpenResponseSubscription?: (id: number, step: number) => void;
  /** The step open as the next hop on the bus canvas, marked so. */
  openStep?: number;
}) {
  const canCreate = useSessionCan("subscriptions.create");
  // Chosen from the menu, before a message name is picked: the card shows, with nothing published yet.
  const [busAdded, setBusAdded] = useState(false);
  if (handlerId === null)
    return (
      <p className="text-sm text-ink-500">
        Nothing is delivered, so nothing follows it. Pick a delivery step first.
      </p>
    );

  const setStep = (i: number, patch: Partial<ThenStep>) =>
    onChange({ then: then.map((s, j) => (j === i ? { ...s, ...patch } : s)) });

  const busShown = busAdded || (responseMessageTypeName ?? "") !== "";
  return (
    <Field
      label="After the delivery"
      hint="Everything here runs once this subscription has delivered, side by side: each response subscription whose condition matches, and the bus."
    >
      <div className="space-y-2.5">
        {then.length === 0 && !busShown && (
          <p className="text-[13px] text-ink-500">Nothing - the delivery's reply is recorded, and it ends there.</p>
        )}
        {then.map((step, i) => (
          <ThenStepCard
            key={step.id ?? `new-${i}`}
            index={i}
            step={step}
            candidates={candidates}
            informationTypeId={informationTypeId ?? null}
            disabled={disabled}
            idPrefix={`${idPrefix}-${i}`}
            open={openStep === i}
            fallbackTaken={then.some((s, j) => j !== i && s.fallback)}
            onChange={(patch) => setStep(i, patch)}
            onRemove={() => onChange({ then: then.filter((_, j) => j !== i) })}
            onOpen={onOpenResponseSubscription ? (id) => onOpenResponseSubscription(id, i) : undefined}
          />
        ))}
        {busShown && (
          <div className="rounded-xl border border-ink-200 bg-ink-50/60 p-3" role="group" aria-label="Publish on the bus">
            <div className="flex items-start gap-2">
              <span className="mt-1 grid size-5 shrink-0 place-items-center rounded-full bg-ink-200 text-ink-700" aria-hidden>
                <Radio className="size-3" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-[13px] font-medium text-ink-800">Publish the reply on the bus</p>
                <p className="text-[12px] text-ink-500">
                  Every time the delivery answers, unless the reply was flagged bad - it has no condition. Bus gateways
                  listening on Bitween's internal bus pick it up, through their routes for that message's information type.
                </p>
              </div>
              {!disabled && (
                <button
                  type="button"
                  onClick={() => {
                    setBusAdded(false);
                    onChange({ responseMessageTypeName: null });
                  }}
                  title="Stop publishing the reply on the bus."
                  aria-label="Stop publishing on the bus"
                  className="mt-0.5 rounded p-1 text-ink-400 hover:bg-ink-100 hover:text-ink-700"
                >
                  <X className="size-4" />
                </button>
              )}
            </div>
            <div className="mt-3 pl-7">
              <BusMessageField
                value={responseMessageTypeName}
                disabled={disabled}
                idPrefix={idPrefix}
                onChange={(responseMessageTypeName) => onChange({ responseMessageTypeName })}
              />
            </div>
          </div>
        )}
        {!disabled && (
          <Menu
            align="left"
            trigger={
              <button
                type="button"
                title="Add something that runs after the delivery."
                className="inline-flex items-center gap-1 text-[13px] font-medium link"
              >
                <Plus className="size-3" /> Add <ChevronDown className="size-3" />
              </button>
            }
          >
            <MenuItem onSelect={() => onChange({ then: [...then, newThenStep()] })}>
              <span>
                Run a response subscription
                <span className="block text-[12px] text-ink-500">One that exists, on the reply or the original file</span>
              </span>
            </MenuItem>
            {canCreate && onNewResponseSubscription && (
              <MenuItem onSelect={onNewResponseSubscription}>
                <span>
                  Run a new response subscription
                  <span className="block text-[12px] text-ink-500">Define it now, and add a step that runs it</span>
                </span>
              </MenuItem>
            )}
            {!busShown && (
              <MenuItem onSelect={() => setBusAdded(true)}>
                <span>
                  Publish the reply on the bus
                  <span className="block text-[12px] text-ink-500">For bus gateways to pick up through their routes</span>
                </span>
              </MenuItem>
            )}
          </Menu>
        )}
      </div>
    </Field>
  );
}

/**
 * One Then step: the response subscription it runs, what it hands on, when, and as whom.
 *
 * Only Response-type subscriptions are offered, because a step is the only way one runs - every
 * other type has an entry point of its own. A legacy target already saved stays listed, so opening
 * this can't quietly blank it; once changed, it can't be picked again.
 */
function ThenStepCard({
  index,
  step,
  candidates,
  informationTypeId,
  disabled,
  idPrefix,
  open,
  fallbackTaken,
  onChange,
  onRemove,
  onOpen,
}: {
  index: number;
  step: ThenStep;
  /** Another step is already the fallback - only one can be. */
  fallbackTaken: boolean;
  candidates: ThenCandidate[];
  informationTypeId: number | null;
  disabled: boolean;
  idPrefix: string;
  open: boolean;
  onChange: (patch: Partial<ThenStep>) => void;
  onRemove: () => void;
  onOpen?: (id: number) => void;
}) {
  const partners = useQuery({ queryKey: keys.partners.list, queryFn: () => api.listPartners() });
  const informationTypes = useQuery({ queryKey: keys.informationTypes.list, queryFn: () => api.listInformationTypes() });
  // A step being set up starts open; a saved one starts folded to its summary.
  const [expanded, setExpanded] = useState(step.subscriptionId === 0);
  const setups = useSubscriptionsCache().data;
  const rows = useSubscriptionRowsById();

  const chosen = step.subscriptionId === 0 ? undefined : candidates.find((x) => x.id === step.subscriptionId);
  const offered = candidates.filter((x) => x.type === "Response" || x.id === step.subscriptionId);
  // Saved, but no longer in the list: deleted, or not loaded yet. Listed so the field shows it.
  const missing = step.subscriptionId !== 0 && !offered.some((x) => x.id === step.subscriptionId);
  const targetType = chosen?.informationTypeId;
  // The original file is this subscription's own type, so only a target of that type can take it.
  const originalFits = informationTypeId === null || targetType === undefined || targetType === informationTypeId;
  const properties = informationTypes.data?.find((t) => t.id === targetType);
  const legacy = chosen !== undefined && chosen.type !== "Response";

  const setup = setups?.find((x) => x.id === step.subscriptionId);
  const row = rows.get(step.subscriptionId);
  const next = setup
    ? setup.handlerId === null
      ? "delivers nothing, so it ends there"
      : setup.then.length > 0
        ? `then ${setup.then.length === 1 ? "runs 1 step" : `runs ${setup.then.length} steps`} of its own`
        : setup.responseMessageTypeName
          ? `then publishes its reply as ${setup.responseMessageTypeName}`
          : "then records its reply, and ends there"
    : null;

  const title = step.name?.trim() || chosen?.name || (missing ? `Subscription ${step.subscriptionId}` : "New step");
  const runsAs =
    step.partnerId === null
      ? "runs as the partner that fed it"
      : `runs as ${partners.data?.find((p) => p.id === step.partnerId)?.name ?? "another partner"}`;
  const summary = `${step.passOn === "Original" ? "The original file" : "The reply"}, ${thenStepWhen(step)} · ${runsAs}`;
  const frame = `rounded-xl border p-3 ${open ? "border-crimson-300 bg-crimson-50/40" : "border-ink-200 bg-ink-50/60"}`;

  // Folded to one line once it is set: with several steps, what each does reads at a glance.
  if (!expanded && step.subscriptionId !== 0)
    return (
      <div className={frame} aria-label={`Then step ${index + 1}`} role="group">
        <div className="flex items-start gap-2">
          <span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full bg-ink-200 text-[11px] font-semibold text-ink-700">
            {index + 1}
          </span>
          <button
            type="button"
            onClick={() => setExpanded(true)}
            title="Change this step"
            aria-label={`Change Then step ${index + 1}: ${title}`}
            className="flex min-w-0 flex-1 items-start gap-1.5 text-left"
          >
            <span className="min-w-0 flex-1">
              <span className="flex flex-wrap items-center gap-1.5">
                <span className="truncate text-[13px] font-medium text-ink-800">{title}</span>
                {step.fallback && (
                  <span className="rounded bg-ink-200 px-1.5 py-0.5 text-[10px] font-semibold text-ink-700" title="Runs only when none of the other steps ran.">
                    Fallback
                  </span>
                )}
                {row && <SubscriptionStatusBadges enabled={row.enabled} paused={row.paused} />}
              </span>
              <span className="mt-0.5 block truncate text-[12px] text-ink-600" title={summary}>
                {summary}
              </span>
            </span>
            <ChevronRight className="mt-1 size-4 shrink-0 text-ink-400" aria-hidden />
          </button>
          {onOpen && (
            <Button
              size="sm"
              onClick={() => onOpen(step.subscriptionId)}
              title={open ? "It is open on the canvas" : "Open it to see or change its pipeline, and follow its own steps on from there."}
            >
              Open <ArrowUpRight className="size-3.5" />
            </Button>
          )}
          {!disabled && (
            <button
              type="button"
              onClick={onRemove}
              title="Remove this step. The response subscription itself is kept."
              aria-label={`Remove Then step ${index + 1}`}
              className="mt-0.5 rounded p-1 text-ink-400 hover:bg-ink-100 hover:text-ink-700"
            >
              <X className="size-4" />
            </button>
          )}
        </div>
      </div>
    );

  return (
    <div className={frame} aria-label={`Then step ${index + 1}`} role="group">
      <div className="flex flex-wrap items-start gap-2">
        <span
          className="mt-1.5 grid size-5 shrink-0 place-items-center rounded-full bg-ink-200 text-[11px] font-semibold text-ink-700"
          title={`Step ${index + 1}. Every step runs, in no particular order.`}
        >
          {index + 1}
        </span>
        <div className="min-w-[16rem] flex-1">
          <SearchSelect
            id={`${idPrefix}-into`}
            aria-label={`Then step ${index + 1}: response subscription`}
            value={step.subscriptionId === 0 ? "" : String(step.subscriptionId)}
            disabled={disabled}
            placeholder="Pick the response subscription it runs"
            onChange={(v) => onChange({ subscriptionId: v === "" ? 0 : Number(v), newSubscription: null })}
            options={[
              ...offered.map((x) => ({ value: String(x.id), label: x.name, hint: x.type === "Response" ? undefined : "legacy" })),
              ...(missing ? [{ value: String(step.subscriptionId), label: `Subscription ${step.subscriptionId}` }] : []),
            ]}
          />
        </div>
        {onOpen && step.subscriptionId !== 0 && (
          <Button
            size="sm"
            onClick={() => onOpen(step.subscriptionId)}
            title={open ? "It is open on the canvas" : "Open it to see or change its pipeline, and follow its own steps on from there."}
          >
            Open <ArrowUpRight className="size-3.5" />
          </Button>
        )}
        {step.subscriptionId !== 0 && (
          <button
            type="button"
            onClick={() => setExpanded(false)}
            title="Fold this step to one line"
            aria-label={`Fold Then step ${index + 1}`}
            className="mt-1 rounded p-1 text-ink-400 hover:bg-ink-100 hover:text-ink-700"
          >
            <ChevronDown className="size-4" />
          </button>
        )}
        {!disabled && (
          <button
            type="button"
            onClick={onRemove}
            title="Remove this step. The response subscription itself is kept."
            aria-label={`Remove Then step ${index + 1}`}
            className="mt-1 rounded p-1 text-ink-400 hover:bg-ink-100 hover:text-ink-700"
          >
            <X className="size-4" />
          </button>
        )}
      </div>

      {step.subscriptionId === 0 ? (
        <p className="mt-1.5 pl-7 text-[12px] text-warn-700">Pick the response subscription this step runs.</p>
      ) : (
        (row || next) && (
          <p className="mt-1.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 pl-7 text-[12px] text-ink-600">
            {row && (
              <>
                <SubscriptionStatusBadges enabled={row.enabled} paused={row.paused} />
                Carries <CodeBadge code={row.informationTypeCode} name={row.informationTypeCode} />
              </>
            )}
            {next && <span title="What this one does after its own delivery">· {next}</span>}
            {chosen && <TypeBadge type={chosen.type} />}
          </p>
        )
      )}

      <div className="mt-3 grid gap-3 pl-7 sm:grid-cols-2">
        <Field label="Hands on" hint="The delivery's reply, or the file this subscription was given.">
          <SegmentedControl<ThenPassOn>
            label={`Then step ${index + 1}: what it hands on`}
            value={step.passOn}
            disabled={disabled}
            onChange={(passOn) => onChange({ passOn })}
            options={[
              { value: "Reply", label: "The reply", title: "What the delivery answered. Nothing runs when it answered nothing." },
              {
                value: "Original",
                label: "The original file",
                title: originalFits
                  ? "The file this subscription was given, untouched - runs even when the delivery answered nothing."
                  : "Only a response subscription of this one's information type can take the original file.",
              },
            ]}
          />
          {step.passOn === "Original" && !originalFits && (
            <p className="mt-1 text-[12px] text-danger-700">
              Its response subscription carries a different information type, so it can't take the original file.
            </p>
          )}
        </Field>
        <Field label="Runs as" htmlFor={`${idPrefix}-partner`} hint="Whose {{partner.…}} values it runs with.">
          <SearchSelect
            id={`${idPrefix}-partner`}
            aria-label={`Then step ${index + 1}: runs as`}
            value={step.partnerId === null ? "" : String(step.partnerId)}
            disabled={disabled || partners.isPending}
            onChange={(v) => onChange({ partnerId: v === "" ? null : Number(v) })}
            clearLabel="The partner that fed it"
            placeholder="The partner that fed it"
            options={(partners.data ?? []).map((p) => ({ value: String(p.id), label: p.name }))}
          />
        </Field>
        <div className="space-y-3 sm:col-span-2">
          <div title={fallbackTaken && !step.fallback ? "Another step is already the fallback. Only one can be." : undefined}>
            <Checkbox
              label="Fallback"
              description="Runs only when none of the other steps ran. It has no condition of its own."
              title="A fallback step catches what the other steps' conditions left, e.g. to alert someone. One per delivery."
              checked={step.fallback}
              disabled={disabled || (!step.fallback && fallbackTaken)}
              // A fallback has no condition of its own: the server refuses one that does.
              onChange={(e) => onChange(e.target.checked ? { fallback: true, matchExpression: null } : { fallback: false })}
            />
          </div>
          {!step.fallback && (
            <Field label="When" hint="Read from what it hands on. No condition runs it every time.">
              <MatchExpressionEditor
                value={step.matchExpression}
                onChange={(matchExpression) => onChange({ matchExpression })}
                properties={properties?.promotedProperties ?? []}
                disabled={disabled || step.subscriptionId === 0}
                informationTypeId={targetType ?? null}
                format={properties?.format}
              />
            </Field>
          )}
        </div>
        <Field label="Step name" htmlFor={`${idPrefix}-name`} hint="Optional. Shown instead of the response subscription's name.">
          <TextInput
            id={`${idPrefix}-name`}
            value={step.name ?? ""}
            maxLength={200}
            disabled={disabled}
            placeholder={chosen?.name ?? ""}
            onChange={(e) => onChange({ name: e.target.value })}
          />
        </Field>
      </div>

      {legacy && (
        <p className="mt-2 border-t border-ink-200 pt-2 text-[12px] text-ink-500">
          A legacy subscription. It keeps running here, but once you change this step it can't be
          picked again - only response subscriptions can.
        </p>
      )}
    </div>
  );
}

/**
 * Which bus message the response is published as.
 *
 * A picker rather than a text box, because the name is not free-form in practice:
 * `BusService` consumes exactly the bus message names of bus-enabled information
 * types, so a typo here doesn't publish to nobody-in-particular - it publishes to
 * nobody at all, silently. Listing the real names makes the working answers the
 * easy ones, and offers to create the type when it doesn't exist yet.
 *
 * A name of your own is still reachable, because publishing is not Bitween's to
 * police: something outside the product may be the consumer. It is offered as the
 * last row of the same dropdown rather than behind a separate mode - the mode used
 * to be seeded from `unknown`, which is derived from a query that has not resolved
 * on first render, so it latched on for every value including the valid ones.
 */
function BusMessageField({
  value,
  disabled,
  idPrefix,
  onChange,
}: {
  value: string | null;
  disabled: boolean;
  idPrefix: string;
  onChange: (value: string | null) => void;
}) {
  const informationTypes = useQuery({
    queryKey: keys.informationTypes.list,
    queryFn: () => api.listInformationTypes(),
  });
  const canCreate = useSessionCan("documents.create");
  const [creating, setCreating] = useState(false);

  const known = (informationTypes.data ?? []).filter((t) => t.busEnabled && t.busMessageTypeName);
  const matched = known.find((t) => t.busMessageTypeName?.toLowerCase() === (value ?? "").toLowerCase());
  // A saved value nobody carries. Only meaningful once the types have actually arrived -
  // while the query is pending `known` is empty, so every value looks unknown.
  const unknown = !informationTypes.isPending && value !== null && value !== "" && !matched;

  return (
    <Field
      label="Publish the response on the bus as"
      htmlFor={`${idPrefix}-bus`}
      hint="Bus gateways listening on Bitween's internal bus pick it up - their routes for that message's information type."
    >
      <SearchSelect
        id={`${idPrefix}-bus`}
        value={matched?.busMessageTypeName ?? value ?? ""}
        disabled={disabled || informationTypes.isPending}
        onChange={(v) => onChange(v === "" ? null : v)}
        clearLabel="Nothing - keep responses off the bus"
        // Publishing is not Bitween's to police - the consumer may be another
        // product entirely - so a name nobody carries is offered right here
        // rather than dead-ending on "nothing matches".
        freeText={(typed) =>
          busMessageNameProblem(typed) ??
          { value: typed, label: `Publish as “${typed}” - a name of your own` }
        }
        options={[
          ...known.map((t) => ({
            value: t.busMessageTypeName!,
            label: t.busMessageTypeName!,
            code: t.code,
            hint: t.name,
          })),
          // A saved or just-accepted name no information type carries. Listed so the
          // field can display it, and marked so it doesn't read as a working choice.
          ...(unknown ? [{ value: value!, label: value!, hint: "not an information type" }] : []),
        ]}
      />
      {!disabled && (
        <div className="mt-1 flex flex-wrap items-center gap-3">
          {canCreate && (
            <button
              type="button"
              onClick={() => setCreating(true)}
              className="inline-flex items-center gap-1 text-[13px] font-medium link"
            >
              <Plus className="size-3" /> New information type
            </button>
          )}

        </div>
      )}
      {creating && (
        // Bus-enabled is not optional here: this field is what gets published, and a
        // type with no bus message name cannot answer it.
        <InformationTypeDialog
          typeId={null}
          busRequired
          onClose={() => setCreating(false)}
          onSaved={({ busMessageTypeName }) => onChange(busMessageTypeName || null)}
        />
      )}
    </Field>
  );
}
