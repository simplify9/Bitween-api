import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import { api } from "../../../api";
import { keys } from "../../../api/queryKeys";
import { PromotedProps } from "../../../components/config/shared";
import { formatDateTime, timeAgo } from "../../../lib/dates";
import { StatusBadge } from "../../exchanges/shared";

const SHOWN = 5;

/**
 * A route's latest exchanges, in its panel: what it did lately, without leaving the canvas. Its
 * subscription's, which a route on its own reads the same, and a link to all of them.
 */
export function RecentExchanges({ subscriptionId }: { subscriptionId: number }) {
  const recent = useQuery({
    queryKey: keys.exchanges.search(`recent=${subscriptionId}`),
    queryFn: () => api.searchExchanges({ subscriptionIds: [subscriptionId], offset: 0, limit: SHOWN }, { count: false, partnerNames: false }),
    retry: false,
  });
  const rows = recent.data?.result ?? [];
  return (
    <section aria-label="Recent exchanges" className="space-y-2">
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="text-[13px] font-medium text-ink-700">Recent exchanges</h3>
        <Link to={`/exchanges?subscriptionId=${subscriptionId}`} className="text-[13px] font-medium link" title="Every exchange this route's subscription ran">
          See all
        </Link>
      </div>
      {recent.isLoading ? (
        <p className="text-[13px] text-ink-500">Loading…</p>
      ) : recent.isError ? (
        <p className="text-[13px] text-ink-500">Its exchanges can't be read here.</p>
      ) : rows.length === 0 ? (
        <p className="text-[13px] text-ink-500">None yet.</p>
      ) : (
        <ul className="divide-y divide-ink-100 rounded-lg border border-ink-200 bg-white">
          {rows.map((x) => (
            <li key={x.id}>
              <Link
                to={`/exchanges?ids=${encodeURIComponent(x.id)}&group=flat`}
                className="flex items-center gap-3 px-3 py-2 hover:bg-ink-50"
                title="Open it on the Exchanges page"
              >
                <StatusBadge status={x.status} />
                <span className="min-w-0 flex-1 truncate">
                  <PromotedProps properties={x.promotedProperties} fallbackId={x.id} />
                </span>
                <span className="shrink-0 text-xs text-ink-500" title={formatDateTime(x.startedOn)}>
                  {timeAgo(x.startedOn)}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
