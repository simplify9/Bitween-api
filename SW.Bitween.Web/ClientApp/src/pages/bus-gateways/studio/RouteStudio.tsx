import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { hashKey, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Radar, Trash2 } from "lucide-react";
import { api, type EntryChecks, type InlineSubscriptionDraft, type MatchGroup, type SubscriptionDetail } from "../../../api";
import { useSessionCan } from "../../../auth/useSessionCan";
import { Badge, Button, EmptyState, FormError, LoadError, LoadingBlock } from "../../../components/ui/basics";
import { isNotFound } from "../../../components/ui/isNotFound";
import { ConfirmDialog } from "../../../components/ui/overlays";
import { DeleteDialog, counted } from "../../../components/ui/DeleteDialog";
import { MoreActionsMenu, RunStateControl } from "../../../components/layout/HeaderActions";
import { dialogsOpen } from "../../../components/ui/dialogStack";
import { EditableTitle } from "../../../components/ui/Panel";
import { useAdapterCatalog } from "../../../components/config/adapterCatalog";
import { useSubscriptionRowsById, useSubscriptionsCache } from "../../../components/config/lookups";
import { useSourceDocument } from "../../../components/config/sourceValues";
import {
  EMPTY_SUBSCRIPTION,
  NEW_SUBSCRIPTION_ID,
  draftOf,
  entryPointsOf,
  feedersOf,
  isNewResponseSubscriptionId,
  newResponseSubscriptionId,
  newThenStep,
} from "../../subscriptions/studio/model";
import { adapterIncomplete } from "../../subscriptions/studio/faces";
import { Canvas, type Hop, type RouteView, type WhenView } from "./Canvas";
import { CanvasFilters } from "./CanvasFilters";
import { RouteTable } from "./RouteTable";
import { RecentExchanges } from "./RecentExchanges";
import { ChecksPanel } from "./ChecksPanel";
import { effectiveCheckLines, rulesMissing, type ChecksType } from "./checks";
import {
  DeliveryBody,
  Panels,
  ResponseBody,
  RouteBody,
  RouteHistory,
  SubscriptionBody,
  SubscriptionPanels,
  TransformationBody,
  ValidationBody,
} from "./Inspector";
import { PartnerDialog } from "../../../components/config/PartnerDialog";
import { RouteCards } from "./RouteCards";
import { useTooNarrowForEditor } from "../../../lib/useMediaQuery";
import { BackLink } from "../../../components/ui/BackLink";
import { keys } from "../../../api/queryKeys";
import { useLeaveGuard } from "../../../lib/useLeaveGuard";
import { returnPath, safeReturn } from "../../../lib/detour";
import { SubscriptionRunState } from "../../subscriptions/studio/SubscriptionRunState";
import type { StudioGateway, StudioKind } from "./kind";
import {
  BUS_NODES,
  NEW_ROUTE,
  OWNER,
  busDestination,
  conditionText,
  partnerMatchText,
  conditionLinesOf,
  nodeDirty,
  routeDirty,
  routeDraftOf,
  routeHealth,
  routeTitle,
  otherFallback,
  OTHERWISE,
  NO_FILTERS,
  type RouteFilters,
  type BusNodeId,
  type SubscriptionDraft,
  type RouteDraft,
} from "./model";
import { usePageTitle } from "../../../lib/pageTitle";

/** Which route is open: a saved one's id, the one being added, or none. */
type Selection = number | "new" | null;

/** A subscription's fields a one-pipeline kind edits on its first card, as the save bar names them. */
const SOURCE_FIELDS: [keyof SubscriptionDraft, string][] = [
  ["schedules", "schedule"],
  ["aggregationTarget", "what it collects"],
];

/** Which record is being edited, with the snapshot the save bar compares against. */
interface RouteEdit {
  routeId: number | "new";
  draft: RouteDraft;
  /** null while the route is being added - nothing to compare to yet. */
  saved: RouteDraft | null;
}
interface SubscriptionEdit {
  subscriptionId: number;
  draft: SubscriptionDraft;
  saved: SubscriptionDraft;
  /**
   * A response subscription being defined here only: the information type of the responses it
   * runs on. Not in the draft because nothing else asks - every other hop's is fixed.
   */
  informationTypeId?: number | null;
}

/**
 * A gateway, as a workspace rather than a table of routes. What differs between kinds of gateway -
 * where they load from, how their routes save, their own toolbar and panels - comes from `kind`.
 *
 * A route is three answers - what it matches, whose values it runs with, and what
 * it runs - and the thing an operator actually needs to see is the fourth: what
 * happens after that. The table could show the first three and nothing else, so
 * every question past "which subscription" meant leaving the page. Here the whole
 * path is one diagram and every part of it is editable in place: the route, the
 * subscription behind it, its delivery, its response, and whoever picks that
 * response up.
 *
 * Keyed by id. Opening another gateway from here - a listener card on the canvas - keeps
 * the same route mounted, and without a key the page you left stayed in its state: its
 * name in the title, read back as an unsaved rename, which Save wrote onto the new gateway.
 */
export function RouteStudio<G extends StudioGateway, S = undefined>({
  kind,
  isNew = false,
}: {
  kind: StudioKind<G, S>;
  /** A one-pipeline kind being made: nothing exists until Create. */
  isNew?: boolean;
}) {
  const { id = "" } = useParams();
  return <Studio key={isNew ? "new" : id} kind={kind} isNew={isNew && !!kind.single} />;
}

function Studio<G extends StudioGateway, S>({ kind, isNew }: { kind: StudioKind<G, S>; isNew: boolean }) {
  const { id = "" } = useParams();
  const gatewayId = isNew ? 0 : Number(id);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const PANEL_HEIGHT_KEY = `${kind.storagePrefix}-panel-height`;
  const PANELS_HIDDEN_KEY = `${kind.storagePrefix}-panels-hidden`;
  const canEdit = useSessionCan(isNew && kind.single ? kind.single.createPermission : kind.permissions.edit);
  const canDelete = useSessionCan(kind.permissions.delete);
  const canEditSubscription = useSessionCan("subscriptions.edit");
  // A route's latest exchanges, in its panel, only for people who may see exchanges.
  const canSeeExchanges = useSessionCan("exchanges.view");
  const narrow = useTooNarrowForEditor();
  const [params, setParams] = useSearchParams();

  const gateway = useQuery({
    queryKey: kind.keys.detail(gatewayId),
    queryFn: () => kind.load(gatewayId),
    retry: false,
    // A new one has nothing to load: it is the kind's blank until Create.
    enabled: !isNew,
  });
  usePageTitle(isNew ? `New ${kind.noun}` : gateway.data?.name);
  // One list serves three needs: the gateway's own promoted properties, its bus
  // message name, and resolving which type carries a published response.
  const informationTypes = useQuery({
    queryKey: keys.informationTypes.list,
    queryFn: () => api.listInformationTypes(),
  });
  // Every gateway, because a response on the bus wakes routes on all of them.
  const allGateways = useQuery({ queryKey: keys.busGateways.list, queryFn: () => api.listBusGateways() });
  const partners = useQuery({ queryKey: keys.partners.list, queryFn: () => api.listPartners() });
  const rowsById = useSubscriptionRowsById();
  // Each route's last 7 days, on its card. Optional: without the right to see monitoring, cards go without.
  const health = useQuery({
    queryKey: keys.metrics.subscriptions(7),
    queryFn: () => api.getSubscriptionHealth(7),
    retry: false,
    staleTime: 5 * 60_000,
  });
  const statsBySubscription = new Map((health.data?.subscriptions ?? []).map((s) => [s.subscriptionId, s]));
  const allSubscriptions = useSubscriptionsCache();
  const catalogs = {
    receivers: useAdapterCatalog("receiver"),
    validators: useAdapterCatalog("validator"),
    mappers: useAdapterCatalog("mapper"),
    handlers: useAdapterCatalog("handler"),
  };

  const [name, setName] = useState<string | null>(null);
  /** The kind's own settings of the gateway, as edited; null until it has loaded, or for a kind with none. */
  const [settings, setSettings] = useState<S | null>(null);
  /**
   * The entry point's checks as edited, saved from the one save bar; null while untouched, so an
   * untouched page always shows - and never writes back - what the server has now.
   */
  const [checks, setChecks] = useState<EntryChecks | null>(null);
  const [routeEdit, setRouteEdit] = useState<RouteEdit | null>(null);
  /**
   * One per hop that has been opened, by subscription id. Kept per hop rather than for the open
   * one alone, so defining a response subscription - which changes the hop before it too - and
   * moving between the two loses neither.
   */
  const [edits, setEdits] = useState<Record<number, SubscriptionEdit>>({});
  const [panelHeight, setPanelHeight] = useState(() => Number(localStorage.getItem(PANEL_HEIGHT_KEY)) || 380);
  const [panelsHidden, setPanelsHidden] = useState(() => localStorage.getItem(PANELS_HIDDEN_KEY) === "1");
  const hidePanels = (hidden: boolean) => {
    localStorage.setItem(PANELS_HIDDEN_KEY, hidden ? "1" : "0");
    setPanelsHidden(hidden);
  };
  const [filters, setFilters] = useState<RouteFilters>(NO_FILTERS);
  /** undefined = closed, null = creating, number = editing that partner's values. */
  const [partnerDialog, setPartnerDialog] = useState<number | null | undefined>(undefined);
  const [removingRoute, setRemovingRoute] = useState<number | null>(null);
  const [deletingGateway, setDeletingGateway] = useState(false);
  const [confirmingActive, setConfirmingActive] = useState(false);
  /** A move the user asked for that would drop unsaved edits. */
  const [guarded, setGuarded] = useState<null | { what: string; go: () => void }>(null);

  // Once: a new one is the kind's blank, as the address it was opened with presets it.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const blank = useMemo(() => (isNew ? kind.single?.blank(params) : undefined), []);
  // A one-pipeline kind's one route is always the one open: it has no route list to pick from.
  const onlyRoute = kind.single ? ((isNew ? blank : gateway.data)?.routes[0]?.id ?? null) : undefined;
  const selection: Selection =
    onlyRoute !== undefined
      ? onlyRoute
      : params.get("route") === "new"
        ? "new"
        : params.get("route")
          ? Number(params.get("route"))
          : null;
  const nodeParam = params.get("node");
  const node = nodeParam && nodeParam in BUS_NODES ? (nodeParam as BusNodeId) : null;
  const activeHop = Math.min(2, Math.max(0, Number(params.get("hop") ?? 0)));
  // How many Then steps are open on the canvas. At least as deep as the hop being edited, so a
  // node is never selected out of sight.
  // Up to 3: the third hop (index 2) opens onto what follows it - its bus destination, or a
  // link to the next subscription - which the canvas draws but doesn't load.
  const openDepth = Math.max(activeHop, Math.min(3, Math.max(0, Number(params.get("then") ?? 0))));
  // Which Then step each hop follows on the canvas, e.g. "0.2": the first step of the route's own
  // subscription, then the third of that one's. A hop with several steps draws them all; only the
  // followed one opens into the next hop.
  const path = (params.get("path") ?? "").split(".").map((x) => (/^\d+$/.test(x) ? Number(x) : 0));
  const stepAt = (hop: number) => path[hop] ?? 0;
  /** The path with hop `hop` following step `step`, and nothing past it. */
  const pathWith = (hop: number, step: number) => {
    const next = Array.from({ length: hop + 1 }, (_, i) => (i === hop ? step : stepAt(i)));
    return next.every((x) => x === 0) ? null : next.join(".");
  };
  /** The response subscription a hop's followed step runs; null for none, or one not picked yet. */
  const followed = (d: SubscriptionDraft | null, hop: number) => d?.then[stepAt(hop)]?.subscriptionId || null;

  // Stable, so an effect can call it without running on every render.
  const setQuery = useCallback(
    (patch: Record<string, string | null>) =>
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          for (const [k, v] of Object.entries(patch)) {
            if (v === null) next.delete(k);
            else next.set(k, v);
          }
          return next;
        },
        { replace: true },
      ),
    [setParams],
  );

  // --- drafts ---

  const g: G | undefined = isNew ? blank : gateway.data;

  // When a restore committed, until the page has loaded what it put back. The drafts stay empty till
  // then, so a reload that fails can't leave them on what was there before, where a save would undo it.
  const [restoredAt, setRestoredAt] = useState<number | null>(null);
  useEffect(() => {
    if (restoredAt !== null && gateway.isSuccess && gateway.dataUpdatedAt >= restoredAt) setRestoredAt(null);
  }, [restoredAt, gateway.isSuccess, gateway.dataUpdatedAt]);
  const seed = restoredAt === null ? g : undefined;

  // A link to one route - from Exchanges, a shared address - opens with that route in view, wherever
  // the canvas has it. Once, on load: after that the canvas is the user's to move.
  const shownOnLoad = useRef(false);
  useEffect(() => {
    if (shownOnLoad.current || !g) return;
    shownOnLoad.current = true;
    if (typeof selection !== "number") return;
    requestAnimationFrame(() =>
      document.getElementById(`route-${selection}`)?.scrollIntoView({ block: "nearest", inline: "nearest" }),
    );
  }, [g, selection]);

  useEffect(() => {
    if (seed && name === null) setName(seed.name);
  }, [seed, name]);
  useEffect(() => {
    if (seed && kind.settings && settings === null) setSettings(kind.settings.of(seed));
  }, [seed, kind.settings, settings]);

  useEffect(() => {
    if (selection === null) {
      if (routeEdit) setRouteEdit(null);
      return;
    }
    if (routeEdit?.routeId === selection) return;
    if (selection === "new") {
      setRouteEdit({ routeId: "new", draft: structuredClone(NEW_ROUTE), saved: null });
      return;
    }
    const found = g?.routes.find((r) => r.id === selection);
    if (found) setRouteEdit({ routeId: selection, draft: routeDraftOf(found), saved: routeDraftOf(found) });
  }, [selection, g, routeEdit]);

  // A route that's gone - taken with the last caller it named, say - takes its draft with it, so the
  // next save doesn't send a route there's no longer any of. The subscriptions' edits stay.
  useEffect(() => {
    if (!g || typeof routeEdit?.routeId !== "number") return;
    const routeId = routeEdit.routeId;
    if (g.routes.some((r) => r.id === routeId)) return;
    setRouteEdit(null);
    setQuery({ route: null, node: null, hop: null, then: null });
  }, [g, routeEdit, setQuery]);

  // --- the response chain, up to three hops ---

  const id0 = routeEdit?.draft.subscriptionId ?? null;
  const q0 = useQuery({
    queryKey: keys.subscriptions.detail(id0),
    queryFn: () => api.getSubscription(id0!),
    // A subscription being defined here has no server side to fetch yet.
    enabled: id0 !== null && id0 > 0,
  });
  const d0 = useHopDraft(edits, id0, q0.data);
  const id1 = followed(d0, 0);
  const q1 = useQuery({
    queryKey: keys.subscriptions.detail(id1),
    queryFn: () => api.getSubscription(id1!),
    enabled: id1 !== null && id1 > 0,
  });
  const d1 = useHopDraft(edits, id1, q1.data);
  const id2 = followed(d1, 1);
  const q2 = useQuery({
    queryKey: keys.subscriptions.detail(id2),
    queryFn: () => api.getSubscription(id2!),
    enabled: id2 !== null && id2 > 0,
  });
  const d2 = useHopDraft(edits, id2, q2.data);

  const chain = [
    { id: id0, draft: d0, data: q0.data },
    { id: id1, draft: d1, data: q1.data },
    { id: id2, draft: d2, data: q2.data },
  ].filter((h): h is { id: number; draft: SubscriptionDraft | null; data: typeof q0.data } => h.id !== null);

  const activeIndex = Math.min(activeHop, Math.max(0, chain.length - 1));
  const active = chain[activeIndex];
  const activeData = active?.data;
  const edit = active ? (edits[active.id] ?? null) : null;

  // What a hop's handler can read from the delivered document. The first hop runs on the route,
  // fed by whatever publishes its response as the gateway's message. A response hop is fed by the
  // hop before it whether or not that link is saved yet; one not saved itself has delivered nothing
  // to offer paths from.
  const previousHop = activeIndex > 0 ? chain[activeIndex - 1] : null;
  const activeType =
    activeData?.type ??
    (active && isNewResponseSubscriptionId(active.id)
      ? "Response"
      : activeIndex === 0
        ? kind.subscriptionType
        : undefined);
  const hopSourceValues = useSourceDocument(
    {
      type: activeType,
      id: active && active.id > 0 ? active.id : null,
      informationTypeId:
        activeData?.informationTypeId ?? (activeIndex === 0 && g ? kind.routeType(g, routeEdit?.draft ?? null) : null),
    },
    activeType === "Response" ? [previousHop?.id] : [],
  );
  const setEdit = (change: (e: SubscriptionEdit) => SubscriptionEdit) =>
    setEdits((all) => (active && all[active.id] ? { ...all, [active.id]: change(all[active.id]) } : all));
  /**
   * A one-pipeline kind's own subscription, edited from its title or its first card whichever hop is
   * open - seeded first if its hop has not been opened yet.
   */
  const patchOnly = (patch: Partial<SubscriptionDraft>) =>
    setEdits((all) => {
      if (id0 === null) return all;
      const seeded = q0.data && q0.data.id === id0 ? draftOf(q0.data) : null;
      const current = all[id0] ?? (seeded ? { subscriptionId: id0, draft: seeded, saved: structuredClone(seeded) } : null);
      return current ? { ...all, [id0]: { ...current, draft: { ...current.draft, ...patch } } } : all;
    });

  // Seed the open hop's edit the first time it is opened. Keyed on the subscription id, so a
  // draft can never be applied to the wrong subscription.
  useEffect(() => {
    if (!active?.id || edits[active.id]) return;
    if (active.id === NEW_SUBSCRIPTION_ID) {
      // Blank, and `saved` blank too: every field the user fills counts as a change,
      // so the save bar names them the same way it does for an existing subscription.
      // A new one-pipeline kind starts from what the kind presets, e.g. an aggregation's schedule.
      const start = { ...structuredClone(EMPTY_SUBSCRIPTION), ...(isNew ? structuredClone(kind.single?.seed ?? {}) : {}) };
      setEdits((all) => ({
        ...all,
        [NEW_SUBSCRIPTION_ID]: {
          subscriptionId: NEW_SUBSCRIPTION_ID,
          draft: start,
          saved: structuredClone(start),
        },
      }));
      return;
    }
    // A new response subscription is seeded when it is started - see `startNewResponse`.
    if (active.id < 0 || !activeData || activeData.id !== active.id) return;
    const seeded = draftOf(activeData);
    setEdits((all) => ({ ...all, [active.id]: { subscriptionId: active.id, draft: seeded, saved: structuredClone(seeded) } }));
  }, [active?.id, activeData, edits, isNew, kind.single?.seed]);

  /**
   * Response subscriptions being defined here. Listed wherever a subscription is named, so the
   * hop feeding one says what it feeds rather than an id nothing on the server has.
   */
  /** The response subscriptions being defined under `e`, on any of its steps, all the way down. */
  const pendingUnder = (e: SubscriptionEdit): SubscriptionEdit[] =>
    e.draft.then.flatMap((t) => {
      const nested = isNewResponseSubscriptionId(t.subscriptionId) ? edits[t.subscriptionId] : undefined;
      return nested ? [nested, ...pendingUnder(nested)] : [];
    });

  // Only the hops still in the chain count, with what is being defined under them on any step -
  // shown or not. A new response subscription dropped by pointing its step somewhere else is not
  // saved, and says nothing about unsaved work.
  const chainEdits = [
    ...new Set(
      chain
        .map((h) => edits[h.id])
        .filter((e): e is SubscriptionEdit => !!e)
        .flatMap((e) => [e, ...pendingUnder(e)]),
    ),
  ];

  const pendingResponses = chainEdits
    .filter((e) => isNewResponseSubscriptionId(e.subscriptionId))
    .map((e) => ({
      id: e.subscriptionId,
      name: e.draft.name.trim() || "New response subscription",
      type: "Response" as const,
      informationTypeId: e.informationTypeId ?? undefined,
    }));

  // --- what's unsaved ---

  const nameDirty = !!g && name !== null && name !== g.name;
  const settingsChanges = g && kind.settings && settings !== null ? kind.settings.changes(settings, g) : [];
  const settingsDirty = settingsChanges.length > 0;
  const checksDirty = !!g?.checks && checks !== null && JSON.stringify(checks) !== JSON.stringify(g.checks);
  const shownChecks = checks ?? (kind.entryKind ? (g?.checks ?? null) : null);
  const isNewRoute = routeEdit?.routeId === "new";
  const routeIsDirty = !!routeEdit && routeEdit.saved !== null && routeDirty(routeEdit.draft, routeEdit.saved);
  const editDirty = (e: SubscriptionEdit) =>
    isNewResponseSubscriptionId(e.subscriptionId) || JSON.stringify(e.draft) !== JSON.stringify(e.saved);
  const intIsDirty = chainEdits.some(editDirty);
  // A new one is unsaved from the start: the bar holding Create is always there.
  const dirty = nameDirty || settingsDirty || checksDirty || routeIsDirty || intIsDirty || isNewRoute || isNew;

  // Named down to the field. This bar is the last thing between an edit and a
  // change in how live traffic is routed, so it says what a save will write
  // rather than just that something is unsaved.
  const routeChanges =
    routeEdit?.saved === null || !routeEdit
      ? []
      : ([
          routeEdit.draft.name.trim() !== routeEdit.saved.name.trim() && "name",
          JSON.stringify(routeEdit.draft.matchExpression) !==
            JSON.stringify(routeEdit.saved.matchExpression) && "filter",
          (routeEdit.draft.partner !== routeEdit.saved.partner ||
            JSON.stringify(routeEdit.draft.partnerMatch) !== JSON.stringify(routeEdit.saved.partnerMatch)) && "partner",
          routeEdit.draft.subscriptionId !== routeEdit.saved.subscriptionId && "subscription",
          JSON.stringify(routeEdit.draft.callers) !== JSON.stringify(routeEdit.saved.callers) && "callers",
          routeEdit.draft.answersCaller !== routeEdit.saved.answersCaller && "answers the caller",
          routeEdit.draft.answersCaller && routeEdit.draft.takeAnswer && "takes the answer from the other route",
          routeEdit.draft.inactive !== routeEdit.saved.inactive && (routeEdit.draft.inactive ? "off" : "on"),
        ].filter((x): x is string => typeof x === "string"));
  const subscriptionChanges = (e: SubscriptionEdit) => [
    ...(Object.keys(BUS_NODES) as BusNodeId[])
      .filter((n) => OWNER[n] === "subscription" && nodeDirty(n, e.draft, e.saved))
      .map((n) => BUS_NODES[n].label.toLowerCase()),
    // Edited on a one-pipeline kind's first card, which is no step of the pipeline.
    ...SOURCE_FIELDS.filter(([f]) => JSON.stringify(e.draft[f]) !== JSON.stringify(e.saved[f])).map(([, label]) => label),
  ];
  const dirtyLabels = isNew ? [`a new ${kind.noun}`] : [
    nameDirty && "the gateway name",
    ...settingsChanges,
    checksDirty && "the checks",
    isNewRoute ? "a new route" : routeIsDirty && `the route (${routeChanges.join(", ")})`,
    ...chainEdits
      .filter(editDirty)
      .map((e) =>
        isNewResponseSubscriptionId(e.subscriptionId)
          ? `a new response subscription${e.draft.name.trim() ? ` (${e.draft.name.trim()})` : ""}`
          : `${e.draft.name || "the subscription"} (${subscriptionChanges(e).join(", ")})`,
      ),
  ].filter((x): x is string => typeof x === "string");

  const discard = () => {
    setName(g?.name ?? null);
    setSettings(g && kind.settings ? kind.settings.of(g) : null);
    setChecks(null);
    setRouteEdit(null);
    setEdits({});
    if (isNewRoute) setQuery({ route: null, node: null, hop: null, then: null });
  };

  /** Anything that would leave unsaved edits behind asks first. */
  const guard = (what: string, go: () => void) => (dirty ? setGuarded({ what, go }) : go());

  /**
   * A node on the canvas, on any route. Moving to another route asks first if this one holds
   * unsaved edits; moving within it never does - every hop keeps its own edits.
   */
  const select = (next: Selection, nextNode: BusNodeId | null = "route", hop = 0) => {
    hidePanels(false);
    if (next === selection) {
      setQuery({ node: nextNode, hop: hop ? String(hop) : null });
      return;
    }
    guard("this route", () => {
      setRouteEdit(null);
      setEdits({});
      setQuery({ route: next === null ? null : String(next), node: nextNode, hop: hop ? String(hop) : null, then: null, path: null });
    });
  };

  /**
   * Subscription `id` in the shape the API takes, with every response subscription being defined
   * on any of its steps nested inside - they are written in one save, so none can exist without
   * the step that runs it.
   */
  const inlineHop = (id: number): InlineSubscriptionDraft => {
    const own = edits[id]!;
    return {
      ...own.draft,
      then: own.draft.then.map((step) => {
        const nested = isNewResponseSubscriptionId(step.subscriptionId) ? edits[step.subscriptionId] : undefined;
        return nested
          ? {
              ...step,
              newSubscription: {
                ...inlineHop(step.subscriptionId),
                informationTypeId: nested.informationTypeId!,
                runOnBadResponses: nested.draft.runOnBadResponses,
              },
            }
          : step;
      }),
    };
  };

  /**
   * Only what this page changed on subscription `id`: the update merges it over what the server has
   * now, so a field someone else changed since this page loaded - a Then step added on another
   * page - is kept rather than written back over.
   */
  const changedOf = (id: number): Partial<InlineSubscriptionDraft> => {
    const saved = edits[id]!.saved as unknown as Record<string, unknown>;
    return Object.fromEntries(
      Object.entries(inlineHop(id)).filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(saved[key])),
    ) as Partial<InlineSubscriptionDraft>;
  };

  // Escape closes the open node, but only when it holds nothing unsaved - the
  // same rule the subscription studio applies to its stages.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || !node) return;
      // A dialog on top owns Escape - see `dialogsOpen`.
      if (dialogsOpen()) return;
      const el = document.activeElement;
      if (el instanceof HTMLElement && ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName)) return;
      if (OWNER[node] === "route" && (routeIsDirty || isNewRoute)) return;
      if (OWNER[node] === "gateway" && checksDirty) return;
      if (OWNER[node] === "subscription" && edit && nodeDirty(node, edit.draft, edit.saved)) return;
      setQuery({ node: null });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [node, routeIsDirty, isNewRoute, edit, checksDirty]);

  // --- saving ---

  const save = useMutation({
    mutationFn: async (): Promise<Set<number> | { created: number } | null> => {
      // A new one-pipeline kind: the pipeline and the kind's own settings, made in one call.
      if (isNew && kind.single) return { created: await kind.single.create(inlineHop(NEW_SUBSCRIPTION_ID), settings as S) };
      // `inactive` is round-tripped, not edited here: Update replaces the record, so
      // omitting it would reactivate a deactivated gateway on a rename.
      // The kind's settings carry the name with them when they change: one call writes the gateway.
      // On their own endpoint, so they can't write back an older copy of the settings saved next.
      if (checksDirty && checks !== null) {
        await api.saveEntryChecks(kind.entryKind!, g!.id, checks);
        // Saved, whatever fails after: the page now holds them as the server does, so Discard can't
        // put back what was there before.
        queryClient.setQueryData<G>(kind.keys.detail(gatewayId), (old) => (old ? { ...old, checks } : old));
        setChecks(null);
      }
      if (settingsDirty && settings !== null) await kind.settings!.save(g!, settings, name ?? g!.name);
      else if (nameDirty && name !== null) await kind.saveName(g!, name);
      // A subscription being defined here is not written on its own: it goes with the
      // route - or, for a response subscription, with the hop feeding it - in the one call
      // the endpoint commits as a single transaction, so a failure can't leave a
      // subscription nothing points at.
      const definingSubscription = routeEdit?.draft.subscriptionId === NEW_SUBSCRIPTION_ID;

      // Otherwise the subscriptions first: if the route write then fails, what was saved
      // is the part that stands on its own.
      for (let i = 0; i < chain.length; i++) {
        const own = edits[chain[i].id];
        if (!own || chain[i].id < 0 || !editDirty(own)) continue;
        await api.updateSubscription(chain[i].id, changedOf(chain[i].id));
      }

      if (routeEdit && (isNewRoute || routeIsDirty)) {
        if (isNewRoute) {
          const before = new Set((g?.routes ?? []).map((r) => r.id));
          await kind.addRoute(g!, routeEdit.draft, definingSubscription ? inlineHop(NEW_SUBSCRIPTION_ID) : null);
          return before;
        }
        await kind.updateRoute(g!, routeEdit.routeId as number, routeEdit.draft);
      }
      return null;
    },
    onSuccess: async (before) => {
      if (before && "created" in before) {
        await queryClient.invalidateQueries({ queryKey: keys.subscriptions.all });
        void queryClient.invalidateQueries({ queryKey: kind.keys.all });
        // Its page takes over in place: the same canvas, now of the one that exists. Nothing is left
        // unsaved, so the leave guard lets it through.
        // Started from somewhere that waits for it - a Then step's picker on another page - it goes back
        // there with it picked, as the create page it replaces did.
        const back = safeReturn(params.get("return"));
        leave(() => navigate(back ? returnPath(back, before.created) : `${kind.listPath}/${before.created}`, { replace: true }));
        return;
      }
      // Both awaited before the drafts are dropped: re-seeding from stale data
      // would leave the save bar up over changes that are already saved.
      const fresh = await queryClient.fetchQuery({
        queryKey: kind.keys.detail(gatewayId),
        queryFn: () => kind.load(gatewayId),
        // This has to be the saved gateway, not the one we already had: fetchQuery honours
        // staleTime, and this key inherits the five minutes registered for bus gateways, so
        // without this it returns the copy from before the save - and the new route would be
        // missing from fresh.routes below.
        staleTime: 0,
      });
      void queryClient.invalidateQueries({ queryKey: kind.keys.all });
      // Awaited before the drafts are dropped: re-seeding from stale data would leave the save bar
      // up over changes that are already saved. Covers the edited route's own subscription too.
      await queryClient.invalidateQueries({ queryKey: keys.subscriptions.all });
      setRouteEdit(null);
      setEdits({});
      setName(fresh.name);
      if (kind.settings) setSettings(kind.settings.of(fresh));
      setChecks(null);
      if (before) {
        const created = fresh.routes.find((r) => !before.has(r.id));
        setQuery({ route: created ? String(created.id) : null, hop: null, node: created ? "route" : null });
      }
    },
  });

  // A new one asks before it is left only once something has been put in it: an untouched one loses nothing.
  const newTouched =
    isNew &&
    (intIsDirty || (!!g && !!kind.settings && settings !== null && JSON.stringify(settings) !== JSON.stringify(kind.settings.of(g))));
  const { leave, dialog: leaveDialog } = useLeaveGuard(isNew ? newTouched : dirty);

  if (!isNew && gateway.isPending) return <LoadingBlock label={`Loading ${kind.noun}…`} />;
  if (gateway.isError && !isNotFound(gateway.error))
    return <LoadError error={gateway.error} what={`this ${kind.noun}`} onRetry={() => void gateway.refetch()} />;
  if (gateway.isError || !g)
    return (
      <EmptyState title={`This ${kind.noun} no longer exists`}>
        <Link to={kind.listPath} className="font-medium link">
          Back to {kind.noun}s
        </Link>
      </EmptyState>
    );

  // What the routes' subscriptions carry: what a filter reads, and what a new one is made for.
  const routeTypeId = kind.routeType(g, routeEdit?.draft ?? null);
  const ownType = informationTypes.data?.find((t) => t.id === routeTypeId);

  const hops: Hop[] = chain.map((h) => ({
    subscriptionId: h.id,
    name:
      h.draft?.name?.trim() ||
      h.data?.name ||
      (h.id === NEW_SUBSCRIPTION_ID
        ? "New subscription"
        : isNewResponseSubscriptionId(h.id)
          ? "New response subscription"
          : `#${h.id}`),
    draft: h.draft,
    saved: edits[h.id]?.saved ?? h.draft,
    row: rowsById.get(h.id),
    destination:
      h.draft?.responseMessageTypeName && informationTypes.data
        ? busDestination(h.draft.responseMessageTypeName, informationTypes.data, allGateways.data ?? [])
        : null,
  }));

  // What still blocks a save, said the way the modal used to say it at its Create
  // button. The rule outlives the modal: a subscription defined here cannot be saved
  // half-made, and the server refuses it too.
  const defining = edits[NEW_SUBSCRIPTION_ID];
  const missing = [
    ...(nameDirty && !name?.trim() ? ["a name for the gateway"] : []),
    ...(checksDirty && checks ? rulesMissing(checks.rules) : []),
    ...(g && settings !== null && kind.settings?.missing ? kind.settings.missing(settings, g) : []),
    ...(isNew && kind.single?.missing && defining && settings !== null ? kind.single.missing(defining.draft, settings, allSubscriptions.data) : []),
    ...(routeEdit && (isNewRoute || routeIsDirty) && kind.routeMissing
      ? kind.routeMissing(g, routeEdit.draft, routeEdit.draft.subscriptionId === NEW_SUBSCRIPTION_ID, routeEdit.routeId)
      : []),
    ...(routeEdit?.draft.subscriptionId === NEW_SUBSCRIPTION_ID && defining
      ? [
          defining.draft.name.trim().length < 2 && "a name",
          !defining.draft.handlerId && "a delivery",
          adapterIncomplete(catalogs.handlers, defining.draft.handlerId, defining.draft.handlerProperties) &&
            "its required delivery fields",
        ]
      : isNewRoute && routeEdit?.draft.subscriptionId === null
        ? ["a subscription"]
        : []),
    chainEdits.some((e) => e.draft.then.some((t) => t.subscriptionId === 0)) && "a response subscription for every Then step",
    // The same for a response subscription being defined, which also has to be told what it carries.
    ...chainEdits
      .filter((e) => isNewResponseSubscriptionId(e.subscriptionId))
      .flatMap((e) => [
        e.draft.name.trim().length < 2 && "a name for the new response subscription",
        (e.informationTypeId ?? null) === null && "the information type it carries",
        !e.draft.handlerId && "its delivery",
        adapterIncomplete(catalogs.handlers, e.draft.handlerId, e.draft.handlerProperties) &&
          "its required delivery fields",
      ]),
  ].filter((m): m is string => typeof m === "string");

  const nodeIsDirty = node
    ? OWNER[node] === "route"
      ? routeIsDirty || isNewRoute
      : OWNER[node] === "gateway"
        ? checksDirty
        : OWNER[node] === "subscription" && !!edit && nodeDirty(node, edit.draft, edit.saved)
    : false;

  /**
   * Which of the route's subscription's adapter slots reference a partner value. Read off
   * the draft rather than the saved record, so picking "No partner" and pasting a
   * `{{partner.…}}` URL in the same sitting is still caught before the save.
   *
   * `d0`, not `edit.draft`: the partner belongs to the route, so the slots that read it
   * are the first hop's. `edit` follows whichever hop is open, and a response hop's
   * properties would answer for a subscription the partner was never set on.
   */
  const partnerTokenSlots = (
    [
      ["receiver", d0?.receiverProperties],
      ["mapper", d0?.mapperProperties],
      ["handler", d0?.handlerProperties],
    ] as const
  )
    .filter(([, props]) => Object.values(props ?? {}).some((v) => v.includes("{{partner.")))
    .map(([slot]) => slot);

  // --- the canvas: every route, the open one drawn from its draft ---

  const properties = ownType?.promotedProperties ?? [];
  const every = `Every ${kind.arrivals.replace(/s$/, "")}`;
  const whenOf = (d: { fallback: boolean; matchExpression: MatchGroup | null }): WhenView => ({
    ...conditionLinesOf(d.matchExpression, properties),
    fallback: d.fallback,
    every,
    otherwise: OTHERWISE,
  });
  /** The partner list's name, or the one the route came with while that list loads. */
  const partnerNameOf = (id: number | "none", fallback: string | null = null) =>
    id === "none" ? null : (partners.data?.find((p) => p.id === id)?.name ?? fallback ?? "…");
  const runsAs = (d: RouteDraft, fallback: string | null = null) =>
    d.partnerMatch ? partnerMatchText(d.partnerMatch) : partnerNameOf(d.partner, fallback);
  const needle = filters.query.trim().toLowerCase();
  const matches = (v: Omit<RouteView, "matches">) => {
    const row = typeof v.id === "number" ? g.routes.find((r) => r.id === v.id) : undefined;
    if (filters.partner === "none" ? row?.partnerId != null || row?.partnerMatch != null : filters.partner && (!row || !kind.filter.has(g, row, Number(filters.partner)))) return false;
    if (filters.state === "failing" && v.health !== "failing") return false;
    // A route switched off is held too, however healthy its subscription.
    if (filters.state === "held" && !v.off && v.health !== "paused" && v.health !== "disabled") return false;
    if (!needle) return true;
    return [v.title, v.condition ?? "", v.fallback ? "fallback otherwise" : "", v.partnerName ?? "", v.subscriptionName, ...(row?.then.map((t) => t.name || t.subscriptionName) ?? []), row?.responseMessageTypeName ?? ""]
      .some((f) => f.toLowerCase().includes(needle));
  };
  const routeViews: RouteView[] = [
    ...g.routes.map((r) => {
      // The open route reads from its draft, so a rename or a new filter shows as it is typed.
      const draft = routeEdit?.routeId === r.id ? routeEdit.draft : routeDraftOf(r);
      const v = {
        id: r.id,
        title: draft.name.trim() || r.subscriptionName || `#${r.subscriptionId}`,
        condition: draft.fallback ? OTHERWISE : conditionText(draft.matchExpression, properties, every),
        when: whenOf(draft),
        fallback: draft.fallback,
        partnerName: runsAs(draft, draft.partner === r.partnerId ? r.partnerName : null),
        noPartner: kind.noPartner.card,
        ...kind.routeFacts?.(g, draft),
        ownMapping: r.ownMapping,
        health: routeHealth(rowsById.get(r.subscriptionId), statsBySubscription.get(r.subscriptionId)?.status === "failing"),
        stats: statsBySubscription.get(r.subscriptionId) ?? null,
        dirty: routeEdit?.routeId === r.id && routeIsDirty,
        steps: {
          validatorId: r.validatorId ?? null,
          mapperId: r.mapperId,
          handlerId: r.handlerId,
          deliveryTarget: r.deliveryTarget,
          then: r.then,
          responseMessageTypeName: r.responseMessageTypeName,
        },
        subscriptionName: r.subscriptionName || `#${r.subscriptionId}`,
      };
      return { ...v, matches: matches(v) };
    }),
    ...(isNewRoute && routeEdit
      ? [
          {
            id: "new" as const,
            title: routeEdit.draft.name.trim() || "New route",
            condition: routeEdit.draft.fallback ? OTHERWISE : conditionText(routeEdit.draft.matchExpression, properties, every),
            when: whenOf(routeEdit.draft),
            fallback: routeEdit.draft.fallback,
            partnerName: runsAs(routeEdit.draft),
            noPartner: kind.noPartner.card,
            ...kind.routeFacts?.(g, routeEdit.draft),
            ownMapping: false,
            health: "unknown" as const,
            dirty: true,
            matches: true,
            steps: null,
            subscriptionName: "",
          },
        ]
      : []),
  ]
    // A fallback runs after the others had their turn, so it is drawn after them too - as it stands
    // in the draft, before it is saved.
    .sort((a, b) => Number(!!a.fallback) - Number(!!b.fallback));
  const shownCount = routeViews.filter((r) => r.id !== "new" && r.matches).length;
  const jumpToFirst = () => {
    const first = routeViews.find((r) => r.matches && r.id !== "new");
    if (!first) return;
    select(first.id);
    requestAnimationFrame(() =>
      document.getElementById(`route-${first.id}`)?.scrollIntoView({ block: "center", inline: "nearest", behavior: "smooth" }),
    );
  };
  const routePartners = kind.filter.partners(g);

  // What everything arriving is checked against: read as the entry point's type, and - with a caller
  // picked in the partner filter - as that caller has them, against the type it sends.
  const checksCallers = kind.checksCallers?.(g);
  const filteredCaller = checksCallers?.find((c) => String(c.partnerId) === filters.partner) ?? null;
  const checksTypeRow = informationTypes.data?.find((t) => t.id === (filteredCaller?.informationTypeId ?? kind.routeType(g, null)));
  const checksType: ChecksType = {
    id: checksTypeRow?.id ?? null,
    name: checksTypeRow?.name ?? kind.routeTypeCode?.(g) ?? "Its information type",
    format: checksTypeRow?.format,
    properties: checksTypeRow?.promotedProperties ?? [],
    hasSchema: !!checksTypeRow?.validationSchema,
  };
  const checksLabel = `this ${kind.noun.split(" ").at(-1)}`;

  /** Keeps a hop's draft in step after its running state changed underneath it. */
  const enabledChanged = (subscriptionId: number, enabled: boolean) =>
    setEdits((all) =>
      all[subscriptionId]
        ? {
            ...all,
            [subscriptionId]: {
              ...all[subscriptionId],
              draft: { ...all[subscriptionId].draft, enabled },
              saved: { ...all[subscriptionId].saved, enabled },
            },
          }
        : all,
    );

  /**
   * After a version is restored: the drafts are dropped and seed again from the restored one once it
   * has loaded, however many tries that takes, never from what was there before.
   */
  const onRestored = async () => {
    setRestoredAt(Date.now());
    setName(null);
    setSettings(null);
    setChecks(null);
    setRouteEdit(null);
    setEdits({});
    setQuery({ route: null, node: null, hop: null, then: null });
    await queryClient.invalidateQueries({ queryKey: kind.keys.all });
  };

  const addRoute =
    canEdit && !isNewRoute && !kind.single
      ? () =>
          guard("this route", () => {
            hidePanels(false);
            setRouteEdit(null);
            setEdits({});
            setQuery({ route: "new", node: "route", hop: null, then: null });
          })
      : undefined;
  // Many routes read better as rows: the same search and filters, sortable, a row opening its panels.
  const tableView = params.get("view") === "table";
  const filtersBar = (
    <CanvasFilters
      value={filters}
      onChange={setFilters}
      partners={routePartners}
      partnerLabel={kind.filter.label}
      partnerNone={kind.filter.none}
      shown={shownCount}
      total={g.routes.length}
      onJump={jumpToFirst}
      panelsHidden={panelsHidden}
      onShowPanels={() => hidePanels(false)}
      view={tableView ? "table" : "canvas"}
      onView={(v) => setQuery({ view: v === "table" ? "table" : null })}
    />
  );

  /** One part of the kind's own route rows, placed by the route panel where that part belongs. */
  const routeFieldsPart = (part: "who" | "options" | "notice") =>
    kind.RouteFields && routeEdit ? (
      <kind.RouteFields
        gateway={g}
        routeId={routeEdit.routeId}
        draft={routeEdit.draft}
        onChange={(patch) => setRouteEdit((r) => (r ? { ...r, draft: { ...r.draft, ...patch } } : r))}
        disabled={!canEdit}
        isNew={isNewRoute}
        part={part}
      />
    ) : null;

  const renderNode = () => {
    if (node === "checks" && kind.entryKind && shownChecks)
      return (
        <ChecksPanel
          checks={shownChecks}
          onChange={setChecks}
          disabled={!canEdit}
          type={checksType}
          entryKind={kind.entryKind}
          entryId={g.id}
          arrivals={kind.arrivals}
          callers={checksCallers}
        />
      );
    if (!node || node === "checks")
      return (
        <kind.GatewayPanels
          gateway={g}
          canEdit={canEdit}
          informationTypes={informationTypes.data}
          settings={settings as S}
          onSettings={(patch: Partial<S>) => setSettings((x) => (x === null ? x : { ...x, ...patch }))}
          unsaved={dirty}
          onRestored={onRestored}
          pipeline={kind.single ? { draft: d0, onChange: patchOnly, subscription: q0.data, isNew } : undefined}
        />
      );
    if (node === "route")
      return (
        routeEdit && (
          <div className="space-y-6">
          <RouteBody
            who={routeFieldsPart("who")}
            options={routeFieldsPart("options")}
            notice={routeFieldsPart("notice")}
            draft={routeEdit.draft}
            onChange={(patch) => setRouteEdit((r) => (r ? { ...r, draft: { ...r.draft, ...patch } } : r))}
            promotedProperties={ownType?.promotedProperties ?? []}
            informationTypeId={routeTypeId}
            informationTypeCode={ownType?.code ?? ownType?.name ?? kind.routeTypeCode?.(g) ?? ""}
            informationTypeFormat={ownType?.format}
            subscriptionType={kind.subscriptionType}
            arrivals={kind.arrivals}
            noPartner={kind.noPartner}
            matchesPartners={kind.matchesPartners}
            disabled={!canEdit}
            // Without a partner of its own an API gateway's route runs as the caller, so its tokens resolve.
            // Elsewhere no partner means none, and a {{partner.…}} token is never filled.
            partnerTokenSlots={kind.subscriptionType === "GatewayApiCall" ? [] : partnerTokenSlots}
            fallbackScope={kind.subscriptionType === "GatewayApiCall" ? "caller" : kind.noun}
            onNewPartner={() => setPartnerDialog(null)}
            onEditPartner={(id) => setPartnerDialog(id)}
            fallbackTakenBy={(() => {
              const taken = otherFallback(
                g.routes,
                routeEdit.routeId,
                routeEdit.draft.callers,
                routeEdit.draft.informationTypeId ?? g.routes.find((r) => r.id === routeEdit.routeId)?.informationTypeId ?? null,
              );
              return taken && (taken.name?.trim() || taken.subscriptionName || routeTitle(taken));
            })()}
            // Only a new route: updating one takes an existing subscription, never a new one.
            onNewSubscription={
              isNewRoute
                ? () => {
                    // No modal: the route draft points at the subscription being defined, and the
                    // canvas draws it like any other. Straight to its own node, where the name is.
                    setRouteEdit((r) =>
                      r ? { ...r, draft: { ...r.draft, subscriptionId: NEW_SUBSCRIPTION_ID } } : r,
                    );
                    setQuery({ node: "subscription" });
                  }
                : undefined
            }
          />
          {canSeeExchanges &&
            typeof routeEdit.routeId === "number" &&
            routeEdit.saved?.subscriptionId != null &&
            routeEdit.saved.subscriptionId > 0 && <RecentExchanges subscriptionId={routeEdit.saved.subscriptionId} />}
          {typeof routeEdit.routeId === "number" && <RouteHistory routeId={routeEdit.routeId} />}
          </div>
        )
      );
    if (!edit)
      return (
        <p className="text-sm text-ink-500">
          {routeEdit?.draft.subscriptionId === null
            ? "Pick the subscription this route runs, or define one - this step belongs to it."
            : "Loading the subscription…"}
        </p>
      );
    const onChange = (patch: Partial<SubscriptionDraft>) =>
      setEdit((e) => ({ ...e, draft: { ...e.draft, ...patch } }));
    const isNewHop = edit.subscriptionId < 0;
    const isResponseHop = isNewResponseSubscriptionId(edit.subscriptionId) || activeData?.type === "Response";

    // Its cards drawn straight on the canvas as the next hop, the way a route's new subscription
    // is. Not past the third hop - the canvas draws no further, so it could not be edited.
    // One being defined per hop at a time: a second one asked for opens the first.
    const startNewResponse =
      activeIndex < 2
        ? () => {
            const at = active!.id;
            const existing = edit.draft.then.findIndex(
              (t) => isNewResponseSubscriptionId(t.subscriptionId) && !!edits[t.subscriptionId],
            );
            const id =
              existing >= 0
                ? edit.draft.then[existing].subscriptionId
                : newResponseSubscriptionId(Object.keys(edits).map(Number));
            const step = existing >= 0 ? existing : edit.draft.then.length;
            if (existing < 0)
              setEdits((all) => ({
                ...all,
                [at]: { ...all[at], draft: { ...all[at].draft, then: [...all[at].draft.then, newThenStep(id)] } },
                [id]: {
                  subscriptionId: id,
                  draft: structuredClone(EMPTY_SUBSCRIPTION),
                  saved: structuredClone(EMPTY_SUBSCRIPTION),
                  informationTypeId: null,
                },
              }));
            // Opened on the canvas too, as following a step opens it, so its pipeline - where its delivery
            // is set - is in view rather than off past the edge.
            setQuery({
              hop: String(activeIndex + 1),
              node: "subscription",
              path: pathWith(activeIndex, step),
              then: String(Math.max(openDepth, activeIndex + 1)),
            });
            requestAnimationFrame(() =>
              document
                .getElementById(`hop-${activeIndex + 1}`)
                ?.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" }),
            );
          }
        : undefined;
    switch (node) {
      case "subscription":
        // A saved one gets its whole page's panels; one being defined here only has what
        // creating it asks for.
        if (!isNewHop && activeData && activeData.id === edit.subscriptionId)
          return (
            <SubscriptionPanels
              s={activeData}
              draft={edit.draft}
              onChange={onChange}
              disabled={!canEditSubscription}
              entryPoints={
                activeData.type === "Response" ? feedersOf(activeData.id, allSubscriptions.data) : entryPointsOf(activeData)
              }
              onEnabledChanged={(enabled) => enabledChanged(activeData.id, enabled)}
              // A response subscription's own page says which responses it runs on, by where they come from.
              response={isResponseHop && !(kind.single && activeIndex === 0)}
              ownPage={!!kind.single && activeIndex === 0}
              scheduled={activeData.type === "Aggregation"}
              unsaved={editDirty(edit)}
              // Drop this page's copy: it is seeded again from the restored version, so a later
              // save can't write the old configuration back over it.
              onRestored={() =>
                setEdits((all) => {
                  const { [activeData.id]: _restored, ...rest } = all;
                  return rest;
                })
              }
            />
          );
        return (
          <SubscriptionBody
            draft={edit.draft}
            onChange={onChange}
            disabled={!canEditSubscription}
            health={
              activeData
                ? { isRunning: activeData.isRunning, consecutiveFailures: activeData.consecutiveFailures }
                : null
            }
            lastException={activeData?.lastException ?? null}
            autoFocusName={isNewHop}
            response={
              isResponseHop
                ? {
                    informationType: isNewResponseSubscriptionId(edit.subscriptionId)
                      ? {
                          value: edit.informationTypeId ?? null,
                          onChange: (informationTypeId) => setEdit((e) => ({ ...e, informationTypeId })),
                        }
                      : undefined,
                  }
                : undefined
            }
          />
        );
      case "validation":
        return <ValidationBody draft={edit.draft} saved={edit.saved} onChange={onChange} disabled={!canEditSubscription} />;
      case "transformation":
        return (
          <TransformationBody
            draft={edit.draft}
            saved={edit.saved}
            onChange={onChange}
            disabled={!canEditSubscription}
            mapperEditorHref={isNewHop ? null : `/subscriptions/${edit.subscriptionId}/mapper`}
          />
        );
      case "delivery":
        return (
          <DeliveryBody
            draft={edit.draft}
            saved={edit.saved}
            onChange={onChange}
            disabled={!canEditSubscription}
            sourceValues={hopSourceValues}
          />
        );
      case "response":
        return (
          <ResponseBody
            draft={edit.draft}
            onChange={onChange}
            disabled={!canEditSubscription}
            candidates={[...(allSubscriptions.data ?? []), ...pendingResponses].filter(
              (x) => x.id !== edit.subscriptionId,
            )}
            informationTypeId={activeData?.informationTypeId ?? (activeIndex === 0 ? routeTypeId : edit.informationTypeId)}
            openStep={activeIndex < 2 && chain[activeIndex + 1] ? stepAt(activeIndex) : undefined}
            onNewResponseSubscription={startNewResponse}
            // Opening a step follows it: its response subscription becomes the next hop on the
            // canvas - unless this is the last hop the canvas draws, and then it is its own page.
            onOpenResponseSubscription={(target, step) => {
              if (activeIndex < 2)
                setQuery({ hop: String(activeIndex + 1), node: "subscription", path: pathWith(activeIndex, step) });
              else guard("this route", () => leave(() => navigate(`/subscriptions/${target}`)));
            }}
          />
        );
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {leaveDialog}

      {/* --- toolbar --- */}
      <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-b border-ink-200 bg-white px-4 py-2.5">
        <BackLink to={kind.listPath} label={kind.listLabel} className="shrink-0" />
        {/* With the back link, which only small screens show: the breadcrumb leads back on a desktop. */}
        <span className="h-5 w-px shrink-0 bg-ink-200 lg:hidden" aria-hidden />

        <h1 className="min-w-0 shrink-0 text-[17px] font-semibold tracking-tight text-ink-900">
          {kind.single ? (
            // Its name is its subscription's: edited into that draft, so one save writes it once.
            <EditableTitle
              value={d0?.name ?? g.name}
              onChange={(value) => patchOnly({ name: value })}
              disabled={!canEdit || !d0}
              placeholder={isNew ? "Name it" : "Name"}
              maxLength={100}
            />
          ) : (
            <EditableTitle
              value={name ?? g.name}
              onChange={setName}
              disabled={!canEdit}
              placeholder="Gateway name"
              maxLength={200}
            />
          )}
        </h1>
        {/* The run-state switch beside it says Off: the badge says the same, not a second word for it. */}
        {isNew && (
          <Badge tone="neutral" title="Not made yet: nothing is saved until you press Create.">
            Not created yet
          </Badge>
        )}
        {!isNew && g.inactive && (
          <Badge tone="warn" title={`Off: this ${kind.noun.split(" ").at(-1)} runs nothing until it is turned back on`}>
            Off
          </Badge>
        )}
        <kind.Toolbar
          gateway={g}
          canEdit={canEdit}
          informationTypes={informationTypes.data}
          settings={settings as S}
          onSettings={(patch: Partial<S>) => setSettings((x) => (x === null ? x : { ...x, ...patch }))}
          unsaved={dirty}
          onRestored={onRestored}
          pipeline={kind.single ? { draft: d0, onChange: patchOnly, subscription: q0.data, isNew } : undefined}
        />

        <span className="flex-1" />
        {canEdit && typeof selection === "number" && !kind.single && (
          <Button size="sm" onClick={() => setRemovingRoute(selection)}>
            <Trash2 className="size-3.5" /> Remove route
          </Button>
        )}
        {/* Compact: this header is one toolbar line over the canvas, with no room for
            a caption under the control. */}
        {kind.single ? (
          // A subscription's own switch, applied when confirmed: Paused holds its work, Off drops it.
          q0.data && <SubscriptionRunState compact s={q0.data} onEnabledChanged={(enabled) => enabledChanged(q0.data!.id, enabled)} />
        ) : (
          <RunStateControl
            compact
            label="Running state"
            options={kind.runStates}
            value={g.inactive ? "off" : "running"}
            onChange={() => setConfirmingActive(true)}
            disabled={!canEdit}
          />
        )}
        {!isNew && (
        <MoreActionsMenu
          actions={[
            {
              label: "Delete",
              icon: <Trash2 className="size-4" />,
              danger: true,
              onSelect: () => setDeletingGateway(true),
              hidden: !canDelete,
            },
          ]}
        />
        )}
      </div>

      {/* --- workspace --- */}
      {narrow ? (
        <div className="min-h-0 flex-1 overflow-y-auto">
          {!kind.single && <RouteCards routes={g.routes} rowsById={rowsById} />}
          {/* The gateway's own settings stay in reach: only the diagram needs the room. */}
          {node === null && <div className="border-t border-ink-200 bg-white p-4">{renderNode()}</div>}
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col">
          {tableView && !kind.single ? (
            <div className="min-h-0 flex-1 space-y-3 overflow-auto bg-ink-50/40 p-4">
              {filtersBar}
              <RouteTable
                routes={routeViews}
                selectedRoute={selection}
                onSelect={(id) => select(id)}
                forLabel={kind.filter.label === "Partner" ? "Callers" : "Runs as"}
              />
              {addRoute && (
                <Button size="sm" onClick={addRoute} title={`Add a route to this ${kind.noun}`}>
                  <Plus className="size-4" /> Add route
                </Button>
              )}
            </div>
          ) : (
            <Canvas
              source={{
                ...kind.source(g, informationTypes.data, { draft: d0, settings, subscriptions: allSubscriptions.data }),
                selected: node === null,
                onSelect: () => {
                  hidePanels(false);
                  setQuery({ node: null });
                },
              }}
              checks={
                kind.entryKind && shownChecks
                  ? {
                      lines: effectiveCheckLines(shownChecks, checksType.hasSchema, checksLabel, filteredCaller),
                      caller: filteredCaller?.partnerName,
                      selected: node === "checks",
                      dirty: checksDirty,
                      onSelect: () => {
                        hidePanels(false);
                        setQuery({ node: "checks" });
                      },
                    }
                  : undefined
              }
              routes={routeViews}
              selectedRoute={selection}
              hops={hops}
              stages={kind.stages}
              path={path}
              onFollow={(hop, step) => {
                setQuery({
                  path: pathWith(hop, step),
                  hop: String(hop + 1),
                  node: "subscription",
                  then: String(Math.max(openDepth, hop + 1)),
                });
                requestAnimationFrame(() =>
                  document.getElementById(`hop-${hop + 1}`)?.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" }),
                );
              }}
              openDepth={openDepth}
              onOpenDepth={(depth) => {
                setQuery({ then: depth ? String(depth) : null });
                // What was opened is to the right of the screen more often than not.
                if (depth > openDepth)
                  requestAnimationFrame(() =>
                    document.getElementById(`hop-${depth}`)?.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" }),
                  );
              }}
              activeHop={activeIndex}
              selectedNode={node}
              onSelect={(route, nextNode, hop) => select(route, nextNode, hop)}
              onAddRoute={addRoute}
              catalogs={catalogs}
              subscriptionNames={[...(allSubscriptions.data ?? []), ...pendingResponses]}
              onOpenListener={(l) =>
                kind.subscriptionType === "BusGateway" && l.gatewayId === gatewayId
                  ? select(l.routeId)
                  : guard("this route", () => leave(() => navigate(`/bus-gateways/${l.gatewayId}?route=${l.routeId}&node=route`)))
              }
              routeChosen={routeEdit?.draft.subscriptionId != null}
              resetKey={String(gatewayId)}
              overlay={kind.single ? undefined : filtersBar}
              single={!!kind.single}
            />
          )}

          {!panelsHidden && (
            <Panels
              icon={node ? BUS_NODES[node].icon : Radar}
              label={node ? BUS_NODES[node].label : kind.single ? d0?.name || (isNew ? `New ${kind.noun}` : g.name) : g.name}
              description={
                node === "route"
                  ? `What it picks up, what it runs, and its details. The steps of what it runs are the cards beside it.`
                  : node
                  ? BUS_NODES[node].description
                  : kind.gatewayDescription
              }
              dirty={nodeIsDirty}
              height={panelHeight}
              onResize={(h) => {
                setPanelHeight(h);
                localStorage.setItem(PANEL_HEIGHT_KEY, String(h));
              }}
              onHide={() => hidePanels(true)}
              onClose={node ? () => setQuery({ node: null }) : undefined}
            >
              {renderNode()}
            </Panels>
          )}

        </div>
      )}

      {/* Under the canvas, or under the cards on a narrow screen: settings saved from either. */}
      {dirty && (canEdit || canEditSubscription) && (
        <div className="flex shrink-0 items-center justify-between gap-3 border-t border-ink-200 bg-ink-50 px-4 py-2.5">
          <div className="min-w-0">
            <p className="truncate text-[13px] font-medium text-ink-800">
              Unsaved: {dirtyLabels.join(", ")}
            </p>
            {missing.length > 0 ? (
              <p className="truncate text-[13px] text-ink-500">
                Still needs {missing.slice(0, -1).join(", ")}
                {missing.length > 1 ? " and " : ""}
                {missing.at(-1)}.
              </p>
            ) : (
              <FormError>{save.error?.message}</FormError>
            )}
          </div>
          <div className="flex shrink-0 gap-2">
            <Button size="sm" onClick={isNew ? () => leave(() => navigate(safeReturn(params.get("return")) ?? kind.listPath)) : discard}>
              {isNewRoute || isNew ? "Cancel" : "Discard"}
            </Button>
            <Button
              size="sm"
              variant="primary"
              busy={save.isPending}
              disabled={missing.length > 0}
              onClick={() => save.mutate()}
            >
              {isNew ? "Create" : isNewRoute ? "Create route" : "Save changes"}
            </Button>
          </div>
        </div>
      )}

      {/* --- dialogs --- */}
      {partnerDialog !== undefined && (
        <PartnerDialog
          partnerId={partnerDialog}
          onClose={() => setPartnerDialog(undefined)}
          onSaved={(partnerId) =>
            setRouteEdit((r) => (r ? { ...r, draft: { ...r.draft, partner: partnerId, partnerMatch: null } } : r))
          }
        />
      )}

      {guarded && (
        <ConfirmDialog
          title="Discard unsaved changes?"
          body={
            <>
              You have unsaved changes to {dirtyLabels.join(", ")}. Leaving {guarded.what} now throws them
              away - Save changes first if you want to keep them.
            </>
          }
          confirmLabel="Discard and continue"
          onConfirm={async () => {
            const go = guarded.go;
            setName(g.name);
            if (kind.settings) setSettings(kind.settings.of(g));
            setChecks(null);
            setRouteEdit(null);
            setEdits({});
            go();
          }}
          onClose={() => setGuarded(null)}
        />
      )}

      {removingRoute !== null && (
        <ConfirmDialog
          title="Remove this route?"
          body={
            <>
              {kind.removeRouteText}{" "}
              <strong className="font-medium text-ink-800">
                {g.routes.find((r) => r.id === removingRoute)?.subscriptionName}
              </strong>
              . The subscription itself is kept.
            </>
          }
          confirmLabel="Remove route"
          onConfirm={async () => {
            await kind.removeRoute(g, removingRoute);
            await queryClient.fetchQuery({
              queryKey: kind.keys.detail(gatewayId),
              queryFn: () => kind.load(gatewayId),
              // As above: the cached copy still lists the route that was just removed.
              staleTime: 0,
            });
            void queryClient.invalidateQueries({ queryKey: kind.keys.all });
            void queryClient.invalidateQueries({ queryKey: keys.subscriptions.all });
            setRouteEdit(null);
            setEdits({});
            setQuery({ route: null, node: null, hop: null, then: null });
          }}
          onClose={() => setRemovingRoute(null)}
        />
      )}

      {confirmingActive && (
        <ConfirmDialog
          title={g.inactive ? `Turn ${g.name} on?` : `Turn ${g.name} off?`}
          body={kind.turnText(g)}
          confirmLabel={g.inactive ? "Turn on" : "Turn off"}
          onConfirm={async () => {
            await kind.setInactive(g, !g.inactive);
            await queryClient.invalidateQueries({ queryKey: kind.keys.all });
            // Turning a job on turns on its first route's subscription too.
            void queryClient.invalidateQueries({ queryKey: keys.subscriptions.all });
          }}
          onClose={() => setConfirmingActive(false)}
        />
      )}

      {deletingGateway && (
        <DeleteDialog
          title={`Delete this ${kind.noun}?`}
          name={g.name}
          impact={kind.single ? [] : [counted(g.routes.length, "route"), counted(kind.checksCallers?.(g).length ?? 0, "caller")]}
          body={
            <>
              <strong className="font-medium text-ink-800">{g.name}</strong> {kind.deleteText}
            </>
          }
          confirmLabel={`Delete ${kind.noun.split(" ").pop()}`}
          onConfirm={async () => {
            await kind.deleteGateway(gatewayId);
            // Everything but the gateway's own record, which this page would ask for again on the way out.
            const gone = hashKey(kind.keys.detail(gatewayId));
            void queryClient.invalidateQueries({ queryKey: kind.keys.all, predicate: (q) => q.queryHash !== gone });
            void queryClient.invalidateQueries({ queryKey: keys.subscriptions.all, predicate: (q) => q.queryHash !== gone });
            leave(() => navigate(kind.listPath, { replace: true }));
          }}
          onClose={() => setDeletingGateway(false)}
        />
      )}
    </div>
  );
}

/**
 * A hop's current shape: its draft once it has been opened for editing, the saved
 * record otherwise. Taking the draft is what makes picking a response
 * target grow the chain on the canvas before anything is saved.
 *
 * Matched on the subscription's own id rather than on which hop is active - a
 * stale `?hop=` in the URL would otherwise leave the edited node reading from
 * saved data while the draft went nowhere.
 */
function useHopDraft(
  edits: Record<number, SubscriptionEdit>,
  subscriptionId: number | null,
  data: SubscriptionDetail | undefined,
): SubscriptionDraft | null {
  return useMemo(() => {
    if (subscriptionId === null) return null;
    if (edits[subscriptionId]) return edits[subscriptionId].draft;
    return data && data.id === subscriptionId ? draftOf(data) : null;
  }, [edits, subscriptionId, data]);
}
