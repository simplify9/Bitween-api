/** A row of pills picking which of an entry point's own sections its panels show: one at a time. */
export function SectionTabs<T extends string>({
  label,
  sections,
  value,
  onChange,
}: {
  label: string;
  sections: readonly { id: T; label: string; title: string }[];
  value: T;
  onChange: (id: T) => void;
}) {
  return (
    <div role="tablist" aria-label={label} className="flex flex-wrap gap-1.5">
      {sections.map((s) => (
        <button
          key={s.id}
          type="button"
          role="tab"
          aria-selected={value === s.id}
          title={s.title}
          onClick={() => onChange(s.id)}
          className={`rounded-lg px-2.5 py-1 text-[13px] font-medium transition-colors ${
            value === s.id ? "bg-ink-900 text-white" : "bg-ink-50 text-ink-600 hover:bg-ink-100 hover:text-ink-900"
          }`}
        >
          {s.label}
        </button>
      ))}
    </div>
  );
}
