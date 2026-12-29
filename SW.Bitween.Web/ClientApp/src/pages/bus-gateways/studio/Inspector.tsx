import { Link } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { useRef } from "react";
import { PanelBottomClose, Plus, X, type LucideIcon } from "lucide-react";
import { api, type BusGatewayDetail, type InformationTypeFormat, type PartnerMatch, type SubscriptionDetail, type SubscriptionType } from "../../../api";
import { useSessionCan } from "../../../auth/useSessionCan";
import { Badge } from "../../../components/ui/basics";
import { Checkbox, Field, TextInput } from "../../../components/ui/forms";
import { InfoTypePicker } from "../../../components/config/pickers";
import { SearchSelect } from "../../../components/ui/SearchSelect";
import { AdapterConfig } from "../../../components/config/AdapterConfig";
import type { SourceDocument } from "../../../components/config/sourceValues";
import { MatchExpressionEditor } from "../../../components/config/MatchExpressionEditor";
import { HealthBadge } from "../../../components/config/shared";
import { ResponseFields, type ThenCandidate } from "../../subscriptions/studio/ResponseFields";
import { keys } from "../../../api/queryKeys";
import { workGroupQueueName } from "../../../lib/busMessageName";
import { ExceptionBlock } from "../../../components/ui/Exception";
import { conditionText, offeredText, OTHERWISE, type SubscriptionDraft, type RouteDraft } from "./model";
import { HistoryCard } from "../../../components/config/HistoryCard";
import { Overview } from "../../subscriptions/studio/Overview";
import { Fact } from "../../subscriptions/studio/Fact";
import { SubscriptionRunState } from "../../subscriptions/studio/SubscriptionRunState";
import type { EntryPoint } from "../../subscriptions/studio/model";
import { subscriptionPath } from "../../../lib/subscriptionPaths";
import { PanelSection } from "./PanelSection";

/**
 * The panels under the canvas: the selected node's form, or the gateway's own panels when
 * nothing is selected.
 *
 * Docked rather than a drawer over the diagram - the point of the canvas is seeing where you
 * are while you edit. The divider above them drags to give either side more room, and Hide
 * gives the canvas the whole page - but never while they hold unsaved edits: a panel that can
 * conceal a half-finished handler is how an operator loses work.
 */
export function Panels({
  icon: Icon,
  label,
  description,
  dirty,
  height,
  onResize,
  onHide,
  onClose,
  children,
}: {
  icon: LucideIcon;
  label: string;
  description: string;
  dirty: boolean;
  height: number;
  onResize: (height: number) => void;
  /** Absent where hiding them would leave nothing to fill in: a new entry point's own panels. */
  onHide?: () => void;
  /** Absent on the gateway's own panels - there is nothing further out to close to. */
  onClose?: () => void;
  children: React.ReactNode;
}) {
  const drag = useRef<{ y: number; height: number } | null>(null);
  const clampHeight = (h: number) => Math.round(Math.min(window.innerHeight - 220, Math.max(160, h)));
  return (
    <div className="flex shrink-0 flex-col border-t border-ink-200 bg-white" style={{ height }}>
      <div
        role="separator"
        aria-orientation="horizontal"
        aria-label="Resize the panels"
        title="Drag to resize the panels"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === "ArrowUp") onResize(clampHeight(height + 40));
          else if (e.key === "ArrowDown") onResize(clampHeight(height - 40));
        }}
        onPointerDown={(e) => {
          drag.current = { y: e.clientY, height };
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          if (drag.current) onResize(clampHeight(drag.current.height + drag.current.y - e.clientY));
        }}
        onPointerUp={() => (drag.current = null)}
        onPointerCancel={() => (drag.current = null)}
        className="group -mt-1.5 flex h-3 shrink-0 cursor-row-resize items-center justify-center focus:outline-none"
      >
        <span className="h-1 w-10 rounded-full bg-ink-200 group-hover:bg-ink-400 group-focus-visible:bg-focus-400" />
      </div>
      <div className="flex shrink-0 items-center gap-2.5 border-b border-ink-100 px-4 pb-2.5">
        <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-crimson-600 text-white">
          <Icon className="size-4" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="flex items-center gap-2 text-[14px] font-semibold text-ink-900">
            {label}
            {dirty && <Badge tone="warn">Unsaved</Badge>}
          </h2>
          <p className="truncate text-[12px] text-ink-500">{description}</p>
        </div>
        {onHide && (
        <button
          type="button"
          onClick={onHide}
          disabled={dirty}
          title={
            dirty
              ? "Save or discard these changes first - hiding them would put them out of sight."
              : "Hide the panels and give the canvas the page. Clicking a card brings them back."
          }
          className="flex shrink-0 items-center gap-1 rounded-md px-2 py-1.5 text-[12px] font-medium text-ink-500 hover:bg-ink-100 hover:text-ink-700 disabled:cursor-not-allowed disabled:opacity-40"
        >
          <PanelBottomClose className="size-4" /> Hide panels
        </button>
        )}
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close this step"
            title="Close and show the gateway's panels  Esc"
            className="shrink-0 rounded-md p-1.5 text-ink-500 hover:bg-ink-100 hover:text-ink-700"
          >
            <X className="size-4" />
          </button>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">{children}</div>
    </div>
  );
}

/** The route itself: its filter, whose values it runs with, and what it runs. */
export function RouteBody({
  draft,
  onChange,
  promotedProperties,
  informationTypeId,
  informationTypeCode,
  informationTypeFormat,
  subscriptionType,
  arrivals,
  noPartner,
  matchesPartners = false,
  disabled,
  partnerTokenSlots,
  onNewPartner,
  onEditPartner,
  onNewSubscription,
  fallbackTakenBy,
  fallbackScope = "gateway",
  who,
  options,
  notice,
}: {
  draft: RouteDraft;
  onChange: (patch: Partial<RouteDraft>) => void;
  promotedProperties: { key: string; path: string }[];
  /** Routes can only run subscriptions carrying this type. */
  informationTypeId: number | null;
  informationTypeCode: string;
  informationTypeFormat?: InformationTypeFormat;
  /** The type of subscription a route on this kind of gateway runs. */
  subscriptionType: SubscriptionType;
  /** What arrives at the gateway: "messages", or "calls". */
  arrivals: string;
  /** What running with no partner of its own means here. */
  noPartner: { field: string; label: string; hint: string };
  /** Whether this kind's routes can find each item's partner by a value in it. */
  matchesPartners?: boolean;
  disabled: boolean;
  /**
   * Adapter slots on the subscription this route runs whose properties contain a
   * `{{partner.…}}` token - empty when none do.
   */
  partnerTokenSlots: string[];
  onNewPartner: () => void;
  /** Opens the chosen partner's values here, rather than sending you to its page. */
  onEditPartner: (partnerId: number) => void;
  /** Absent on a saved route: only a new one can bring its own subscription with it. */
  onNewSubscription?: () => void;
  /** The route that is already the fallback here, which stops this one being one too. */
  fallbackTakenBy?: string;
  /** What there is one fallback per: "caller", or the kind's own noun. */
  fallbackScope?: string;
  /** The kind's own rows about what the route picks up: an API route's callers, a job route's names. */
  who?: React.ReactNode;
  /** The kind's own rows about the route itself: whether it runs, whether it answers. */
  options?: React.ReactNode;
  /** Above everything: what stops the route working at all. */
  notice?: React.ReactNode;
}) {
  const partners = useQuery({ queryKey: keys.partners.list, queryFn: () => api.listPartners() });
  const subscriptions = useQuery({
    queryKey: keys.subscriptions.cache,
    queryFn: () => api.listSubscriptions(),
  });
  const canCreatePartner = useSessionCan("partners.create");
  const canCreateSubscription = useSessionCan("subscriptions.create");
  // One of what arrives: "call", "message", "item".
  const item = arrivals.replace(/s$/, "");

  const candidates = (subscriptions.data ?? []).filter(
    (s) => s.type === subscriptionType && s.informationTypeId === informationTypeId,
  );

  const subscriptionMissing = draft.subscriptionId === null;
  return (
    <div className="space-y-4">
      {notice}
      <PanelSection step={1} title="What it picks up" description={`Which ${informationTypeCode} ${arrivals} come down this route.`}>
        {who}
        <Field
          inline
          label="Fallback"
          hint={`Takes the ${arrivals} no other route picked up. One per ${fallbackScope}.`}
        >
          <div className="pt-1.5" title={fallbackTakenBy && !draft.fallback ? `"${fallbackTakenBy}" is already the fallback. Only one route can be.` : undefined}>
            <Checkbox
              label="Fallback route"
              description={draft.fallback ? "It has no filter of its own." : undefined}
              title={`A fallback route runs only when none of the other routes' filters matched. One per ${fallbackScope}.`}
              checked={draft.fallback}
              disabled={disabled || (!draft.fallback && !!fallbackTakenBy)}
              // A fallback has no filter of its own: the server refuses one that does.
              onChange={(e) => onChange(e.target.checked ? { fallback: true, matchExpression: null, partnerMatch: null } : { fallback: false })}
            />
            {fallbackTakenBy && !draft.fallback && (
              <p className="mt-1 text-[12px] text-ink-500">"{fallbackTakenBy}" is already the fallback.</p>
            )}
          </div>
        </Field>
        {!draft.fallback && (
          <Field inline label="Filter" hint={`No filter picks up every ${item}.`}>
            <MatchExpressionEditor
              value={draft.matchExpression}
              onChange={(matchExpression) => onChange({ matchExpression })}
              properties={promotedProperties}
              disabled={disabled}
              informationTypeId={informationTypeId}
              format={informationTypeFormat}
              item={item}
            />
          </Field>
        )}
      </PanelSection>

      <PanelSection
        step={2}
        title="What it runs"
        description="The subscription whose pipeline - transformation, delivery and what follows - runs on each one."
        needed={subscriptionMissing}
      >
        {subscriptionMissing && onNewSubscription && canCreateSubscription && !disabled ? (
          // A new route's first real choice: offered as two plain ways in, not a picker with a link under it.
          <div className="grid gap-3 py-3 sm:grid-cols-2">
            <button
              type="button"
              onClick={onNewSubscription}
              title="Define its subscription here: its steps appear on the canvas to fill in, and it is saved with the route."
              aria-label="New subscription"
              className="flex items-start gap-3 rounded-lg border border-crimson-300 bg-white px-3.5 py-3 text-left hover:border-crimson-400 hover:bg-crimson-50/40"
            >
              <Plus className="mt-0.5 size-4 shrink-0 text-crimson-600" />
              <span>
                <span className="block text-[13.5px] font-medium text-ink-900">New subscription</span>
                <span className="block text-[12.5px] text-ink-500">Build its pipeline on the canvas. Saved with the route.</span>
              </span>
            </button>
            <div className="rounded-lg border border-ink-200 px-3.5 py-3">
              <label htmlFor="bs-subscription" className="block text-[13.5px] font-medium text-ink-900">
                Or one you have
              </label>
              <p className="mb-2 text-[12.5px] text-ink-500">Only subscriptions carrying {informationTypeCode} can run here.</p>
              <SearchSelect
                id="bs-subscription"
                aria-label="Subscription"
                value=""
                disabled={subscriptions.isPending}
                placeholder={candidates.length ? "Pick a subscription…" : "None carry this type yet"}
                onChange={(v) => v !== "" && onChange({ subscriptionId: Number(v) })}
                options={candidates.map((s) => ({ value: String(s.id), label: s.name }))}
              />
            </div>
          </div>
        ) : (
          <Field inline label="Subscription" htmlFor="bs-subscription" hint={`Carries ${informationTypeCode}. Click its cards on the canvas to edit its steps.`}>
            <SearchSelect
              id="bs-subscription"
              aria-label="Subscription"
              value={draft.subscriptionId === null ? "" : String(draft.subscriptionId)}
              disabled={disabled || subscriptions.isPending || (draft.subscriptionId !== null && draft.subscriptionId < 0)}
              placeholder={draft.subscriptionId !== null && draft.subscriptionId < 0 ? "New subscription, defined on the canvas" : "Pick a subscription…"}
              onChange={(v) => v !== "" && onChange({ subscriptionId: Number(v) })}
              options={candidates.map((s) => ({ value: String(s.id), label: s.name }))}
            />
            <PanelLinks
              view={draft.subscriptionId !== null && draft.subscriptionId > 0 ? `/subscriptions/${draft.subscriptionId}` : undefined}
              onCreate={canCreateSubscription && !disabled && draft.subscriptionId === null ? onNewSubscription : undefined}
              createLabel="New subscription"
            />
          </Field>
        )}
      </PanelSection>

      <PanelSection step={3} title="Route details">
        <Field
          inline
          label="Name"
          htmlFor="bs-route-name"
          hint="Optional. The card's title. Left empty, it is titled by its subscription."
        >
          <TextInput
            id="bs-route-name"
            value={draft.name}
            disabled={disabled}
            maxLength={200}
            placeholder={draft.fallback ? OTHERWISE : conditionText(draft.matchExpression, promotedProperties, `Every ${item}`)}
            onChange={(e) => onChange({ name: e.target.value })}
          />
        </Field>
        <Field inline label={noPartner.field} htmlFor="bs-partner" hint="Whose {{partner.…}} values its adapters fill in.">
          <SearchSelect
            id="bs-partner"
            aria-label={noPartner.field}
            value={draft.partnerMatch ? "match" : draft.partner === "none" ? "none" : String(draft.partner)}
            disabled={disabled || partners.isPending}
            onChange={(v) =>
              onChange(
                v === "match"
                  ? { partner: "none", partnerMatch: draft.partnerMatch ?? { partnerProperty: "", documentProperty: "" } }
                  : { partner: v === "none" ? "none" : Number(v), partnerMatch: null },
              )
            }
            options={[
              { value: "none", label: noPartner.label, hint: noPartner.hint },
              // A fallback takes everything left over, so it can't pass over an item nobody matches.
              ...(matchesPartners && !draft.fallback
                ? [{ value: "match", label: `The partner that matches the ${item}`, hint: `Found for each ${item} by a value in it` }]
                : []),
              ...(partners.data ?? [])
                .filter((p) => !p.isSystem)
                .map((p) => ({
                  value: String(p.id),
                  label: p.name,
                  hint: `${p.propertyKeys.length} propert${p.propertyKeys.length === 1 ? "y" : "ies"}`,
                })),
            ]}
          />
          <PanelLinks
            onEdit={typeof draft.partner === "number" ? () => onEditPartner(draft.partner as number) : undefined}
            editLabel="Edit its values"
            onCreate={canCreatePartner && !disabled ? onNewPartner : undefined}
            createLabel="New partner"
          />
          {/*
            Said here, at save time, because the alternative is finding out at run time:
            with no partner the token is never substituted and reaches the adapter as the
            literal text "{{partner.x}}", which surfaces as "UriFormatException: Invalid
            URI" - an error naming nothing that appears on this screen.
          */}
          {draft.partnerMatch && (
            <PartnerMatchFields
              match={draft.partnerMatch}
              item={item}
              promotedProperties={promotedProperties}
              partnerKeys={[...new Set((partners.data ?? []).filter((p) => !p.isSystem).flatMap((p) => p.propertyKeys))].sort()}
              disabled={disabled}
              onChange={(partnerMatch) => onChange({ partnerMatch })}
            />
          )}
          {draft.partner === "none" && !draft.partnerMatch && partnerTokenSlots.length > 0 && (
            <p className="mt-1.5 rounded-lg bg-warn-100 px-2.5 py-2 text-[12px] text-warn-700">
              The {partnerTokenSlots.join(" and ")} {partnerTokenSlots.length === 1 ? "uses" : "use"}{" "}
              <code className="font-mono">{"{{partner.…}}"}</code>, which resolves to nothing without
              a partner. Pick one, or take the token out of the adapter.
            </p>
          )}
        </Field>
        {options}
      </PanelSection>
    </div>
  );
}

/** Which of a partner's properties is compared with which of the item's. */
function PartnerMatchFields({
  match,
  item,
  promotedProperties,
  partnerKeys,
  disabled,
  onChange,
}: {
  match: PartnerMatch;
  item: string;
  promotedProperties: { key: string; path: string }[];
  /** Every property some partner has, offered while typing. */
  partnerKeys: string[];
  disabled: boolean;
  onChange: (match: PartnerMatch) => void;
}) {
  const known = promotedProperties.map((p) => p.key);
  const options = match.documentProperty && !known.includes(match.documentProperty) ? [match.documentProperty, ...known] : known;
  return (
    <div className="mt-2 space-y-2 rounded-lg border border-ink-200 px-2.5 py-2.5 text-[13px]">
      <p className="text-ink-600">Runs as the partner whose</p>
      <TextInput
        aria-label="Partner property"
        title="A property on the partners' pages, such as a customer or vessel ID. Each partner has its own value."
        list="bs-partner-keys"
        value={match.partnerProperty}
        disabled={disabled}
        maxLength={200}
        placeholder="Partner property"
        onChange={(e) => onChange({ ...match, partnerProperty: e.target.value })}
      />
      <datalist id="bs-partner-keys">
        {partnerKeys.map((k) => (
          <option key={k} value={k} />
        ))}
      </datalist>
      <p className="text-ink-600">equals the {item}'s</p>
      <SearchSelect
        id="bs-partner-match-document"
        aria-label="Document property"
        value={match.documentProperty}
        disabled={disabled}
        placeholder={known.length ? "Pick a promoted property…" : "This information type promotes no properties"}
        onChange={(v) => onChange({ ...match, documentProperty: v })}
        options={options.map((k) => ({ value: k, label: k }))}
      />
      <p className="text-[12px] text-ink-500">
        No partner has it: this route doesn't take the {item}. Two partners have it: the {item} stops with an error.
      </p>
    </div>
  );
}

/** Subscription-level facts: name, whether it runs, and the lane and policy it runs under. */
export function SubscriptionBody({
  draft,
  onChange,
  disabled,
  health,
  lastException,
  /** Set while the subscription is being defined here - the name is the first thing asked. */
  autoFocusName = false,
  response,
}: {
  draft: SubscriptionDraft;
  onChange: (patch: Partial<SubscriptionDraft>) => void;
  disabled: boolean;
  health: { isRunning: boolean; consecutiveFailures: number } | null;
  lastException: string | null;
  autoFocusName?: boolean;
  /**
   * A response subscription's own two questions. What it carries is asked only while it is
   * being defined - nothing imposes it, unlike a route's, and it is fixed once it exists.
   */
  response?: {
    informationType?: { value: number | null; onChange: (id: number | null) => void };
  };
}) {
  const workGroups = useQuery({
    queryKey: keys.workGroups.list,
    queryFn: () => api.listWorkGroups(),
  });
  const retryPolicies = useQuery({ queryKey: keys.retryPolicies.list, queryFn: () => api.listRetryPolicies() });

  return (
    <div className="space-y-4">
      <PanelSection
        title="The subscription"
        description="Name it here; its steps are the cards beside it on the canvas - click each to fill it in."
        needed={draft.name.trim().length < 2}
      >
        <Field inline label="Name" htmlFor="bs-int-name" hint="At least two characters.">
          <TextInput
            id="bs-int-name"
            value={draft.name}
            disabled={disabled}
            autoFocus={autoFocusName}
            placeholder="e.g. Coral orders to SAP"
            onChange={(e) => onChange({ name: e.target.value })}
          />
        </Field>
        {response?.informationType && (
          <Field inline label="Carries" htmlFor="bs-int-type" hint="What the responses it runs on are. Fixed once made.">
            <InfoTypePicker id="bs-int-type" value={response.informationType.value} onChange={response.informationType.onChange} />
          </Field>
        )}
        {response && (
          <Field inline label="Bad responses" hint="Whether it also runs when the delivery that fed it failed.">
            <div className="pt-1.5">
              <Checkbox
                label="Also run on a bad response"
                description="On, it also gets the error bodies, so its mapper has to be able to read them."
                checked={draft.runOnBadResponses}
                disabled={disabled}
                onChange={(e) => onChange({ runOnBadResponses: e.target.checked })}
              />
            </div>
          </Field>
        )}
        <Field inline label="Work group" htmlFor="bs-int-wg" hint="Which queue lane its messages wait in.">
          <SearchSelect
            id="bs-int-wg"
            value={draft.workGroupId === null ? "" : String(draft.workGroupId)}
            disabled={disabled}
            onChange={(v) => onChange({ workGroupId: v === "" ? null : Number(v) })}
            clearLabel="Ungrouped (default lane)"
            options={(workGroups.data ?? []).map((w) => ({
              value: String(w.id),
              label: w.name,
              // Two groups may share a name AND a bus message name, so neither tells them
              // apart. The queue name carries the id, which is the part that always differs.
              code: workGroupQueueName(w),
            }))}
          />
        </Field>
        <Field inline label="Retry policy" htmlFor="bs-int-rp" hint="What happens when its delivery fails.">
          <SearchSelect
            id="bs-int-rp"
            value={draft.retryPolicyId === null ? "" : String(draft.retryPolicyId)}
            disabled={disabled}
            onChange={(v) => onChange({ retryPolicyId: v === "" ? null : Number(v) })}
            clearLabel="None - failures are not retried"
            options={(retryPolicies.data ?? []).map((p) => ({ value: String(p.id), label: p.name }))}
          />
        </Field>
        {health && (
          <Field inline label="Right now">
            <div className="pt-1.5">
              <HealthBadge {...health} />
            </div>
          </Field>
        )}
      </PanelSection>
      {lastException && <ExceptionBlock text={lastException} title="Last error" />}
    </div>
  );
}

/** The validator: checks a call before anything is delivered, and refuses it with its reasons. */
export function ValidationBody({
  draft,
  saved,
  onChange,
  disabled,
}: {
  draft: SubscriptionDraft;
  /** As stored, for the secrets a change would lose. */
  saved?: SubscriptionDraft;
  onChange: (patch: Partial<SubscriptionDraft>) => void;
  disabled: boolean;
}) {
  return (
    <AdapterConfig
      kind="validator"
      adapterId={draft.validatorId}
      properties={draft.validatorProperties}
      saved={saved?.validatorProperties}
      // A pinned version belongs to the adapter it was made on, so choosing another clears it.
      onChange={(validatorId, validatorProperties) =>
        onChange({ validatorId, validatorProperties, ...(validatorId !== draft.validatorId && { validatorVersion: null }) })
      }
      disabled={disabled}
      noneLabel="None - every call goes through"
    />
  );
}

export function TransformationBody({
  draft,
  saved,
  onChange,
  disabled,
  mapperEditorHref,
}: {
  draft: SubscriptionDraft;
  /** As stored, for the secrets a change would lose. */
  saved?: SubscriptionDraft;
  onChange: (patch: Partial<SubscriptionDraft>) => void;
  disabled: boolean;
  mapperEditorHref?: string | null;
}) {
  return (
    <AdapterConfig
      kind="mapper"
      adapterId={draft.mapperId}
      properties={draft.mapperProperties}
      saved={saved?.mapperProperties}
      onChange={(mapperId, mapperProperties) =>
        onChange({ mapperId, mapperProperties, ...(mapperId !== draft.mapperId && { mapperVersion: null }) })
      }
      disabled={disabled}
      noneLabel="None - the message passes through unchanged"
      mapperEditorHref={mapperEditorHref}
    />
  );
}

export function DeliveryBody({
  draft,
  saved,
  onChange,
  disabled,
  sourceValues,
}: {
  draft: SubscriptionDraft;
  /** As stored, for the secrets a change would lose. */
  saved?: SubscriptionDraft;
  onChange: (patch: Partial<SubscriptionDraft>) => void;
  disabled: boolean;
  /** Set on a hop whose handler can read the delivered document. */
  sourceValues?: SourceDocument | null;
}) {
  return (
    <AdapterConfig
      kind="handler"
      adapterId={draft.handlerId}
      properties={draft.handlerProperties}
      saved={saved?.handlerProperties}
      onChange={(handlerId, handlerProperties) =>
        onChange({ handlerId, handlerProperties, ...(handlerId !== draft.handlerId && { handlerVersion: null }) })
      }
      disabled={disabled}
      noneLabel="None - the message stops here"
      sourceValues={sourceValues}
    />
  );
}

export function ResponseBody({
  draft,
  onChange,
  disabled,
  candidates,
  informationTypeId,
  openStep,
  onNewResponseSubscription,
  onOpenResponseSubscription,
}: {
  draft: SubscriptionDraft;
  onChange: (patch: Partial<SubscriptionDraft>) => void;
  disabled: boolean;
  candidates: ThenCandidate[];
  /** This subscription's own information type: the original file's. */
  informationTypeId?: number | null;
  /** The step open as the next hop on the canvas. */
  openStep?: number;
  /** Draws a new response subscription as the next hop; absent where the canvas stops. */
  onNewResponseSubscription?: () => void;
  onOpenResponseSubscription?: (id: number, step: number) => void;
}) {
  return (
    <div className="space-y-3">
      <ResponseFields
        handlerId={draft.handlerId}
        then={draft.then}
        responseMessageTypeName={draft.responseMessageTypeName}
        onChange={onChange}
        disabled={disabled}
        candidates={candidates}
        informationTypeId={informationTypeId}
        openStep={openStep}
        idPrefix="bs-resp"
        onNewResponseSubscription={onNewResponseSubscription}
        onOpenResponseSubscription={onOpenResponseSubscription}
      />
      {draft.handlerId !== null && (
        <p className="text-[12px] text-ink-500">
          A bus message is a fan-out - every gateway listening on Bitween's internal bus picks it
          up through its routes for that message's information type, this one included if it
          listens there.
        </p>
      )}
    </div>
  );
}

/** The links under a picker. Everything here acts in place; nothing navigates away. */
function PanelLinks({
  view,
  onEdit,
  editLabel = "Edit",
  onCreate,
  createLabel,
}: {
  view?: string;
  onEdit?: () => void;
  editLabel?: string;
  onCreate?: () => void;
  createLabel: string;
}) {
  if (!view && !onEdit && !onCreate) return null;
  return (
    <div className="mt-1 flex items-center gap-3">
      {view && (
        <Link to={view} className="text-[13px] font-medium link">
          View
        </Link>
      )}
      {onEdit && (
        <button
          type="button"
          onClick={onEdit}
          className="text-[13px] font-medium link"
        >
          {editLabel}
        </button>
      )}
      {onCreate && (
        <button
          type="button"
          onClick={onCreate}
          className="inline-flex items-center gap-1 text-[13px] font-medium link"
        >
          <Plus className="size-3" /> {createLabel}
        </button>
      )}
    </div>
  );
}

/**
 * A saved subscription's own panels, the same ones its page has: its name, its running state,
 * and its overview - health, versions, history, notifications, lane and retry.
 *
 * Edits go into the canvas's draft of it, so the one save bar covers them with the rest of the
 * route. The running state does not: it applies as soon as it is confirmed, as on its page.
 */
export function SubscriptionPanels({
  s,
  draft,
  onChange,
  disabled,
  entryPoints,
  onEnabledChanged,
  response,
  onRestored,
  unsaved,
  ownPage = false,
  scheduled = false,
}: {
  s: SubscriptionDetail;
  draft: SubscriptionDraft;
  onChange: (patch: Partial<SubscriptionDraft>) => void;
  disabled: boolean;
  entryPoints: EntryPoint[];
  onEnabledChanged: (enabled: boolean) => void;
  /** A response subscription also says whether it runs on a bad response. */
  response: boolean;
  /** A version was restored: the page's copy of this subscription is now out of date. */
  onRestored: () => void;
  /** This page holds unsaved changes to it, which a restore drops. */
  unsaved: boolean;
  /** Shown on its own page - a response subscription's, an aggregation's: no link to where you are. */
  ownPage?: boolean;
  /** Runs on a schedule of its own - an aggregation - so its overview says when it runs next and last. */
  scheduled?: boolean;
}) {
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
        <div className="w-80">
          <Field label="Name" htmlFor="bs-int-name">
            <TextInput
              id="bs-int-name"
              value={draft.name}
              disabled={disabled}
              onChange={(e) => onChange({ name: e.target.value })}
            />
          </Field>
        </div>
        {/* Its own page has the switch on its toolbar already. */}
        {!ownPage && (
          <div className="space-y-1.5">
            <p className="text-[13px] font-medium text-ink-700">Running state</p>
            <SubscriptionRunState s={s} onEnabledChanged={onEnabledChanged} />
          </div>
        )}
        {!ownPage && (
          <Link
            to={subscriptionPath(s.id, s.type)}
            className="pb-2 text-[13px] font-medium link"
            title="Its own page, with the same panels and nothing else around them"
          >
            Open its page
          </Link>
        )}
      </div>
      {response && (
        <Checkbox
          label="Also run on a bad response"
          description="Off, it only runs when the delivery that fed it succeeded. On, it also gets the error bodies, so its mapper has to be able to read them."
          checked={draft.runOnBadResponses}
          disabled={disabled}
          onChange={(e) => onChange({ runOnBadResponses: e.target.checked })}
        />
      )}
      <Overview
        s={s}
        draft={draft}
        set={(key, value) => onChange({ [key]: value } as Partial<SubscriptionDraft>)}
        canEdit={!disabled}
        entryPoints={entryPoints}
        scheduled={scheduled}
        onRestored={onRestored}
        unsaved={unsaved}
      />
    </div>
  );
}

/** A route's own history: its filter, partner, name and subscription changes. */
export function RouteHistory({ routeId }: { routeId: number }) {
  return <HistoryCard entityName="Route" entityKey={routeId} />;
}

/**
 * The gateway's own panels, shown when nothing on the canvas is selected: what it carries,
 * where from, how many routes, and what has changed on it.
 */
export function GatewayPanels({
  gateway,
  informationTypeCode,
  busMessageTypeName,
  onEditSource,
}: {
  gateway: BusGatewayDetail;
  informationTypeCode: string;
  busMessageTypeName: string | null;
  onEditSource?: () => void;
}) {
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start gap-x-10 gap-y-4 px-1 pb-2">
        <Fact label="Carries">
          <Link to={`/information-types/${gateway.informationTypeId}`} className="hover:link">
            {informationTypeCode}
          </Link>
          {gateway.dataSourceId == null && busMessageTypeName && (
            <code className="ml-1.5 font-mono text-[11px] text-ink-500">{busMessageTypeName}</code>
          )}
        </Fact>
        <Fact label="Source">
          <span className="flex items-center gap-2">
            {gateway.dataSourceId == null ? (
              "Bitween's internal bus"
            ) : (
              <>
                {gateway.dataSourceName} <code className="font-mono text-[11px] text-ink-500">{gateway.endpoint}</code>
              </>
            )}
            {onEditSource && (
              <button type="button" onClick={onEditSource} className="text-[13px] font-medium link" title="Change where this gateway's messages come from">
                Change
              </button>
            )}
          </span>
        </Fact>
        <Fact label="Routes">
          {gateway.routes.length === 0 ? (
            <span className="text-ink-500">None - every message is ignored</span>
          ) : (
            offeredText(gateway.routes)
          )}
        </Fact>
        <Fact label="State">{gateway.inactive ? "Off" : "Running"}</Fact>
      </div>
    </div>
  );
}
