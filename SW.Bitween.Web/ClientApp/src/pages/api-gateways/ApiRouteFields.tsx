import type { ApiGatewayDetail } from "../../api";
import { Checkbox, Field, Select } from "../../components/ui/forms";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import type { StudioRouteFieldsProps } from "../bus-gateways/studio/kind";

/**
 * What only a route on an API gateway answers: which callers it is for, whether its result answers
 * them, whether it runs at all, and - for a new one - what its subscription carries.
 */
export function ApiRouteFields({ gateway: g, draft, onChange, disabled, isNew }: StudioRouteFieldsProps<ApiGatewayDetail>) {
  // What its callers send: the types a route here can run.
  const types = [...new Map(g.callers.map((c) => [c.informationTypeId, c.informationTypeName])).entries()];
  const typeId = draft.informationTypeId ?? types[0]?.[0] ?? null;
  const ofType = g.callers.filter((c) => c.informationTypeId === typeId);
  const named = draft.callers.length > 0;

  return (
    <div className="space-y-5">
      {g.callers.length === 0 && (
        <p className="rounded-lg bg-warn-100 px-2.5 py-2 text-[12px] text-warn-700">
          This gateway has no callers yet, so no call reaches any route. Add them under the gateway's Callers.
        </p>
      )}
      <div className="grid max-w-4xl gap-5 sm:grid-cols-2">
        <Field
          label="Carries"
          htmlFor="ag-route-type"
          hint={
            isNew && draft.subscriptionId === null
              ? "What its callers send. The subscription it runs carries this type."
              : "What the subscription it runs carries, and so what its callers send."
          }
        >
          {isNew && types.length > 1 && (draft.subscriptionId === null || draft.subscriptionId < 0) ? (
            <Select
              id="ag-route-type"
              value={typeId === null ? "" : String(typeId)}
              disabled={disabled}
              options={types.map(([id, name]) => ({ value: String(id), label: name }))}
              onChange={(e) => onChange({ informationTypeId: Number(e.target.value), callers: [], subscriptionId: draft.subscriptionId })}
            />
          ) : (
            <p className="py-1.5 text-sm text-ink-800">{types.find(([id]) => id === typeId)?.[1] ?? "-"}</p>
          )}
        </Field>
        <div className="space-y-3 pt-6">
          <Checkbox
            label="Answers the caller"
            description="Its result is what a /sync call from its callers gets back. One route per caller."
            checked={draft.answersCaller}
            disabled={disabled}
            onChange={(e) => onChange({ answersCaller: e.target.checked })}
          />
          <Checkbox
            label="Runs"
            description="Off keeps the route, but it runs nothing."
            checked={!draft.inactive}
            disabled={disabled}
            onChange={(e) => onChange({ inactive: !e.target.checked })}
          />
        </div>
      </div>

      <Field label="Callers" hint="Which of the gateway's callers it is for. Every caller means every caller sending this type, now and added later.">
        <div className="space-y-2.5">
          <SegmentedControl<"every" | "named">
            label="Who the route is for"
            value={named ? "named" : "every"}
            disabled={disabled}
            onChange={(v) => onChange({ callers: v === "every" ? [] : ofType.slice(0, 1).map((c) => c.partnerId) })}
            options={[
              { value: "every", label: "Every caller", title: "Every caller sending this type" },
              { value: "named", label: "Only these", title: "Only the callers ticked below" },
            ]}
          />
          {named && (
            <div className="max-h-48 space-y-1.5 overflow-y-auto rounded-lg border border-ink-200 p-2.5">
              {ofType.length === 0 && <p className="text-[13px] text-ink-500">No caller sends this type.</p>}
              {ofType.map((c) => (
                <Checkbox
                  key={c.partnerId}
                  label={c.partnerName}
                  checked={draft.callers.includes(c.partnerId)}
                  // The last one ticked stays: none ticked would mean every caller, which is the other choice above.
                  disabled={disabled || (draft.callers.length === 1 && draft.callers[0] === c.partnerId)}
                  title={
                    draft.callers.length === 1 && draft.callers[0] === c.partnerId
                      ? "A route for named callers needs one. Pick Every caller to run it for all of them."
                      : undefined
                  }
                  onChange={(e) =>
                    onChange({
                      callers: e.target.checked
                        ? [...draft.callers, c.partnerId]
                        : draft.callers.filter((id) => id !== c.partnerId),
                    })
                  }
                />
              ))}
            </div>
          )}
        </div>
      </Field>
    </div>
  );
}
