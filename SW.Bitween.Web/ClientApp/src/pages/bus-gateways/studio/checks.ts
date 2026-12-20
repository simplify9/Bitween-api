import type { CallerChecks, CheckRule, EntryChecks, InformationTypeFormat } from "../../../api";
import type { CheckLine } from "./Canvas";

/** What the rule editor reads a document as: the properties a condition picks from. */
export interface ChecksType {
  id: number | null;
  name: string;
  format?: InformationTypeFormat;
  properties: { key: string; path: string }[];
  hasSchema: boolean;
}

/**
 * The checks that apply, in order, each with where it comes from: the schema (or that it is off, and
 * who switched it off), then the rules - the entry point's, a caller's own, or both, as the caller has them.
 */
export function effectiveCheckLines(
  checks: EntryChecks,
  hasSchema: boolean,
  entryLabel: string,
  caller?: { partnerName: string; checks: CallerChecks } | null,
): CheckLine[] {
  const lines: CheckLine[] = [];
  const schemaOn = caller?.checks.schemaCheck ?? checks.schemaCheck;
  if (hasSchema)
    lines.push(
      schemaOn
        ? { text: "Schema", from: "information type" }
        : { text: "Schema off", from: caller?.checks.schemaCheck === false ? caller.partnerName : entryLabel, off: true },
    );
  const own = checks.rules.map((r, i) => ({ text: r.message.trim() || `Rule ${i + 1}`, from: entryLabel }));
  const theirs = (caller?.checks.rules ?? []).map((r, i) => ({ text: r.message.trim() || `Rule ${i + 1}`, from: caller!.partnerName }));
  const mode = caller?.checks.rulesMode ?? "Same";
  lines.push(...(mode === "Add" ? [...own, ...theirs] : mode === "Replace" ? theirs : mode === "None" ? [] : own));
  return lines;
}

/** A rule needs a condition; the server refuses one without. */
export const rulesMissing = (rules: CheckRule[]) =>
  rules.some((r) => !r.expression || r.expression.children.length === 0) ? ["a condition for every rule"] : [];

