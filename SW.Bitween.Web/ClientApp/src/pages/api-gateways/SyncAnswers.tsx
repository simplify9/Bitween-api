import type { GatewayFailureAnswer } from "../../api";
import { Button } from "../../components/ui/basics";
import { Checkbox } from "../../components/ui/forms";

type Answer = { status: string; title: string; detail: string; tip: string; warn?: boolean };

const DELIVERED: Answer = {
  status: "200",
  title: "Delivered",
  detail: "The body is the destination's reply.",
  tip: "When the destination sent no reply, the body is the exchange id.",
};

const REFUSED: Answer = {
  status: "400",
  title: "Refused",
  detail: "The body is the destination's own error.",
  tip: "Whatever 4xx the destination answered, the caller gets 400 with the destination's body. A document that doesn't match its information type's schema also gets 400, with the list of mismatches, before anything is sent.",
};

const WAIT_ENDED =
  "When the wait ran out before a result, the body is empty and the exchange id is in the Location header.";

/** What a /sync call answers, by the gateway's failure setting. Mirrors GatewayController.WaitAsync. */
const ANSWERS: Record<GatewayFailureAnswer, Answer[]> = {
  Accurate: [
    DELIVERED,
    REFUSED,
    {
      status: "202",
      title: "Not done yet",
      detail: "Bitween has it. Don't send it again.",
      tip: `"status": "retrying" with nextAttemptOn when a retry is scheduled. "status": "held" when the destination has failed past its retry budget and Bitween waits for it to recover. ${WAIT_ENDED}`,
    },
    {
      status: "422",
      title: "Couldn't be mapped",
      detail: "Not retried. Fix the data and send it again.",
      tip: "The document couldn't be turned into what the destination takes, so nothing was sent. The body has the exchange id and a short reason.",
    },
    {
      status: "502",
      title: "Delivery failed",
      detail: "Not retried.",
      tip: "The destination was down, answered 5xx or didn't answer in time, and no retry is scheduled. The body has the exchange id; the full error is on the exchange.",
    },
  ],
  Legacy: [
    DELIVERED,
    REFUSED,
    {
      status: "400",
      title: "Delivery failed",
      detail: "No detail, even when it will be retried.",
      tip: "ASP.NET's default Bad Request body, whatever went wrong: a destination that was down, a mapping error, or a retry Bitween will deliver later.",
      warn: true,
    },
    {
      status: "202",
      title: "Not done yet",
      detail: "The wait ran out. Bitween is still on it.",
      tip: WAIT_ENDED,
    },
  ],
};

/**
 * What a partner calling /sync gets back, on the gateway's own page so it can be handed to a
 * partner. A gateway still on the 400 every gateway used to answer gets a one-click way off it.
 */
export function SyncAnswers({
  mode,
  canEdit,
  onSwitch,
  includeErrorDetail,
  onIncludeErrorDetail,
}: {
  mode: GatewayFailureAnswer;
  canEdit: boolean;
  onSwitch: () => void;
  includeErrorDetail: boolean;
  onIncludeErrorDetail: (on: boolean) => void;
}) {
  return (
    <div className="mt-4 border-t border-ink-100 pt-4">
      <p
        className="mb-2 cursor-help text-[11px] font-medium tracking-wide text-ink-500 uppercase"
        title="Every answer about a delivery carries the exchange id in the Bitween-Exchange-Id header, so a partner can quote it. /async answers 202 at once."
      >
        What /sync answers
      </p>

      {mode === "Legacy" && (
        <div className="mb-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-lg border border-warn-300 bg-warn-100/50 px-3 py-2">
          <p className="text-[12px] text-warn-700">
            A failed delivery answers 400 with no detail, as gateways did before. Partners can't tell a
            wrong document from a destination that was down and will get it later.
          </p>
          {canEdit && (
            <Button size="sm" className="shrink-0" onClick={onSwitch}>
              Switch to clear answers
            </Button>
          )}
        </div>
      )}

      <dl
        aria-label="What /sync answers"
        className={`grid gap-2 sm:grid-cols-2 ${mode === "Legacy" ? "lg:grid-cols-4" : "lg:grid-cols-5"}`}
      >
        {ANSWERS[mode].map((a) => (
          <div
            key={a.status + a.title}
            title={a.tip}
            className={`cursor-help rounded-lg border px-3 py-2 ${a.warn ? "border-warn-300 bg-warn-100/50" : "border-ink-200"}`}
          >
            <dt className="flex items-baseline gap-2 text-[13px]">
              <span className={`font-mono font-semibold ${a.warn ? "text-warn-700" : "text-ink-800"}`}>{a.status}</span>
              <span className="font-medium text-ink-800">{a.title}</span>
            </dt>
            <dd className="mt-0.5 text-[12px] text-ink-500">{a.detail}</dd>
          </div>
        ))}
      </dl>

      {/* Clear answers only: a 400 with no body has nowhere to carry it. */}
      {mode === "Accurate" && (
        <div
          className="mt-3"
          title="Off, a partner gets the exchange id and a short reason, and asks you for the rest. On, it can read what went wrong itself - but the message can name the destination's address and repeat what it answered."
        >
          <Checkbox
            label="Include the error in failed answers"
            description="Adds detail to 202, 422 and 502: the error's message, without the stack trace. For an HTTP destination, its status and its own error body."
            checked={includeErrorDetail}
            disabled={!canEdit}
            onChange={(e) => onIncludeErrorDetail(e.target.checked)}
          />
        </div>
      )}
    </div>
  );
}
