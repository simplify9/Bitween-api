import type { GatewayAnswer, GatewayAnswerSettings } from "../../api";
import { Checkbox, Field, TextInput } from "../../components/ui/forms";

const statusOk = (s: number) => Number.isInteger(s) && s >= 200 && s <= 599;

const KINDS = [
  {
    key: "noRoute",
    label: "No route runs",
    hint: "No route is for this caller, or none's condition matches. The call is still kept, in Exchanges.",
  },
  {
    key: "unanswered",
    label: "No route answers the caller",
    hint: "Routes ran, but none is marked to answer this caller. A /sync call gets this at once; the routes still run.",
  },
] as const;

/**
 * The two answers a gateway's routes don't give: a status and an optional body each. Unset follows
 * the level above - a caller's follow the gateway's, the gateway's the defaults.
 */
export function GatewayAnswerFields({
  value,
  onChange,
  inherited,
  canEdit,
  idPrefix,
}: {
  value: GatewayAnswerSettings;
  onChange: (next: GatewayAnswerSettings) => void;
  /** What applies while one is unset, in words, e.g. "422 {"error":"NO_ROUTE"} (default)". */
  inherited: Record<keyof GatewayAnswerSettings, string>;
  canEdit: boolean;
  idPrefix: string;
}) {
  const set = (key: keyof GatewayAnswerSettings, answer: GatewayAnswer | null) => onChange({ ...value, [key]: answer });
  return (
    <div className="space-y-4">
      {KINDS.map((k) => {
        const answer = value[k.key];
        return (
          <div key={k.key} className="space-y-2">
            <Checkbox
              label={k.label}
              description={answer ? k.hint : `${k.hint} Now: ${inherited[k.key]}.`}
              checked={answer !== null}
              disabled={!canEdit}
              onChange={(e) =>
                set(k.key, e.target.checked ? { status: k.key === "noRoute" ? 422 : 202, body: null } : null)
              }
            />
            {answer && (
              <div className="grid gap-3 pl-6.5 sm:grid-cols-[8rem_1fr]">
                <Field
                  label="Status"
                  htmlFor={`${idPrefix}-${k.key}-status`}
                  error={statusOk(answer.status) ? undefined : "An HTTP status, 200 to 599."}
                >
                  <TextInput
                    id={`${idPrefix}-${k.key}-status`}
                    type="number"
                    min={200}
                    max={599}
                    value={Number.isNaN(answer.status) ? "" : answer.status}
                    disabled={!canEdit}
                    title="The HTTP status the caller gets, 200 to 599."
                    onChange={(e) => set(k.key, { ...answer, status: e.target.value === "" ? NaN : Number(e.target.value) })}
                  />
                </Field>
                <Field label="Body" htmlFor={`${idPrefix}-${k.key}-body`}>
                  <TextInput
                    id={`${idPrefix}-${k.key}-body`}
                    value={answer.body ?? ""}
                    disabled={!canEdit}
                    className="font-mono"
                    maxLength={4000}
                    placeholder={k.key === "unanswered" ? "Empty: the exchange id" : "Empty: no body"}
                    title="Sent as JSON when it starts with { or [, as text otherwise."
                    onChange={(e) => set(k.key, { ...answer, body: e.target.value || null })}
                  />
                </Field>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
