import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api, type SubscriptionDetail } from "../../../api";
import { useSessionCan } from "../../../auth/useSessionCan";
import { ConfirmDialog } from "../../../components/ui/overlays";
import { RunStateControl, type RunStateOption } from "../../../components/layout/HeaderActions";
import { keys } from "../../../api/queryKeys";
import { holdsStepsOnly, pauseHolds } from "./pauseHolds";

type RunState = "running" | "paused" | "off";

// Paused and Off as the server treats them: a paused subscription is still matched and its
// exchanges are kept on hold; a disabled one is neither matched nor scheduled.
const runStates: RunStateOption<RunState>[] = [
  { value: "running", label: "Running", caption: "Running: accepts work and delivers it." },
  {
    value: "paused",
    label: "Paused",
    caption: "Paused: keeps accepting work and holds every exchange until you resume.",
  },
  {
    value: "off",
    label: "Off",
    caption: "Off: not matched or scheduled. Work that arrives meanwhile is not kept.",
  },
];

/**
 * Running, Paused or Off for one subscription, applied as soon as it is confirmed.
 *
 * Shared by the subscription page and the gateway canvases, so the switch that drops work
 * behaves the same wherever it is. It is never a draft edit ridden along on a save bar: Off
 * loses what arrives meanwhile, so it applies when asked for and not at some later save of
 * unrelated configuration.
 */
export function SubscriptionRunState({
  s,
  compact = false,
  onEnabledChanged,
}: {
  s: Pick<SubscriptionDetail, "id" | "name" | "enabled" | "pausedOn"> & Partial<Pick<SubscriptionDetail, "type">>;
  /** One toolbar line: no caption under the control. */
  compact?: boolean;
  /** So a page holding a draft of this subscription can keep it in step. */
  onEnabledChanged?: (enabled: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const canEdit = useSessionCan("subscriptions.edit");
  const canOperate = useSessionCan("subscriptions.operate");
  // The state being asked for, not a flag: the dialog then confirms and writes the
  // move the operator actually opened it for, rather than re-deriving it from a
  // `s.enabled` that a refetch could have flipped underneath the open dialog.
  const [moving, setMoving] = useState<RunState | null>(null);

  // One call, because `all` is a prefix of `detail` and already covers it.
  const invalidate = () => queryClient.invalidateQueries({ queryKey: keys.subscriptions.all });

  const pause = useMutation({
    mutationFn: (paused: boolean) => api.pauseSubscription(s.id, paused),
    onSuccess: invalidate,
  });

  // Its own one-field write. The caller's draft is patched to match so half-finished edits
  // survive it - and so the value doesn't immediately read back as unsaved.
  const setEnabled = useMutation({
    mutationFn: (enabled: boolean) => api.updateSubscription(s.id, { enabled }),
    onSuccess: async (updated) => {
      await invalidate();
      onEnabledChanged?.(updated.enabled);
    },
  });

  const paused = s.pausedOn !== null;
  // Where a pause does nothing it isn't offered, and one already there never claims to hold work.
  const holds = pauseHolds(s.type);
  const stepsOnly = holdsStepsOnly(s.type);
  const holding = stepsOnly ? "holds what a Then step hands it, while its own calls go ahead," : "holds every exchange";
  // Off wins over Paused: a disabled subscription is not matched at all, so whether
  // it would hold work is moot until it is turned back on.
  const runState: RunState = !s.enabled ? "off" : paused ? "paused" : "running";

  return (
    <>
      {/* Pause and Disable as one control: the two questions an operator has are the same
          shape - stop it, or hold it - and the answer differs only in whether the work
          survives, which the caption says for the state it is in. Read-only to a session
          that can change neither. */}
      <RunStateControl
        compact={compact}
        label="Running state"
        // Still shown while one is paused, so it can be resumed.
        options={
          stepsOnly
            ? runStates.map((o) =>
                o.value === "paused" ? { ...o, caption: "Paused: holds what a Then step hands it. Its own calls go ahead." } : o,
              )
            : holds
            ? runStates
            : runState !== "paused"
              ? runStates.filter((o) => o.value !== "paused")
              : runStates.map((o) =>
                  o.value === "paused" ? { ...o, caption: "Paused: its calls and runs go ahead all the same." } : o,
                )
        }
        value={runState}
        onChange={setMoving}
        disabled={!canOperate && !canEdit}
      />

      {/* Within the enabled states, moving is the pause toggle alone. */}
      {moving !== null && moving !== "off" && runState !== "off" && (
        <ConfirmDialog
          title={moving === "running" ? "Resume this subscription?" : "Pause this subscription?"}
          body={
            moving === "running"
              ? holds
                ? `${s.name} releases its held exchanges and starts processing again.`
                : `${s.name} reads as running again. Its calls and runs never stopped for the pause.`
              : `${s.name} keeps accepting work but ${holding} until you resume it.`
          }
          confirmLabel={moving === "running" ? "Resume" : "Pause"}
          confirmDisabled={!canOperate}
          onConfirm={async () => {
            await pause.mutateAsync(moving === "paused");
          }}
          onClose={() => setMoving(null)}
        />
      )}

      {/* Into or out of Off is the enabled switch, with the pause toggled alongside
          when the state asked for needs it: Off to Running releases anything still
          held from before, Off to Paused holds first so nothing slips through between
          the two writes. */}
      {moving !== null && (moving === "off" || runState === "off") && (
        <ConfirmDialog
          title={
            moving === "off"
              ? "Turn this subscription off?"
              : moving === "paused"
                ? "Turn this subscription on, paused?"
                : "Turn this subscription on?"
          }
          body={
            moving === "off" ? (
              <>
                <strong className="font-medium text-ink-800">{s.name}</strong> stops being matched
                and stops being scheduled. Anything that arrives for it while it is off is{" "}
                <strong className="font-medium text-ink-800">not kept</strong>
                {holds && !stepsOnly ? " - pause it instead to hold that work and release it later." : "."}
              </>
            ) : moving === "paused" ? (
              `${s.name} starts being matched and scheduled again, and ${holding} until you resume it.`
            ) : (
              `${s.name} starts being matched and scheduled again.`
            )
          }
          confirmLabel={moving === "off" ? "Turn off" : "Turn on"}
          // Paused on either side of the switch also takes the pause toggle.
          confirmDisabled={!canEdit || (moving !== "off" && paused !== (moving === "paused") && !canOperate)}
          onConfirm={async () => {
            if (moving === "off") {
              await setEnabled.mutateAsync(false);
              return;
            }
            if (moving === "paused" && !paused) await pause.mutateAsync(true);
            await setEnabled.mutateAsync(true);
            if (moving === "running" && paused) await pause.mutateAsync(false);
          }}
          onClose={() => setMoving(null)}
        />
      )}
    </>
  );
}
