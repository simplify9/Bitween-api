import {
  FILTER_OPERATORS,
  operatorTakesValue,
  type FilterOperatorName,
  type FilterRule,
} from "../../lib/nativeMapper/types";
import { RowInput, RowSelect } from "./rowControls";

/**
 * A condition on one field: the field, how it is compared, and what with.
 *
 * Shared by a list's filter and a rule's "only when", which are the same condition read in the same
 * scope, so they look the same too. "Is empty" and "has a value" ask about the field alone, so the
 * box for a value goes away for them rather than sitting there unread.
 */
export function ConditionFields({
  condition,
  onChange,
  fieldTitle,
  label,
}: {
  condition: FilterRule;
  onChange: (condition: FilterRule) => void;
  /** Where the field is read from, for its tooltip. */
  fieldTitle: string;
  /** Prefixes each control's accessible name: "Filter", "Condition". */
  label: string;
}) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <RowInput
        className="w-28 font-mono"
        aria-label={`${label} field`}
        placeholder="qty"
        title={fieldTitle}
        value={condition.field}
        onChange={(e) => onChange({ ...condition, field: e.target.value })}
      />
      <RowSelect
        className="w-24"
        aria-label={`${label} comparison`}
        title="= and ≠ compare as text; >, ≥, < and ≤ as numbers. 'Is empty' is a missing field, null or empty text."
        value={condition.operator}
        onChange={(e) => {
          const operator = e.target.value as FilterOperatorName;
          const next: FilterRule = { ...condition, operator };
          if (!operatorTakesValue(operator)) delete next.value;
          onChange(next);
        }}
        options={FILTER_OPERATORS.map((o) => ({ value: o.value, label: o.label }))}
      />
      {operatorTakesValue(condition.operator) && (
        <RowInput
          className="w-24"
          aria-label={`${label} value`}
          placeholder="0"
          value={String(condition.value ?? "")}
          onChange={(e) => onChange({ ...condition, value: e.target.value })}
        />
      )}
    </div>
  );
}
