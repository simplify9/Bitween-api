import { useState } from "react";
import { Link, Navigate, useParams } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Play } from "lucide-react";
import { api, type SubscriptionInfo } from "../../api";
import { keys } from "../../api/queryKeys";
import { useSessionCan } from "../../auth/useSessionCan";
import { Can } from "../../auth/guards";
import { Button, FormError } from "../../components/ui/basics";
import { Checkbox, Field, TextInput } from "../../components/ui/forms";
import { ConfirmDialog } from "../../components/ui/overlays";
import { SearchSelect } from "../../components/ui/SearchSelect";
import { AggregationFields } from "../../components/config/AggregationFields";
import { AggregationRetentionWarning } from "../../components/config/AggregationRetentionWarning";
import { ScheduleEditor } from "../../components/config/ScheduleEditor";
import { PartnerPicker } from "../../components/config/pickers";
import { useSubscriptionsCache } from "../../components/config/lookups";
import { schedulesSummary } from "../../lib/schedules";
import { timeUntil } from "../../lib/dates";
import { ReceiveAttemptsPanel } from "../subscriptions/studio/ReceiveAttemptsPanel";
import type { StudioGateway, StudioKind, StudioPartProps } from "../bus-gateways/studio/kind";
import { RouteStudio } from "../bus-gateways/studio/RouteStudio";
import { overdueMs, useFollowRun } from "../scheduled-jobs/followRun";
import { StuckMark } from "../scheduled-jobs/StuckMark";
import { PanelSection } from "../bus-gateways/studio/PanelSection";
import { BLANK_ONLY_ROUTE, NO_ROUTES, onlyRouteOf } from "../bus-gateways/studio/single";
import { subscriptionPath } from "../../lib/subscriptionPaths";

/** An aggregation as its canvas reads it: itself, as the one route of a stand-in gateway. */
interface AggregationStudio extends StudioGateway {
  /** Whose exchanges it rolls up. Fixed once made. */
  aggregationForId: number | null;
  sourceName: string | null;
  /** Who the roll-up belongs to. */
  partnerId: number | null;
  nextRunOn: string | null;
  isRunning: boolean;
}

/** What only a new one asks: both are fixed once it exists. */
interface AggregationSettings {
  aggregationForId: number | null;
  partnerId: number | null;
  /** Picked by hand, rather than the source's own suggested. */
  partnerTouched: boolean;
}

/**
 * An aggregation, on the canvas the gateways and jobs have: what it rolls up and when, then its one
 * pipeline and what happens after it. Opened new it is the same canvas, unsaved until Create - from
 * a subscription's page (`?source=`), with that subscription already the one it rolls up.
 */
export function AggregationPage() {
  const id = Number(useParams().id);
  const type = useSubscriptionsCache().data?.find((s) => s.id === id)?.type;
  // A typed or stale address: another type's subscription has a page of its own.
  if (type && type !== "Aggregation") return <Navigate to={subscriptionPath(id)} replace />;
  return <RouteStudio kind={aggregationKind} />;
}

export function NewAggregationPage() {
  return <RouteStudio kind={aggregationKind} isNew />;
}

/**
 * Who a new one belongs to: the partner picked, or the source's own until one is - a suggestion, since
 * the roll-up's partner answers a different question from the source's.
 */
const partnerOf = (settings: AggregationSettings, subscriptions: SubscriptionInfo[] | undefined) =>
  settings.partnerTouched
    ? settings.partnerId
    : (subscriptions?.find((s) => s.id === settings.aggregationForId)?.partnerIds[0] ?? null);

const load = async (id: number): Promise<AggregationStudio> => {
  const [s, all] = await Promise.all([api.getSubscription(id), api.listSubscriptions()]);
  return {
    id: s.id,
    name: s.name,
    inactive: !s.enabled,
    routes: [onlyRouteOf(s)],
    aggregationForId: s.aggregationForId,
    sourceName: all.find((x) => x.id === s.aggregationForId)?.name ?? null,
    partnerId: s.partnerId,
    nextRunOn: s.nextReceiveOn,
    isRunning: s.isRunning,
  };
};

function AggregationPanels({ gateway, canEdit, settings, onSettings, pipeline }: StudioPartProps<AggregationStudio, AggregationSettings>) {
  const isNew = !!pipeline?.isNew;
  const draft = pipeline?.draft ?? null;
  const subscriptions = useSubscriptionsCache();
  const partners = useQuery({ queryKey: keys.partners.list, queryFn: () => api.listPartners() });
  // A roll-up of a roll-up is not a shape anyone has asked for, and the server's picker refuses it too.
  const candidates = (subscriptions.data ?? []).filter((s) => s.type !== "Aggregation");
  const sourceId = isNew ? (settings?.aggregationForId ?? null) : gateway.aggregationForId;
  const source = subscriptions.data?.find((s) => s.id === sourceId) ?? null;
  const partnerId = isNew ? (settings ? partnerOf(settings, subscriptions.data) : null) : gateway.partnerId;

  return (
    <div className="space-y-4">
      <PanelSection
        step={isNew ? 1 : undefined}
        title="The aggregation"
        description={isNew ? "Then fill in its steps: click Delivery on the canvas." : undefined}
        needed={isNew && (!draft || draft.name.trim().length < 2 || sourceId === null || partnerId === null)}
      >
        {draft && (
          <Field inline label="Name" htmlFor="ag-name" hint={isNew ? "At least two characters." : undefined}>
            <TextInput
              id="ag-name"
              maxLength={100}
              value={draft.name}
              disabled={!canEdit}
              autoFocus={isNew}
              placeholder={source ? `e.g. ${source.name} - daily manifest` : "e.g. Daily invoice manifest"}
              onChange={(e) => pipeline!.onChange({ name: e.target.value })}
            />
          </Field>
        )}
        <Field inline label="Rolls up" htmlFor="ag-source" hint="Only its successful exchanges are collected. Fixed once made.">
          {isNew && !source ? (
            <SearchSelect
              id="ag-source"
              aria-label="Subscription to roll up"
              value={sourceId === null ? "" : String(sourceId)}
              disabled={subscriptions.isPending}
              onChange={(v) => v !== "" && onSettings({ aggregationForId: Number(v) })}
              placeholder="Pick a subscription…"
              options={candidates.map((s) => ({ value: String(s.id), label: s.name, hint: s.type }))}
            />
          ) : (
            <p className="flex items-center gap-3 pt-2 text-sm">
              {source ? (
                <Link to={`/subscriptions/${source.id}`} className="hover:link">
                  {source.name}
                </Link>
              ) : (
                (gateway.sourceName ?? `#${gateway.aggregationForId}`)
              )}
              {isNew && (
                <button
                  type="button"
                  className="text-[13px] font-medium link"
                  onClick={() => onSettings({ aggregationForId: null })}
                  title="Pick another subscription to roll up"
                >
                  Change
                </button>
              )}
            </p>
          )}
        </Field>
        {draft && (
          <Field inline label="Collects" hint="Which file of each collected exchange the roll-up links to.">
            <AggregationFields
              target={draft.aggregationTarget}
              onTargetChange={(aggregationTarget) => pipeline!.onChange({ aggregationTarget })}
              disabled={!canEdit}
            />
          </Field>
        )}
        <Field
          inline
          label="Partner"
          htmlFor="ag-partner"
          hint="Who the roll-up belongs to, and whose {{partner.…}} values its delivery uses. Fixed once made."
        >
          {isNew ? (
            <PartnerPicker
              id="ag-partner"
              value={partnerId}
              onChange={(v) => onSettings({ partnerId: v === "none" ? null : v, partnerTouched: true })}
            />
          ) : gateway.partnerId === null ? (
            <p className="pt-2 text-sm">None</p>
          ) : (
            <Link to={`/partners/${gateway.partnerId}`} className="inline-block pt-2 text-sm hover:link">
              {partners.data?.find((p) => p.id === gateway.partnerId)?.name ?? `#${gateway.partnerId}`}
            </Link>
          )}
        </Field>
        {isNew && draft && (
          <Field inline label="When made" hint="Its first run collects everything the source ever produced.">
            <div className="pt-1.5">
              <Checkbox
                label="On as soon as it is made"
                description="Off by default: turn it on once you've checked the pipeline."
                checked={draft.enabled}
                disabled={!canEdit}
                onChange={(e) => pipeline!.onChange({ enabled: e.target.checked })}
              />
            </div>
          </Field>
        )}
      </PanelSection>
      {draft && (
        <PanelSection title="Schedule" description="When the source's exchanges are rolled up." needed={draft.schedules.length === 0}>
          <div className="space-y-3 py-3">
            <ScheduleEditor schedules={draft.schedules} onChange={(schedules) => pipeline!.onChange({ schedules })} disabled={!canEdit} />
            <AggregationRetentionWarning schedules={draft.schedules} />
          </div>
        </PanelSection>
      )}
      {/* Whether it ran, and what each run rolled up: what an operator opens it to see. */}
      {!isNew && (
        <Can permission="exchanges.view">
          <ReceiveAttemptsPanel subscriptionId={gateway.id} kind="aggregation" />
        </Can>
      )}
    </div>
  );
}

/** Roll up now, on the toolbar: an operator shouldn't have to know which card hides it. */
function AggregationToolbar({ gateway, pipeline }: StudioPartProps<AggregationStudio, AggregationSettings>) {
  const queryClient = useQueryClient();
  const canOperate = useSessionCan("subscriptions.operate");
  const [confirming, setConfirming] = useState(false);
  const isNew = !!pipeline?.isNew;
  const health = useQuery({
    queryKey: keys.subscriptions.scheduleHealth,
    queryFn: () => api.listScheduleHealth(),
    enabled: !isNew,
  });
  const stuck = health.data?.find((h) => h.subscriptionId === gateway.id)?.stuck ?? false;
  // Everything about a subscription is under this one: the page, its runs and the scheduler's view.
  const refresh = () => void queryClient.invalidateQueries({ queryKey: keys.subscriptions.all });
  const aggregate = useMutation({
    mutationFn: () => api.aggregateNow(gateway.id),
    onSuccess: refresh,
  });
  const clear = useMutation({ mutationFn: () => api.clearRunning(gateway.id), onSuccess: refresh });
  useFollowRun(!isNew && !gateway.inactive && !stuck && (gateway.isRunning || overdueMs(gateway.nextRunOn) >= 0), refresh);
  if (isNew) return null;
  return (
    <>
      {stuck ? (
        <StuckMark canClear={canOperate} onClear={() => clear.mutate()} />
      ) : (
        gateway.isRunning && <span className="shrink-0 text-[12px] text-ink-500">Running now</span>
      )}
      {canOperate && (
        <Button
        size="sm"
        onClick={() => setConfirming(true)}
        // A disabled aggregation returns at once and records nothing, so the button would seem to work.
        disabled={gateway.inactive || stuck}
        title={
          gateway.inactive
            ? "Turn it on first - an aggregation that is off never runs, even by hand."
            : stuck
              ? "Clear the running mark first: a run asked for now would be skipped."
              : "Collect everything outstanding now and run the delivery, without waiting for the schedule."
        }
      >
        <Play className="size-3.5" /> Roll up now
        </Button>
      )}
      <FormError>{aggregate.error?.message ?? clear.error?.message}</FormError>
      {confirming && (
        <ConfirmDialog
          title="Roll up now?"
          body={`${gateway.name} collects everything outstanding now and runs its delivery - outside its schedule.`}
          confirmLabel="Roll up now"
          onConfirm={async () => {
            await aggregate.mutateAsync();
          }}
          onClose={() => setConfirming(false)}
        />
      )}
    </>
  );
}

const aggregationKind: StudioKind<AggregationStudio, AggregationSettings> = {
  noun: "aggregation",
  arrivals: "exchanges",
  listPath: "/aggregations",
  listLabel: "Aggregations",
  permissions: { edit: "subscriptions.edit", delete: "subscriptions.delete" },
  subscriptionType: "Aggregation",
  storagePrefix: "bitween-aggregation-studio",
  // Under subscriptions: whatever changes a subscription - its run state, a save elsewhere - reloads it.
  keys: { all: keys.subscriptions.all, detail: (id) => [...keys.subscriptions.all, "studio", id] },
  load,
  saveName: async (g, name) => {
    await api.updateSubscription(g.id, { name });
  },
  setInactive: async (g, inactive) => {
    await api.updateSubscription(g.id, { enabled: !inactive });
  },
  deleteGateway: (id) => api.deleteSubscription(id),
  ...NO_ROUTES,
  // A roll-up is always the built-in aggregation document: nothing to filter on.
  routeType: () => null,
  // No Validation: a roll-up exchange is made by the aggregation job, never by a route.
  stages: ["transformation", "delivery", "response"],
  settings: {
    of: (g) => ({ aggregationForId: g.aggregationForId, partnerId: g.partnerId, partnerTouched: false }),
    // Only a new one asks for them, and a new one's save is Create.
    changes: () => [],
    save: async () => {},
  },
  deleteText: "is deleted, with its history. What it has not rolled up yet is never rolled up.",
  source: (g, _types, edited) => {
    const schedules = edited?.draft?.schedules ?? [];
    return {
      title: "Rolls up",
      detail:
        g.id === 0
          ? edited?.settings?.aggregationForId
            ? (edited.subscriptions?.find((x) => x.id === edited.settings!.aggregationForId)?.name ?? "…")
            : "Pick what it rolls up"
          : (g.sourceName ?? `#${g.aggregationForId}`),
      facts: [
        schedules.length ? schedulesSummary(schedules) : "No schedule yet",
        // Whether it is running is the toolbar's to say: only it knows a running mark left behind.
        ...(!g.inactive && !g.isRunning && g.nextRunOn ? [`Next run ${timeUntil(g.nextRunOn)}`] : []),
      ],
    };
  },
  Toolbar: AggregationToolbar,
  GatewayPanels: AggregationPanels,
  gatewayDescription: "What it rolls up, whose it is, and when. Pick a step on the canvas to see its panels.",
  single: {
    blank: (params) => {
      const source = Number(params.get("source"));
      return {
        id: 0,
        name: "",
        inactive: false,
        routes: [BLANK_ONLY_ROUTE],
        aggregationForId: Number.isInteger(source) && source > 0 ? source : null,
        sourceName: null,
        partnerId: null,
        nextRunOn: null,
        isRunning: false,
      };
    },
    // Once a day at midnight to start with, so it can run as soon as it has a delivery.
    // Made off: its first run sweeps up every successful exchange its source has ever produced, which
    // for an old source can be a very large first roll-up going straight to a partner.
    seed: { enabled: false, schedules: [{ recurrence: "Daily", days: 0, hours: 0, minutes: 0, backwards: false }] },
    missing: (draft, settings, subscriptions) =>
      [
        settings.aggregationForId === null && "a subscription to roll up",
        partnerOf(settings, subscriptions) === null && "a partner",
        draft.schedules.length === 0 && "a schedule",
      ].filter((x): x is string => typeof x === "string"),
    create: async (draft, settings) => {
      const subscriptions = settings.partnerTouched ? undefined : await api.listSubscriptions();
      return (
        await api.createSubscription({
          type: "Aggregation",
          ...draft,
          name: draft.name.trim(),
          // Ignored for this type: the server makes it the built-in aggregation document.
          informationTypeId: 0,
          partnerId: partnerOf(settings, subscriptions),
          aggregationForId: settings.aggregationForId,
        })
      ).id;
    },
    createPermission: "subscriptions.create",
  },
};
