import type { SubscriptionDetail } from "../../../api";

/**
 * Whether pausing a subscription of this type holds anything. Calls through an API gateway, a
 * scheduled job's runs and an aggregation's run whether it is paused or not.
 */
export const pauseHolds = (type: SubscriptionDetail["type"] | undefined) =>
  type !== "GatewayApiCall" && type !== "Receiving" && type !== "Aggregation";

/** One called by id: its own calls run while it is paused, and only what a Then step hands it is held. */
export const holdsStepsOnly = (type: SubscriptionDetail["type"] | undefined) => type === "ApiCall";
