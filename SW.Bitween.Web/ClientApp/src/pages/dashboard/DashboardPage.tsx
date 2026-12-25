import { useState, type ReactNode } from "react";
import { Link } from "react-router";
import { keepPreviousData, useQueries, useQuery } from "@tanstack/react-query";
import { BellOff, Info, TriangleAlert } from "lucide-react";
import { api } from "../../api";
import type { MetricsOverview } from "../../api/metricsTypes";
import { PageHeader } from "../../components/layout/PageHeader";
import { Badge, EmptyState, LoadingBlock } from "../../components/ui/basics";
import { Panel } from "../../components/ui/Panel";
import { Lines } from "../../components/charts/Lines";
import { TimeBars, type BarSeries } from "../../components/charts/TimeBars";
import { useRabbitMqManagementConfigured } from "../../lib/appConfig";
import { formatDate, formatDateTime, formatDurationMs, localTimes, timeAgo } from "../../lib/dates";
import { bytes, compact, percent, whole } from "../../lib/numbers";
import { subscriptionPath } from "../../lib/subscriptionPaths";
import { StatusBadge, XchangeId } from "../exchanges/shared";
import { toLocalInput } from "../exchanges/exchangeFilters";
import { ADAPTER_KINDS } from "../../lib/adapterInventory";
import { CHANNEL_TYPES } from "../../lib/notificationChannels";
import { keys } from "../../api/queryKeys";
import { ExceptionLine } from "../../components/ui/Exception";
import { useSessionCan } from "../../auth/useSessionCan";
import { GettingStarted } from "./GettingStarted";

/** Single-line rows, so ten fill about the height of the six two-line "Latest failures" beside them. */
const HEALTH_PAGE_SIZE = 10;

const hourTick = new Intl.DateTimeFormat("en", { hour: "2-digit", minute: "2-digit" });
/** In UTC, as the server counts a day: a viewer west of it would otherwise see every column a day early. */
const dayLabel = new Intl.DateTimeFormat("en", { day: "numeric", month: "short", timeZone: "UTC" });

/** The three outcomes, in the status colors, always named in the legend and tooltip. */
const OUTCOMES: BarSeries[] = [
  { key: "succeeded", label: "Succeeded", className: "bg-ok-600" },
  { key: "badResponse", label: "Bad response", className: "bg-warn-400" },
  { key: "failed", label: "Failed", className: "bg-danger-600" },
];

/** Categorical slots 1-3, validated together on white; the chart also has a legend and a table. */
const BACKLOG = [
  { key: "queueDepth", label: "Waiting", color: "#2a78d6" },
  { key: "retryBacklog", label: "Retrying", color: "#eb6834" },
  { key: "deadLetterBacklog", label: "Dead letters", color: "#1baf7a" },
];

function StatTile({
  label,
  value,
  sub,
  to,
  accent,
  title,
  failed,
}: {
  label: string;
  /** Undefined until its numbers arrive. */
  value: ReactNode;
  sub?: ReactNode;
  to: string;
  accent?: "danger" | "warn";
  /** For a number whose meaning its label cannot carry on its own. */
  title?: string;
  /** Its numbers couldn't be read: says so instead of loading forever. */
  failed?: boolean;
}) {
  if (value === undefined) {
    value = failed ? "-" : <span className="inline-block h-6 w-14 animate-pulse rounded bg-ink-100 align-middle" />;
    sub = failed ? "unavailable right now" : "loading…";
  }
  return (
    <Link
      to={to}
      title={title}
      className={`rounded-xl border bg-white px-4 py-3 transition-colors hover:bg-ink-50 ${
        accent === "danger" ? "border-danger-200" : accent === "warn" ? "border-warn-300" : "border-ink-200"
      }`}
    >
      <p className="text-[13px] text-ink-500">{label}</p>
      <p
        className={`mt-0.5 text-2xl font-semibold ${
          accent === "danger" ? "text-danger-700" : accent === "warn" ? "text-warn-700" : "text-ink-900"
        }`}
      >
        {value}
      </p>
      {sub && <p className="mt-0.5 text-xs text-ink-500">{sub}</p>}
    </Link>
  );
}

/** A panel's body until its numbers arrive, or once they couldn't be read. */
function Waiting({ failed, label }: { failed: boolean; label?: string }) {
  return failed ? (
    <EmptyState title="Unavailable right now">
      This couldn't be read in time. The dashboard tries again every minute.
    </EmptyState>
  ) : (
    <LoadingBlock label={label} />
  );
}

/** Every hour in the window, the empty ones as zero: a gap in the chart is an hour with nothing. */
function hours(overview: MetricsOverview) {
  const byHour = new Map(overview.hourly.map((h) => [Date.parse(h.hour), h]));
  const weekAgo = new Map(overview.weekAgo.map((h) => [Date.parse(h.hour), h.total]));
  const end = new Date();
  end.setUTCMinutes(0, 0, 0);
  return Array.from({ length: 48 }, (_, i) => {
    const t = end.getTime() - (47 - i) * 3_600_000;
    const h = byHour.get(t);
    return {
      at: new Date(t).toISOString(),
      values: { succeeded: h?.succeeded ?? 0, badResponse: h?.badResponse ?? 0, failed: h?.failed ?? 0 },
      weekAgo: weekAgo.get(t) ?? 0,
    };
  });
}

/**
 * The operational front page: the last day at a glance, two days of traffic against the same
 * hours last week, a month of volume, and what needs a human - every number links to the page
 * that can act on it. The numbers come from the server's hourly metrics; nothing is counted here.
 */
export function DashboardPage() {
  const rabbitMqConfigured = useRabbitMqManagementConfigured();
  const [healthOffset, setHealthOffset] = useState(0);
  const canSeeAdapters = useSessionCan("subscriptions.view");
  // Each part is asked for on its own and fills in when it arrives: the page opens at once, and a
  // slow part keeps only its own tile waiting.
  const metrics = useQuery({
    queryKey: keys.metrics.overview,
    queryFn: () => api.getMetricsOverview(),
    refetchInterval: 60_000,
    placeholderData: keepPreviousData,
  });
  const canSeeSettings = useSessionCan("settings.view");
  const insights = useQuery({
    queryKey: keys.metrics.insights,
    queryFn: () => api.getInsights(),
    refetchInterval: 60_000,
  });
  // The changed settings are on a page that only a role with Settings can open.
  const housekeeping = (insights.data?.insights ?? []).filter((i) => i.kind !== "changed-settings" || canSeeSettings);
  const subscriptions = useQuery({
    queryKey: keys.subscriptions.rows,
    queryFn: () => api.listSubscriptionRows(),
    refetchInterval: 60_000,
  });
  const pendingRetries = useQuery({
    queryKey: keys.dashboardPendingRetries,
    queryFn: () => api.getPendingRetries(),
    refetchInterval: 60_000,
  });
  const queueAlerts = useQuery({
    queryKey: keys.dashboardQueueAlerts,
    queryFn: () => api.getQueueAlerts(),
    refetchInterval: 60_000,
  });
  // Read from the exchange tables, which grow with traffic: the parts most likely to be slow. Not
  // retried - the next minute's refresh asks again, rather than three retries piling onto a
  // database already struggling with it.
  const latestFailures = useQuery({
    queryKey: keys.dashboardLatestFailures,
    queryFn: () => api.getLatestFailures(),
    refetchInterval: 60_000,
    retry: false,
  });
  const failuresToActOn = useQuery({
    queryKey: keys.dashboardFailuresToActOn,
    queryFn: () => api.getFailuresToActOn(),
    refetchInterval: 60_000,
    retry: false,
  });
  const inFlight = useQuery({
    queryKey: keys.dashboardInFlight,
    queryFn: () => api.getInFlight(),
    refetchInterval: 60_000,
    retry: false,
  });
  const retrySummary = useQuery({
    queryKey: keys.dashboardRetrySummary,
    queryFn: () => api.getRetrySummary(),
    refetchInterval: 60_000,
    retry: false,
  });

  // Metrics keep an adapter by its id; the Adapters page calls it by name.
  const catalogs = useQueries({
    queries: ADAPTER_KINDS.map((kind) => ({
      queryKey: keys.adapters(kind),
      queryFn: () => api.listAdapters(kind),
      enabled: canSeeAdapters && !!metrics.data?.slowestAdapters.length,
    })),
  });
  // A channel's adapter is in no catalog, so it is named by its type.
  const adapterNames = new Map([
    ...CHANNEL_TYPES.map((t) => [t.adapterId.toLowerCase(), `${t.label} notifications`] as const),
    ...catalogs.flatMap((c) => c.data ?? []).map((a) => [a.id.toLowerCase(), a.label] as const),
  ]);

  // Each undefined until its numbers arrive.
  const o = metrics.data;
  const delta = o && o.last24h.total - o.previous24h.total;
  const failed24 = o && o.last24h.failed + o.last24h.badResponse;
  const perHour = o && hours(o);
  const days = o?.daily.map((d) => ({
    at: d.day,
    values: { succeeded: d.succeeded, badResponse: d.badResponse, failed: d.failed },
  }));
  const moved30 = o?.daily.reduce((n, d) => n + d.bytes, 0);
  // The server counts whole hours, the one under way among them, so a tile's list starts where its count did.
  const from = (hours: number) => toLocalInput(new Date(Math.floor(Date.now() / 3_600_000 - hours + 1) * 3_600_000));
  const last24h = `from=${from(24)}`;
  const since = o?.since && Date.now() - Date.parse(o.since) < 30 * 86_400_000 ? o.since : null;
  const waitingForMetrics = <Waiting failed={metrics.isError} />;

  // Null when it can't be counted, which never shows as zero.
  const alerts = rabbitMqConfigured ? queueAlerts.data : null;
  const queueAlertsSub = !rabbitMqConfigured
    ? "needs RabbitMQ management configured"
    : alerts === null
      ? "unavailable right now"
      : "live consumer health";
  const pending = pendingRetries.data;
  const toActOn = failuresToActOn.data;

  const subscriptionNames = new Map(subscriptions.data?.map((s) => [s.id, s.name]));
  const latest = latestFailures.data?.map((f) => ({
    ...f,
    subscriptionName: f.subscriptionId === null ? null : (subscriptionNames.get(f.subscriptionId) ?? null),
  }));
  // One row each, failing ones first: a paused one that was failing says both.
  const unhealthy = subscriptions.data && [
    ...subscriptions.data.filter((s) => s.consecutiveFailures > 0),
    ...subscriptions.data.filter((s) => s.paused && s.consecutiveFailures === 0),
  ];
  // The list can shrink on a refetch; don't leave the page pointing past its end. Reset the stored
  // offset too, or a later refetch that grows the list again jumps back to the old page.
  const healthStart = unhealthy && healthOffset < unhealthy.length ? healthOffset : 0;
  if (healthStart !== healthOffset) setHealthOffset(0);

  return (
    <div>
      <PageHeader
        title="Dashboard"
        description={`Traffic and health at a glance - every number links to the page where you can act on it.${
          since ? ` Metrics go back to ${formatDate(since)}.` : ""
        }`}
      />

      {o && <GettingStarted exchangesSeen={o.daily.some((d) => d.total > 0) || o.last24h.total > 0} />}

      <div className="mb-4 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <StatTile
          label="Exchanges, last 24 hours"
          value={o && compact(o.last24h.total)}
          title={o && whole(o.last24h.total)}
          sub={
            delta !== undefined && (
              <>
                {delta >= 0 ? "+" : ""}
                {compact(delta)} vs the day before
                {inFlight.data !== undefined && inFlight.data > 0 && <> · {compact(inFlight.data)} in flight</>}
                {inFlight.isError && inFlight.data === undefined && <> · in flight unavailable</>}
              </>
            )
          }
          to={`/exchanges?${last24h}`}
          failed={metrics.isError}
        />
        <StatTile
          label="Failed or rejected, last 24 hours"
          value={failed24 === undefined ? undefined : compact(failed24)}
          // Both figures: the list splits them into two tabs, and opens on one.
          sub={
            o &&
            (failed24
              ? `${compact(o.last24h.failed)} failed · ${compact(o.last24h.badResponse)} bad responses`
              : "nothing failed")
          }
          to={`/exchanges?status=${o && !o.last24h.failed && o.last24h.badResponse ? "badResponse" : "failed"}&${last24h}`}
          accent={failed24 ? "danger" : undefined}
          failed={metrics.isError}
        />
        <StatTile
          label="Success rate, 7 days"
          value={o && percent(o.last7d.successRate)}
          sub={o && (o.last7d.total > 0 ? `of ${compact(o.last7d.total)} exchanges` : "nothing finished yet")}
          to={`/exchanges?status=success&from=${from(7 * 24)}`}
          failed={metrics.isError}
        />
        <StatTile
          label="End-to-end time, last 24 hours"
          value={o && (o.last24h.p95Ms === null ? "-" : formatDurationMs(o.last24h.p95Ms))}
          sub={
            o &&
            (o.last24h.p50Ms === null
              ? "from arriving to done"
              : `95% within; half within ${formatDurationMs(o.last24h.p50Ms)}`)
          }
          to={`/exchanges?${last24h}`}
          title="From an exchange arriving to its being finished, including any wait in the queue."
          failed={metrics.isError}
        />
        {/* "Failed" counts attempts, and a chain retried nine times is nine of them - none of which
            is the current state of anything. This counts the ends of chains: the problems. */}
        <StatTile
          label="Failures to act on"
          // The count stops past its cap and reports the cap + 1.
          value={toActOn === undefined ? undefined : toActOn > 10_000 ? "10,000+" : whole(toActOn)}
          sub={toActOn ? "newest attempt of each chain" : "every failure was retried"}
          to="/exchanges?status=failed&latest=1"
          accent={toActOn ? "danger" : undefined}
          title="Failures that nothing has been retried from yet. A chain of nine failed attempts counts once - as the attempt at the end of it, which is the one still to deal with."
          failed={failuresToActOn.isError}
        />
        <StatTile
          label="Pending auto-retries"
          value={pending === undefined ? undefined : whole(pending)}
          sub={pending ? "waiting for their slot" : "queue is clear"}
          to="/scheduled-retries"
          accent={pending ? "warn" : undefined}
          failed={pendingRetries.isError}
        />
        <StatTile
          label="Queue alerts"
          value={alerts === null ? "-" : alerts}
          sub={queueAlertsSub}
          to="/queue-health"
          accent={alerts ? "warn" : undefined}
        />
        <StatTile
          label="Gone quiet"
          value={o?.silent.length}
          sub={o && (o.silent.length > 0 ? "usually busy, now silent" : "every busy subscription is busy")}
          to="/subscriptions?health=silent"
          accent={o?.silent.length ? "warn" : undefined}
          title="Subscriptions that normally have traffic and have had none for well over their usual gap. Nothing fails when a partner stops sending, so nothing else would say so."
          failed={metrics.isError}
        />
      </div>

      <div className="mb-4 grid gap-4 xl:grid-cols-2">
        <Panel title="Traffic, last 48 hours" description="Exchanges per hour, with the same hours a week ago.">
          {!perHour ? (
            waitingForMetrics
          ) : (
            <TimeBars
              points={perHour}
              series={OUTCOMES}
              compare={{ label: "A week ago", values: perHour.map((p) => p.weekAgo) }}
              label={formatDateTime}
              tick={(at) => hourTick.format(new Date(at))}
              every={8}
            />
          )}
        </Panel>
        <Panel
          title="Volume, last 30 days"
          description={
            moved30 === undefined
              ? "Exchanges per day."
              : `Exchanges per day; ${bytes(moved30)} moved in and out over the month.`
          }
        >
          {!days ? (
            waitingForMetrics
          ) : days.length === 0 ? (
            <EmptyState title="No traffic yet">Once exchanges flow, each day's volume shows here.</EmptyState>
          ) : (
            <TimeBars
              points={days}
              series={OUTCOMES}
              label={(at) => dayLabel.format(new Date(at))}
              tick={(at) => dayLabel.format(new Date(at))}
              every={5}
            />
          )}
        </Panel>
      </div>

      <div className="mb-4 grid gap-4 lg:grid-cols-2">
        <Panel
          title="Gone quiet"
          description="Subscriptions that usually have traffic and have had none for well over their usual gap."
        >
          {!o ? (
            waitingForMetrics
          ) : o.silent.length === 0 ? (
            <EmptyState icon={<BellOff />} title="Nothing has gone quiet">
              Every subscription with regular traffic still has it.
            </EmptyState>
          ) : (
            <ul className="space-y-2">
              {o.silent.map((s) => (
                <li key={s.subscriptionId} className="flex items-center gap-2.5 text-sm">
                  <Link
                    to={subscriptionPath(s.subscriptionId)}
                    className="min-w-0 flex-1 truncate font-medium text-ink-800 hover:link"
                  >
                    {s.name}
                  </Link>
                  <span className="text-xs text-ink-500">
                    quiet {formatDurationMs((s.quietHours ?? 0) * 3_600_000)}, usually every{" "}
                    {formatDurationMs((s.usualGapHours ?? 0) * 3_600_000)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel title="Subscription health" description="Subscriptions that aren't running clean.">
          {!unhealthy ? (
            <Waiting failed={subscriptions.isError} />
          ) : unhealthy.length === 0 ? (
            <EmptyState title="All subscriptions healthy">No failures piling up, nothing paused.</EmptyState>
          ) : (
            <>
              <ul className="space-y-2">
                {unhealthy.slice(healthStart, healthStart + HEALTH_PAGE_SIZE).map((s) => (
                  <li key={s.id} className="flex items-center gap-2.5 text-sm">
                    <Link
                      to={subscriptionPath(s.id)}
                      className="min-w-0 flex-1 truncate font-medium text-ink-800 hover:link"
                    >
                      {s.name}
                    </Link>
                    {s.consecutiveFailures > 0 && (
                      <Badge tone="danger">
                        {s.consecutiveFailures} consecutive failure{s.consecutiveFailures === 1 ? "" : "s"}
                      </Badge>
                    )}
                    {s.paused && <Badge tone="warn">Paused</Badge>}
                  </li>
                ))}
              </ul>
              {unhealthy.length > HEALTH_PAGE_SIZE && (
                <div className="mt-3 flex items-center justify-between text-[13px]">
                  <span className="text-ink-500 tabular-nums" title="Failing subscriptions first, then paused ones.">
                    {healthStart + 1}-{Math.min(healthStart + HEALTH_PAGE_SIZE, unhealthy.length)} of {unhealthy.length}
                  </span>
                  <span className="flex gap-4 font-medium text-ink-800">
                    <button
                      type="button"
                      className="hover:underline disabled:text-ink-300 disabled:no-underline"
                      disabled={healthStart === 0}
                      onClick={() => setHealthOffset(Math.max(0, healthStart - HEALTH_PAGE_SIZE))}
                    >
                      ← Previous
                    </button>
                    <button
                      type="button"
                      className="hover:underline disabled:text-ink-300 disabled:no-underline"
                      disabled={healthStart + HEALTH_PAGE_SIZE >= unhealthy.length}
                      onClick={() => setHealthOffset(healthStart + HEALTH_PAGE_SIZE)}
                    >
                      Next →
                    </button>
                  </span>
                </div>
              )}
            </>
          )}
        </Panel>
      </div>

      <div className="mb-4 grid gap-4 lg:grid-cols-2">
        <Panel title="Latest failures" description="The most recent exchanges that need a look.">
          {!latest ? (
            <Waiting failed={latestFailures.isError} label="Finding the latest failures…" />
          ) : latest.length === 0 ? (
            <EmptyState title="Nothing has failed">When an exchange fails, it shows up here first.</EmptyState>
          ) : (
            <ul className="space-y-2.5">
              {latest.map((f) => (
                <li key={f.id} className="text-sm">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <XchangeId id={f.id} />
                    <Link
                      to={`/exchanges?ids=${encodeURIComponent(f.id)}&open=${encodeURIComponent(f.id)}`}
                      title="Open this exchange"
                      aria-label={`Open exchange ${f.id}`}
                      className="shrink-0"
                    >
                      <StatusBadge status={f.status} />
                    </Link>
                    {f.subscriptionName && (
                      <Link
                        to={subscriptionPath(f.subscriptionId!)}
                        className="font-medium text-ink-800 hover:link"
                      >
                        {f.subscriptionName}
                      </Link>
                    )}
                    <span className="ml-auto text-xs text-ink-500">{timeAgo(f.on)}</span>
                  </div>
                  {f.exception && <ExceptionLine text={f.exception} className="mt-0.5 text-[12px] text-ink-600" />}
                </li>
              ))}
            </ul>
          )}
          <Link
            to="/exchanges?status=failed"
            className="mt-3 inline-block text-[13px] font-medium link"
          >
            All failed exchanges →
          </Link>
        </Panel>

        {/* "Latest failures" answers what broke most recently. This answers which of them is not
            getting better however often it is retried - bad luck, or something to go and fix. */}
        <Panel
          title="Chains that keep failing"
          description={
            !retrySummary.data || retrySummary.data.retriesLast7Days.finished === 0
              ? "Retried repeatedly and still failing."
              : `Retried repeatedly and still failing. Of retries in the last 7 days, ${retrySummary.data.retriesLast7Days.succeeded} of ${retrySummary.data.retriesLast7Days.finished} eventually worked.`
          }
        >
          {!retrySummary.data ? (
            <Waiting failed={retrySummary.isError} label="Reading the retry chains…" />
          ) : retrySummary.data.failingChains.length === 0 ? (
            <EmptyState title="No chain is stuck">Nothing has been retried more than once and left failing.</EmptyState>
          ) : (
            <ul className="space-y-2.5">
              {retrySummary.data.failingChains.map((c) => (
                <li key={c.id} className="text-sm">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Link
                      to={`/exchanges?ids=${encodeURIComponent(c.id)}`}
                      title="Open the newest attempt, where its whole chain is listed"
                      className="shrink-0"
                    >
                      <Badge
                        tone="danger"
                        title={`${c.attempts} attempts have been made, and the newest one still failed`}
                      >
                        {c.attempts} attempts
                      </Badge>
                    </Link>
                    {c.informationTypeCode && <span className="font-medium text-ink-800">{c.informationTypeCode}</span>}
                    {c.subscriptionName && (
                      <Link
                        to={subscriptionPath(c.subscriptionId!)}
                        className="text-ink-600 hover:link"
                      >
                        {c.subscriptionName}
                      </Link>
                    )}
                    <span className="ml-auto text-xs text-ink-500">{timeAgo(c.startedOn)}</span>
                  </div>
                  {c.exception && <ExceptionLine text={c.exception} className="mt-0.5 text-[12px] text-ink-600" />}
                </li>
              ))}
            </ul>
          )}
          <Link
            to="/exchanges?status=failed&latest=1"
            className="mt-3 inline-block text-[13px] font-medium link"
          >
            All failures to act on →
          </Link>
        </Panel>
      </div>

      <div className="mb-4 grid gap-4 lg:grid-cols-3">
        <Panel title="Busiest subscriptions" description="Exchanges over the last 7 days.">
          {!o ? (
            waitingForMetrics
          ) : (
            <RankedBars
              rows={o.busiestSubscriptions.map((s) => ({
                key: s.subscriptionId,
                // Counted while it existed; deleted since, so there is nothing to open.
                name: s.name ?? `Deleted subscription #${s.subscriptionId}`,
                to: s.name ? subscriptionPath(s.subscriptionId) : null,
                ok: s.total - s.failed - s.badResponse,
                bad: s.failed + s.badResponse,
              }))}
              empty="Once exchanges flow, the busiest pipelines rank here."
            />
          )}
        </Panel>
        <Panel title="Busiest partners" description="Exchanges over the last 24 hours.">
          {!o ? (
            waitingForMetrics
          ) : (
            <RankedBars
              rows={o.busiestPartners.map((p) => ({
                key: p.partnerId,
                name: p.name ?? `Deleted partner #${p.partnerId}`,
                to: p.name ? `/partners/${p.partnerId}` : null,
                ok: p.total - p.failed,
                bad: p.failed,
              }))}
              empty="No partner has sent or received anything today."
            />
          )}
        </Panel>
        <Panel title="Slowest adapters" description="Time per call, 95th percentile, last 24 hours.">
          {!o ? (
            waitingForMetrics
          ) : o.slowestAdapters.length === 0 ? (
            <EmptyState title="Nothing to rank yet">Adapters with five or more calls in a day rank here.</EmptyState>
          ) : (
            <ul className="space-y-2 text-sm">
              {o.slowestAdapters.map((a) => ({ ...a, name: adapterNames.get(a.adapterId.toLowerCase()) })).map((a) => (
                <li key={a.adapterId} className="flex items-center gap-2">
                  {canSeeAdapters ? (
                    <Link
                      to={`/adapters?tab=${a.adapterId.startsWith("native") ? "built-in" : "installed"}`}
                      title={a.adapterId}
                      className="min-w-0 flex-1 truncate text-ink-800 hover:link"
                    >
                      {a.name ?? a.adapterId}
                    </Link>
                  ) : (
                    <span className="min-w-0 flex-1 truncate text-ink-800" title={a.adapterId}>
                      {a.name ?? a.adapterId}
                    </span>
                  )}
                  <span className="text-xs text-ink-500 tabular-nums">{compact(a.calls)} calls</span>
                  <span className="w-16 text-right font-medium tabular-nums text-ink-900">
                    {a.p95Ms === null ? "-" : formatDurationMs(a.p95Ms)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>

      {o && o.backlog.length > 1 && (
        <Panel
          title="Broker backlog, last 24 hours"
          description="Messages waiting, being retried and dead-lettered, every five minutes."
          className="mb-4"
        >
          <Lines
            points={o.backlog.map(({ at, ...values }) => ({ at, values }))}
            series={BACKLOG}
            label={formatDateTime}
            tick={(at) => hourTick.format(new Date(at))}
          />
        </Panel>
      )}

      <Panel
        title="Housekeeping"
        description="Configuration that is switched off, unused or out of date - worth a look when tidying up."
      >
        {!insights.data ? (
          <Waiting failed={insights.isError} label="Looking over the configuration…" />
        ) : housekeeping.length === 0 ? (
          <EmptyState title="Nothing to tidy">Everything configured is in use.</EmptyState>
        ) : (
          <ul className="divide-y divide-ink-100">
            {housekeeping.map((i) => (
              <li key={i.kind} className="flex flex-wrap items-start gap-x-3 gap-y-1 py-2.5">
                {i.severity === "warn" ? (
                  <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warn-700" aria-label="Worth acting on" />
                ) : (
                  <Info className="mt-0.5 size-4 shrink-0 text-ink-500" aria-label="For information" />
                )}
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-ink-900">
                    {i.title} <span className="font-normal text-ink-500 tabular-nums">· {i.count}</span>
                  </p>
                  <p className="text-[13px] text-ink-500">{i.detail}</p>
                  <p className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[13px]">
                    {i.items.map((item) => (
                      <Link key={item.href + item.label} to={item.href} className="link max-w-full break-all">
                        {localTimes(item.label)}
                      </Link>
                    ))}
                    {/* Lists are cut at ten; one that wasn't cut (or is a single link to its page) says nothing more. */}
                    {i.items.length >= 10 && i.count > i.items.length && (
                      <span className="text-ink-500">and {i.count - i.items.length} more</span>
                    )}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}

/** A ranked list with each row's share drawn as a bar: succeeded, then the rest. */
function RankedBars({
  rows,
  empty,
}: {
  rows: { key: number; name: string; to: string | null; ok: number; bad: number }[];
  empty: string;
}) {
  if (rows.length === 0) return <EmptyState title="No traffic yet">{empty}</EmptyState>;
  const max = Math.max(1, ...rows.map((r) => r.ok + r.bad));
  return (
    <ul className="space-y-2.5">
      {rows.map((r) => (
        <li key={r.key} className="text-sm">
          <div className="flex items-center gap-2">
            {r.to ? (
              <Link
                to={r.to}
                className="min-w-0 flex-1 truncate font-medium text-ink-800 hover:link"
                title={r.name}
              >
                {r.name}
              </Link>
            ) : (
              <span className="min-w-0 flex-1 truncate text-ink-500">{r.name}</span>
            )}
            <span className="text-xs text-ink-500 tabular-nums">
              {compact(r.ok + r.bad)}
              {r.bad > 0 && <span> · {compact(r.bad)} failed</span>}
            </span>
          </div>
          <span className="mt-1 flex h-2 items-stretch gap-0.5" aria-hidden>
            {r.ok > 0 && (
              <span
                className="rounded-l-[4px] bg-ok-600 last:rounded-r-[4px]"
                style={{ width: `${(r.ok / max) * 100}%` }}
              />
            )}
            {r.bad > 0 && (
              <span
                className="rounded-r-[4px] bg-danger-600 first:rounded-l-[4px]"
                style={{ width: `${(r.bad / max) * 100}%` }}
              />
            )}
          </span>
        </li>
      ))}
    </ul>
  );
}
