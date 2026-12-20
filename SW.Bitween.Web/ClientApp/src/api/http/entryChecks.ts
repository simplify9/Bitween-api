import type { ApiClient } from "../client";
import type {
  CallerChecks,
  CheckRule,
  CheckRulesMode,
  EntryChecks,
  EntryChecksTestResult,
  EntryKind,
} from "../types";
import { type RawMatchSpec, toMatchGroup, toRawMatchExpression } from "./matchExpression";
import { post } from "./request";

export interface RawCheckRule {
  expression?: RawMatchSpec | null;
  message?: string | null;
}
export interface RawEntryChecks {
  schemaCheck?: boolean | null;
  rules?: RawCheckRule[] | null;
}
export interface RawCallerChecks {
  schemaCheck?: boolean | null;
  rulesMode?: CheckRulesMode | number | null;
  rules?: RawCheckRule[] | null;
}

const MODES: CheckRulesMode[] = ["Same", "Add", "Replace", "None"];

const toRule = (r: RawCheckRule): CheckRule => ({ expression: toMatchGroup(r.expression ?? null), message: r.message ?? "" });
const ruleBody = (r: CheckRule) => ({ expression: toRawMatchExpression(r.expression), message: r.message.trim() || null });

/** None stored reads as the default: the schema on, no rules. */
export const toEntryChecks = (raw: RawEntryChecks | null | undefined): EntryChecks => ({
  schemaCheck: raw?.schemaCheck ?? true,
  rules: (raw?.rules ?? []).map(toRule),
});
export const entryChecksBody = (c: EntryChecks) => ({ schemaCheck: c.schemaCheck, rules: c.rules.map(ruleBody) });

export const toCallerChecks = (raw: RawCallerChecks | null | undefined): CallerChecks => ({
  schemaCheck: raw?.schemaCheck ?? null,
  rulesMode: typeof raw?.rulesMode === "number" ? (MODES[raw.rulesMode] ?? "Same") : (raw?.rulesMode ?? "Same"),
  rules: (raw?.rules ?? []).map(toRule),
});
export const callerChecksBody = (c: CallerChecks) => ({
  schemaCheck: c.schemaCheck,
  rulesMode: c.rulesMode,
  rules: c.rulesMode === "Add" || c.rulesMode === "Replace" ? c.rules.map(ruleBody) : [],
});

export const entryCheckMethods = {
  testEntryChecks: (input: {
    entryKind: EntryKind;
    entryId: number;
    partnerId: number | null;
    data: string;
    checks: EntryChecks | null;
    callerChecks: CallerChecks | null;
  }) =>
    post<EntryChecksTestResult>("/entrychecks", {
      entryKind: input.entryKind,
      entryId: input.entryId,
      partnerId: input.partnerId,
      data: input.data,
      checks: input.checks && entryChecksBody(input.checks),
      callerChecks: input.callerChecks && callerChecksBody(input.callerChecks),
    }),
  async saveEntryChecks(entryKind: EntryKind, entryId: number, checks: EntryChecks) {
    await post("/entrychecks/save", { entryKind, entryId, checks: entryChecksBody(checks) });
  },
} satisfies Partial<ApiClient>;
