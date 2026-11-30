import { useMutation, useQuery } from "@tanstack/react-query";
import { useRulesDispatch } from "../../lib/nativeMapper/rulesEditorHooks";
import { formatDateTime } from "../../lib/dates";
import { SearchSelect } from "../ui/SearchSelect";
import type { RecentSamples } from "./editorServices";

/**
 * Picks one of the subscription's recent exchanges and puts its received document in the sample box,
 * replacing what is there. Reading the mapping only, it is how the preview is tried on real data.
 */
export function RecentSamplePicker({ samples }: { samples: RecentSamples }) {
  const dispatch = useRulesDispatch();
  const list = useQuery({ queryKey: samples.key, queryFn: samples.list });
  const load = useMutation({
    mutationFn: (id: string) => samples.load(id),
    onSuccess: (text) => dispatch({ type: "SET_SOURCE_SAMPLE", text }),
  });

  if (!list.data?.length) return null;
  return (
    <div className="mb-2" title="Replaces the sample below with what that exchange received">
      <SearchSelect
        size="sm"
        aria-label="Use a recent exchange as the sample"
        placeholder={load.isPending ? "Loading its document…" : "Use a recent exchange as the sample…"}
        value=""
        onChange={(id) => id && load.mutate(id)}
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
