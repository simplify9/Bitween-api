import { useMemo, useState } from "react";
import { Link } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, ChevronDown, RotateCcw, Search } from "lucide-react";
import { api } from "../../api";
import { useSessionCan } from "../../auth/useSessionCan";
import { useSubscriptionsCache } from "../../components/config/lookups";
import { EmptyState, LoadingBlock } from "../../components/ui/basics";
import { FlowLegend, FlowMap } from "./FlowMap";
import { buildFlowGraph, downstreamOf, type FlowNodeKind } from "./model";
import { SearchSelect } from "../../components/ui/SearchSelect";
import { layoutFlow } from "./layout";
import { keys } from "../../api/queryKeys";
import { useListParams } from "../../lib/listParams";
import { subscriptionPath } from "../../lib/subscriptionPaths";

/**
 * How data moves between gateways, on one surface.
 *
 * Deliberately read-only, and deliberately not the route studio. The two answer
 * different questions at different altitudes: this one is "where does a response
 * end up", zoomed out far enough that a whole installation fits and cycles are
 * visible; the studio is "what exactly does this route do", zoomed in far enough
 * to hold forms. One canvas trying to do both is too dense to configure in and too
 * detailed to read as a map, so clicking anything here hands over to the surface
 * that owns it.
 */
export function FlowPage() {
  const canSeeApi = useSessionCan("api-gateways.view");
  const canSeeBus = useSessionCan("bus-gateways.view");
  const canSeeJobs = useSessionCan("subscriptions.view");

  const subscriptions = useSubscriptionsCache();
  const informationTypes = useQuery({
    queryKey: keys.informationTypes.list,
    queryFn: () => api.listInformationTypes(),
  });
  const apiGateways = useQuery({
    queryKey: keys.apiGateways.list,
    queryFn: () => api.listApiGateways(),
    enabled: canSeeApi,
  });
  const scheduledJobs = useQuery({
    queryKey: keys.scheduledJobs.list,
    queryFn: () => api.listScheduledJobs(),
    enabled: canSeeJobs,
  });
  const [showingOmitted, setShowingOmitted] = useState(false);
  const busGateways = useQuery({
    queryKey: keys.busGateways.list,
    queryFn: () => api.listBusGateways(),
    enabled: canSeeBus,
  });
  // The last 24 hours on every card. Optional: without the right to see monitoring, the map is the wiring only.
  const health = useQuery({
    queryKey: keys.metrics.subscriptions(1),
    queryFn: () => api.getSubscriptionHealth(1),
    retry: false,
    refetchInterval: 60_000,
  });
  // In the address, so a reload, Back or a shared link keeps what was being looked at.
  const { params, set: setParam, searchText, setSearchText } = useListParams();
  const focus = params.get("focus");
  const query = searchText;
  const kindFilter = (params.get("kind") ?? "") as FlowNodeKind | "";

  const whole = useMemo(
    () =>
      buildFlowGraph({
        apiGateways: apiGateways.data ?? [],
        busGateways: busGateways.data ?? [],
        scheduledJobs: scheduledJobs.data ?? [],
        informationTypes: informationTypes.data ?? [],
        subscriptions: subscriptions.data ?? [],
        // A refresh that failed shows no numbers rather than old ones passed off as the last 24 hours.
        stats: health.data && !health.isError
          ? new Map(health.data.subscriptions.map((s) => [s.subscriptionId, { total: s.total, failed: s.failed, badResponse: s.badResponse }]))
          : undefined,
      }),
    [apiGateways.data, busGateways.data, scheduledJobs.data, informationTypes.data, subscriptions.data, health.data, health.isError],
  );
  // Focused: one node and everything after it, laid out on its own so the path reads left to right.
  const focused = focus ? whole.nodes.find((n) => n.id === focus) : undefined;
  const graph = useMemo(() => (focused ? { ...downstreamOf(whole, focused.id), omitted: whole.omitted } : whole), [whole, focused]);
  // The search and the kind filter fade what they leave out, so the map keeps its shape.
  const dimmed = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q && !kindFilter) return undefined;
    return new Set(
      graph.nodes
        .filter(
          (n) =>
            (kindFilter && n.kind !== kindFilter) ||
            (q && ![n.title, n.code, n.detail].some((t) => t?.toLowerCase().includes(q))),
        )
        .map((n) => n.id),
    );
  }, [graph, query, kindFilter]);

  const matched = graph.nodes.length - (dimmed?.size ?? 0);

  // Laid out here rather than inside the map: the page's own loop banner needs to
  // know whether a cycle was found before the canvas is drawn.
  const layout = useMemo(() => layoutFlow(graph), [graph]);

  const pending =
    subscriptions.isPending ||
    informationTypes.isPending ||
    (canSeeApi && apiGateways.isPending) ||
    (canSeeBus && busGateways.isPending) ||
    (canSeeJobs && scheduledJobs.isPending);

  if (pending) return <LoadingBlock label="Reading the topology…" />;

  // A list that failed to load reads as one with nothing in it: say which, so a missing job isn't taken for none.
  const failed = [
    canSeeApi && apiGateways.isError && { name: "API gateways", q: apiGateways },
    canSeeBus && busGateways.isError && { name: "bus gateways", q: busGateways },
    canSeeJobs && scheduledJobs.isError && { name: "scheduled jobs", q: scheduledJobs },
  ].filter((f) => !!f);

  const attention = graph.nodes.filter((n) => n.warning);
  const gateways = graph.nodes.filter((n) => n.kind === "busGateway" || n.kind === "apiGateway").length;
  const jobs = graph.nodes.filter((n) => n.id.startsWith("sj:")).length;
  const messages = graph.nodes.filter((n) => n.kind === "message").length;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2 px-4 pt-4 pb-3 sm:px-6">
        <div>
          <h1 className="text-[22px] font-semibold tracking-tight text-ink-900">Flow map</h1>
          <p className="mt-0.5 text-sm text-ink-500">
            Every gateway and scheduled job, the bus messages that carry work between them, and their last 24 hours: red paths lead into failures. Click anything to open it.
          </p>
        </div>
        <div className="flex flex-col items-end gap-1.5">
          <p className="text-[12px] text-ink-500 tabular-nums">
            {gateways} {gateways === 1 ? "gateway" : "gateways"} · {jobs} {jobs === 1 ? "job" : "jobs"} · {messages}{" "}
            {messages === 1 ? "message" : "messages"}
            {graph.omitted.length > 0 && (
              <>
                {" · "}
                <button
                  type="button"
                  onClick={() => setShowingOmitted((o) => !o)}
                  aria-expanded={showingOmitted}
                  title="They belong to no gateway and route no response, so they have no place on a flow map."
                  className="link"
                >
                  {graph.omitted.length} {graph.omitted.length === 1 ? "subscription" : "subscriptions"} without a
                  gateway {graph.omitted.length === 1 ? "is" : "are"} not shown
                </button>
              </>
            )}
          </p>
          <FlowLegend />
        </div>
      </header>

      {failed.length > 0 && (
        <div className="mx-4 mb-3 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl bg-warn-100 px-3.5 py-2.5 text-[13px] text-warn-700 sm:mx-6">
          <span>The map is missing its {failed.map((f) => f.name).join(" and ")}: they could not be read.</span>
          <button
            type="button"
            className="link font-medium"
            title="Read them again"
            onClick={() => failed.forEach((f) => void f.q.refetch())}
          >
            Try again
          </button>
        </div>
      )}

      {/* A list rather than nodes on the canvas: with no gateway and no response they would
          float unconnected, which says less than their names do. */}
      {showingOmitted && graph.omitted.length > 0 && (
        <div className="mx-4 mb-3 rounded-xl border border-ink-200 bg-white px-3.5 py-2.5 sm:mx-6">
          <p className="mb-1.5 text-[13px] text-ink-600">
            Not on the map: no gateway runs these and no response leaves them.
          </p>
          <ul className="flex max-h-40 flex-wrap gap-x-4 gap-y-1 overflow-y-auto text-[13px]">
            {graph.omitted.map((s) => (
              <li key={s.id}>
                <Link to={subscriptionPath(s.id, s.type)} className="link">
                  {s.name}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}

      {layout.looping.size > 0 && (
        <div className="mx-4 mb-3 flex items-start gap-2 rounded-xl border border-danger-300 bg-danger-50 px-3.5 py-2.5 sm:mx-6">
          <RotateCcw className="mt-0.5 size-4 shrink-0 text-danger-700" aria-hidden />
          <p className="text-[13px] text-danger-800">
            <strong className="font-medium">A response comes back round.</strong> One of these paths publishes a
            message that eventually reaches it again, so a single incoming message will keep being reprocessed. The
            loop is drawn in red below.
          </p>
        </div>
      )}

      {attention.length > 0 && <AttentionBanner items={attention} />}

      <div className="mx-4 mb-3 flex flex-wrap items-center gap-2 sm:mx-6">
        <div className="relative w-64">
          <Search className="pointer-events-none absolute top-2 left-2.5 size-3.5 text-ink-500" />
          <input
            value={query}
            onChange={(e) => setSearchText(e.target.value)}
            placeholder="Search the map…"
            aria-label="Search the map"
            title="By name, code or detail. What doesn't match fades."
            className="w-full rounded-lg border border-ink-200 bg-white py-1.5 pr-2 pl-8 text-[13px] text-ink-800 placeholder:text-ink-400 focus:border-focus-400 focus:ring-2 focus:ring-focus-100 focus:outline-none"
          />
        </div>
        {dimmed && (
          <span role="status" className="text-[12px] text-ink-600 tabular-nums">
            {matched === 0 ? "No match" : `${matched} ${matched === 1 ? "match" : "matches"}`}
          </span>
        )}
        <div className="flex rounded-lg border border-ink-200 bg-white p-0.5" role="group" aria-label="Show">
          {(
            [
              { value: "", label: "Everything" },
              { value: "apiGateway", label: "API gateways" },
              { value: "busGateway", label: "Bus gateways" },
              { value: "job", label: "Jobs" },
              { value: "message", label: "Messages" },
            ] as const
          ).map((k) => (
            <button
              key={k.value}
              type="button"
              aria-pressed={kindFilter === k.value}
              title={k.value ? `Only ${k.label.toLowerCase()} stay lit` : "Every node lit"}
              onClick={() => setParam("kind", k.value || null)}
              className={`rounded-md px-2 py-1 text-[12px] font-medium ${kindFilter === k.value ? "bg-ink-800 text-white" : "text-ink-600 hover:bg-ink-100"}`}
            >
              {k.label}
            </button>
          ))}
        </div>
        <div className="w-64" title="Only this one and everything after it: what it publishes and hands off to, as far as it goes">
          <SearchSelect
            size="sm"
            aria-label="Focus on"
            value={focus ?? ""}
            placeholder="Focus on: everything"
            clearLabel="Focus on: everything"
            onChange={(v) => setParam("focus", v || null)}
            options={whole.nodes.filter((n) => n.kind !== "message").map((n) => ({ value: n.id, label: n.title, hint: n.kind === "apiGateway" ? "API gateway" : n.kind === "busGateway" ? "bus gateway" : n.kind === "job" ? "job" : "subscription" }))}
          />
        </div>
        {focused && (
          <span className="text-[12px] text-ink-500">
            Showing {focused.title} and what follows it: {graph.nodes.length - 1} more
          </span>
        )}
      </div>

      {graph.nodes.length === 0 ? (
        <div className="px-4 sm:px-6">
          <EmptyState title="Nothing to map yet">
            A flow appears once there is a gateway to draw.{" "}
            <Link to="/bus-gateways" className="font-medium link">
              Add a bus gateway
            </Link>{" "}
            to begin.
          </EmptyState>
        </div>
      ) : (
        <FlowMap layout={layout} dimmed={dimmed} view={focus ?? ""} />
      )}
    </div>
  );
}

/**
 * The things on the map that look configured and move nothing.
 *
 * Above the canvas rather than floating over it. As a panel it covered whichever
 * node happened to be top-left - and the node it hid was, of course, one of the
 * ones it was warning about. Collapsed by default so the diagram keeps the height:
 * the count alone is enough to make someone open it.
 */
function AttentionBanner({ items }: { items: { id: string; title: string; href: string; warning?: string }[] }) {
  const [open, setOpen] = useState(false);

  return (
    <div className="mx-4 mb-3 overflow-hidden rounded-xl border border-warn-400 bg-warn-100/50 sm:mx-6">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center gap-2 px-3.5 py-2.5 text-left hover:bg-warn-100"
        aria-expanded={open}
      >
        <AlertTriangle className="size-4 shrink-0 text-warn-700" aria-hidden />
        <span className="flex-1 text-[13px] text-ink-800">
          <strong className="font-medium">
            {items.length} {items.length === 1 ? "thing needs" : "things need"} attention.
          </strong>{" "}
          Configuration that looks finished and moves nothing.
        </span>
        <ChevronDown
          className={`size-4 shrink-0 text-ink-500 transition-transform ${open ? "" : "-rotate-90"}`}
          aria-hidden
        />
      </button>
      {open && (
        <ul className="max-h-48 divide-y divide-warn-400/30 overflow-y-auto border-t border-warn-400/40">
          {items.map((n) => (
            <li key={n.id}>
              <Link to={n.href} className="flex items-baseline gap-2 px-3.5 py-2 hover:bg-warn-100">
                <span className="shrink-0 text-[13px] font-medium text-ink-800">{n.title}</span>
                <span className="text-[12px] leading-snug text-ink-600">{n.warning}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
