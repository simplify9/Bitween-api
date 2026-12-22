import type { SubscriptionDetail } from "../../../api";
import { NEW_SUBSCRIPTION_ID } from "../../subscriptions/studio/model";
import type { StudioRoute } from "./kind";

/**
 * The one route a one-pipeline kind's stand-in gateway holds: the subscription itself, with no
 * filter, partner or name of its own. Never saved as a route - it only puts the subscription on
 * the canvas the way a route's subscription is.
 */
export const onlyRouteOf = (s: SubscriptionDetail): StudioRoute => ({
  id: s.id,
  name: null,
  subscriptionId: s.id,
  subscriptionName: s.name,
  partnerId: null,
  partnerName: null,
  matchExpression: null,
  fallback: false,
  ownMapping: false,
  validatorId: s.validatorId,
  mapperId: s.mapperId,
  handlerId: s.handlerId,
  then: [],
  responseMessageTypeName: s.responseMessageTypeName,
  informationTypeId: s.informationTypeId,
});

/** A new one's: running a subscription being defined, until Create makes both. */
export const BLANK_ONLY_ROUTE: StudioRoute = {
  id: 0,
  name: null,
  subscriptionId: NEW_SUBSCRIPTION_ID,
  subscriptionName: "",
  partnerId: null,
  partnerName: null,
  matchExpression: null,
  fallback: false,
  ownMapping: false,
  validatorId: null,
  mapperId: null,
  handlerId: null,
  then: [],
  responseMessageTypeName: null,
};

/** What a one-pipeline kind has no use for: it has no routes to add, change or remove. */
export const NO_ROUTES = {
  addRoute: async () => {
    throw new Error("It has no routes to add.");
  },
  updateRoute: async () => {
    throw new Error("It has no routes to change.");
  },
  removeRoute: async () => {
    throw new Error("It has no routes to remove.");
  },
  noPartner: { field: "Runs as", label: "No partner", hint: "", card: "" },
  filter: { label: "Partner", partners: () => [], has: () => false },
  runStates: [],
  turnText: () => "",
  removeRouteText: "",
};
