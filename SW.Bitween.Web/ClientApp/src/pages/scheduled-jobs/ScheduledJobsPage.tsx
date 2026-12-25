import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarClock, DownloadCloud, Plus, TriangleAlert } from "lucide-react";
import { api, type ScheduledJob, type ScheduleHealth } from "../../api";
import { Can } from "../../auth/guards";
import { useSessionCan } from "../../auth/useSessionCan";
import { PageHeader } from "../../components/layout/PageHeader";
import { BringFromProd } from "../mirror/BringFromProd";
import { TestFromProd, useProdListing } from "../mirror/ProdList";
import { Badge, Button, EmptyState, LoadError, LoadingBlock } from "../../components/ui/basics";
import { ConfirmDialog } from "../../components/ui/overlays";
import { Pagination } from "../../components/ui/Pagination";
import { Table } from "../../components/ui/Table";
import { HealthBadge, WiredHealthBadge } from "../../components/config/shared";
import { useSubscriptionRowsById } from "../../components/config/lookups";
import { scheduleFault } from "../../components/config/subscriptionLabels";
import { formatDateTime, formatDurationMs, timeAgo, timeUntil } from "../../lib/dates";
import { keys } from "../../api/queryKeys";
import { ExceptionLine } from "../../components/ui/Exception";
import { useFirstPagePastTheEnd, useListParams } from "../../lib/listParams";
import { NONE } from "../../lib/none";
import { schedulesSummary } from "../../lib/schedules";
import { SearchBox } from "../../components/ui/SearchBox";
import { FilterSelect } from "../../components/ui/SearchSelect";
import { receiverLabel } from "./receivers";

function ReceiveNowButton({ job }: { job: ScheduledJob }) {
  const queryClient = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const receive = useMutation({
    mutationFn: () => api.receiveScheduledJobNow(job.id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: keys.scheduledJobs.all });
      void queryClient.invalidateQueries({ queryKey: keys.subscriptions.lastRuns });
    },
  });

  return (
    <>
      <Button
        size="sm"
        disabled={job.inactive}
        title={job.inactive ? "Turn the job on first." : "Check the source right now."}
        onClick={(e) => {
          e.stopPropagation();
          setConfirming(true);
        }}
      >
        <DownloadCloud className="size-3.5" /> Receive now
      </Button>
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

const STATUS_OPTIONS = [
  { value: "", label: "Any status" },
  { value: "false", label: "Running" },
  { value: "true", label: "Off" },
];

/**
 * The scheduler disagreeing with the job's own record. Everything here means the job is not going to
 * run while it reads Running - so it outranks the ordinary badges rather than sitting beside them.
 */
function ScheduleFault({ health }: { health: ScheduleHealth | undefined }) {
  const fault = scheduleFault(health);
  if (!fault) return null;
  return (
    <Badge tone={fault.tone} title={fault.title}>
      {fault.label}
    </Badge>
  );
}

/** A job's routes in words: their names, or the subscriptions they run. */
const routesText = (job: ScheduledJob) =>
  job.routes.map((r) => r.name?.trim() || r.subscriptionName || `#${r.subscriptionId}`);

const PAGE_SIZE = 25;

/**
 * Scheduled jobs: each reads a source on a schedule - an FTP folder, a mailbox, an API, a database -
 * and hands what it picks up to its routes. Jobs are few, so the list is filtered and paged here.
 *
 * Last run comes from the scheduler's own execution history (kept ~30 days); next run is the job's
 * own `ReceiveOn`.
 */
export function ScheduledJobsPage() {
  const { params: searchParams, set: setParam, searchText, setSearchText } = useListParams();
  const navigate = useNavigate();
  const q = (searchParams.get("q") ?? "").trim().toLowerCase();
  const inactiveParam = searchParams.get("inactive");
  const offset = searchParams.get("offset") ? Number(searchParams.get("offset")) : 0;
  const prod = useProdListing("subscriptions");
  const canOperate = useSessionCan("subscriptions.operate");
  const canSeeInfoTypes = useSessionCan("documents.view");
  const subscriptionsById = useSubscriptionRowsById();

  const jobs = useQuery({ queryKey: keys.scheduledJobs.list, queryFn: () => api.listScheduledJobs() });
  const types = useQuery({ queryKey: keys.informationTypes.list, queryFn: () => api.listInformationTypes(), enabled: canSeeInfoTypes });
  const typeById = useMemo(() => new Map((types.data ?? []).map((t) => [t.id, t])), [types.data]);
  // One request for the whole list rather than one per row.
  const lastRuns = useQuery({ queryKey: keys.subscriptions.lastRuns, queryFn: () => api.listLastRuns() }).data ?? NONE;
  const lastRunById = useMemo(
    () => new Map(lastRuns.filter((r) => r.scheduledJobId != null).map((r) => [r.scheduledJobId!, r])),
    [lastRuns],
  );
  const health =
    useQuery({ queryKey: keys.subscriptions.scheduleHealth, queryFn: () => api.listScheduleHealth() }).data ?? NONE;
  const healthById = useMemo(
    () => new Map(health.filter((h) => h.scheduledJobId != null).map((h) => [h.scheduledJobId!, h])),
    [health],
  );

  const filtered = (jobs.data ?? []).filter(
    (j) =>
      (inactiveParam === null || String(j.inactive) === inactiveParam) &&
      (!q || [j.name, ...routesText(j)].some((t) => t.toLowerCase().includes(q))),
  );
  useFirstPagePastTheEnd(offset, filtered.length);
  const page = filtered.slice(offset, offset + PAGE_SIZE);
  const filtering = q !== "" || inactiveParam !== null;

  // Its code, or its name when it has none.
  const codeOf = (j: ScheduledJob) => {
    const t = typeById.get(j.informationTypeId);
    return t?.code || t?.name || `#${j.informationTypeId}`;
  };
  const statusOf = (j: ScheduledJob) => {
    // A stuck job is only marked as running, so it says Stuck and not Running beside it.
    const stuck = healthById.get(j.id)?.stuck ?? false;
    return (
      <span className="flex max-w-24 flex-wrap items-center gap-1">
        <ScheduleFault health={healthById.get(j.id)} />
        {j.inactive ? (
          <Badge title="Off: never runs until turned back on.">Off</Badge>
        ) : stuck && j.consecutiveFailures === 0 ? null : (
          <HealthBadge isRunning={j.isRunning && !stuck} consecutiveFailures={j.consecutiveFailures} />
        )}
      </span>
    );
  };

  // In the header, and in the empty list where there is nothing else to do.
  const createAction = (
    <Can permission="subscriptions.create">
      <Button variant="primary" onClick={() => navigate("/scheduled-jobs/new")}>
        <Plus className="size-4" /> New scheduled job
      </Button>
    </Can>
  );

  return (
    <div>
      <PageHeader
        title="Scheduled jobs"
        description="Jobs that pull documents in on a schedule - from an FTP folder, a mailbox, an API or a database - and hand them to their routes."
        actions={
          <>
            <BringFromProd section="subscriptions" type="Receiving" label="scheduled jobs" />
            <TestFromProd listing={prod} section="subscriptions" type="Receiving" label="scheduled jobs" />
            {createAction}
          </>
        }
        help={{
          title: "How scheduled jobs work",
          body: (
            <>
              <p>
                Each run checks the job's <strong>source</strong>, and every item it finds goes to each of its{" "}
                <strong>routes</strong> that takes it: by file name or email subject, and by a filter on the content.{" "}
                <strong>Receive now</strong> runs one straight away, outside the schedule.
              </p>
              <p>
                <strong>Last run</strong> and <strong>Recent runs OK</strong> come from the scheduler's own history
                (about 30 days), and <code>manual</code> marks a run someone started by hand.{" "}
                <strong>Runs</strong> shows the schedule and when it fires next.
              </p>
              <p>
                A job can read Running and still not run: <strong>Not scheduled</strong>, <strong>Stuck</strong> or{" "}
                <strong>Trigger error</strong> in Status means the scheduler won't run it.
              </p>
            </>
          ),
        }}
      />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <SearchBox value={searchText} onChange={setSearchText} label="Search scheduled jobs" placeholder="Search jobs and routes" />
        <div className="w-40">
          <FilterSelect
            aria-label="Filter by status"
            value={inactiveParam ?? ""}
            onChange={(v) => setParam("inactive", v || null)}
            options={STATUS_OPTIONS}
          />
        </div>
      </div>

      {jobs.isPending ? (
        <LoadingBlock label="Loading scheduled jobs…" />
      ) : jobs.isError ? (
        <LoadError error={jobs.error} what="scheduled jobs" onRetry={() => void jobs.refetch()} />
      ) : filtered.length === 0 ? (
        <EmptyState icon={<CalendarClock />} title={filtering ? "No jobs match" : "No scheduled jobs yet"} action={filtering ? undefined : createAction}>
          {filtering ? "Try a different search or filter." : "Create a job to pull documents in on a schedule."}
        </EmptyState>
      ) : (
        <Table
          rows={page}
          rowKey={(j) => j.id}
          minWidth="min-w-270"
          onRowClick={(j) => navigate(`/scheduled-jobs/${j.id}`)}
          // On a phone: what is wrong, when it last ran, when it runs next, and the one thing
          // people reach for away from a desk - pulling the source now.
          card={(j) => {
            const run = lastRunById.get(j.id);
            return {
              title: j.name,
              status: statusOf(j),
              technical: codeOf(j),
              facts: [
                {
                  label: "Last run",
                  value: run ? (run.success === null ? "running…" : timeAgo(run.startedOn)) : "-",
                  tone: run?.success === false ? "danger" : run ? undefined : "muted",
                },
                {
                  label: "Next run",
                  value: j.nextReceiveOn ? timeUntil(j.nextReceiveOn) : "-",
                  tone: j.nextReceiveOn ? undefined : "muted",
                },
                { label: "Routes", value: String(j.routes.length) },
              ],
              footer: (j.lastException || canOperate) && (
                <div className="flex flex-col gap-2">
                  {j.lastException && <ExceptionLine text={j.lastException} className="text-[12px] text-danger-700" />}
                  {canOperate && (
                    <span>
                      <ReceiveNowButton job={j} />
                    </span>
                  )}
                </div>
              ),
            };
          }}
          footer={
            <Pagination offset={offset} limit={PAGE_SIZE} total={filtered.length} onOffsetChange={(o) => setParam("offset", String(o))} />
          }
          columns={[
            {
              header: "Job",
              wrap: true,
              cell: (j) => <span className="block font-medium text-ink-900">{j.name}</span>,
            },
            {
              header: "Reads",
              headerTitle: "Where it reads from, and the information type each item is read as.",
              wrap: true,
              cell: (j) => (
                <>
                  <span className="block text-[13px] text-ink-800">{receiverLabel(j.receiverId, j.dataSourceId)}</span>
                  {canSeeInfoTypes ? (
                    <Link
                      to={`/information-types/${j.informationTypeId}`}
                      onClick={(e) => e.stopPropagation()}
                      className="font-mono text-xs text-ink-600 hover:link"
                    >
                      {codeOf(j)}
                    </Link>
                  ) : (
                    <code className="font-mono text-xs text-ink-600">#{j.informationTypeId}</code>
                  )}
                </>
              ),
            },
            {
              header: "Routes",
              headerTitle: "Where what it picks up goes. Every route that takes an item gets it.",
              wrap: true,
              cell: (j) => {
                const names = routesText(j);
                if (names.length === 0)
                  return (
                    <span className="flex items-center gap-1 text-[13px] text-warn-700" title="Nothing it picks up goes anywhere until it has a route.">
                      <TriangleAlert className="size-3 shrink-0" aria-hidden /> No routes
                    </span>
                  );
                return (
                  <span className="flex flex-col items-start gap-1">
                    <span className="block max-w-60 text-[13px] text-ink-700" title={names.join("\n")}>
                      {names.length === 1 ? names[0] : `${names[0]} and ${names.length - 1} more`}
                    </span>
                    {/* The worst of what its routes run: one failing delivery is a job to look at. */}
                    <WiredHealthBadge
                      // Routes it has but could not be read say so, rather than "No routes".
                      empty={j.routes.length === 0 ? "No routes" : j.routes.every((r) => r.inactive) ? "All routes off" : "Health unknown"}
                      rows={j.routes
                        .filter((r) => !r.inactive)
                        .map((r) => subscriptionsById.get(r.subscriptionId))
                        .filter((r) => r !== undefined)
                        // A route's health is its deliveries', not the job's runs: those have their own column.
                        .map((r) => ({ ...r, consecutiveFailures: r.deliveryFailures ?? r.consecutiveFailures }))}
                    />
                  </span>
                );
              },
            },
            {
              // "Manual" matters here: a job whose only recent run was someone
              // pressing Receive now looks healthy while its schedule is dead.
              header: "Last run",
              headerTitle: "Its latest run in the last 30 days, and whether it worked.",
              className: "whitespace-nowrap",
              cell: (j) => {
                const run = lastRunById.get(j.id);
                if (!run)
                  return (
                    <span className="text-ink-500" title="No run in the last 30 days">
                      -
                    </span>
                  );
                const running = run.success === null;
                return (
                  <>
                    <span className="text-[13px] font-medium text-ink-800">{timeAgo(run.startedOn)}</span>
                    <span className={`flex items-center gap-1 text-xs ${run.success === false ? "text-danger-700" : "text-ink-500"}`}>
                      {run.success === false && <TriangleAlert className="size-3 shrink-0" aria-hidden />}
                      {running
                        ? "running…"
                        : [
                            run.success === false ? "failed" : null,
                            run.durationMs !== null ? formatDurationMs(run.durationMs) : null,
                            run.manual ? "manual" : null,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                    </span>
                  </>
                );
              },
            },
            {
              // A single failure is noise; a job that has been failing half its
              // runs is the one to look at, and the health badge can't say that.
              header: "Recent runs OK",
              headerTitle: "How many of the last finished runs succeeded. 3/10 means 3 of the last 10 worked.",
              className: "whitespace-nowrap",
              cell: (j) => {
                const run = lastRunById.get(j.id);
                if (!run || run.recentTotal === 0) return <span className="text-ink-500">-</span>;
                const failed = run.recentTotal - run.recentSucceeded;
                return (
                  <span
                    className={`text-[13px] ${failed > 0 ? "text-danger-700" : "text-ink-600"}`}
                    title={`${run.recentSucceeded} of the last ${run.recentTotal} finished runs succeeded`}
                  >
                    {run.recentSucceeded}/{run.recentTotal}
                  </span>
                );
              },
            },
            {
              header: "Runs",
              headerTitle: "Its schedule, and when it fires next, in your time zone.",
              className: "whitespace-nowrap",
              cell: (j) => (
                <>
                  <span className="text-[13px] font-medium text-ink-800">
                    {j.schedules.length ? schedulesSummary(j.schedules) : "Not scheduled"}
                  </span>
                  <span className="block text-xs text-ink-500">
                    {j.nextReceiveOn ? `next ${timeUntil(j.nextReceiveOn)} · ${formatDateTime(j.nextReceiveOn)}` : j.inactive ? "switched off" : "no next run"}
                  </span>
                </>
              ),
            },
            {
              header: "Status",
              headerTitle: "Running or off, and whether its runs are failing or the scheduler won't run it.",
              cell: statusOf,
            },
            {
              header: "Last error",
              truncate: true,
              cell: (j) =>
                j.lastException ? (
                  <ExceptionLine text={j.lastException} icon className="text-[12px] text-danger-700" />
                ) : (
                  <span className="text-ink-500">-</span>
                ),
            },
            {
              header: "",
              align: "right",
              cell: (j) => canOperate && <ReceiveNowButton job={j} />,
            },
          ]}
        />
      )}
    </div>
  );
}
