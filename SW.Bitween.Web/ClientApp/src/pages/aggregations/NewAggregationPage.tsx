import { useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { X } from "lucide-react";
import { Button, FormError } from "../../components/ui/basics";
import { Checkbox, Field, TextInput } from "../../components/ui/forms";
import { Panel } from "../../components/ui/Panel";
import { SearchSelect } from "../../components/ui/SearchSelect";
import { AdapterConfig } from "../../components/config/AdapterConfig";
import { useAdapterCatalog } from "../../components/config/adapterCatalog";
import { AggregationFields } from "../../components/config/AggregationFields";
import { ScheduleEditor } from "../../components/config/ScheduleEditor";
import { AggregationRetentionWarning } from "../../components/config/AggregationRetentionWarning";
import { PartnerPicker } from "../../components/config/pickers";
import { useSubscriptionsCache } from "../../components/config/lookups";
import { api, type AggregationTarget, type Schedule } from "../../api";
import { STAGES, type StageId } from "../subscriptions/studio/stages";
import { StageRail } from "../subscriptions/studio/StageRail";
import { adapterIncomplete, faceOf } from "../subscriptions/studio/faces";
import { ResponseFields } from "../subscriptions/studio/ResponseFields";
import { newThenStep, type Draft as StudioDraft } from "../subscriptions/studio/model";
import { BackLink } from "../../components/ui/BackLink";
import { FieldProblem, StillNeeds, useFormCheck } from "../../components/ui/formCheck";
import { DataSourceBinding } from "../subscriptions/studio/DataSourceBinding";
import { LaneAndRetry } from "../subscriptions/studio/LaneAndRetry";
import { useBindsToDataSource } from "../data-sources/providers";
import NativeMapperEditor from "../../components/nativeMapper/NativeMapperEditor";
import { NATIVE_MAPPER_ID } from "../../lib/nativeMapper/types";
import { subscriptionPath } from "../../lib/subscriptionPaths";
import { useDetour } from "../../lib/detour";
import { notificationSlot, notificationsIncomplete, withPickedChannel } from "../../lib/notificationChannels";
import { NotificationsPanel } from "../subscriptions/studio/NotificationsPanel";

/** Local draft state with the patch-and-clear shape the other create pages use. */
function useDraft<T extends object>(initial: T) {
  const [draft, setDraft] = useState<T>(initial);
  const update = (patch: Partial<T>) => setDraft((d) => ({ ...d, ...patch }));
  return [draft, update] as const;
}

/** The whole pipeline - the same nodes the studio page edits for a saved aggregation. */
const STAGES_HERE: StageId[] = ["aggregation", "schedule", "transformation", "delivery", "response"];

type Draft = Pick<
  StudioDraft,
  | "name"
  | "schedules"
  | "aggregationTarget"
  | "mapperId"
  | "mapperProperties"
  | "handlerId"
  | "handlerProperties"
  | "then"
  | "responseMessageTypeName"
  | "workGroupId"
  | "retryPolicyId"
  | "dataSourceId"
  | "notifications"
> & {
  aggregationForId: number | null;
  partnerId: number | null;
  /**
   * Whether the partner shown is the person's own choice. Without this, "cleared it" and
   * "hasn't chosen yet" look identical and the source's partner keeps coming back.
   */
  partnerTouched: boolean;
  enable: boolean;
};

const EMPTY: Draft = {
  name: "",
  aggregationForId: null,
  partnerId: null,
  partnerTouched: false,
  aggregationTarget: "Input",
  // A sensible default so the node starts valid, edited through the full recurrence editor
  // on demand - matching the scheduled-job page. An aggregation has no other trigger, so a
  // draft that starts with none would open on a broken node.
  schedules: [{ recurrence: "Daily", days: 0, hours: 0, minutes: 0, backwards: false }] as Schedule[],
  mapperId: null,
  mapperProperties: {},
  handlerId: null,
  handlerProperties: {},
  then: [],
  responseMessageTypeName: null,
  workGroupId: null,
  retryPolicyId: null,
  dataSourceId: null,
  notifications: [],
  enable: false,
};

/**
 * Creating an aggregation, on the same pipeline the studio page edits - the scheduled-job
 * page's shape, for the same reason: you learn the rail once, and after Create you land on
 * the page you were already looking at.
 *
 * Arrives with `?source=` when started from the subscription being rolled up, in which case
 * the source is fixed and shown rather than picked. Either way it is fixed after creation:
 * the backend's `AggregationForId` has a private setter and the configuration applier skips
 * it, so no update can repoint a live roll-up.
 */
export function NewAggregationPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [params] = useSearchParams();
  const fixedSourceId = params.get("source") ? Number(params.get("source")) : null;
  // Back from creating a response subscription: the roll-up as it was left, with that one picked.
  const detour = useDetour<Draft>();
  // Back from the response trip specifically; a channel trip comes back to the Notifications card.
  const returned = detour.pickedResponse !== null || (detour.kept !== null && detour.slot === null);

  const [stage, setStage] = useState<StageId | null>(returned ? "response" : "aggregation");
  /** The visual mapper, over the page - there is no subscription page to send you to yet. */
  const [mapping, setMapping] = useState(false);

  const allSubscriptions = useSubscriptionsCache();
  const receivers = useAdapterCatalog("receiver");
  const validators = useAdapterCatalog("validator");
  const mappers = useAdapterCatalog("mapper");
  const handlers = useAdapterCatalog("handler");

  // EMPTY first: a draft kept by an older page has no notifications to spread over it.
  const kept = { ...EMPTY, ...(detour.kept ?? { aggregationForId: fixedSourceId }) };
  const [draft, update] = useDraft<Draft>({
    ...kept,
    // Back from creating a response subscription: a step that runs it.
    ...(detour.pickedResponse !== null ? { then: [...(kept.then ?? []), newThenStep(detour.pickedResponse)] } : {}),
    ...(detour.pickedChannel !== null
      ? { notifications: withPickedChannel(kept.notifications, detour.slot, detour.pickedChannel) }
      : {}),
  });
  const bindsToDataSource = useBindsToDataSource();

  const source = allSubscriptions.data?.find((s) => s.id === draft.aggregationForId) ?? null;

  // An aggregation may point at another aggregation - the backend does not stop it, and a
  // chain of roll-ups summarising roll-ups is not a shape anyone has asked for.
  const candidates = (allSubscriptions.data ?? []).filter((s) => s.type !== "Aggregation");

  // The source's own partner where it has one, until the person says otherwise. It is a
  // suggestion rather than an inheritance: a Receiving source usually has no partner at all,
  // and the roll-up's partner answers a different question from the source's anyway.
  const partnerId = draft.partnerTouched ? draft.partnerId : (source?.partnerIds[0] ?? null);

  const create = useMutation({
    mutationFn: () =>
      api.createSubscription({
        type: "Aggregation",
        name: draft.name.trim(),
        // Ignored for this type - the backend forces the built-in Aggregation Document.
        informationTypeId: 0,
        partnerId,
        aggregationForId: draft.aggregationForId,
        aggregationTarget: draft.aggregationTarget,
        schedules: draft.schedules,
        mapperId: draft.mapperId,
        mapperProperties: draft.mapperProperties,
        handlerId: draft.handlerId,
        handlerProperties: draft.handlerProperties,
        then: draft.then,
        responseMessageTypeName: draft.responseMessageTypeName,
        workGroupId: draft.workGroupId,
        retryPolicyId: draft.retryPolicyId,
        dataSourceId: draft.dataSourceId,
        notifications: draft.notifications,
        enabled: draft.enable,
      }),
    onSuccess: (created) => {
      void queryClient.invalidateQueries();
      navigate(subscriptionPath(created.id, "Aggregation"), { replace: true });
    },
  });

  // faceOf works off the studio's full draft shape; the fields this type never has are empty.
  const studioDraft: StudioDraft = {
    ...draft,
    // Set on the subscription once it exists, not while creating it.
    autoPauseAfterFailures: null,
    expectTraffic: null,
    categoryId: null,
    // A new subscription follows the current version of each adapter.
    receiverVersion: null,
    validatorVersion: null,
    mapperVersion: null,
    handlerVersion: null,
    enabled: draft.enable,
    // An aggregation is fed by its source, not by a receiver, and has no Validation
    // stage - see stages.ts.
    receiverId: null,
    receiverProperties: {},
    validatorId: null,
    validatorProperties: {},
    matchExpression: null,
    // Response only.
    runOnBadResponses: false,
  };

  const faces = STAGES_HERE.map((id) =>
    faceOf(id, {
      type: "Aggregation",
      draft: studioDraft,
      catalogs: { receivers, validators, mappers, handlers },
      subscriptionNames: allSubscriptions.data,
      aggregationForId: draft.aggregationForId,
      unsaved: true,
    }),
  );

  const incomplete = {
    transformation: adapterIncomplete(mappers, draft.mapperId, draft.mapperProperties),
    delivery: adapterIncomplete(handlers, draft.handlerId, draft.handlerProperties),
  };
  const unfilled = (Object.keys(incomplete) as (keyof typeof incomplete)[]).filter((k) => incomplete[k]);
  // One phrase for every step with fields left, so the sentence names them together.
  const unfilledNeeds = `the required fields on ${unfilled.join(" and ")}`;
  /** A pipeline step's problem: opens the step, and the cursor goes to the line saying what's wrong. */
  const inStage = (id: StageId) => ({ focus: `na-${id}-problem`, reveal: () => setStage(id) });

  const check = useFormCheck([
    {
      field: "source",
      failing: draft.aggregationForId === null,
      needs: "something to roll up",
      message: "Pick the subscription whose exchanges this rolls up.",
      focus: "na-source",
    },
    {
      field: "name",
      failing: draft.name.trim().length < 2,
      needs: "a name",
      message: draft.name.trim()
        ? "A name needs at least two characters."
        : "Give the aggregation a name, e.g. Daily invoice manifest.",
      focus: "na-name",
    },
    {
      field: "partner",
      failing: partnerId === null,
      needs: "a partner",
      message: "Pick the partner the roll-up belongs to.",
      focus: "na-partner",
    },
    // As strict as the scheduled-job page, for the same reason: a roll-up with nowhere to go
    // is built and then thrown away. It also keeps the rail honest - the Delivery node reads
    // "Needed" while nothing is set, and that has to mean something.
    {
      field: "delivery",
      failing: draft.handlerId === null,
      needs: "a delivery",
      message: "Pick where the roll-up is delivered.",
      ...inStage("delivery"),
    },
    // Create does not demand a schedule, but update does - one saved without could never be
    // saved again from its own page. The surface that can make that mistake refuses to.
    {
      field: "schedule",
      failing: draft.schedules.length === 0,
      needs: "a schedule",
      message: "Add at least one schedule, or nothing is ever rolled up.",
      ...inStage("schedule"),
    },
    ...unfilled.map((id) => ({
      field: id,
      failing: true,
      needs: unfilledNeeds,
      message: "Fill in the required fields below.",
      ...inStage(id),
    })),
    {
      field: "notifications",
      failing: notificationsIncomplete(draft.notifications),
      needs: "a channel and an outcome on every notification",
      message: "Give every notification a channel and at least one outcome.",
      focus: "na-notifications-problem",
    },
  ]);

  /** The step's problem, once Create has been pressed, at the top of its panel. */
  const stageProblem = (id: StageId) => {
    const message = check.errors[id as keyof typeof check.errors];
    return (
      message && (
        <div className="mb-3">
          <FieldProblem id={`na-${id}-problem`}>{message}</FieldProblem>
        </div>
      )
    );
  };

  const renderStage = (stageId: StageId) => {
    const { label, description } = STAGES[stageId];
    switch (stageId) {
      case "aggregation":
        return (
          <Panel title={label} description={description}>
            <AggregationFields
              source={source}
              target={draft.aggregationTarget}
              onTargetChange={(aggregationTarget: AggregationTarget) => update({ aggregationTarget })}
            />
          </Panel>
        );
      case "schedule":
        return (
          <Panel title={label} description="When the source's exchanges are rolled up.">
            {stageProblem("schedule")}
            <ScheduleEditor
              schedules={draft.schedules}
              onChange={(schedules) => update({ schedules })}
              disabled={false}
            />
            <AggregationRetentionWarning schedules={draft.schedules} />
          </Panel>
        );
      case "transformation":
        return (
          <Panel title={label} description={description}>
            {stageProblem("transformation")}
            <AdapterConfig
              kind="mapper"
              adapterId={draft.mapperId}
              properties={draft.mapperProperties}
              onChange={(mapperId, mapperProperties) => update({ mapperId, mapperProperties })}
              disabled={false}
              noneLabel="None - the list of links is delivered as it is"
              onOpenMapperEditor={() => setMapping(true)}
            />
            <p className="mt-3 rounded-lg bg-ink-50 px-3 py-2 text-[13px] text-ink-500">
              What arrives here is a JSON list of links, not the documents themselves. Combining
              them into one file is this step's job, or the delivery's.
            </p>
            {bindsToDataSource(draft.mapperId, "mapper") && (
              <div className="mt-3">
                <DataSourceBinding
                  slot="mapper"
                  siblings={[{ slot: "delivery", adapterId: draft.handlerId }]}
                  dataSourceId={draft.dataSourceId}
                  properties={draft.mapperProperties}
                  onDataSourceChange={(dataSourceId) => update({ dataSourceId })}
                  onPropertiesChange={(mapperProperties) => update({ mapperProperties })}
                  disabled={false}
                />
              </div>
            )}
          </Panel>
        );
      case "delivery":
        return (
          <Panel title={label} description={description}>
            {stageProblem("delivery")}
            <AdapterConfig
              kind="handler"
              adapterId={draft.handlerId}
              properties={draft.handlerProperties}
              onChange={(handlerId, handlerProperties) => update({ handlerId, handlerProperties })}
              disabled={false}
              required
            />
            {bindsToDataSource(draft.handlerId, "handler") && (
              <div className="mt-3">
                <DataSourceBinding
                  slot="handler"
                  siblings={[{ slot: "transformation", adapterId: draft.mapperId }]}
                  dataSourceId={draft.dataSourceId}
                  properties={draft.handlerProperties}
                  onDataSourceChange={(dataSourceId) => update({ dataSourceId })}
                  onPropertiesChange={(handlerProperties) => update({ handlerProperties })}
                  disabled={false}
                />
              </div>
            )}
          </Panel>
        );
      case "response":
        return (
          <Panel title={label} description={description}>
            <ResponseFields
              handlerId={draft.handlerId}
              then={draft.then}
              informationTypeId={null}
              responseMessageTypeName={draft.responseMessageTypeName}
              onChange={update}
              disabled={false}
              candidates={allSubscriptions.data ?? []}
              idPrefix="na-resp"
              onNewResponseSubscription={() => detour.leave(draft)}
              onOpenResponseSubscription={(id) => detour.open(draft, id)}
            />
          </Panel>
        );
      default:
        return null;
    }
  };

  return (
    <div className="pb-10">
      <BackLink to="/aggregations" label="Aggregations" />

      <h1 className="text-[22px] font-semibold tracking-tight text-ink-900">New aggregation</h1>
      <p className="mt-1 mb-5 text-sm text-ink-500">
        On a schedule, collects another subscription's successful exchanges into one exchange
        listing links to their files. It does not combine the files - the transformation or the
        delivery does that.
      </p>

      <div className="mb-5 flex flex-wrap gap-5">
        <div className="w-80">
          <Field label="Name" htmlFor="na-name" error={check.errors.name}>
            <TextInput
              id="na-name"
              value={draft.name}
              autoFocus
              placeholder={source ? `e.g. ${source.name} - daily manifest` : "e.g. Daily invoice manifest"}
              onChange={(e) => update({ name: e.target.value })}
            />
          </Field>
        </div>
        {fixedSourceId === null && (
          <div className="w-80">
            <Field
              label="Rolls up"
              htmlFor="na-source"
              hint="Fixed once created. An aggregation cannot roll up another aggregation."
              error={check.errors.source}
            >
              <SearchSelect
                id="na-source"
                aria-label="Subscription to roll up"
                value={draft.aggregationForId === null ? "" : String(draft.aggregationForId)}
                disabled={allSubscriptions.isPending}
                onChange={(v) => v !== "" && update({ aggregationForId: Number(v) })}
                placeholder="Pick a subscription…"
                options={candidates.map((s) => ({ value: String(s.id), label: s.name, hint: s.type }))}
              />
            </Field>
          </div>
        )}
        <div className="w-80">
          <Field
            label="Partner"
            htmlFor="na-partner"
            // The question this answers is not "whose exchanges are collected" - one roll-up
            // can sweep up exchanges belonging to many partners, or to none. It is who the
            // roll-up itself belongs to.
            hint="Who the roll-up exchange belongs to, and whose values fill {{partner.…}} in the delivery below. It does not affect which exchanges are collected."
            error={check.errors.partner}
          >
            <PartnerPicker
              id="na-partner"
              value={partnerId}
              onChange={(v) => update({ partnerId: v === "none" ? null : v, partnerTouched: true })}
            />
          </Field>
        </div>
      </div>

      {/* The two settings that belong to no stage, in the strip the subscription's own
          page keeps them in. Offered here because the API has always accepted them on a
          create - leaving them out is what made a new aggregation need a second visit. */}
      <div className="mb-5 flex flex-wrap items-start gap-x-10 gap-y-4 border-y border-ink-200 px-1 py-4">
        <LaneAndRetry
          workGroupId={draft.workGroupId}
          retryPolicyId={draft.retryPolicyId}
          onWorkGroupChange={(workGroupId) => update({ workGroupId })}
          onRetryPolicyChange={(retryPolicyId) => update({ retryPolicyId })}
          canEdit
          idPrefix="na"
        />
      </div>

      <StageRail faces={faces} selected={stage} onSelect={setStage} />

      {stage !== null && (
        <div className="relative">
          {renderStage(stage)}
          <button
            type="button"
            onClick={() => setStage(null)}
            aria-label="Close this step"
            title="Close"
            className="absolute top-2.5 right-3 rounded-md p-1.5 text-ink-500 hover:bg-ink-100 hover:text-ink-700"
          >
            <X className="size-4" />
          </button>
        </div>
      )}

      <div className="mt-5">
        {check.errors.notifications && (
          <div className="mb-2">
            <FieldProblem id="na-notifications-problem">{check.errors.notifications}</FieldProblem>
          </div>
        )}
        <NotificationsPanel
          value={draft.notifications}
          onChange={(notifications) => update({ notifications })}
          canEdit
          onNewChannel={(index) => detour.newChannel(draft, notificationSlot(index))}
          onEditChannel={(channelId) => detour.openChannel(draft, channelId)}
        />
      </div>

      <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-ink-200 bg-white px-4 py-3">
        <Checkbox
          label="Enable immediately"
          // Off by default, unlike a scheduled job: the first run of a new aggregation sweeps
          // up every successful exchange its source has ever produced, which for an old source
          // can be a very large first roll-up going straight to a partner.
          description="Off by default - the first run collects everything the source has ever produced, so enable it when you've checked the pipeline."
          checked={draft.enable}
          onChange={(e) => update({ enable: e.target.checked })}
        />
        <div className="flex items-center gap-3">
          <StillNeeds missing={check.missing} />
          <Button onClick={() => navigate("/aggregations", { replace: true })}>Cancel</Button>
          <Button variant="primary" busy={create.isPending} onClick={() => check.submit(() => create.mutate())}>
            Create aggregation
          </Button>
        </div>
      </div>

      <FormError>{create.error?.message}</FormError>

      {/* Over the page rather than a route of its own: the aggregation exists only in this
          component's state, so navigating to the editor would throw it away. Saving in
          there hands the rules back to the draft; they are written on Create. */}
      {mapping && (
        <NativeMapperEditor
          target={{
            kind: "draft",
            mapperId: draft.mapperId,
            mapperProperties: draft.mapperProperties,
            partnerId,
            onSave: (mapperProperties) => update({ mapperId: NATIVE_MAPPER_ID, mapperProperties }),
          }}
          onClose={() => setMapping(false)}
        />
      )}
    </div>
  );
}
