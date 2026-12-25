import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { DownloadCloud } from "lucide-react";
import { api, type NoRouteAction, type Schedule, type ScheduledJob } from "../../api";
import { keys } from "../../api/queryKeys";
import { useSessionCan } from "../../auth/useSessionCan";
import { AdapterConfig } from "../../components/config/AdapterConfig";
import { HistoryCard } from "../../components/config/HistoryCard";
import { EntryVersionsPanel } from "../bus-gateways/studio/EntryVersionsPanel";
import { ScheduleEditor } from "../../components/config/ScheduleEditor";
import { Button, FormError } from "../../components/ui/basics";
import { ConfirmDialog } from "../../components/ui/overlays";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { schedulesSummary } from "../../lib/schedules";
import { timeUntil } from "../../lib/dates";
import { useBindsToDataSource } from "../data-sources/providers";
import type { RouteDraft } from "../bus-gateways/studio/model";
import type { StudioKind, StudioPartProps } from "../bus-gateways/studio/kind";
import { RouteStudio } from "../bus-gateways/studio/RouteStudio";
import { DataSourceBinding } from "../subscriptions/studio/DataSourceBinding";
import { ReceiveAttemptsPanel } from "../subscriptions/studio/ReceiveAttemptsPanel";
import { JobRouteFields } from "./JobRouteFields";
import { itemNameOf, itemNoun, readsForward, receiverLabel } from "./receivers";
import { overdueMs, useFollowRun } from "./followRun";
import { StuckMark } from "./StuckMark";

/**
 * A scheduled job, in the route studio: each run reads its source, and every item it picks up goes to
 * each of its routes that takes it. The same canvas as the gateways', so all three read alike.
 */
export function ScheduledJobPage() {
  return <RouteStudio kind={jobKind} />;
}

/** The job's own settings, saved from the studio's one save bar with its routes. */
export interface JobSettings {
  receiverId: string | null;
  receiverVersion: string | null;
  receiverProperties: Record<string, string>;
  dataSourceId: number | null;
  schedules: Schedule[];
  whenNoRoute: NoRouteAction;
}

const settingsOf = (j: ScheduledJob): JobSettings => ({
  receiverId: j.receiverId,
  receiverVersion: j.receiverVersion,
  receiverProperties: { ...j.receiverProperties },
  dataSourceId: j.dataSourceId,
  schedules: j.schedules.map((s) => ({ ...s })),
  whenNoRoute: j.whenNoRoute,
});

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * The choices for an item no route takes, in the words of what this receiver reads. A database only
 * moves past a row it takes, so an unmatched one is in the way until it is dropped; a mailbox or an
 * HTTP API kept by a bookmark moves past it whatever is chosen.
 */
const noRouteOptions = (receiverId: string | null, dataSourceId: number | null) => {
  const database = dataSourceId !== null;
  const stays = database || !readsForward(receiverId, dataSourceId);
  const noun = database ? "row" : itemNoun(itemNameOf(receiverId, dataSourceId));
  const theNoun = `the ${noun}`;
  const blocks = database
    ? " It is read again on every run, and once such rows fill a whole batch nothing after them is received."
    : "";
  const options: { value: NoRouteAction; label: string; title: string }[] = [
    {
      value: "Leave",
      label: "Leave it",
      title: stays
        ? `Not taken: ${theNoun} stays at the source, and every run that reads it shows a warning.${blocks}`
        : "The run shows a warning.",
    },
    {
      value: "Drop",
      label: "Drop it",
      title: database
        ? "Recorded as an arrival with no route and marked as done, so the job moves on past it."
        : "Taken and deleted at the source, recorded as an arrival with no route.",
    },
    {
      value: "Fail",
      label: "Fail the run",
      title: `${stays ? "Not taken, and the" : "The"} run counts as failed, so failure alerts go out.${blocks}`,
    },
  ];
  return options;
};

/** Receive now and, when the job is stuck, the way out - the two things done to a job from its page. */
function JobToolbar({ gateway: job }: StudioPartProps<ScheduledJob, JobSettings>) {
  const queryClient = useQueryClient();
  const canOperate = useSessionCan("subscriptions.operate");
  const [confirming, setConfirming] = useState(false);
  const health = useQuery({ queryKey: keys.subscriptions.scheduleHealth, queryFn: () => api.listScheduleHealth() });
  const stuck = health.data?.find((h) => h.scheduledJobId === job.id)?.stuck ?? false;
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: keys.scheduledJobs.all });
    void queryClient.invalidateQueries({ queryKey: keys.subscriptions.scheduleHealth });
    void queryClient.invalidateQueries({ queryKey: keys.subscriptions.lastRuns });
    void queryClient.invalidateQueries({ queryKey: ["subscriptions", "receive-attempts"] });
  };
  const receive = useMutation({ mutationFn: () => api.receiveScheduledJobNow(job.id), onSuccess: refresh });
  const clear = useMutation({ mutationFn: () => api.clearScheduledJobRunning(job.id), onSuccess: refresh });

  const overdueBy = overdueMs(job.nextReceiveOn);
  useFollowRun(!job.inactive && !stuck && (job.isRunning || overdueBy >= 0), refresh);
  // Stuck says it all: it isn't running, and no next run will happen until the mark is cleared.
  const nextRun = job.inactive
    ? "Off, never runs"
    : stuck
      ? null
      : job.isRunning
      ? "Running now"
      : job.nextReceiveOn
        ? // Just come due, it is about to run; long overdue, something is keeping it from running.
          overdueBy >= 0 && overdueBy < 120_000
          ? "Due now"
          : `Next run ${timeUntil(job.nextReceiveOn)}`
        : schedulesSummary(job.schedules);

  return (
    <>
      <span className="shrink-0 text-[12px] text-ink-500" title="When the schedule runs it next">
        {nextRun}
      </span>
      {stuck && <StuckMark canClear={canOperate} onClear={() => clear.mutate()} />}
      {canOperate && (
        <Button
          size="sm"
          disabled={job.inactive || stuck}
          title={
            job.inactive
              ? "Turn the job on first."
              : stuck
                ? "Clear the running mark first: a run asked for now would be skipped."
                : "Check the source right now, outside the schedule."
          }
          onClick={() => setConfirming(true)}
        >
          <DownloadCloud className="size-3.5" /> Receive now
        </Button>
      )}
      <FormError>{receive.error?.message ?? clear.error?.message}</FormError>
      {confirming && (
        <ConfirmDialog
          title="Receive now?"
          body={`${job.name} checks its source straight away. Whatever it finds goes to its routes, outside the regular schedule.`}
          confirmLabel="Receive now"
          onConfirm={async () => {
            await receive.mutateAsync();
          }}
          onClose={() => setConfirming(false)}
        />
      )}
    </>
  );
}

const SECTIONS = [
  { id: "source", label: "Source", title: "What it reads, and how it connects" },
  { id: "schedule", label: "Schedule", title: "When it runs" },
  { id: "noroute", label: "When no route matches", title: "What happens to an item none of its routes takes" },
  { id: "runs", label: "Runs", title: "Every run: what it found, and where each item went" },
  { id: "history", label: "History", title: "Every change to the job's own settings" },
  { id: "versions", label: "Versions", title: "Each save of the job and its routes; put one back in one step" },
] as const;

function JobPanels({
  gateway: job,
  canEdit,
  settings,
  onSettings,
  unsaved,
  onRestored,
}: StudioPartProps<ScheduledJob, JobSettings>) {
  const [section, setSection] = useState<(typeof SECTIONS)[number]["id"]>("source");
  const bindsToDataSource = useBindsToDataSource();
  if (!settings) return null;
  const noRoute = noRouteOptions(settings.receiverId, settings.dataSourceId);
  const noun = itemNoun(itemNameOf(settings.receiverId, settings.dataSourceId));
  const fallback = job.routes.find((r) => r.fallback && !r.inactive);
  return (
    <div className="space-y-4">
      <div role="tablist" aria-label="Job sections" className="flex flex-wrap gap-1.5">
        {SECTIONS.map((s) => (
          <button
            key={s.id}
            type="button"
            role="tab"
            aria-selected={section === s.id}
            title={s.title}
            onClick={() => setSection(s.id)}
            className={`rounded-lg px-2.5 py-1 text-[13px] font-medium transition-colors ${
              section === s.id ? "bg-ink-900 text-white" : "bg-ink-50 text-ink-600 hover:bg-ink-100 hover:text-ink-900"
            }`}
          >
            {s.label}
          </button>
        ))}
      </div>

      {section === "source" && (
        <div className="max-w-4xl">
          <AdapterConfig
            kind="receiver"
            adapterId={settings.receiverId}
            properties={settings.receiverProperties}
            saved={job.receiverProperties}
            onChange={(receiverId, receiverProperties) =>
              // A pin belongs to the adapter it was made on, so choosing another clears it.
              onSettings({
                receiverId,
                receiverProperties,
                receiverVersion: receiverId === settings.receiverId ? settings.receiverVersion : null,
                // A connection belongs to receivers that read a data source; another receiver drops it.
                dataSourceId: bindsToDataSource(receiverId, "receiver") ? settings.dataSourceId : null,
              })
            }
            version={settings.receiverVersion}
            onVersionChange={(receiverVersion) => onSettings({ receiverVersion })}
            disabled={!canEdit}
            required
          />
          {bindsToDataSource(settings.receiverId, "receiver") && (
            <div className="mt-3">
              <DataSourceBinding
                slot="receiver"
                siblings={[]}
                dataSourceId={settings.dataSourceId}
                properties={settings.receiverProperties}
                onDataSourceChange={(dataSourceId) => onSettings({ dataSourceId })}
                onPropertiesChange={(receiverProperties) => onSettings({ receiverProperties })}
                disabled={!canEdit}
              />
            </div>
          )}
        </div>
      )}
      {section === "schedule" && (
        <div className="max-w-4xl">
          <ScheduleEditor schedules={settings.schedules} onChange={(schedules) => onSettings({ schedules })} disabled={!canEdit} />
        </div>
      )}
      {section === "noroute" && (
        <div className="max-w-3xl space-y-3">
          <SegmentedControl<NoRouteAction>
            label="What happens to an item no route takes"
            value={settings.whenNoRoute}
            disabled={!canEdit}
            onChange={(whenNoRoute) => onSettings({ whenNoRoute })}
            options={noRoute}
          />
          <p className="text-[13px] text-ink-600">{noRoute.find((o) => o.value === settings.whenNoRoute)?.title}</p>
          {fallback && (
            <p className="rounded-lg bg-ink-50 px-2.5 py-2 text-[12.5px] text-ink-600">
              The fallback route, "{fallback.name?.trim() || fallback.subscriptionName}", takes every item the others don't, so
              this only applies while it is off.
            </p>
          )}
          {/* A database says it in the choices themselves: it moves past only what it takes. */}
          {settings.dataSourceId === null && readsForward(settings.receiverId, null) && (
            <p className="rounded-lg bg-warn-100 px-2.5 py-2 text-[12.5px] text-warn-700">
              This receiver reads forward, so it can't leave {noun === "file" ? "a" : "an"} {noun} behind: one no route takes is skipped, and the
              next run carries on after it. Leave it shows the warning, Drop skips it quietly, and Fail the run still fails it.
            </p>
          )}
        </div>
      )}
      {section === "runs" && <ReceiveAttemptsPanel subscriptionId={job.routes[0]?.subscriptionId ?? 0} scheduledJobId={job.id} kind="receiving" />}
      {section === "history" && <HistoryCard entityName="ScheduledJob" entityKey={job.id} />}
      {section === "versions" && (
        <EntryVersionsPanel
          entryKind="scheduledJob"
          entryId={job.id}
          noun="job"
          editPermission="subscriptions.edit"
          unsaved={unsaved}
          onRestored={onRestored}
        />
      )}
    </div>
  );
}

const routeInput = (draft: RouteDraft) => ({
  name: draft.name.trim() || null,
  namePattern: draft.fallback ? null : draft.namePattern.trim() || null,
  matchExpression: draft.fallback ? null : draft.matchExpression,
  partnerId: draft.partner === "none" ? null : draft.partner,
  fallback: draft.fallback,
  inactive: draft.inactive,
});

/** Everything Update takes, with the job's own fields as they are: it replaces the record. */
const jobInput = (job: ScheduledJob, patch: Partial<ScheduledJob>) => ({ ...job, ...settingsOf(job), ...patch });

const jobKind: StudioKind<ScheduledJob, JobSettings> = {
  noun: "scheduled job",
  arrivals: "items",
  listPath: "/scheduled-jobs",
  listLabel: "Scheduled jobs",
  permissions: { edit: "subscriptions.edit", delete: "subscriptions.delete" },
  subscriptionType: "Receiving",
  storagePrefix: "bitween-job-studio",
  keys: { all: keys.scheduledJobs.all, detail: (id) => keys.scheduledJobs.detail(id) },

  load: (id) => api.getScheduledJob(id),
  entryKind: "scheduledJob",
  saveName: (job, name) => api.updateScheduledJob(job.id, jobInput(job, { name })),
  setInactive: (job, inactive) => api.updateScheduledJob(job.id, jobInput(job, { inactive })),
  deleteGateway: (id) => api.deleteScheduledJob(id),
  addRoute: (job, draft, newSubscription) =>
    api.addScheduledJobRoute(job.id, {
      ...routeInput(draft),
      ...(newSubscription ? { newSubscription } : { subscriptionId: draft.subscriptionId! }),
    }),
  updateRoute: (job, routeId, draft) =>
    api.updateScheduledJobRoute(job.id, routeId, { ...routeInput(draft), subscriptionId: draft.subscriptionId! }),
  removeRoute: (job, routeId) => api.removeScheduledJobRoute(job.id, routeId),
  routeType: (job) => job.informationTypeId,

  // Its subscription's validator runs in each delivery a route starts.
  stages: ["validation", "transformation", "delivery", "response"],
  noPartner: { field: "Runs as", label: "No partner", hint: "Runs without {{partner.…}} values", card: "No partner" },
  RouteFields: JobRouteFields,
  routeFacts: (job, draft) => {
    const name = itemNameOf(job.receiverId, job.dataSourceId);
    return {
      off: draft.inactive,
      pattern: name !== null && !draft.fallback && draft.namePattern.trim() ? draft.namePattern.trim() : undefined,
    };
  },
  filter: {
    label: "Runs as",
    none: "No partner",
    partners: (job) =>
      [...new Map(job.routes.filter((r) => r.partnerId !== null).map((r) => [r.partnerId!, r.partnerName ?? `#${r.partnerId}`])).entries()]
        .map(([id, name]) => ({ id, name }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    has: (_job, route, partnerId) => route.partnerId === partnerId,
  },
  settings: {
    of: settingsOf,
    changes: (d, job) => {
      const s = settingsOf(job);
      return [
        ...(same([d.receiverId, d.receiverVersion, d.receiverProperties, d.dataSourceId], [s.receiverId, s.receiverVersion, s.receiverProperties, s.dataSourceId])
          ? []
          : ["the source"]),
        ...(same(d.schedules, s.schedules) ? [] : ["the schedule"]),
        ...(d.whenNoRoute === s.whenNoRoute ? [] : ["what happens when no route matches"]),
      ];
    },
    missing: (d) => (d.receiverId ? [] : ["a receiver, under Source"]),
    save: (job, d, name) => api.updateScheduledJob(job.id, { ...job, ...d, name }),
  },

  // No Paused for a job: switched off, it doesn't read its source, so there is nothing to hold.
  runStates: [
    { value: "running", label: "Running", caption: "Running: reads its source on its schedule." },
    { value: "off", label: "Off", caption: "Off: never runs. Files wait at the source until it is back on." },
  ],
  turnText: (job) =>
    job.inactive
      ? `It reads its source on its schedule again, and what waited there goes to its ${job.routes.length} route${job.routes.length === 1 ? "" : "s"}.`
      : "It stops running. Files wait at the source; a database, HTTP or email receiver carries on from where it stopped when it is back on. Its routes are kept.",
  removeRouteText: "Items it takes stop reaching",
  deleteText: "stops running, and its routes are removed. The subscriptions behind them are kept.",

  source: (job) => ({
    title: receiverLabel(job.receiverId, job.dataSourceId),
    detail: job.inactive ? "Off" : schedulesSummary(job.schedules),
    facts: [
      // Whether it is running is the toolbar's to say: only it knows a running mark left behind.
      ...(!job.inactive && !job.isRunning && job.nextReceiveOn
          ? [`Next run ${timeUntil(job.nextReceiveOn)}`]
          : []),
      // Only failures: a job that hasn't run yet has no failures either, so none isn't a run that went through.
      ...(job.consecutiveFailures > 0
        ? [`Last ${job.consecutiveFailures === 1 ? "run" : `${job.consecutiveFailures} runs`} failed`]
        : []),
    ],
  }),
  Toolbar: JobToolbar,
  GatewayPanels: JobPanels,
  gatewayDescription: "The job itself: its source, schedule, what happens to unmatched items, its runs and history. Pick a route or a step on the canvas to see its panels.",
};
