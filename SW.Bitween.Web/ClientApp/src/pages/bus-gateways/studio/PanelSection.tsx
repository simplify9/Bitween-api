import type { ReactNode } from "react";

/**
 * One part of a panel under the canvas, titled, with its settings as rows under it. A panel with
 * several of these reads top to bottom in the order things are decided: what it picks up, what it
 * runs, then the rest.
 */
export function PanelSection({
  title,
  description,
  step,
  needed = false,
  children,
}: {
  title: string;
  description?: string;
  /** Its place in the order, shown beside the title. */
  step?: number;
  /** Still has to be filled in before the panel can be saved. */
  needed?: boolean;
  children: ReactNode;
}) {
  return (
    <section
      aria-label={title}
      className={`rounded-xl border px-4 pt-3 pb-1.5 ${needed ? "border-warn-300 bg-warn-50/40" : "border-ink-200 bg-white"}`}
    >
      <header className="flex items-baseline gap-2 border-b border-ink-100 pb-2.5">
        {step !== undefined && (
          <span className="grid size-5 shrink-0 place-items-center self-center rounded-full bg-ink-100 text-[11px] font-semibold text-ink-600">
            {step}
          </span>
        )}
        <h3 className="text-[13.5px] font-semibold text-ink-900">{title}</h3>
        {needed && <span className="text-[12px] font-medium text-warn-700">Needed</span>}
        {description && <p className="min-w-0 truncate text-[12.5px] text-ink-500" title={description}>{description}</p>}
      </header>
      <div className="divide-y divide-ink-100">{children}</div>
    </section>
  );
}
