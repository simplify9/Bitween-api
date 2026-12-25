import type { SubscriptionDetail } from "../../../api";

/**
 * Whether pausing a subscription of this type holds anything. Calls through an API gateway or by id,
 * a scheduled job's runs and an aggregation's run whether it is paused or not.
 */
export const pauseHolds = (type: SubscriptionDetail["type"] | undefined) =>
  type !== "GatewayApiCall" && type !== "ApiCall" && type !== "Receiving" && type !== "Aggregation";
