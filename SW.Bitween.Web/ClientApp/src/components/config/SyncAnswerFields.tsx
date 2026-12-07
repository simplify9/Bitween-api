import type { SyncAnswerSettings } from "../../api";
import { Select, TextInput } from "../ui/forms";
import { SYNC_WAIT_MAX, SYNC_WAIT_MIN, syncAnswersProblem, type InheritedSyncAnswers } from "./syncAnswers";

const onOff = (b?: boolean) => (b === undefined ? "" : b ? ": on" : ": off");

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
  const problem = syncAnswersProblem(value);
  return (
    <div className="max-w-3xl">
      <div className="divide-y divide-ink-100 rounded-lg border border-ink-200">
        {showIncludeError && (
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 px-3 py-2">
            <label
              htmlFor={`${idPrefix}-include-error`}
              className="cursor-help text-[13px] text-ink-700"
              title="A failed answer (202, 422 or 502) also carries detail: the error's message, without the stack trace. For an HTTP destination, its status and its own error body, which can name its address. Only on gateways with clear answers."
            >
              Include the error in failed answers
            </label>
            <Select
              id={`${idPrefix}-include-error`}
              value={value.includeErrorDetail === null ? "" : String(value.includeErrorDetail)}
              disabled={!canEdit}
              className="max-w-64"
              options={[
                { value: "", label: `As ${inherited.includeErrorDetail.from}${onOff(inherited.includeErrorDetail.value)}` },
                { value: "true", label: "On" },
                { value: "false", label: "Off" },
              ]}
              onChange={(e) =>
                onChange({ ...value, includeErrorDetail: e.target.value === "" ? null : e.target.value === "true" })
              }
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
    </div>
  );
}
