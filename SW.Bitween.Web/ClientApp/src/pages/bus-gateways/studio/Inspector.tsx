import { Link } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { useRef } from "react";
import { PanelBottomClose, Plus, X, type LucideIcon } from "lucide-react";
import { api, type BusGatewayDetail, type InformationTypeFormat, type SubscriptionDetail, type SubscriptionType } from "../../../api";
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
import { conditionText, OTHERWISE, type SubscriptionDraft, type RouteDraft } from "./model";
import { HistoryCard } from "../../../components/config/HistoryCard";
import { Overview } from "../../subscriptions/studio/Overview";
import { Fact } from "../../subscriptions/studio/Fact";
import { SubscriptionRunState } from "../../subscriptions/studio/SubscriptionRunState";
import type { EntryPoint } from "../../subscriptions/studio/model";
import { subscriptionPath } from "../../../lib/subscriptionPaths";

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
  onHide: () => void;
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
  disabled,
  partnerTokenSlots,
  onNewPartner,
  onEditPartner,
  onNewSubscription,
  fallbackTakenBy,
  fallbackScope = "gateway",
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

  return (
    <div className="space-y-5">
      <Field
        label="Name"
        htmlFor="bs-route-name"
        hint="Optional. The route card's title on the canvas, e.g. what the filter means. Left empty, the card is titled by its subscription. The filter shows under it either way."
      >
        <TextInput
          id="bs-route-name"
          value={draft.name}
          disabled={disabled}
          maxLength={200}
          placeholder={draft.fallback ? OTHERWISE : conditionText(draft.matchExpression, promotedProperties, `Every ${item}`)}
          onChange={(e) => onChange({ name: e.target.value })}
          className="max-w-xl"
        />
      </Field>
      <div title={fallbackTakenBy && !draft.fallback ? `"${fallbackTakenBy}" is already the fallback. Only one route can be.` : undefined}>
        <Checkbox
          label="Fallback"
          description={`Takes the ${arrivals} no other route picked up, so nothing goes unhandled. It has no filter of its own.`}
          title={`A fallback route runs only when none of the other routes' filters matched. One per ${fallbackScope}.`}
          checked={draft.fallback}
          disabled={disabled || (!draft.fallback && !!fallbackTakenBy)}
          // A fallback has no filter of its own: the server refuses one that does.
          onChange={(e) => onChange(e.target.checked ? { fallback: true, matchExpression: null } : { fallback: false })}
        />
      </div>
      {!draft.fallback && (
        <Field
          label="Filter"
          hint={`Which ${informationTypeCode} ${arrivals} this route picks up. No filter picks up every one of them.`}
        >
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

      <div className="grid max-w-4xl gap-5 sm:grid-cols-2">
        <Field
          label={noPartner.field}
          htmlFor="bs-partner"
          hint="Whose {{partner.…}} values the adapters resolve against."
        >
          <SearchSelect
            id="bs-partner"
            aria-label={noPartner.field}
            value={draft.partner === "none" ? "none" : String(draft.partner)}
            disabled={disabled || partners.isPending}
            onChange={(v) => onChange({ partner: v === "none" ? "none" : Number(v) })}
            options={[
              { value: "none", label: noPartner.label, hint: noPartner.hint },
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
            onEdit={
              typeof draft.partner === "number" ? () => onEditPartner(draft.partner as number) : undefined
            }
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
          {draft.partner === "none" && partnerTokenSlots.length > 0 && (
            <p className="mt-1.5 rounded-lg bg-warn-100 px-2.5 py-2 text-[12px] text-warn-700">
              The {partnerTokenSlots.join(" and ")} {partnerTokenSlots.length === 1 ? "uses" : "use"}{" "}
              <code className="font-mono">{"{{partner.…}}"}</code>, which resolves to nothing without
              a partner. Pick one, or take the token out of the adapter.
            </p>
          )}
        </Field>

        <Field
          label="Runs the subscription"
          htmlFor="bs-subscription"
          hint={`Only subscriptions carrying ${informationTypeCode} can run here.`}
        >
          <SearchSelect
            id="bs-subscription"
            aria-label="Subscription"
            value={draft.subscriptionId === null ? "" : String(draft.subscriptionId)}
            disabled={disabled || subscriptions.isPending}
            placeholder="Pick a subscription…"
            onChange={(v) => v !== "" && onChange({ subscriptionId: Number(v) })}
            options={candidates.map((s) => ({ value: String(s.id), label: s.name }))}
          />
          <PanelLinks
            view={draft.subscriptionId !== null ? `/subscriptions/${draft.subscriptionId}` : undefined}
            onCreate={canCreateSubscription && !disabled ? onNewSubscription : undefined}
            createLabel="New subscription"
          />
        </Field>
      </div>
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
      <div className="grid max-w-5xl gap-5 sm:grid-cols-3">
        <Field label="Name" htmlFor="bs-int-name">
          <TextInput
            id="bs-int-name"
            value={draft.name}
            disabled={disabled}
            autoFocus={autoFocusName}
            placeholder="e.g. Coral orders to SAP"
            onChange={(e) => onChange({ name: e.target.value })}
          />
        </Field>
        <Field label="Work group" htmlFor="bs-int-wg" hint="Which queue lane its messages wait in.">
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
        <Field label="Retry policy" htmlFor="bs-int-rp">
          <SearchSelect
            id="bs-int-rp"
            value={draft.retryPolicyId === null ? "" : String(draft.retryPolicyId)}
            disabled={disabled}
            onChange={(v) => onChange({ retryPolicyId: v === "" ? null : Number(v) })}
            clearLabel="None - failures are not retried"
            options={(retryPolicies.data ?? []).map((p) => ({ value: String(p.id), label: p.name }))}
          />
        </Field>
      </div>

      {response && (
        <div className="grid max-w-5xl gap-5 sm:grid-cols-2">
          {response.informationType && (
            <Field label="Carries" htmlFor="bs-int-type" hint="The information type of the responses it runs on.">
              <InfoTypePicker
                id="bs-int-type"
                value={response.informationType.value}
                onChange={response.informationType.onChange}
              />
            </Field>
          )}
          <Checkbox
            label="Also run on a bad response"
            description="Off, it only runs when the delivery that fed it succeeded. On, it also gets the error bodies, so its mapper has to be able to read them."
            checked={draft.runOnBadResponses}
            disabled={disabled}
            onChange={(e) => onChange({ runOnBadResponses: e.target.checked })}
          />
        </div>
      )}

      {health && (
        <p className="flex items-center gap-2 text-[13px] text-ink-500">
          Right now: <HealthBadge {...health} />
        </p>
      )}
      {lastException && (
        <ExceptionBlock text={lastException} title="Last error" />
      )}
    </div>
  );
}

/** The validator: checks a call before anything is delivered, and refuses it with its reasons. */
export function ValidationBody({
  draft,
  onChange,
  disabled,
}: {
  draft: SubscriptionDraft;
  onChange: (patch: Partial<SubscriptionDraft>) => void;
  disabled: boolean;
}) {
  return (
    <AdapterConfig
      kind="validator"
      adapterId={draft.validatorId}
      properties={draft.validatorProperties}
      onChange={(validatorId, validatorProperties) => onChange({ validatorId, validatorProperties })}
      disabled={disabled}
      noneLabel="None - every call goes through"
    />
  );
}

export function TransformationBody({
  draft,
  onChange,
  disabled,
  mapperEditorHref,
}: {
  draft: SubscriptionDraft;
  onChange: (patch: Partial<SubscriptionDraft>) => void;
  disabled: boolean;
  mapperEditorHref?: string | null;
}) {
  return (
    <AdapterConfig
      kind="mapper"
      adapterId={draft.mapperId}
      properties={draft.mapperProperties}
      onChange={(mapperId, mapperProperties) => onChange({ mapperId, mapperProperties })}
      disabled={disabled}
      noneLabel="None - the message passes through unchanged"
      mapperEditorHref={mapperEditorHref}
    />
  );
}

export function DeliveryBody({
  draft,
  onChange,
  disabled,
  sourceValues,
}: {
  draft: SubscriptionDraft;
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
      onChange={(handlerId, handlerProperties) => onChange({ handlerId, handlerProperties })}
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
        <div className="space-y-1.5">
          <p className="text-[13px] font-medium text-ink-700">Running state</p>
          <SubscriptionRunState s={s} onEnabledChanged={onEnabledChanged} />
        </div>
        <Link
          to={subscriptionPath(s.id, s.type)}
          className="pb-2 text-[13px] font-medium link"
          title="Its own page, with the same panels and nothing else around them"
        >
          Open its page
        </Link>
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
        scheduled={false}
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
      <div className="flex flex-wrap items-start gap-x-10 gap-y-4 border-b border-ink-200 px-1 pb-5">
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
            `${gateway.routes.length}, all offered every message`
          )}
        </Fact>
        <Fact label="State">{gateway.inactive ? "Off" : "Running"}</Fact>
      </div>
      <HistoryCard entityName="BusGateway" entityKey={gateway.id} />
    </div>
  );
}
