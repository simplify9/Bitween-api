import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "../../api";
import { keys } from "../../api/queryKeys";

/**
 * The subscriptions fewer than 90% of whose exchanges succeeded in the last 7 days. Their own failure
 * count can't say it: it is kept only where Auto-pause is set. Empty without the right to see it.
 */
export function useFailingSubscriptions(): Set<number> {
  const health = useQuery({
    queryKey: keys.metrics.subscriptions(7),
    queryFn: () => api.getSubscriptionHealth(7),
    retry: false,
    staleTime: 5 * 60_000,
  }).data;
  return useMemo(
    () => new Set((health?.subscriptions ?? []).filter((s) => s.status === "failing").map((s) => s.subscriptionId)),
    [health],
  );
}
