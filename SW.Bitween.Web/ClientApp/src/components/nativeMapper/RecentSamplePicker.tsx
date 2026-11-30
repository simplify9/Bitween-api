import { useMutation, useQuery } from "@tanstack/react-query";
import { useRulesDispatch } from "../../lib/nativeMapper/rulesEditorHooks";
import { formatDateTime } from "../../lib/dates";
import { SearchSelect } from "../ui/SearchSelect";
import type { RecentSample, RecentSamples } from "./editorServices";

/**
 * Picks one of the subscription's recent exchanges and puts its received document in the sample box,
 * replacing what is there. Reading the mapping only, it is how the preview is tried on real data.
 */
export function RecentSamplePicker({ samples }: { samples: RecentSamples }) {
  const dispatch = useRulesDispatch();
  const list = useQuery({ queryKey: samples.key, queryFn: samples.list });
  const load = useMutation({ mutationFn: (sample: RecentSample) => samples.load(sample) });

  const pick = (id: string) => {
    const sample = list.data?.find((x) => x.id === id);
    if (!sample) return;
    // Given to this call, not the hook: a pick made since replaces it, so an earlier, slower one
    // never overwrites the sample that was chosen last.
    load.mutate(sample, { onSuccess: (text) => dispatch({ type: "SET_SOURCE_SAMPLE", text }) });
  };

  // A failed list says so; pasting a sample by hand still works below it.
  if (list.isError)
    return (
      <p className="mb-2 flex flex-wrap items-center gap-2 text-[11px] text-danger-700">
        The recent exchanges couldn&apos;t be loaded.
        <button type="button" className="font-medium underline" onClick={() => void list.refetch()}>
          Try again
        </button>
      </p>
    );
  if (!list.data?.length) return null;
  return (
    <div className="mb-2" title="Replaces the sample below with what that exchange received">
      <SearchSelect
        size="sm"
        aria-label="Use a recent exchange as the sample"
        placeholder={load.isPending ? "Loading its document…" : "Use a recent exchange as the sample…"}
        value=""
        onChange={(id) => id && pick(id)}
        options={list.data.map((x) => ({
          value: x.id,
          label: formatDateTime(x.startedOn),
          hint: x.name ?? undefined,
          code: x.id,
          title: x.id,
        }))}
      />
      {load.error && <p className="mt-1 text-[11px] text-danger-700">{load.error.message}</p>}
    </div>
  );
}
