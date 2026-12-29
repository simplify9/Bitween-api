import { Fragment, type ReactNode, useContext } from "react";
import { Link } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { api } from "../../../api";
import { keys } from "../../../api/queryKeys";
import { conditionLines, thenStepWhen, type ConditionLines } from "../../../lib/match";
import { ArrowUpRight, ChevronLeft, ChevronRight, Filter, Plus, Radio, Radar, ShieldCheck, Workflow } from "lucide-react";
import type { SubscriptionRow, ThenStep } from "../../../api";
import { useFailingSubscriptions } from "../../../components/metrics/useFailingSubscriptions";
import { PanZoomCanvas } from "../../../components/ui/PanZoomCanvas";
import { CanvasZoom, COMPACT_BELOW } from "../../../components/ui/canvasZoom";
import { formatDateTime, hourAgo } from "../../../lib/dates";
import { Connector, StageNode, type StageFace } from "../../subscriptions/studio/StageRail";
import { faceOf, type AdapterCatalogs } from "../../subscriptions/studio/faces";
import {
  BUS_NODES,
  HEALTH_DOT,
  HEALTH_LABEL,
  HEALTH_TITLE,
  nodeDirty,
  routeHealth,
  type BusDestination,
  type BusListener,
  type BusNodeId,
  type PipelineNode,
  type RouteHealth,
  type SubscriptionDraft,
} from "./model";

/**
 * One subscription in the selected route's chain: the route's own, then each one its
 * response hands on to.
 */
export interface Hop {
  subscriptionId: number;
  name: string;
  /** Present once the subscription's detail has loaded. */
  draft: SubscriptionDraft | null;
  saved: SubscriptionDraft | null;
  row: SubscriptionRow | undefined;
  /** Set on the response message this hop publishes, if any. */
  destination: BusDestination | null;
}

/** A filter as a card shows it: the clauses, or what an empty filter or a fallback means. */
export interface WhenView extends ConditionLines {
  fallback: boolean;
  /** Said when there is no filter, e.g. "Every message". */
  every: string;
  /** Said for a fallback, e.g. "Otherwise". */
  otherwise: string;
}

const WHEN_LINES = 3;

/** The When block of a route or Then step card: each clause on its own line, so a filter is read without a click. */
function WhenBlock({ when, full }: { when: WhenView; full: string }) {
  const plain = when.fallback ? when.otherwise : when.lines.length === 0 ? when.every : null;
  const shown = when.lines.slice(0, WHEN_LINES);
  const more = when.lines.length - shown.length;
  return (
    <span className="mt-1.5 block rounded-md bg-ink-50 px-2 py-1 text-[12px] text-ink-600" title={when.fallback ? "Takes only what nothing else took." : `When ${full}`}>
      <span className="block text-[10px] font-semibold tracking-wide text-ink-400 uppercase">
        When{when.joiner && !plain ? ` ${when.joiner}` : ""}
      </span>
      {plain ? (
        <span className="block truncate text-ink-700">{plain}</span>
      ) : (
        <>
          {shown.map((line, i) => (
            <span key={i} className="block truncate text-ink-700">
              {line}
            </span>
          ))}
          {more > 0 && <span className="block text-ink-500">and {more} more</span>}
        </>
      )}
    </span>
  );
}

/** A route as the canvas draws it. The selected one also gets its `hops`. */
export interface RouteView {
  /** A saved route's id, or "new" for the one being added. */
  id: number | "new";
  /** Its name, or its subscription's name when it has none. */
  title: string;
  /** The whole filter in words, for search and hover. */
  condition: string;
  /** The filter as the card's When block draws it. */
  when: WhenView;
  partnerName: string | null;
  /** What its partner line says when it runs as no partner of its own. */
  noPartner: string;
  /** API gateway only: who it is for, in words. */
  callers?: string;
  /** Scheduled job only: the item names it takes, in words. */
  pattern?: string;
  /** API gateway only: its result answers a /sync call. */
  answers?: boolean;
  /** Kept, but runs nothing. */
  off?: boolean;
  /** Takes what no other route took. */
  fallback?: boolean;
  ownMapping: boolean;
  health: RouteHealth;
  dirty: boolean;
  /** False when the search or filters leave it out: drawn faded, still clickable. */
  matches: boolean;
  /** Its subscription's steps as saved, for a route that isn't selected. */
  steps:
    | (Pick<SubscriptionDraft, "mapperId" | "handlerId" | "then" | "responseMessageTypeName"> & {
        validatorId?: string | null;
        /** Where it delivers, as the server says it: its settings aren't loaded for every route. */
        deliveryTarget?: string | null;
      })
    | null;
  subscriptionName: string;
  /** Its subscription's last 7 days, when they can be read. */
  stats?: RouteStats | null;
}

/** How a route's subscription did over the last 7 days. */
export interface RouteStats {
  total: number;
  failed: number;
  badResponse: number;
  /** The hour of its latest exchange, ISO; null for none in the window. */
  lastExchangeHour: string | null;
}

/** "118 ok · 2 failed · 3h ago": the last 7 days in one line, the bad numbers in their colour. */
export function StatsLine({ stats, className = "" }: { stats: RouteStats; className?: string }) {
  const ok = stats.total - stats.failed - stats.badResponse;
  return (
    <span
      className={`flex flex-wrap items-center gap-x-1.5 text-[12px] tabular-nums ${className}`}
      title={`Last 7 days: ${stats.total} exchanges, ${stats.failed} failed, ${stats.badResponse} with a bad response${
        stats.lastExchangeHour ? `. Latest in the hour of ${formatDateTime(stats.lastExchangeHour)}` : ""
      }`}
    >
      {stats.total === 0 ? (
        <span className="text-ink-500">Nothing in 7 days</span>
      ) : (
        <>
          <span className="text-ok-700">{ok} ok</span>
          {stats.failed > 0 && <span className="text-danger-700">· {stats.failed} failed</span>}
          {stats.badResponse > 0 && <span className="text-warn-700">· {stats.badResponse} bad</span>}
        </>
      )}
      {/* Its latest can be older than the 7 days counted: an idle route still says when it last ran. */}
      {stats.lastExchangeHour && <span className="text-ink-500">· {hourAgo(stats.lastExchangeHour)}</span>}
    </span>
  );
}

/**
 * The gateway as one diagram: where its messages come from on the left, every route
 * branching off it, and each route's steps to the right.
 *
 * Every route at once, because they run side by side - one message is offered to all of them,
 * and a canvas that showed one route at a time never showed the fan-out the gateway exists
 * for. The selected route draws its live draft and can open its Then steps in place; the
 * others draw what is saved.
 *
 * Pan and zoom live in `PanZoomCanvas`, shared with the flow map - the two diagrams
 * have to behave identically to feel like one tool.
 */
export function Canvas({
  source,
  checks,
  routes,
  selectedRoute,
  hops,
  stages,
  path,
  onFollow,
  openDepth,
  onOpenDepth,
  activeHop,
  selectedNode,
  onSelect,
  onAddRoute,
  addRouteLabel = "Add route",
  addRouteHint = "Add a route: which messages it picks up, whose values it runs with, and what it runs.",
  catalogs,
  subscriptionNames,
  onOpenListener,
  overlay,
  resetKey,
  routeChosen,
  single = false,
}: {
  source: { title: string; detail: string; facts?: string[]; selected: boolean; onSelect: () => void };
  /** What everything arriving is checked against: drawn between where it comes from and the routes. */
  checks?: ChecksView;
  routes: RouteView[];
  selectedRoute: number | "new" | null;
  hops: Hop[];
  /** The steps of a route's subscription it draws. */
  stages: PipelineNode[];
  /** Which Then step each hop follows: the one drawn open as the next hop. */
  path: number[];
  /** Follows another Then step of hop `hop`, drawing its response subscription as the next hop. */
  onFollow: (hop: number, step: number) => void;
  /** How many Then steps of the selected route are open on the canvas. */
  openDepth: number;
  onOpenDepth: (depth: number) => void;
  activeHop: number;
  selectedNode: BusNodeId | null;
  /** A node of any route: selecting one on another route moves to that route. */
  onSelect: (route: number | "new", node: BusNodeId, hop: number) => void;
  onAddRoute?: () => void;
  /** The add card's words and tooltip, where they differ: a new entry point makes itself first. */
  addRouteLabel?: string;
  addRouteHint?: string;
  catalogs: AdapterCatalogs;
  subscriptionNames: { id: number; name: string }[];
  onOpenListener: (listener: BusListener) => void;
  overlay?: ReactNode;
  resetKey: string;
  /** False while a new route still has no subscription - there is no chain to draw yet. */
  routeChosen: boolean;
  /**
   * One pipeline, not routes: a response subscription or an aggregation. Its one route (the first)
   * has no card of its own - the pipeline follows where it comes from directly.
   */
  single?: boolean;
}) {
  const only = single ? routes[0] : undefined;
  return (
    <PanZoomCanvas
      resetKey={resetKey}
      fitLabel={single ? "Fit the pipeline" : "Fit every route"}
      contentClassName="min-h-full min-w-max"
      overlay={overlay}
    >
      <div className="flex items-center px-6 pt-4 pb-24">
        <SourceNode {...source} />
        {single ? null : <Connector />}
        {checks && (
          <>
            <ChecksNode {...checks} />
            <Connector />
          </>
        )}
        {only ? (
          <div className="flex items-center">
            <HopChain
              hops={hops}
              stages={stages}
              index={0}
              path={path}
              onFollow={onFollow}
              openDepth={openDepth}
              onOpenDepth={onOpenDepth}
              activeHop={activeHop}
              selectedNode={selectedNode}
              onSelect={(node, hop) => onSelect(only.id, node, hop)}
              catalogs={catalogs}
              subscriptionNames={subscriptionNames}
              onOpenListener={onOpenListener}
            />
          </div>
        ) : single ? null : (
        <div className="flex flex-col">
          {routes.map((r, i) => (
            <div
              key={r.id}
              id={`route-${r.id}`}
              className={`relative flex items-center py-2 transition-opacity ${r.matches ? "" : "opacity-35"}`}
            >
              <Branch first={i === 0} last={i === routes.length - 1 && !onAddRoute} />
              <RouteNode
                route={r}
                selected={selectedRoute === r.id && selectedNode === "route"}
                onSelect={() => onSelect(r.id, "route", 0)}
              />
              {selectedRoute === r.id ? (
                !routeChosen ? (
                  <>
                    <Connector />
                    <button
                      type="button"
                      onClick={() => {
                        onSelect(r.id, "route", 0);
                        requestAnimationFrame(() =>
                          document.querySelector<HTMLElement>('[aria-label="What it runs"]')?.scrollIntoView({ block: "nearest", behavior: "smooth" }),
                        );
                      }}
                      title="Open what this route runs, under the canvas: a new subscription, or one you have"
                      aria-label="Choose what it runs"
                      className="flex w-64 shrink-0 items-start gap-2.5 rounded-xl border border-dashed border-warn-400 bg-warn-50/60 px-4 py-3.5 text-left hover:border-warn-500 hover:bg-warn-50"
                    >
                      <Plus className="mt-0.5 size-4 shrink-0 text-warn-700" />
                      <span>
                        <span className="block text-[13px] font-medium text-ink-800">Choose what it runs</span>
                        <span className="block text-[12.5px] text-ink-500">A new subscription, or one you have. Its pipeline appears here.</span>
                      </span>
                    </button>
                  </>
                ) : (
                  <HopChain
                    hops={hops}
                    stages={stages}
                    index={0}
                    path={path}
                    onFollow={onFollow}
                    openDepth={openDepth}
                    onOpenDepth={onOpenDepth}
                    activeHop={activeHop}
                    selectedNode={selectedNode}
                    onSelect={(node, hop) => onSelect(r.id, node, hop)}
                    catalogs={catalogs}
                    subscriptionNames={subscriptionNames}
                    onOpenListener={onOpenListener}
                  />
                )
              ) : (
                <SavedSteps
                  route={r}
                  stages={stages}
                  catalogs={catalogs}
                  subscriptionNames={subscriptionNames}
                  onSelect={(node) => onSelect(r.id, node, 0)}
                />
              )}
            </div>
          ))}
          {onAddRoute && (
            <div className="relative flex items-center py-2">
              <Branch first={routes.length === 0} last />
              <button
                type="button"
                onClick={onAddRoute}
                title={addRouteHint}
                className="flex w-64 shrink-0 items-center justify-center gap-1.5 rounded-xl border border-dashed border-ink-300 bg-white/60 px-4 py-3 text-[13px] font-medium text-ink-600 hover:border-ink-400 hover:bg-white hover:text-ink-800"
              >
                <Plus className="size-4" /> {addRouteLabel}
              </button>
            </div>
          )}
          {routes.length === 0 && !onAddRoute && (
            <p className="py-2 pl-6 text-[13px] text-ink-500">No routes - every message reaching this gateway is ignored.</p>
          )}
        </div>
        )}
      </div>
    </PanZoomCanvas>
  );
}

/**
 * The fork: a line down the left of the routes column, with a stub into each row. Drawn per row,
 * so each half only exists where there is a row on that side of it. Reaches into the row's own
 * padding, or the line breaks between rows.
 */
function Branch({ first, last }: { first: boolean; last: boolean }) {
  return (
    <span className="relative -my-2 w-6 shrink-0 self-stretch" aria-hidden>
      {!first && <span className="absolute top-0 left-0 h-1/2 w-0.5 bg-ink-300" />}
      {!last && <span className="absolute bottom-0 left-0 h-1/2 w-0.5 bg-ink-300" />}
      <span className="absolute top-1/2 left-0 h-0.5 w-full -translate-y-1/2 bg-ink-300" />
    </span>
  );
}

/** One check on the Checks card, and where it comes from. */
export interface CheckLine {
  text: string;
  from: string;
  /** A check switched off, which lets in what it would refuse. */
  off?: boolean;
}

export interface ChecksView {
  lines: CheckLine[];
  /** The caller whose checks these are, when the partner filter picked one. */
  caller?: string;
  selected: boolean;
  dirty: boolean;
  onSelect: () => void;
}

const CHECK_LINES = 4;

/**
 * The checks everything arriving passes before any route runs, each with where it comes from: the
 * information type's schema, the entry point's rules, a caller's own. So nobody has to open three
 * pages to know what is checked.
 */
function ChecksNode({ lines, caller, selected, dirty, onSelect }: ChecksView) {
  const compact = useContext(CanvasZoom) < COMPACT_BELOW;
  const shown = compact ? [] : lines.slice(0, CHECK_LINES);
  const more = lines.length - shown.length;
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-current={selected ? "true" : undefined}
      aria-label={caller ? `Checks for ${caller}` : "Checks"}
      title={lines.length ? lines.map((l) => `${l.text} (${l.from})`).join("\n") : "Nothing is checked"}
      className={`w-60 shrink-0 cursor-pointer rounded-xl border bg-white px-4 py-3 text-left transition-shadow ${
        selected
          ? "border-crimson-400 shadow-md ring-2 ring-crimson-200"
          : "border-ink-200 shadow-sm hover:border-ink-300 hover:shadow-md"
      }`}
    >
      <div className="flex items-center gap-2">
        <span
          className={`grid size-7 shrink-0 place-items-center rounded-lg ${selected ? "bg-crimson-600 text-white" : "bg-ink-100 text-ink-500"}`}
        >
          <ShieldCheck className="size-4" aria-hidden />
        </span>
        <span className="min-w-0 flex-1 truncate text-[11px] font-semibold tracking-wide text-ink-500 uppercase">
          Checks{caller ? ` · ${caller}` : ""}
        </span>
        {dirty && <span className="size-2 shrink-0 rounded-full bg-warn-700" title="Unsaved changes" aria-label="Unsaved changes" />}
      </div>
      {lines.length === 0 ? (
        <p className="mt-2 text-[13px] text-ink-500">Nothing is checked</p>
      ) : compact ? (
        <p className="mt-2 text-[13px] text-ink-700">{lines.length === 1 ? "1 check" : `${lines.length} checks`}</p>
      ) : (
        <ul className="mt-2 space-y-1">
          {shown.map((l, i) => (
            <li key={i} className="flex items-center gap-1.5 text-[12px]">
              <span className={`min-w-0 flex-1 truncate ${l.off ? "text-warn-700" : "text-ink-700"}`}>{l.text}</span>
              <span className="max-w-[60%] shrink-0 truncate rounded bg-ink-100 px-1.5 py-0.5 text-[10px] text-ink-600">
                {l.from}
              </span>
            </li>
          ))}
          {more > 0 && <li className="text-[12px] text-ink-500">and {more} more</li>}
        </ul>
      )}
    </button>
  );
}

/** Where the gateway's messages come from. Selecting it shows the gateway's own panels. */
function SourceNode({
  title,
  detail,
  facts,
  selected,
  onSelect,
}: {
  title: string;
  detail: string;
  /** What someone looking at it wants without opening it: how partners sign in, when it next runs. */
  facts?: string[];
  selected: boolean;
  onSelect: () => void;
}) {
  const compact = useContext(CanvasZoom) < COMPACT_BELOW;
  return (
    <div className="flex w-60 shrink-0 flex-col">
      <StageNode
        face={{ title, detail: compact ? undefined : detail, state: "set", dirty: false }}
        label="Source"
        icon={Radar}
        selected={selected}
        onSelect={onSelect}
        className="w-60"
      />
      {!compact && facts && facts.length > 0 && (
        <ul className="mt-1.5 space-y-0.5 px-1 text-[12px] text-ink-600" aria-label="About the source">
          {facts.map((f) => (
            <li key={f} className="truncate" title={f}>
              {f}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * A route: its name (or filter), whose values it runs with, and its health.
 *
 * Its own card rather than a `StageNode`: a node has one detail line, and a route has two facts
 * under its title. The partner line has no tooltip of its own - it used to repeat "no partner"
 * in a tooltip that sat over the text it repeated.
 */
function RouteNode({ route, selected, onSelect }: { route: RouteView; selected: boolean; onSelect: () => void }) {
  // Zoomed out, the details can't be read: the name and health dot only, so many routes stay legible.
  const compact = useContext(CanvasZoom) < COMPACT_BELOW;
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-current={selected ? "true" : undefined}
      aria-label={`Route: ${route.title}`}
      className={`w-64 shrink-0 cursor-pointer rounded-xl border bg-white px-4 py-3 text-left transition-shadow ${
        selected
          ? "border-crimson-400 shadow-md ring-2 ring-crimson-200"
          : "border-ink-200 shadow-sm hover:border-ink-300 hover:shadow-md"
      }`}
    >
      <div className="flex items-center gap-2">
        <span
          className={`grid size-7 shrink-0 place-items-center rounded-lg ${
            selected ? "bg-crimson-600 text-white" : "bg-ink-100 text-ink-500"
          }`}
        >
          <Filter className="size-4" aria-hidden />
        </span>
        <span className="min-w-0 flex-1 truncate text-[11px] font-semibold tracking-wide text-ink-500 uppercase">
          {route.id === "new" ? "New route" : "Route"}
        </span>
        {route.dirty && (
          <span className="size-2 shrink-0 rounded-full bg-warn-700" title="Unsaved changes" aria-label="Unsaved changes" />
        )}
        {/* Zoomed out the badges below are hidden; an off route still says so, whatever its health. */}
        {compact && route.off && (
          <span className="shrink-0 rounded bg-ink-100 px-1 text-[11px] font-medium text-ink-700" title="Kept, but runs nothing.">
            Off
          </span>
        )}
        {route.id !== "new" && (
          <span
            className={`size-2 shrink-0 rounded-full ${HEALTH_DOT[route.health]}`}
            title={HEALTH_TITLE[route.health]}
            aria-label={HEALTH_LABEL[route.health]}
          />
        )}
      </div>
      <p className="mt-2 truncate text-[14px] font-semibold text-ink-800" title={route.title}>
        {route.title}
      </p>
      {!compact && <WhenBlock when={route.when} full={route.condition} />}
      {!compact && route.stats && <StatsLine stats={route.stats} className="mt-1.5" />}
      {!compact && route.pattern && (
        <p className="mt-1 truncate font-mono text-[12px] text-ink-600" title={`Takes only items named ${route.pattern}`}>
          {route.pattern}
        </p>
      )}
      {!compact && route.callers && (
        <p className="mt-1 truncate text-[12px] text-ink-500" title={`For ${route.callers}`}>
          For <span className="text-ink-700">{route.callers}</span>
        </p>
      )}
      <p className={`mt-1 flex items-center gap-1.5 text-[12px] text-ink-500 ${compact ? "hidden" : ""}`}>
        <span className="min-w-0 truncate">
          {route.partnerName ? <>Runs as <span className="text-ink-700">{route.partnerName}</span></> : route.noPartner}
        </span>
        {route.answers && (
          <span
            className="shrink-0 rounded bg-crimson-50 px-1 text-[11px] font-medium text-crimson-700"
            title="Its result is what a /sync call from its callers gets back."
          >
            Answers
          </span>
        )}
        {route.fallback && (
          <span
            className="shrink-0 rounded bg-ink-100 px-1 text-[11px] font-medium text-ink-700"
            title="Fallback: runs only when no other route's filter matched, so nothing goes unhandled."
          >
            Fallback
          </span>
        )}
        {route.off && (
          <span className="shrink-0 rounded bg-ink-100 px-1 text-[11px] font-medium text-ink-700" title="Kept, but runs nothing.">
            Off
          </span>
        )}
        {route.ownMapping && (
          <span
            className="shrink-0 rounded bg-ink-100 px-1 text-[11px] font-medium text-ink-700"
            title="They map this subscription their own way, made in the partner portal. The subscription's Transformation panel has their rules and history."
          >
            Own mapping
          </span>
        )}
      </p>
    </button>
  );
}

/** A route that isn't selected: its steps as saved, each opening that route on that step. */
function SavedSteps({
  route,
  stages,
  catalogs,
  subscriptionNames,
  onSelect,
}: {
  route: RouteView;
  stages: PipelineNode[];
  catalogs: AdapterCatalogs;
  subscriptionNames: { id: number; name: string }[];
  onSelect: (node: BusNodeId) => void;
}) {
  if (!route.steps) return null;
  const draft = { ...EMPTY_STEPS, ...route.steps } as SubscriptionDraft;
  return (
    <>
      <Connector />
      <div className="flex shrink-0 items-stretch rounded-2xl border border-ink-200 bg-white/50 p-2">
        <button
          type="button"
          onClick={() => onSelect("subscription")}
          title={`${route.subscriptionName} - open its panels`}
          className="mr-2 flex w-8 shrink-0 items-center justify-center rounded-lg text-ink-500 hover:bg-ink-100 hover:text-ink-700"
          aria-label={`Subscription ${route.subscriptionName}`}
        >
          <Workflow className="size-4" aria-hidden />
        </button>
        {stages.map((node, i) => (
          <Fragment key={node}>
            {i > 0 && <Connector />}
            <StageNode
              face={withTarget(node, faceOf(node, { type: "BusGateway", draft, catalogs, subscriptionNames }), route.steps?.deliveryTarget)}
              label={BUS_NODES[node].label}
              icon={BUS_NODES[node].icon}
              selected={false}
              onSelect={() => onSelect(node)}
              // Room for its longest label, TRANSFORMATION, in full.
              className="w-52"
            />
          </Fragment>
        ))}
      </div>
    </>
  );
}

/** A saved route's Delivery card says where, as the selected route's does: the address the server gave. */
const withTarget = (node: PipelineNode, face: StageFace, target: string | null | undefined): StageFace =>
  node === "delivery" && target && !face.detail ? { ...face, detail: target } : face;

/** What `faceOf` needs beyond the four saved steps a route carries. Empty, so nothing reads as set. */
const EMPTY_STEPS: Partial<SubscriptionDraft> = {
  mapperProperties: {},
  handlerProperties: {},
  receiverProperties: {},
  validatorProperties: {},
};

/**
 * One hop and everything downstream of it that is open.
 *
 * Forked rather than flattened into a single row: a Response can both chain into another
 * subscription *and* publish on the bus, and those two are siblings. Drawn one after the
 * other, the bus card read as if it fed the chained subscription.
 */
function HopChain({
  hops,
  stages,
  index,
  path,
  onFollow,
  openDepth,
  onOpenDepth,
  activeHop,
  selectedNode,
  onSelect,
  catalogs,
  subscriptionNames,
  onOpenListener,
}: {
  hops: Hop[];
  stages: PipelineNode[];
  index: number;
  path: number[];
  onFollow: (hop: number, step: number) => void;
  openDepth: number;
  onOpenDepth: (depth: number) => void;
  activeHop: number;
  selectedNode: BusNodeId | null;
  onSelect: (node: BusNodeId, hop: number) => void;
  catalogs: AdapterCatalogs;
  subscriptionNames: { id: number; name: string }[];
  onOpenListener: (listener: BusListener) => void;
}) {
  const hop = hops[index];
  if (!hop) return null;
  const hasNext = index + 1 < hops.length;
  const steps = hop.draft?.then ?? [];
  const followedStep = path[index] ?? 0;
  const canOpen = steps.length > 0 || !!hop.destination;
  const open = canOpen && openDepth > index;

  return (
    <>
      <Connector />
      <ExpandedHop
        hop={hop}
        stages={index === 0 ? stages : stages.filter((n) => n !== "validation")}
        label={index === 0 ? BUS_NODES.subscription.label : "Then"}
        selectedNode={activeHop === index ? selectedNode : null}
        onSelect={(node) => onSelect(node, index)}
        catalogs={catalogs}
        subscriptionNames={subscriptionNames}
      />
      {canOpen && (
        <button
          type="button"
          onClick={() => onOpenDepth(open ? index : index + 1)}
          aria-expanded={open}
          title={open ? "Close what happens after this delivery" : "Open what happens after this delivery, here on the canvas"}
          className="ml-2 flex shrink-0 items-center gap-0.5 self-center rounded-full border border-ink-200 bg-white px-2 py-1 text-[12px] font-medium text-ink-600 shadow-sm hover:border-ink-300 hover:text-ink-800"
        >
          {open ? (
            <>
              <ChevronLeft className="size-3.5" /> Close
            </>
          ) : (
            <>
              Open <ChevronRight className="size-3.5" />
            </>
          )}
        </button>
      )}

      {open && (
        <div className="flex shrink-0 flex-col justify-center gap-3 self-center">
          {steps.map((step, i) =>
            i === followedStep && hasNext ? (
              <div key={i} className="flex items-center" id={`hop-${index + 1}`}>
                <Connector />
                <ThenStepNode
                  index={i}
                  step={step}
                  name={step.name || subscriptionNames.find((x) => x.id === step.subscriptionId)?.name || null}
                  openHere
                  onEdit={() => onSelect("response", index)}
                />
                <HopChain
                  hops={hops}
                  stages={stages}
                  index={index + 1}
                  path={path}
                  onFollow={onFollow}
                  openDepth={openDepth}
                  onOpenDepth={onOpenDepth}
                  activeHop={activeHop}
                  selectedNode={selectedNode}
                  onSelect={onSelect}
                  catalogs={catalogs}
                  subscriptionNames={subscriptionNames}
                  onOpenListener={onOpenListener}
                />
              </div>
            ) : (
              <div key={i} className="flex items-center">
                <Connector />
                <ThenStepNode
                  index={i}
                  step={step}
                  name={step.name || subscriptionNames.find((x) => x.id === step.subscriptionId)?.name || null}
                  // The canvas draws three hops; a fourth would push the route itself off the screen.
                  onFollow={index < 2 ? () => onFollow(index, i) : undefined}
                />
              </div>
            ),
          )}
          {hop.destination && (
            <div className="flex items-center">
              <Connector />
              <BusDestinationCard
                messageTypeName={hop.draft?.responseMessageTypeName ?? ""}
                destination={hop.destination}
                onOpenListener={onOpenListener}
              />
            </div>
          )}
        </div>
      )}
    </>
  );
}

/**
 * A Then step not open as the next hop: what it runs, what it hands on, and when. Clicking it
 * follows it - its response subscription opens as the next hop in place of the one open now. Past
 * the last hop the canvas draws, it links to that subscription's own page instead.
 */
function ThenStepNode({
  index,
  step,
  name,
  onFollow,
  openHere,
  onEdit,
}: {
  index: number;
  step: ThenStep;
  name: string | null;
  onFollow?: () => void;
  /** It is the step open as the next hop: drawn marked, in front of its subscription. */
  openHere?: boolean;
  /** For the open step: shows its settings, in the Then panel of the subscription it follows. */
  onEdit?: () => void;
}) {
  const partners = useQuery({ queryKey: keys.partners.list, queryFn: () => api.listPartners(), enabled: step.partnerId != null });
  const what = step.passOn === "Original" ? "The original file" : "The reply";
  const when = thenStepWhen(step);
  const runsAs = step.partnerId == null ? null : (partners.data?.find((p) => p.id === step.partnerId)?.name ?? "another partner");
  const body = (
    <>
      <span className="flex items-center gap-2">
        <span className="grid size-6 shrink-0 place-items-center rounded-lg bg-ink-100 text-[11px] font-semibold text-ink-600">
          {index + 1}
        </span>
        <span className="min-w-0 flex-1 truncate text-[11px] font-semibold tracking-wide text-ink-500 uppercase">
          Then step
        </span>
        {step.fallback && (
          <span className="rounded bg-ink-100 px-1.5 py-0.5 text-[10px] font-semibold text-ink-600" title="Runs only when none of the other steps ran.">
            Fallback
          </span>
        )}
        {openHere ? (
          <span className="rounded bg-crimson-50 px-1.5 py-0.5 text-[10px] font-semibold text-crimson-700" title="Its subscription is open to the right.">
            Open
          </span>
        ) : onFollow ? (
          <ChevronRight className="size-3.5 text-ink-400" aria-hidden />
        ) : (
          <ArrowUpRight className="size-3.5 text-ink-400" aria-hidden />
        )}
      </span>
      <span className="mt-2 block truncate text-[13px] font-semibold text-ink-800">
        {step.subscriptionId === 0 ? "Not picked yet" : (name ?? `Subscription ${step.subscriptionId}`)}
      </span>
      <span className="mt-0.5 block truncate text-[12px] text-ink-600" title={`${what}, ${when}`}>
        Hands on {what.charAt(0).toLowerCase() + what.slice(1)}
      </span>
      <WhenBlock
        when={{ ...conditionLines(step.matchExpression), fallback: !!step.fallback, every: "Every time", otherwise: "When no other step ran" }}
        full={when}
      />
      <span className="mt-0.5 block truncate text-[12px] text-ink-500" title="Whose {{partner.…}} values it runs with.">
        {runsAs ? `Runs as ${runsAs}` : "Runs as the partner that fed it"}
      </span>
    </>
  );
  const className = `block w-64 shrink-0 rounded-xl border bg-white px-3.5 py-3 text-left shadow-sm hover:shadow-md ${
    openHere ? "border-crimson-300 ring-2 ring-crimson-100" : "border-ink-200 hover:border-ink-300"
  }`;
  if (openHere)
    return (
      <button
        type="button"
        onClick={onEdit}
        title="Its condition, what it hands on and who it runs as"
        aria-label={`Then step ${index + 1}, open: ${name ?? "not picked yet"}`}
        className={className}
      >
        {body}
      </button>
    );
  if (onFollow || step.subscriptionId <= 0)
    return (
      <button
        type="button"
        onClick={onFollow}
        disabled={!onFollow}
        title="Open it here, in place of the step open now"
        aria-label={`Then step ${index + 1}: ${name ?? "not picked yet"}`}
        className={className}
      >
        {body}
      </button>
    );
  return (
    <Link
      to={`/subscriptions/${step.subscriptionId}`}
      title="The canvas draws three subscriptions deep - open this one on its own page"
      className={className}
    >
      {body}
    </Link>
  );
}

/** A subscription of the selected route: its own pipeline, editable, inside one labelled frame. */
function ExpandedHop({
  hop,
  stages,
  label,
  selectedNode,
  onSelect,
  catalogs,
  subscriptionNames,
}: {
  hop: Hop;
  stages: PipelineNode[];
  label: string;
  selectedNode: BusNodeId | null;
  onSelect: (node: BusNodeId) => void;
  catalogs: AdapterCatalogs;
  subscriptionNames: { id: number; name: string }[];
}) {
  const health = routeHealth(hop.row, useFailingSubscriptions().has(hop.subscriptionId));
  // The route's own new subscription, or a new response subscription further down.
  const isNew = hop.subscriptionId < 0;
  const headerDirty = hop.draft && hop.saved ? nodeDirty("subscription", hop.draft, hop.saved) : false;

  if (!hop.draft)
    return (
      <div className="flex w-72 shrink-0 items-center rounded-2xl border border-ink-200 bg-white/60 px-4 py-3.5">
        <p className="text-[13px] text-ink-500">Loading {hop.name}…</p>
      </div>
    );

  const disabled = hop.row ? !hop.row.enabled : false;

  return (
    <div className="shrink-0 rounded-2xl border-2 border-ink-200 bg-white/70 p-3">
      <button
        type="button"
        onClick={() => onSelect("subscription")}
        aria-current={selectedNode === "subscription" ? "true" : undefined}
        title="Its name, running state, health, versions, history and notifications"
        className={`mb-3 flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left ${
          selectedNode === "subscription" ? "bg-crimson-50 ring-2 ring-crimson-200" : "hover:bg-ink-50"
        }`}
      >
        <Workflow className="size-4 shrink-0 text-ink-500" aria-hidden />
        <span className="shrink-0 text-[11px] font-semibold tracking-wide text-ink-500 uppercase">{label}</span>
        <span className="min-w-0 flex-1 truncate text-[14px] font-semibold text-ink-900" title={hop.name}>
          {hop.draft.name.trim() || hop.name}
        </span>
        {headerDirty && <span className="size-2 shrink-0 rounded-full bg-warn-700" title="Unsaved changes" />}
        {disabled && (
          <span className="shrink-0 rounded-md bg-ink-100 px-1.5 py-0.5 text-[11px] font-medium text-ink-700">Off</span>
        )}
        {hop.row?.paused && hop.row.enabled && (
          <span className="shrink-0 rounded-md bg-warn-100 px-1.5 py-0.5 text-[11px] font-medium text-warn-700">Paused</span>
        )}
        {/* Nothing has run yet, so there is no health to report. */}
        {!isNew && (
          <span
            className={`size-1.5 shrink-0 rounded-full ${HEALTH_DOT[health]}`}
            title={HEALTH_TITLE[health]}
            aria-label={HEALTH_LABEL[health]}
          />
        )}
      </button>

      <div className="flex items-stretch">
        {stages.map((node, i) => (
          <Fragment key={node}>
            {i > 0 && <Connector />}
            <StageNode
              face={faceOf(node, {
                type: "BusGateway",
                draft: hop.draft!,
                saved: hop.saved ?? undefined,
                catalogs,
                subscriptionNames,
                unsaved: isNew,
              })}
              label={BUS_NODES[node].label}
              icon={BUS_NODES[node].icon}
              selected={selectedNode === node}
              onSelect={() => onSelect(node)}
              className="w-56"
            />
          </Fragment>
        ))}
      </div>
    </div>
  );
}

/**
 * What a published response reaches. Its own card because it is a fan-out, not a
 * step: one message can wake every route bound to that information type, across
 * gateways.
 */
function BusDestinationCard({
  messageTypeName,
  destination,
  onOpenListener,
}: {
  messageTypeName: string;
  destination: BusDestination;
  onOpenListener: (listener: BusListener) => void;
}) {
  const { informationType, listeners } = destination;

  return (
    <div className="flex w-72 shrink-0 flex-col rounded-xl border border-ink-200 bg-white px-4 py-3.5 shadow-sm">
      <div className="flex items-center gap-2">
        <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-ink-100 text-ink-500">
          <Radio className="size-4" aria-hidden />
        </span>
        <span className="min-w-0 flex-1 truncate text-[11px] font-semibold tracking-wide text-ink-500 uppercase">
          On the bus
        </span>
      </div>
      <p className="mt-2.5 truncate font-mono text-[13px] font-semibold text-ink-800" title={messageTypeName}>
        {messageTypeName}
      </p>

      {!informationType ? (
        <p className="mt-2 text-[12px] text-warn-700">
          No information type carries this message name, so nothing is listening for it yet.
        </p>
      ) : listeners.length === 0 ? (
        <p className="mt-2 text-[12px] text-ink-500">
          Carried by {informationType.code ?? informationType.name}. No route picks it up yet.
        </p>
      ) : (
        <>
          <p className="mt-2 text-[12px] text-ink-500">
            Picked up by {listeners.length} route{listeners.length === 1 ? "" : "s"} on{" "}
            {informationType.code ?? informationType.name}:
          </p>
          <ul className="mt-1.5 max-h-40 space-y-1 overflow-y-auto">
            {listeners.map((l) => (
              <li key={`${l.gatewayId}-${l.routeId}`}>
                <button
                  type="button"
                  onClick={() => onOpenListener(l)}
                  className="block w-full rounded-lg px-2 py-1 text-left hover:bg-ink-50"
                >
                  <span className="block truncate text-[12px] font-medium text-ink-800">{l.subscriptionName}</span>
                  <span className="block truncate text-[11px] text-ink-500" title={l.condition}>
                    {l.gatewayName} · {l.condition}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
