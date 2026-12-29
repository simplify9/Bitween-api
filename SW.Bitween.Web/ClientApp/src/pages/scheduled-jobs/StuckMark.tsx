/** A run that didn't finish left its job marked as running, so every run that comes due is skipped. */
export function StuckMark({ canClear, onClear }: { canClear: boolean; onClear: () => void }) {
  return (
    <span
      className="flex shrink-0 items-center gap-1.5 rounded-md bg-danger-50 px-1.5 py-0.5 text-[12px] font-medium text-danger-700"
      title="Still marked as running from a run that didn't finish, so every run that comes due is skipped. The mark clears itself after a while."
    >
      Stuck: every run is skipped
      {canClear && (
        <button type="button" className="underline" title="Clear the running mark so the next run starts" onClick={onClear}>
          Clear
        </button>
      )}
    </span>
  );
}
