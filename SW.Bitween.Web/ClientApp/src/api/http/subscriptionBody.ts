import type { InlineSubscriptionDraft, NewResponseSubscriptionDraft, Schedule, ThenStep } from "../types";
import { toMatchGroup, toRawMatchExpression, type RawMatchSpec } from "./matchExpression";

/**
 * The subscription wire shape, in the one place both the subscription endpoints and
 * the gateway endpoints can reach.
 *
 * It lives here rather than in `subscriptions.ts` because `gateways.ts` needs it too,
 * and `subscriptions.ts` already imports `gateways.ts` - putting it there would make
 * that cycle mutual.
 */

export interface RawKeyAndValue {
  key: string;
  value: string;
}

export interface RawSchedule {
  recurrence: Schedule["recurrence"];
  days: number;
  hours: number;
  minutes: number;
  backwards: boolean;
}

export const toKvArray = (record: Record<string, string>): RawKeyAndValue[] =>
  Object.entries(record).map(([key, value]) => ({ key, value }));

export interface RawThenStep {
  id?: number | null;
  name?: string | null;
  subscriptionId: number;
  subscriptionName?: string | null;
  passOn?: string | null;
  matchExpression?: RawMatchSpec | null;
  partnerId?: number | null;
  fallback?: boolean | null;
}

export const toThenSteps = (raw: RawThenStep[] | null | undefined): ThenStep[] =>
  (raw ?? []).map((s) => ({
    id: s.id ?? null,
    name: s.name ?? null,
    subscriptionId: s.subscriptionId,
    passOn: s.passOn === "Original" ? "Original" : "Reply",
    matchExpression: toMatchGroup(s.matchExpression ?? null),
    partnerId: s.partnerId ?? null,
    fallback: s.fallback ?? false,
  }));

/**
 * The steps as the API takes them. A step whose response subscription is still being defined
 * sends it as `newSubscription`, and the save creates it.
 */
export const thenBody = (steps: ThenStep[]) =>
  steps.map((s) => ({
    id: s.id,
    name: s.name?.trim() || null,
    subscriptionId: s.newSubscription ? 0 : s.subscriptionId,
    passOn: s.passOn,
    matchExpression: toRawMatchExpression(s.matchExpression),
    partnerId: s.partnerId,
    fallback: s.fallback,
    newSubscription: newResponseSubscriptionBody(s.newSubscription),
  }));

export const toRawSchedules = (schedules: Schedule[]): RawSchedule[] =>
  schedules.map((s) => ({
    recurrence: s.recurrence,
    days: s.days,
    hours: s.hours,
    minutes: s.minutes,
    backwards: s.backwards,
  }));

/**
 * A subscription defined on a gateway's canvas, in the shape the gateway endpoints
 * take. No `documentId`: a bus gateway imposes its own, and the API-gateway caller
 * adds the one its picker chose.
 */
export const inlineSubscriptionBody = (d: InlineSubscriptionDraft): Record<string, unknown> => ({
  name: d.name.trim(),
  inactive: !d.enabled,
  workGroupId: d.workGroupId,
  retryPolicyId: d.retryPolicyId,
  customRetryPolicy: null,
  receiverId: d.receiverId,
  receiverProperties: toKvArray(d.receiverProperties),
  validatorId: d.validatorId,
  validatorProperties: toKvArray(d.validatorProperties),
  mapperId: d.mapperId,
  mapperProperties: toKvArray(d.mapperProperties),
  handlerId: d.handlerId,
  handlerProperties: toKvArray(d.handlerProperties),
  matchExpression: toRawMatchExpression(d.matchExpression),
  schedules: toRawSchedules(d.schedules),
  then: thenBody(d.then),
  responseMessageTypeName: d.responseMessageTypeName,
  runOnBadResponses: d.runOnBadResponses ?? false,
});

/** A response subscription defined on a Then step, carrying the information type it was given. */
export function newResponseSubscriptionBody(d: NewResponseSubscriptionDraft | null | undefined): Record<string, unknown> | null {
  return d ? { ...inlineSubscriptionBody(d), documentId: d.informationTypeId } : null;
}
