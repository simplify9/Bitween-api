import type { ComponentType } from "react";
import type { QueryKey } from "@tanstack/react-query";
import type {
  InformationTypeRow,
  InlineSubscriptionDraft,
  MatchGroup,
  PermissionKey,
  SubscriptionType,
  ThenStep,
} from "../../../api";
import type { RunStateOption } from "../../../components/layout/HeaderActions";
import type { RouteDraft } from "./model";

/** A route as the studio reads it, whichever kind of gateway it is on. */
export interface StudioRoute {
  id: number;
  name: string | null;
  subscriptionId: number;
  subscriptionName: string;
  /** Whose {{partner.…}} values it runs with. */
  partnerId: number | null;
  partnerName: string | null;
  matchExpression: MatchGroup | null;
  ownMapping: boolean;
  /** Its subscription's steps, so every route can be drawn without loading each one. */
  mapperId: string | null;
  handlerId: string | null;
  then: (ThenStep & { subscriptionName: string })[];
  responseMessageTypeName: string | null;
}

export interface StudioGateway {
  id: number;
  name: string;
  inactive: boolean;
  routes: StudioRoute[];
}

/** What a kind's own parts of the page are handed. */
export interface StudioPartProps<G extends StudioGateway> {
  gateway: G;
  canEdit: boolean;
  informationTypes: InformationTypeRow[] | undefined;
}

/**
 * One kind of gateway the route studio edits: where it comes from, how its routes are saved, and the
 * parts of the page only it has. Everything else - the canvas, the hops, the panels, the save bar -
 * is the studio's, the same for every kind.
 */
export interface StudioKind<G extends StudioGateway> {
  /** "bus gateway" - in sentences, lower case. */
  noun: string;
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
  routeType: (gateway: G) => number | null;
  /** Its code, when the gateway knows it: shown while the catalog of information types is still loading or unreadable. */
  routeTypeCode?: (gateway: G) => string | null;

  runStates: RunStateOption<"running" | "off">[];
  /** The body of the dialog turning it on or off. */
  turnText: (gateway: G) => string;
  /** What removing a route stops. */
  removeRouteText: string;
  /** What deleting it does, after its name. */
  deleteText: string;

  /** The canvas's first node: where what it routes comes from. */
  source: (gateway: G, informationTypes: InformationTypeRow[] | undefined) => { title: string; detail: string };
  /** The toolbar's own items, after the name. */
  Toolbar: ComponentType<StudioPartProps<G>>;
  /** The panels shown when nothing on the canvas is selected. */
  GatewayPanels: ComponentType<StudioPartProps<G>>;
  /** Words under the panels' title when nothing is selected. */
  gatewayDescription: string;
}
