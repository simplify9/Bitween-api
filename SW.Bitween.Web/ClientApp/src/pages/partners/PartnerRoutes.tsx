import { Link } from "react-router";
import type { PartnerDetail, PartnerRouteUse } from "../../api";
import { Badge } from "../../components/ui/basics";
import { OTHERWISE, conditionText } from "../bus-gateways/studio/model";

const KIND: Record<PartnerRouteUse["entryKind"], { label: string; path: string; every: string }> = {
  apiGateway: { label: "API gateway", path: "/api-gateways", every: "Every call" },
  busGateway: { label: "Bus gateway", path: "/bus-gateways", every: "Every message" },
  scheduledJob: { label: "Scheduled job", path: "/scheduled-jobs", every: "Every item" },
};

/**
 * Where a partner's documents go: every route it goes through, by gateway or job - on an API gateway
 * it calls, those for it as a caller; anywhere, those that run as it. Each opens that route on its
 * canvas. A gateway it calls with no route for it says so: its calls run nothing.
 */
export function PartnerRoutes({ partner }: { partner: PartnerDetail }) {
  const groups = new Map<string, { kind: PartnerRouteUse["entryKind"]; id: number; name: string; routes: PartnerRouteUse[] }>();
  for (const g of partner.apiGateways)
    groups.set(`apiGateway-${g.gatewayId}`, { kind: "apiGateway", id: g.gatewayId, name: g.gatewayName, routes: [] });
  for (const r of partner.routes) {
    const key = `${r.entryKind}-${r.entryId}`;
    if (!groups.has(key)) groups.set(key, { kind: r.entryKind, id: r.entryId, name: r.entryName, routes: [] });
    groups.get(key)!.routes.push(r);
  }
  if (groups.size === 0) return null;

  return (
    <div className="space-y-3 border-t border-ink-100 pt-3">
      <h3 className="text-[13px] font-semibold text-ink-800" title="Every route this partner goes through: for it as a caller, or running as it">
        Routes it goes through
      </h3>
      <ul className="space-y-3">
        {[...groups.values()].map((g) => {
          const kind = KIND[g.kind];
          return (
            <li key={`${g.kind}-${g.id}`}>
              <div className="flex items-center justify-between gap-2">
                <Link to={`${kind.path}/${g.id}`} className="min-w-0 truncate text-[13px] font-medium text-ink-800 hover:link">
                  {g.name}
                </Link>
                <Badge>{kind.label}</Badge>
              </div>
              {g.routes.length === 0 ? (
                <p className="mt-1 text-[12px] text-warn-700" title="It is a caller, but no route is for it: what it sends is kept, and runs nothing">
                  It calls this gateway, but no route is for it.
                </p>
              ) : (
                <ul className="mt-1 space-y-1">
                  {g.routes.map((r) => (
                    <li key={r.routeId} className="flex flex-wrap items-baseline gap-x-1.5 text-[12px]">
                      <Link
                        to={`${kind.path}/${g.id}?route=${r.routeId}&node=route`}
                        className="font-medium text-ink-700 hover:link"
                        title="Open this route on its canvas"
                      >
                        {r.name?.trim() || r.subscriptionName}
                      </Link>
                      <span className="text-ink-500">{r.fallback ? OTHERWISE : conditionText(r.matchExpression, [], kind.every)}</span>
                      {r.as === "runsAs" && (
                        <span className="text-ink-500" title="Its {{partner.…}} values are this partner's">
                          · runs as it
                        </span>
                      )}
                      {r.answers && (
                        <Badge tone="crimson" title="Its result is what this partner's /sync calls get back">
                          Answers
                        </Badge>
                      )}
                      {r.off && (
                        <Badge tone="warn" title="Kept, but runs nothing">
                          Off
                        </Badge>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
