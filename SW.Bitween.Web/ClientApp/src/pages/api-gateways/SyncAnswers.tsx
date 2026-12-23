import type { GatewayFailureAnswer } from "../../api";
import { Button } from "../../components/ui/basics";
import type { ReactNode } from "react";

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
  detail: "The destination's own error, or what the checks found wrong.",
  tip: "Whatever 4xx the destination answered, the caller gets 400 with the destination's body - except 408 and 429, which mean \"not now\" and count as a failed delivery: 202 when a retry is scheduled, else 502. A call the checks refuse also gets 400, before anything is sent: SCHEMA_MISMATCH with what doesn't match its information type's schema, or CHECKS_FAILED with each rule's message.",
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
  children,
}: {
  mode: GatewayFailureAnswer;
  canEdit: boolean;
  onSwitch: () => void;
  /** The gateway's own sync answers, under the list they shape. */
  children?: ReactNode;
}) {
  return (
    <div>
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

      {/* One dense row per answer: status, what it means, what to do. The detail is on hover. */}
      <dl aria-label="What /sync answers" className="divide-y divide-ink-100 rounded-lg border border-ink-200">
        {ANSWERS[mode].map((a) => (
          <div
            key={a.status + a.title}
            title={a.tip}
            className={`grid cursor-help grid-cols-[2.5rem_minmax(0,9rem)_minmax(0,1fr)] items-baseline gap-x-3 px-3 py-1.5 ${a.warn ? "bg-warn-100/50" : ""}`}
          >
            <dt className={`font-mono text-[13px] font-semibold ${a.warn ? "text-warn-700" : "text-ink-800"}`}>{a.status}</dt>
            <dd className="text-[13px] font-medium text-ink-800">{a.title}</dd>
            <dd className="text-[12px] text-ink-500">{a.detail}</dd>
          </div>
        ))}
      </dl>

      {children && (
        <div className="mt-3">
          <p className="mb-1.5 text-[12px] text-ink-500">
            For every partner calling this gateway. A partner can set its own, on its page or as a caller here.
          </p>
          {children}
        </div>
      )}
    </div>
  );
}
