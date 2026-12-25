import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Layers, Play, Plus, TriangleAlert } from "lucide-react";
import { api, type SubscriptionRow, type ScheduleHealth, type MirrorListFilter } from "../../api";
import { Can } from "../../auth/guards";
import { useSessionCan } from "../../auth/useSessionCan";
import { PageHeader } from "../../components/layout/PageHeader";
import { BringFromProd } from "../mirror/BringFromProd";
import { PROD_FILTER_OPTIONS, ProdNotice, ProdStatus, TestFromProd, useProdListing } from "../mirror/ProdList";
import { Badge, Button, EmptyState, LoadError, LoadingBlock } from "../../components/ui/basics";
import { ConfirmDialog } from "../../components/ui/overlays";
import { ExceptionLine } from "../../components/ui/Exception";
import { Pagination } from "../../components/ui/Pagination";
import { Table } from "../../components/ui/Table";
import { AGGREGATION_TARGET_LABEL } from "../../components/config/aggregationTargets";
import { HealthBadge, SubscriptionStatusBadges, LinkListCell } from "../../components/config/shared";
import { scheduleFault } from "../../components/config/subscriptionLabels";
import { useSubscriptionsCache, useRetryPolicyNames, useWorkGroupNames } from "../../components/config/lookups";
import { formatDateTime, formatDurationMs, timeAgo, timeUntil } from "../../lib/dates";
import { keys } from "../../api/queryKeys";
import { useFirstPagePastTheEnd, useListParams } from "../../lib/listParams";
import { NONE } from "../../lib/none";
import { subscriptionPath } from "../../lib/subscriptionPaths";
import { SearchBox } from "../../components/ui/SearchBox";
import { FilterSelect } from "../../components/ui/SearchSelect";

function AggregateNowButton({ job }: { job: SubscriptionRow }) {
  const queryClient = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const aggregate = useMutation({
    mutationFn: () => api.aggregateNow(job.id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: keys.subscriptions.all });
    },
  });

  return (
    <>
      <Button
        size="sm"
        disabled={!job.enabled}
        title={job.enabled ? "Roll up everything outstanding right now." : "Enable the aggregation first."}
        onClick={(e) => {
          e.stopPropagation();
          setConfirming(true);
        }}
      >
        <Play className="size-3.5" /> Roll up now
      </Button>
      {confirming && (
        <ConfirmDialog
          title="Roll up now?"
          // Not a dry run: the roll-up exchange goes down its own pipeline, so this can
          // reach a partner. Everything it collects is also marked as collected, so a
          // later scheduled run will not include it again.
          body={`${job.name} collects everything outstanding immediately and runs its delivery - outside the regular schedule.`}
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

const STATUS_OPTIONS = [
  { value: "", label: "Any status" },
  { value: "false", label: "Active" },
  { value: "true", label: "Disabled" },
];

/** The scheduler disagreeing with the subscription's own record - see the scheduled-jobs page. */
function ScheduleFault({ health }: { health: ScheduleHealth | undefined }) {
  const fault = scheduleFault(health);
  if (!fault) return null;
  return (
    <Badge tone={fault.tone} title={fault.title}>
      {fault.label}
    </Badge>
  );
}

/**
 * Aggregations - the other scheduled type. On a schedule, one collects another
 * subscription's successful exchanges and creates a single exchange whose payload is a
 * JSON list of links to their files.
 *
 * Its own page rather than a row on Scheduled jobs, because the columns that matter are
 * different ones: what it rolls up and which file it collects, in place of the
 * information type every aggregation shares.
 */
const PAGE_SIZE = 25;

export function AggregationsPage() {
  const { params: searchParams, set: setParam, searchText, setSearchText } = useListParams();
  const navigate = useNavigate();
  const q = searchParams.get("q") ?? "";
  const inactiveParam = searchParams.get("inactive");
  const inactive = inactiveParam === "true" ? true : inactiveParam === "false" ? false : null;
  const offset = searchParams.get("offset") ? Number(searchParams.get("offset")) : 0;
  const prod = useProdListing("subscriptions");
  const prodFilter = prod.ready ? (searchParams.get("prod") as MirrorListFilter | null) : null;
  const canOperate = useSessionCan("subscriptions.operate");

  const rows = useQuery({
    queryKey: keys.subscriptions.rowsSearch({ type: "Aggregation", q, inactive, prodFilter, offset }),
    queryFn: () =>
      api.searchSubscriptionRows({ search: q, type: "Aggregation", inactive, mirror: prodFilter, offset, limit: PAGE_SIZE }),
    placeholderData: keepPreviousData,
  });
  // The list rows don't carry work group or retry policy; the subscriptions cache does,
  // and it is also where the source subscription's name comes from.
  const setups = useSubscriptionsCache().data ?? NONE;
  const setupById = useMemo(() => new Map(setups.map((s) => [s.id, s])), [setups]);
  const nameById = useMemo(() => new Map(setups.map((s) => [s.id, s.name])), [setups]);
  const workGroupNames = useWorkGroupNames();
  const retryPolicyNames = useRetryPolicyNames();
  const lastRuns = useQuery({ queryKey: keys.subscriptions.lastRuns, queryFn: () => api.listLastRuns() }).data ?? NONE;
  const lastRunById = useMemo(() => new Map(lastRuns.map((r) => [r.subscriptionId, r])), [lastRuns]);
  const health =
    useQuery({ queryKey: keys.subscriptions.scheduleHealth, queryFn: () => api.listScheduleHealth() }).data ?? NONE;
  const healthById = useMemo(() => new Map(health.map((h) => [h.subscriptionId, h])), [health]);


  const filtered = rows.data?.result ?? [];
  const total = rows.data?.total ?? 0;
  useFirstPagePastTheEnd(offset, total);

  // In the header, and in the empty list where there is nothing else to do.
  const createAction = (
    <Can permission="subscriptions.create">
      <Button variant="primary" onClick={() => navigate("/aggregations/new")}>
        <Plus className="size-4" /> New aggregation
      </Button>
    </Can>
  );

  return (
    <div>
      <PageHeader
        title="Aggregations"
        description="Collect a subscription's exchanges on a schedule into one exchange listing links to their files. The files are not combined - a mapper or delivery does that."
        actions={
          <>
            <BringFromProd section="subscriptions" type="Aggregation" label="aggregations" />
            <TestFromProd listing={prod} section="subscriptions" type="Aggregation" label="aggregations" />
            {createAction}
          </>
        }
        help={{
          title: "How aggregations work",
          body: (
            <>
              <p>
                Each run collects the source subscription's <strong>successful</strong> exchanges and
                creates one exchange whose payload is a JSON list of links. That exchange goes down the
                aggregation's own pipeline, so its delivery can reach a partner like any other.
              </p>
              <p>
                <strong>Rolls up</strong> is the source subscription, fixed when the aggregation is created.{" "}
                <strong>Collects</strong> is which file of each exchange gets linked: what came in, what the
                mapper produced, or what the destination replied.
              </p>
              <p>
                An exchange is collected once, so a later run won't include it again. That holds for{" "}
                <strong>Roll up now</strong> too, which runs straight away, outside the schedule.
              </p>
            </>
          ),
        }}
      />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <SearchBox value={searchText} onChange={setSearchText} label="Search aggregations" />
        <div className="w-40">
          <FilterSelect
            aria-label="Filter by status"
            value={inactiveParam ?? ""}
            onChange={(v) => setParam("inactive", v || null)}
            options={STATUS_OPTIONS}
          />
        </div>
        {prod.ready && (
          <div className="w-44">
            <FilterSelect
              aria-label="Filter by how it stands against prod"
              value={prodFilter ?? ""}
              onChange={(v) => setParam("prod", v || null)}
              options={PROD_FILTER_OPTIONS}
            />
          </div>
        )}
      </div>

      <ProdNotice listing={prod} />

      {rows.isPending ? (
        <LoadingBlock label="Loading aggregations…" />
      ) : rows.isError ? (
        <LoadError error={rows.error} what="aggregations" onRetry={() => void rows.refetch()} />
      ) : filtered.length === 0 ? (
        <EmptyState icon={<Layers />} title={q || inactive !== null || prodFilter ? "No aggregations match" : "No aggregations yet"} action={q || inactive !== null || prodFilter ? undefined : createAction}>
          {q || inactive !== null || prodFilter
            ? "Try a different search or filter."
            : "Create one here, or open the subscription you want summarised and choose “Create an aggregation of this” from its More actions menu."}
        </EmptyState>
      ) : (
        <Table
          rows={filtered}
          rowKey={(r) => r.id}
          minWidth="min-w-270"
          onRowClick={(r) => navigate(subscriptionPath(r.id, "Aggregation"))}
          footer={
            <Pagination
              offset={offset}
              limit={PAGE_SIZE}
              total={total}
              onOffsetChange={(o) => setParam("offset", String(o))}
            />
          }
          columns={[
            {
              header: "Aggregation",
              headerTitle: "The roll-up job itself. Open it to configure what it delivers.",
              wrap: true,
              cell: (r) => <span className="block font-medium text-ink-900">{r.name}</span>,
            },
            {
              // The whole point of the row: an aggregation with no source name is one
              // whose source was deleted, and it will never produce anything again.
              header: "Rolls up",
              headerTitle: "The subscription whose successful exchanges this collects. Fixed when the aggregation was created.",
              wrap: true,
              cell: (r) => {
                const name = r.aggregationForId === null ? null : nameById.get(r.aggregationForId);
                if (r.aggregationForId === null)
                  return <span className="text-[13px] text-ink-500">Not set</span>;
                return name ? (
                  <Link
                    to={`/subscriptions/${r.aggregationForId}`}
                    onClick={(e) => e.stopPropagation()}
                    className="block text-[13px] text-ink-700 hover:link"
                  >
                    {name}
                  </Link>
                ) : (
                  <span className="text-[13px] text-ink-500">-</span>
                );
              },
            },
            {
              header: "Collects",
              headerTitle: "Which file of each collected exchange the roll-up links to. Links only: the files are not combined.",
              wrap: true,
              cell: (r) => (
                <span className="block text-[13px] text-ink-600">
                  {AGGREGATION_TARGET_LABEL[r.aggregationTarget]}
                </span>
              ),
            },
            {
              header: "Last run",
              headerTitle: "When the roll-up last ran, how long it took, and whether someone triggered it by hand.",
              className: "whitespace-nowrap",
              cell: (r) => {
                const run = lastRunById.get(r.id);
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
                    <span
                      className={`flex items-center gap-1 text-xs ${run.success === false ? "text-danger-700" : "text-ink-500"}`}
                    >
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
              header: "Recent runs OK",
              headerTitle: "How many of the last runs succeeded, from the scheduler\u2019s own history (about 30 days). 3/10 means 3 of the last 10 finished runs worked.",
              className: "min-w-20 whitespace-normal",
              cell: (r) => {
                const run = lastRunById.get(r.id);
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
              // The subscription's own AggregateOn, the aggregation counterpart of the
              // ReceiveOn the scheduled-jobs page shows.
              header: "Next run",
              headerTitle: "When the schedule fires next. A dash means it has no schedule or is disabled.",
              className: "whitespace-nowrap",
              cell: (r) =>
                r.nextReceiveOn ? (
                  <>
                    <span className="text-[13px] font-medium text-ink-800">{timeUntil(r.nextReceiveOn)}</span>
                    <span className="block text-xs text-ink-500">{formatDateTime(r.nextReceiveOn)}</span>
                  </>
                ) : (
                  <span className="text-ink-500">-</span>
                ),
            },
            {
              header: "Partner",
              headerTitle: "Who the roll-up exchange belongs to. Not the partners of the exchanges it collected, since one roll-up can cover many.",
              wrap: true,
              cell: (r) => (
                <LinkListCell
                  label="partners"
                  items={r.partners.map((p) => ({
                    key: p.id,
                    name: p.name,
                    href: `/partners/${p.id}`,
                  }))}
                />
              ),
            },
            {
              header: "Work group",
              headerTitle: "Which queue lane the roll-up runs in: the difference between idle and queued behind other work.",
              wrap: true,
              cell: (r) => {
                const id = setupById.get(r.id)?.workGroupId ?? null;
                const name = id === null ? null : (workGroupNames.get(id) ?? null);
                if (id === null) return <span className="text-[13px] text-ink-500">Ungrouped</span>;
                return name ? (
                  <Link
                    to={`/work-groups/${id}`}
                    onClick={(e) => e.stopPropagation()}
                    className="block text-[13px] text-ink-700 hover:link"
                  >
                    {name}
                  </Link>
                ) : (
                  <span className="text-[13px] text-ink-500">-</span>
                );
              },
            },
            {
              header: "Retry policy",
              headerTitle: "What happens when the roll-up\u2019s delivery fails. None means a failure is recorded and left alone.",
              wrap: true,
              cell: (r) => {
                const id = setupById.get(r.id)?.retryPolicyId ?? null;
                const name = id === null ? null : (retryPolicyNames.get(id) ?? null);
                if (id === null) return <span className="text-[13px] text-ink-500">None</span>;
                return name ? (
                  <Link
                    to={`/retry-policies/${id}`}
                    onClick={(e) => e.stopPropagation()}
                    className="block text-[13px] text-ink-700 hover:link"
                  >
                    {name}
                  </Link>
                ) : (
                  <span className="text-[13px] text-ink-500">-</span>
                );
              },
            },
            {
              header: "Status",
              headerTitle: "Whether it is turned on, holding work, and executing right now. Hover a badge for what it means.",
              cell: (r) => (
                <span className="flex max-w-20 flex-wrap items-center gap-1">
                  <ScheduleFault health={healthById.get(r.id)} />
                  <SubscriptionStatusBadges enabled={r.enabled} paused={r.paused} />
                  {/* A stuck one is only marked as running: it says Stuck, not Running beside it. */}
                  {!(healthById.get(r.id)?.stuck && r.consecutiveFailures === 0) && (
                    <HealthBadge
                      isRunning={r.isRunning && !healthById.get(r.id)?.stuck}
                      consecutiveFailures={r.consecutiveFailures}
                    />
                  )}
                </span>
              ),
            },
            ...(prod.ready
              ? [{
                  header: "Prod",
                  headerTitle: "How its test with prod's traffic last went: Same, Check, Different or Not tested; - when prod has no subscription of its name.",
                  cell: (r: SubscriptionRow) => <ProdStatus listing={prod} id={r.id} />,
                }]
              : []),
            {
              header: "Last error",
              headerTitle: "The most recent failure this aggregation recorded. Open the row for the full run history.",
              truncate: true,
              cell: (r) =>
                r.lastException ? (
                  <ExceptionLine text={r.lastException} icon className="font-mono text-[11px] text-danger-700" />
                ) : (
                  <span className="text-ink-500">-</span>
                ),
            },
            {
              header: "",
              align: "right",
              cell: (r) => canOperate && <AggregateNowButton job={r} />,
            },
          ]}
        />
      )}
    </div>
  );
}
