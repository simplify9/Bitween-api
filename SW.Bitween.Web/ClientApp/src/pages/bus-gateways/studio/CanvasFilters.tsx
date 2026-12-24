import { PanelBottomOpen, Search } from "lucide-react";
import { SearchSelect } from "../../../components/ui/SearchSelect";

import { NO_FILTERS, type RouteFilters, type RouteStateFilter } from "./model";

const STATES: { value: RouteStateFilter; label: string; title: string }[] = [
  { value: "all", label: "All", title: "Every route" },
  { value: "failing", label: "Failing", title: "Routes whose subscription's latest runs failed, or whose last 7 days fell under 90% success" },
  { value: "held", label: "Paused or off", title: "Routes that are off, or whose subscription is paused or off" },
];

/**
 * Search and filters over the canvas. Routes they leave out are faded rather than hidden, so the
 * shape of the gateway stays where it was while you look for one route in it.
 */
export function CanvasFilters({
  value,
  onChange,
  partners,
  partnerLabel = "Runs as",
  partnerNone,
  shown,
  total,
  onJump,
  panelsHidden,
  onShowPanels,
  view,
  onView,
}: {
  value: RouteFilters;
  onChange: (next: RouteFilters) => void;
  /** The partners this gateway's routes run as, or are for. */
  partners: { id: number; name: string; hint?: string }[];
  /** What the picker filters by, e.g. "Runs as" or "Caller". */
  partnerLabel?: string;
  /** An option for routes with no partner, when that means something. */
  partnerNone?: string;
  shown: number;
  total: number;
  /** Enter in the search: go to the first route it matches. */
  onJump: () => void;
  panelsHidden: boolean;
  onShowPanels: () => void;
  /** Routes drawn on the canvas, or listed as table rows. */
  view?: "canvas" | "table";
  onView?: (view: "canvas" | "table") => void;
}) {
  const filtering = value.query.trim() !== "" || value.partner !== "" || value.state !== "all";
  return (
    <div className="pointer-events-auto flex flex-wrap items-center gap-2 rounded-xl border border-ink-200 bg-white/95 p-1.5 shadow-sm backdrop-blur">
      <div className="relative w-64">
        <Search className="pointer-events-none absolute top-2 left-2.5 size-3.5 text-ink-500" />
        <input
          value={value.query}
          onChange={(e) => onChange({ ...value, query: e.target.value })}
          onKeyDown={(e) => {
            if (e.key === "Enter") onJump();
            if (e.key === "Escape") onChange({ ...value, query: "" });
          }}
          placeholder="Search routes…"
          aria-label="Search routes"
          title="By name, filter, partner, subscription or destination. Enter goes to the first match."
          className="w-full rounded-lg border border-ink-200 bg-white py-1.5 pr-2 pl-8 text-[13px] text-ink-800 placeholder:text-ink-400 focus:border-focus-400 focus:ring-2 focus:ring-focus-100 focus:outline-none"
        />
      </div>
      <div className="w-52" title={
          partnerLabel === "Runs as"
            ? "Only the routes that run as this partner"
            : partnerLabel === "Partner"
              ? "Only the routes this partner's calls run, or that run as it"
              : `Only the routes this ${partnerLabel.toLowerCase()} runs`
        }>
        <SearchSelect
          size="sm"
          aria-label={partnerLabel}
          value={value.partner}
          placeholder={`${partnerLabel}: any partner`}
          clearLabel={`${partnerLabel}: any partner`}
          onChange={(partner) => onChange({ ...value, partner })}
          options={[
            ...(partnerNone ? [{ value: "none", label: partnerNone }] : []),
            ...partners.map((p) => ({ value: String(p.id), label: p.name, hint: p.hint })),
          ]}
        />
      </div>
      <div className="flex rounded-lg border border-ink-200 bg-white p-0.5" role="group" aria-label="Route state">
        {STATES.map((s) => (
          <button
            key={s.value}
            type="button"
            onClick={() => onChange({ ...value, state: s.value })}
            aria-pressed={value.state === s.value}
            title={s.title}
            className={`rounded-md px-2 py-1 text-[12px] font-medium ${
              value.state === s.value ? "bg-ink-800 text-white" : "text-ink-600 hover:bg-ink-100"
            }`}
          >
            {s.label}
          </button>
        ))}
      </div>
      {onView && (
        <div className="flex rounded-lg border border-ink-200 bg-white p-0.5" role="group" aria-label="Show routes as">
          {(
            [
              { value: "canvas", label: "Canvas", title: "Every route drawn on the canvas, with its pipeline" },
              { value: "table", label: "Table", title: "Every route as a row: sortable, for many routes" },
            ] as const
          ).map((v) => (
            <button
              key={v.value}
              type="button"
              onClick={() => onView(v.value)}
              aria-pressed={(view ?? "canvas") === v.value}
              title={v.title}
              className={`rounded-md px-2 py-1 text-[12px] font-medium ${
                (view ?? "canvas") === v.value ? "bg-ink-800 text-white" : "text-ink-600 hover:bg-ink-100"
              }`}
            >
              {v.label}
            </button>
          ))}
        </div>
      )}
      <span className="px-1 text-[12px] text-ink-500 tabular-nums" title="Routes matching the search and filters">
        {`${filtering ? `${shown} of ${total}` : total} route${total === 1 ? "" : "s"}`}
      </span>
      {filtering && (
        <button
          type="button"
          onClick={() => onChange(NO_FILTERS)}
          title="Clear the search and filters"
          className="rounded-md px-1.5 py-1 text-[12px] font-medium link"
        >
          Clear
        </button>
      )}
      {panelsHidden && (
        <button
          type="button"
          onClick={onShowPanels}
          title="Show the panels under the canvas again"
          className="flex items-center gap-1 rounded-lg px-2 py-1 text-[12px] font-medium text-ink-600 hover:bg-ink-100"
        >
          <PanelBottomOpen className="size-3.5" /> Show panels
        </button>
      )}
    </div>
  );
}
