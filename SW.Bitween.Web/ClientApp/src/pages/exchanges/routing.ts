import type { ExchangeRow } from "../../api";

/** The exchange with no subscription under an arrival: the step that matched it to subscriptions and routes. */
export const ROUTING_TITLE =
  "The step that matched this document to subscriptions and bus routes. The deliveries it started are under the same arrival.";

export const routeName = (x: ExchangeRow) =>
  x.subscriptionId == null ? (x.arrivalId ? "Routing" : "No subscription") : (x.subscriptionName ?? `Deleted subscription #${x.subscriptionId}`);
