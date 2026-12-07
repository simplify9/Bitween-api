import { useState } from "react";
import type { SyncAnswerSettings, SyncErrorDetail } from "../../api";
import { Select, TextInput } from "../ui/forms";
import { ConfirmDialog } from "../ui/overlays";
import {
  ERROR_DETAIL_LABELS,
  SYNC_WAIT_MAX,
  SYNC_WAIT_MIN,
  syncAnswersProblem,
  type InheritedSyncAnswers,
} from "./syncAnswers";

const CHOICES: SyncErrorDetail[] = ["None", "DestinationAnswer", "FullMessage"];

/**
 * How sync gateway calls are answered at one level - a gateway, a partner, or a partner on one
 * gateway. Controlled, with no save of its own: each host saves it with the rest of its page. An empty
 * value follows the level above, and says what that comes to.
 */
export function SyncAnswerFields({
  value,
  onChange,
  inherited,
  canEdit,
  idPrefix,
  showIncludeError = true,
}: {
  value: SyncAnswerSettings;
  onChange: (next: SyncAnswerSettings) => void;
  inherited: InheritedSyncAnswers;
  canEdit: boolean;
  idPrefix: string;
  /** Off on a gateway still answering 400: a failed answer there has no body to carry the error. */
  showIncludeError?: boolean;
}) {
  const wait = inherited.longestWaitSeconds;
  const detail = inherited.errorDetail;
  const problem = syncAnswersProblem(value);
  const [confirmingFull, setConfirmingFull] = useState(false);
  return (
    <div className="max-w-3xl">
      <div className="divide-y divide-ink-100 rounded-lg border border-ink-200">
        {showIncludeError && (
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 px-3 py-2">
            <label
              htmlFor={`${idPrefix}-error-detail`}
              className="cursor-help text-[13px] text-ink-700"
              title="What a failed answer (202, 422 or 502) says about the error, as detail. What the destination answered: its status and its own error body, or that it couldn't be reached - nothing else. Full error message: any error's message, mapping errors too, without the stack trace; values marked secret are masked, others are not. Only on gateways with clear answers."
            >
              Error in failed answers
            </label>
            <Select
              id={`${idPrefix}-error-detail`}
              value={value.errorDetail ?? ""}
              disabled={!canEdit}
              className="max-w-72"
              options={[
                {
                  value: "",
                  label: detail.value ? `${ERROR_DETAIL_LABELS[detail.value]} (as ${detail.from})` : `As ${detail.from}`,
                },
                // The choice the level above already makes isn't offered again, so no two options read the
                // same - unless it is set here already, and then it says so.
                ...CHOICES.filter((c) => c !== detail.value || value.errorDetail === c).map((c) => ({
                  value: c,
                  label: c === detail.value ? `${ERROR_DETAIL_LABELS[c]} (set here)` : ERROR_DETAIL_LABELS[c],
                })),
              ]}
              onChange={(e) => {
                const next = e.target.value === "" ? null : (e.target.value as SyncErrorDetail);
                // The one choice that can hand a partner our own values: asked about first.
                if (next === "FullMessage") setConfirmingFull(true);
                else onChange({ ...value, errorDetail: next });
              }}
            />
          </div>
        )}
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 px-3 py-2">
          <label
            htmlFor={`${idPrefix}-longest-wait`}
            className="cursor-help text-[13px] text-ink-700"
            title={`How long a /sync call waits for its result before answering 202, so the caller checks back later. A caller's Wait-Period can ask for less, never more. ${SYNC_WAIT_MIN} to ${SYNC_WAIT_MAX} seconds; empty follows ${wait.from}.`}
          >
            Longest sync wait
          </label>
          <div className="flex items-center gap-2">
            {/* Empty is a real value - the level above's - so it is drawn as one, with a tag
                saying where it comes from, rather than in placeholder grey, which reads as unset. */}
            <div className="relative w-52">
              <TextInput
                id={`${idPrefix}-longest-wait`}
                type="number"
                min={SYNC_WAIT_MIN}
                max={SYNC_WAIT_MAX}
                value={value.longestWaitSeconds ?? ""}
                disabled={!canEdit}
                aria-invalid={problem ? true : undefined}
                placeholder={wait.value === undefined ? "" : String(wait.value)}
                className={`font-mono ${value.longestWaitSeconds === null ? "pr-32 placeholder:text-ink-800" : ""}`}
                onChange={(e) =>
                  onChange({ ...value, longestWaitSeconds: e.target.value === "" ? null : Number(e.target.value) })
                }
              />
              {value.longestWaitSeconds === null && (
                <span className="pointer-events-none absolute top-1/2 right-2.5 max-w-30 -translate-y-1/2 truncate rounded bg-ink-100 px-1.5 py-0.5 text-[11px] text-ink-600">
                  as {wait.from}
                </span>
              )}
            </div>
            <span className="text-[12px] text-ink-500">seconds</span>
          </div>
        </div>
      </div>
      {problem && <p className="mt-1.5 text-[12px] text-danger-700">{problem}</p>}
      {confirmingFull && (
        <ConfirmDialog
          title="Show partners the full error message?"
          body={
            <div className="space-y-2">
              <p>
                Partners calling /sync will read the message of any failed exchange, mapping errors included. A
                mapping error repeats the document it built, with partner and global values written in.
              </p>
              <p>
                Values marked secret are replaced with ••••. Other values are shown as they are. The stack trace is
                never sent.
              </p>
            </div>
          }
          confirmLabel="Show the full message"
          confirmVariant="primary"
          onConfirm={async () => onChange({ ...value, errorDetail: "FullMessage" })}
          onClose={() => setConfirmingFull(false)}
        />
      )}
    </div>
  );
}
