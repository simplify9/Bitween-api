import type { AdapterInfo, SubscriptionType } from "../../../api";
import { AGGREGATION_TARGET_DETAIL } from "../../../components/config/aggregationTargets";
import { schedulesSummary } from "../../../lib/schedules";
import { formatDateTime } from "../../../lib/dates";
import { thenStepWhen } from "../../../lib/match";
import type { StageFace } from "./StageRail";
import type { StageId } from "./stages";
import { locationHint, stageDirty, type Draft, type EntryPoint } from "./model";

const labelOf = (catalog: { data: AdapterInfo[] | undefined }, id: string | null) =>
  catalog.data?.find((a) => a.id === id)?.label ?? id;


/**
 * Whether a chosen adapter still has a required property empty.
 *
 * Both create pages gate on this, and it is not cosmetic: creating is two calls
 * - a bare subscription, then the pipeline - so a rejected pipeline leaves an
 * empty subscription behind. Catching what the backend would reject keeps the
 * common path from orphaning one. See backend gap 27.
 */
export const adapterIncomplete = (
  catalog: { data: AdapterInfo[] | undefined },
  adapterId: string | null,
  properties: Record<string, string>,
): boolean => {
  const adapter = catalog.data?.find((a) => a.id === adapterId);
  return !!adapter && adapter.props.some((p) => !p.optional && !properties[p.key]);
};

export interface AdapterCatalogs {
  receivers: { data: AdapterInfo[] | undefined };
  validators: { data: AdapterInfo[] | undefined };
  mappers: { data: AdapterInfo[] | undefined };
  handlers: { data: AdapterInfo[] | undefined };
}

export interface FaceInput {
  type: SubscriptionType;
  draft: Draft;
  catalogs: AdapterCatalogs;
  /** Absent while creating - nothing is saved yet, so no node is "unsaved". */
  saved?: Draft;
  entryPoints?: EntryPoint[];
  /** The viewer may not read the gateways, so an empty list of entry points says nothing. */
  gatewaysUnseen?: boolean;
  /** Bitween's own next-fire computation, for the Schedule node's detail line. */
  nextRunOn?: string | null;
  /** Only ever set on the Schedule node - see `StageFace.fault`. */
  fault?: StageFace["fault"];
  /** Names for the "feed the response into" target, and for the aggregation's source. */
  subscriptionNames?: { id: number; name: string }[];
  /** Aggregation only: whose exchanges it rolls up. Fixed at creation, so not on the draft. */
  aggregationForId?: number | null;
  /**
   * Set while the subscription is being defined and nothing is saved yet. A delivery-less
   * subscription that already exists is a legal thing that records and stops; one being
   * created here cannot be saved without a delivery, so the node has to say so.
   */
  unsaved?: boolean;
}

/**
 * What each node says about itself.
 *
 * Shared by the studio page and the create page on purpose: the two show the
 * same pipeline, and a node that reads one way while building and another way
 * while editing is how the two drift apart.
 */
export function faceOf(stageId: StageId, input: FaceInput): StageFace {
  const { type, draft: d, catalogs, saved, entryPoints = [], nextRunOn, fault, subscriptionNames,
    aggregationForId, unsaved, gatewaysUnseen } = input;
  const dirty = saved ? stageDirty(stageId, d, saved) : false;

  switch (stageId) {
    case "trigger":
      if (type === "Internal")
        return {
          id: stageId,
          dirty,
          title: d.matchExpression ? "Message filter" : "Every document",
          state: d.matchExpression ? "set" : "none",
        };
      if (type === "ApiCall") return { id: stageId, dirty, title: "Direct, called by id", state: "none" };
      if (type === "Response")
        return {
          id: stageId,
          dirty,
          title: entryPoints.length ? `Fed by ${entryPoints.length}` : "Nothing feeds it",
          detail: d.runOnBadResponses ? "good and bad responses" : entryPoints[0]?.name,
          state: entryPoints.length ? "set" : "missing",
        };
      if (gatewaysUnseen && !entryPoints.length)
        return { id: stageId, dirty, title: "Behind a gateway", detail: "which you can't see", state: "none" };
      return {
        id: stageId,
        dirty,
        title: entryPoints.length
          ? `${entryPoints.length} entry point${entryPoints.length === 1 ? "" : "s"}`
          : "Not wired up",
        detail: entryPoints[0]?.name,
        state: entryPoints.length ? "set" : "missing",
      };
    case "source":
      return {
        id: stageId,
        dirty,
        title: labelOf(catalogs.receivers, d.receiverId) ?? "Not configured",
        detail: locationHint(d.receiverProperties),
        state: d.receiverId ? "set" : "missing",
      };
    case "schedule":
      return {
        id: stageId,
        dirty,
        title: d.schedules.length ? schedulesSummary(d.schedules) : "No schedule",
        detail: nextRunOn ? `next ${formatDateTime(nextRunOn)}` : undefined,
        state: d.schedules.length ? "set" : "missing",
        fault,
      };
    case "aggregation": {
      // The source is what the node is *for*, so it is the title even though the only
      // editable half is which file gets collected - an aggregation without a source is
      // not a thing the backend will create.
      const source = subscriptionNames?.find((x) => x.id === aggregationForId)?.name;
      return {
        id: stageId,
        dirty,
        title: source ?? (aggregationForId === null || aggregationForId === undefined ? "No source" : "Deleted subscription"),
        detail: AGGREGATION_TARGET_DETAIL[d.aggregationTarget],
        state: aggregationForId ? "set" : "missing",
        fault,
      };
    }
    case "validation":
      return {
        id: stageId,
        dirty,
        title: labelOf(catalogs.validators, d.validatorId) ?? "Accepts everything",
        detail: locationHint(d.validatorProperties),
        state: d.validatorId ? "set" : "none",
      };
    case "transformation":
      return {
        id: stageId,
        dirty,
        title: labelOf(catalogs.mappers, d.mapperId) ?? "Passes through",
        detail: locationHint(d.mapperProperties),
        state: d.mapperId ? "set" : "none",
      };
    case "delivery":
      // "none", not "missing", once it exists: a subscription that records the document
      // and stops is a legal configuration, and calling a saved one broken would be
      // wrong. While it is still being defined the save is blocked on this, so it is
      // genuinely missing and the node says which node to go to.
      return {
        id: stageId,
        dirty,
        title: labelOf(catalogs.handlers, d.handlerId) ?? (unsaved ? "Needed" : "Stops here"),
        detail: locationHint(d.handlerProperties),
        state: d.handlerId ? "set" : unsaved ? "missing" : "none",
      };
    case "response":
      if (!d.handlerId) return { id: stageId, dirty, title: "Nothing delivered", state: "none" };
      if (d.then.length > 0) {
        const nameOf = (s: (typeof d.then)[number]) =>
          s.name || subscriptionNames?.find((x) => x.id === s.subscriptionId)?.name || "Not picked yet";

        // Each step on a line of its own, with when it runs: what an operator reads the card for.
        const lines = d.then.map(
          // The reply is the usual thing handed on, so only the original file is said.
          (s) => `${nameOf(s)} · ${s.passOn === "Original" ? "original file, " : ""}${thenStepWhen(s)}`,
        );
        if (d.responseMessageTypeName) lines.push(`On the bus as ${d.responseMessageTypeName}`);
        return {
          id: stageId,
          dirty,
          title:
            d.then.length === 1
              ? `${nameOf(d.then[0])}${d.responseMessageTypeName ? " + the bus" : ""}`
              : `${d.then.length} steps${d.responseMessageTypeName ? " + the bus" : ""}`,
          lines,
          state: "set",
        };
      }
      if (d.responseMessageTypeName)
        return {
          id: stageId,
          dirty,
          title: d.responseMessageTypeName,
          detail: "published on the bus",
          state: "set",
        };
      return { id: stageId, dirty, title: "Recorded only", state: "none" };
  }
}
