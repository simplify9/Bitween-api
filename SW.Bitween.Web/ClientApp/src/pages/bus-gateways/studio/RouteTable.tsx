import { useState } from "react";
import { ArrowDown, ArrowUp } from "lucide-react";
import { Badge } from "../../../components/ui/basics";
import { clickableRow, clickableRowClass } from "../../../components/ui/clickableRow";
import type { RouteView } from "./Canvas";
import { HEALTH_DOT, HEALTH_LABEL, HEALTH_TITLE, type RouteHealth } from "./model";

type SortKey = "route" | "subscription" | "health";

/** The worst first when sorting by health: what someone with many routes is looking for. */
const HEALTH_ORDER: Record<RouteHealth, number> = { failing: 0, paused: 1, disabled: 2, unknown: 3, ok: 4 };

/**
 * Every route as one table row: for a gateway or job with more routes than a canvas shows at once.
 * The same search and filters narrow it - rows they leave out are hidden here, not faded - and a
 * row opens its route's panels, as clicking its card does.
 */
export function RouteTable({
  routes,
  selectedRoute,
  onSelect,
  forLabel,
}: {
  routes: RouteView[];
  selectedRoute: number | "new" | null;
  onSelect: (route: number) => void;
  /** "Callers", or "Runs as": who a route is for, or whose values it runs with. */
  forLabel: string;
}) {
  const [sort, setSort] = useState<{ key: SortKey; down: boolean }>({ key: "route", down: false });
  const shown = routes
    .filter((r) => r.id !== "new" && r.matches)
    .sort((a, b) => {
      const by =
        sort.key === "health"
          ? HEALTH_ORDER[a.health] - HEALTH_ORDER[b.health]
          : sort.key === "subscription"
            ? a.subscriptionName.localeCompare(b.subscriptionName)
            : a.title.localeCompare(b.title);
      return sort.down ? -by : by;
    });

  const Header = ({ id, label, title }: { id: SortKey; label: string; title: string }) => (
    <th className="px-3 py-2 font-medium" aria-sort={sort.key === id ? (sort.down ? "descending" : "ascending") : "none"}>
      <button
        type="button"
        title={title}
        onClick={() => setSort((s) => ({ key: id, down: s.key === id ? !s.down : false }))}
        className="inline-flex items-center gap-1 uppercase hover:text-ink-800"
      >
        {label}
        {sort.key === id && (sort.down ? <ArrowDown className="size-3" aria-hidden /> : <ArrowUp className="size-3" aria-hidden />)}
      </button>
    </th>
  );

  return (
    <div className="overflow-x-auto rounded-xl border border-ink-200 bg-white">
      <table className="w-full text-left text-sm">
        <thead>
          <tr className="border-b border-ink-100 text-[11px] font-medium tracking-wide text-ink-500">
            <Header id="route" label="Route" title="Its name, or its subscription's. Click to sort." />
            <th className="px-3 py-2 font-medium uppercase" title="What it takes: its filter, or Otherwise for the fallback">
              When
            </th>
            <th className="px-3 py-2 font-medium uppercase" title={forLabel === "Runs as" ? "Whose values it runs with" : "Who it is for, and whose values it runs with"}>
              {forLabel}
            </th>
            <Header id="subscription" label="Runs" title="The subscription it runs. Click to sort." />
            <Header id="health" label="Health" title="How its subscription's recent deliveries went, worst first when sorted. Click to sort." />
          </tr>
        </thead>
        <tbody>
          {shown.length === 0 && (
            <tr>
              <td colSpan={5} className="px-3 py-6 text-center text-[13px] text-ink-500">
                No route matches the search and filters.
              </td>
            </tr>
          )}
          {shown.map((r) => {
            const id = r.id as number;
            const selected = selectedRoute === id;
            return (
              <tr
                key={id}
                {...clickableRow(() => onSelect(id))}
                aria-label={`Route: ${r.title}`}
                aria-current={selected ? "true" : undefined}
                className={`cursor-pointer border-b border-ink-50 last:border-0 ${clickableRowClass} ${
                  selected ? "bg-crimson-50/70 shadow-[inset_3px_0_0_var(--color-crimson-600)]" : "hover:bg-ink-50/60"
                }`}
              >
                <td className="px-3 py-2.5 align-top">
                  <span className="flex flex-wrap items-center gap-1.5">
                    <span className="font-medium text-ink-800">{r.title}</span>
                    {r.answers && <Badge tone="crimson" title="Its result answers a /sync call from its callers">Answers</Badge>}
                    {r.fallback && <Badge title="Takes only what no other route took">Fallback</Badge>}
                    {r.off && <Badge tone="warn" title="Kept, but runs nothing">Off</Badge>}
                    {r.dirty && <span className="size-2 rounded-full bg-warn-700" title="Unsaved changes" aria-label="Unsaved changes" />}
                  </span>
                </td>
                <td className="max-w-80 px-3 py-2.5 align-top text-[13px] text-ink-700">
                  <span className="line-clamp-2" title={r.condition}>
                    {r.condition}
                  </span>
                  {r.pattern && <span className="block font-mono text-[12px] text-ink-600">{r.pattern}</span>}
                </td>
                <td className="px-3 py-2.5 align-top text-[13px]">
                  {r.callers && <span className="block text-ink-700">For {r.callers}</span>}
                  <span className="block text-ink-500">{r.partnerName ? `Runs as ${r.partnerName}` : r.noPartner}</span>
                </td>
                <td className="px-3 py-2.5 align-top text-[13px] text-ink-700">{r.subscriptionName}</td>
                <td className="px-3 py-2.5 align-top text-[13px] whitespace-nowrap">
                  <span className="inline-flex items-center gap-1.5" title={HEALTH_TITLE[r.health]}>
                    <span className={`size-2 rounded-full ${HEALTH_DOT[r.health]}`} aria-hidden />
                    {HEALTH_LABEL[r.health]}
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
