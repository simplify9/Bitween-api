import type { ComponentType } from "react";
import type { QueryKey } from "@tanstack/react-query";
import type {
  CallerChecks,
  EntryChecks,
  EntryKind,
  InformationTypeRow,
  InlineSubscriptionDraft,
  MatchGroup,
  PartnerMatch,
  PermissionKey,
  SubscriptionDetail,
  SubscriptionInfo,
  SubscriptionType,
  ThenStep,
} from "../../../api";
import type { RunStateOption } from "../../../components/layout/HeaderActions";
import type { PipelineNode, RouteDraft, SubscriptionDraft } from "./model";

/** A route as the studio reads it, whichever kind of gateway it is on. */
export interface StudioRoute {
  id: number;
  name: string | null;
  subscriptionId: number;
  subscriptionName: string;
  /** Whose {{partner.…}} values it runs with. */
  partnerId: number | null;
  partnerName: string | null;
  /** Scheduled job only. See `RouteDraft`. */
  partnerMatch?: PartnerMatch | null;
  matchExpression: MatchGroup | null;
  /** Takes what no other route took. Has no condition of its own. */
  fallback: boolean;
  ownMapping: boolean;
  /** Its subscription's steps, so every route can be drawn without loading each one. Validator: API gateways only. */
  validatorId?: string | null;
  mapperId: string | null;
  handlerId: string | null;
  /** Where its subscription delivers, in a few words, as the server reads it. */
  deliveryTarget?: string | null;
  then: (ThenStep & { subscriptionName: string })[];
  responseMessageTypeName: string | null;
  /** API gateway only. See `RouteDraft`. */
  callers?: number[];
  answersCaller?: boolean;
  inactive?: boolean;
  informationTypeId?: number;
  /** Scheduled job only: the item names it takes. */
  namePattern?: string | null;
}

export interface StudioGateway {
  id: number;
  name: string;
  inactive: boolean;
  routes: StudioRoute[];
  /** What everything arriving is checked against, before any route runs. */
  checks?: EntryChecks;
}

/** What a kind's own parts of the page are handed. */
export interface StudioPartProps<G extends StudioGateway, S = undefined> {
  gateway: G;
  canEdit: boolean;
  informationTypes: InformationTypeRow[] | undefined;
  /** The kind's own settings as edited, when it has any; saved with everything else. */
  settings: S;
  onSettings: (patch: Partial<S>) => void;
  /** Anything on the page is unsaved: a restore drops it. */
  unsaved: boolean;
  /** After a version is restored: reloads it and drops the page's own copy of everything. */
  onRestored: () => Promise<void>;
  /** A kind that is one pipeline: that pipeline's subscription as edited, which its panels edit too. */
  pipeline?: StudioPipeline;
}

/** The one subscription of a kind that is one pipeline, as its panels see it. */
export interface StudioPipeline {
  /** Null until it has loaded. */
  draft: SubscriptionDraft | null;
  onChange: (patch: Partial<SubscriptionDraft>) => void;
  /** Saved; absent before Create. */
  subscription?: SubscriptionDetail;
  /** Being made: nothing is saved until Create. */
  isNew: boolean;
}

/**
 * A kind that is one subscription rather than an entry point with routes - a response subscription,
 * an aggregation: drawn on the same canvas as its one pipeline, with no route list. Its gateway is a
 * stand-in holding one route, whose subscription is the thing itself.
 */
export interface StudioSingle<G extends StudioGateway, S> {
  /** What a new one starts from: one route, running a subscription being defined. Given the page's address, which can preset it. */
  blank: (params: URLSearchParams) => G;
  /** What its pipeline starts as, over a blank subscription. */
  seed?: Partial<SubscriptionDraft>;
  /** What else blocks Create, beyond a name and a delivery. */
  missing?: (draft: SubscriptionDraft, settings: S, subscriptions: SubscriptionInfo[] | undefined) => string[];
  /** Makes it from the pipeline as edited and the kind's own settings, and gives its id. */
  create: (draft: InlineSubscriptionDraft, settings: S) => Promise<number>;
  createPermission: PermissionKey;
}

/** A route's own fields only some kinds have, above the ones every route has. */
export interface StudioRouteFieldsProps<G extends StudioGateway> {
  gateway: G;
  /** The route being edited; "new" before it is saved. */
  routeId: number | "new";
  draft: RouteDraft;
  onChange: (patch: Partial<RouteDraft>) => void;
  disabled: boolean;
  isNew: boolean;
  /** Which of its rows: what the route picks up, its own settings, or a warning above them all. */
  part: "who" | "options" | "notice";
}

/**
 * Settings of the gateway itself a kind edits in its panels, saved from the studio's one save bar
 * with the routes and subscriptions.
 */
export interface StudioSettings<G extends StudioGateway, S> {
  of: (gateway: G) => S;
  /** What changed, in words for the save bar; empty when nothing did. */
  changes: (draft: S, gateway: G) => string[];
  /** What still blocks a save. */
  missing?: (draft: S, gateway: G) => string[];
  save: (gateway: G, draft: S, name: string) => Promise<void>;
}

/**
 * One kind of gateway the route studio edits: where it comes from, how its routes are saved, and the
 * parts of the page only it has. Everything else - the canvas, the hops, the panels, the save bar -
 * is the studio's, the same for every kind.
 */
export interface StudioKind<G extends StudioGateway, S = undefined> {
  /** "bus gateway" - in sentences, lower case. */
  noun: string;
  /** What arrives: "messages", or "calls". */
  arrivals: string;
  listPath: string;
  listLabel: string;
  permissions: { edit: PermissionKey; delete: PermissionKey };
  /** What its routes run. */
  subscriptionType: SubscriptionType;
  /** Where the panel height and hidden state are remembered. */
  storagePrefix: string;
  keys: { all: QueryKey; detail: (id: number) => QueryKey };

  load: (id: number) => Promise<G>;
  saveName: (gateway: G, name: string) => Promise<void>;
  setInactive: (gateway: G, inactive: boolean) => Promise<void>;
  deleteGateway: (id: number) => Promise<void>;
  addRoute: (gateway: G, draft: RouteDraft, newSubscription: InlineSubscriptionDraft | null) => Promise<void>;
  updateRoute: (gateway: G, routeId: number, draft: RouteDraft) => Promise<void>;
  removeRoute: (gateway: G, routeId: number) => Promise<void>;

  /** The information type a route's subscription carries: what its filter reads, and what a new one is made for. */
  routeType: (gateway: G, draft: RouteDraft | null) => number | null;
  /** Its code, when the gateway knows it: shown while the catalog of information types is still loading or unreadable. */
  routeTypeCode?: (gateway: G) => string | null;
  /** The steps of a route's subscription the canvas draws. */
  stages: PipelineNode[];
  /** The partner field's label, and how a route with no partner of its own runs, on its card and in its picker. */
  noPartner: { field: string; label: string; hint: string; card: string };
  /** Whether a route can find each item's partner by a value in it, instead of running as one. */
  matchesPartners?: boolean;
  /** The route's own fields, when the kind has more than every route does. */
  RouteFields?: ComponentType<StudioRouteFieldsProps<G>>;
  /** What a route's card says beyond its name, filter and partner. */
  routeFacts?: (gateway: G, draft: RouteDraft) => { callers?: string; answers?: boolean; off?: boolean; pattern?: string };
  /** What still blocks saving a route. */
  routeMissing?: (gateway: G, draft: RouteDraft, definingSubscription: boolean, routeId: number | "new") => string[];
  /** The partners the canvas filter offers, and whether a route is theirs. */
  filter: {
    label: string;
    /** An option for routes with no partner of their own, where that means something. */
    none?: string;
    /** A hint says how the partner is tied to the routes, where there is more than one way. */
    partners: (gateway: G) => { id: number; name: string; hint?: string }[];
    has: (gateway: G, route: StudioRoute, partnerId: number) => boolean;
  };
  settings?: StudioSettings<G, S>;
  /** Which kind of entry point its checks are saved and tested as; none: the kind has no checks. */
  entryKind?: EntryKind;
  /** An API gateway's callers, each with its own checks over the gateway's. */
  checksCallers?: (gateway: G) => { partnerId: number; partnerName: string; informationTypeId: number; checks: CallerChecks }[];

  runStates: RunStateOption<"running" | "off">[];
  /** The body of the dialog turning it on or off. */
  turnText: (gateway: G) => string;
  /** What removing a route stops. */
  removeRouteText: string;
  /** What deleting it does, after its name. */
  deleteText: string;

  /** The canvas's first node: where what it routes comes from. A one-pipeline kind is also handed it as edited. */
  source: (
    gateway: G,
    informationTypes: InformationTypeRow[] | undefined,
    edited?: { draft: SubscriptionDraft | null; settings: S | null; subscriptions: SubscriptionInfo[] | undefined },
  ) => { title: string; detail: string; facts?: string[] };
  /** One subscription, drawn as its one pipeline: no routes, no filters. */
  single?: StudioSingle<G, S>;
  /** The toolbar's own items, after the name. */
  Toolbar: ComponentType<StudioPartProps<G, S>>;
  /** The panels shown when nothing on the canvas is selected. */
  GatewayPanels: ComponentType<StudioPartProps<G, S>>;
  /** Words under the panels' title when nothing is selected. */
  gatewayDescription: string;
}
