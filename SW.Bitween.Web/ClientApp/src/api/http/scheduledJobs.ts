import { toEntryChecks, type RawEntryChecks } from "./entryChecks";
import type { ApiClient } from "../client";
import type { NoRouteAction, ScheduledJob, ScheduledJobInput, ScheduledJobRouteInput } from "../types";
import { toMatchGroup, toRawMatchExpression, type RawMatchSpec } from "./matchExpression";
import {
  inlineSubscriptionBody,
  toKvArray,
  toRawSchedules,
  toThenSteps,
  type RawKeyAndValue,
  type RawSchedule,
  type RawThenStep,
} from "./subscriptionBody";
import { get, post, request } from "./request";

/** ScheduledJobRow in SW.Bitween.Sdk/Model/ScheduledJob.cs. */
interface RawScheduledJob {
  id: number;
  name: string;
  documentId: number;
  receiverId: string | null;
  receiverVersion: string | null;
  receiverProperties: RawKeyAndValue[] | null;
  dataSourceId: number | null;
  schedules: RawSchedule[] | null;
  inactive: boolean;
  whenNoRoute: NoRouteAction | number;
  checks?: RawEntryChecks | null;
  receiveOn: string | null;
  isRunning: boolean;
  consecutiveFailures: number;
  lastException: string | null;
  routes: RawScheduledJobRoute[] | null;
}
interface RawScheduledJobRoute {
  id: number;
  name: string | null;
  subscriptionId: number;
  subscriptionName: string | null;
  namePattern: string | null;
  matchExpression: RawMatchSpec | null;
  partnerId: number | null;
  partnerName: string | null;
  partnerMatch?: { partnerProperty: string | null; documentProperty: string | null } | null;
  fallback: boolean;
  inactive: boolean;
  ownMapping?: boolean;
  mapperId?: string | null;
  handlerId?: string | null;
  deliveryTarget?: string | null;
  responseMessageTypeName?: string | null;
  then?: RawThenStep[] | null;
}

const NO_ROUTE: NoRouteAction[] = ["Leave", "Drop", "Fail"];

// An empty value is "not set": kept out, so a cleared field compares equal to one never set.
const toRecord = (kvs: RawKeyAndValue[] | null): Record<string, string> =>
  Object.fromEntries((kvs ?? []).filter((kv) => kv.value !== "").map((kv) => [kv.key, kv.value]));

const toScheduledJob = (raw: RawScheduledJob): ScheduledJob => ({
  id: raw.id,
  name: raw.name,
  informationTypeId: raw.documentId,
  receiverId: raw.receiverId,
  receiverVersion: raw.receiverVersion ?? null,
  receiverProperties: toRecord(raw.receiverProperties),
  dataSourceId: raw.dataSourceId ?? null,
  schedules: (raw.schedules ?? []).map((s) => ({ ...s })),
  inactive: raw.inactive,
  whenNoRoute: typeof raw.whenNoRoute === "number" ? (NO_ROUTE[raw.whenNoRoute] ?? "Leave") : raw.whenNoRoute,
  checks: toEntryChecks(raw.checks),
  nextReceiveOn: raw.receiveOn ?? null,
  isRunning: raw.isRunning,
  consecutiveFailures: raw.consecutiveFailures,
  lastException: raw.lastException ?? null,
  routes: (raw.routes ?? []).map((r) => ({
    id: r.id,
    name: r.name ?? null,
    subscriptionId: r.subscriptionId,
    subscriptionName: r.subscriptionName ?? "",
    namePattern: r.namePattern ?? null,
    matchExpression: toMatchGroup(r.matchExpression),
    partnerId: r.partnerId,
    partnerName: r.partnerName,
    partnerMatch: r.partnerMatch
      ? { partnerProperty: r.partnerMatch.partnerProperty ?? "", documentProperty: r.partnerMatch.documentProperty ?? "" }
      : null,
    fallback: r.fallback,
    inactive: r.inactive,
    ownMapping: r.ownMapping ?? false,
    mapperId: r.mapperId ?? null,
    handlerId: r.handlerId ?? null,
    deliveryTarget: r.deliveryTarget ?? null,
    then: toThenSteps(r.then).map((t, i) => ({ ...t, subscriptionName: r.then![i].subscriptionName ?? `Subscription ${t.subscriptionId}` })),
    responseMessageTypeName: r.responseMessageTypeName ?? null,
  })),
});

const jobBody = (input: ScheduledJobInput) => ({
  name: input.name,
  documentId: input.informationTypeId,
  receiverId: input.receiverId,
  receiverVersion: input.receiverVersion,
  receiverProperties: toKvArray(input.receiverProperties),
  dataSourceId: input.dataSourceId,
  schedules: toRawSchedules(input.schedules),
  inactive: input.inactive,
  whenNoRoute: input.whenNoRoute,
});

const routeBody = (input: ScheduledJobRouteInput) => ({
  // `newIntegration` is the wire name, as on the gateways' routes.
  ...(input.newSubscription
    ? { newIntegration: inlineSubscriptionBody(input.newSubscription) }
    : { subscriptionId: input.subscriptionId }),
  name: input.name,
  namePattern: input.namePattern?.trim() || null,
  matchExpression: input.fallback ? null : toRawMatchExpression(input.matchExpression),
  partnerId: input.partnerId,
  partnerMatch: input.partnerMatch,
  fallback: input.fallback,
  inactive: input.inactive,
});

export const scheduledJobMethods = {
  async listScheduledJobs(): Promise<ScheduledJob[]> {
    return (await get<RawScheduledJob[]>("/scheduledjobs")).map(toScheduledJob);
  },

  async getScheduledJob(id: number): Promise<ScheduledJob> {
    return toScheduledJob(await get<RawScheduledJob>(`/scheduledjobs/${id}`));
  },

  /** The new job's id. */
  async createScheduledJob(input: ScheduledJobInput): Promise<number> {
    return post<number>("/scheduledjobs", jobBody(input));
  },

  async updateScheduledJob(id: number, input: ScheduledJobInput): Promise<void> {
    await post(`/scheduledjobs/${id}`, jobBody(input));
  },

  async deleteScheduledJob(id: number): Promise<void> {
    await request(`/scheduledjobs/${id}`, { method: "DELETE" });
  },

  async receiveScheduledJobNow(id: number): Promise<void> {
    await post(`/scheduledjobs/${id}/receivenow`, {});
  },

  async clearScheduledJobRunning(id: number): Promise<void> {
    await post(`/scheduledjobs/${id}/clearrunning`, {});
  },

  async addScheduledJobRoute(id: number, input: ScheduledJobRouteInput): Promise<void> {
    await post(`/scheduledjobs/${id}/addroute`, routeBody(input));
  },

  async updateScheduledJobRoute(id: number, routeId: number, input: ScheduledJobRouteInput): Promise<void> {
    // Empty clears the name: the endpoint reads a missing one as "keep".
    await post(`/scheduledjobs/${id}/updateroute`, { ...routeBody(input), routeId, name: input.name ?? "" });
  },

  async removeScheduledJobRoute(id: number, routeId: number): Promise<void> {
    await post(`/scheduledjobs/${id}/removeroute`, { routeId });
  },
} satisfies Partial<ApiClient>;
