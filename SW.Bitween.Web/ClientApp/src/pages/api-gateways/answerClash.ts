import type { ApiGatewayDetail, ApiGatewayRoute } from "../../api";
import type { RouteDraft } from "../bus-gateways/studio/model";

/** Another route already answering some of a route's callers on /sync. */
export interface AnswerClash {
  route: ApiGatewayRoute;
  /** Callers both would answer. */
  shared: string[];
  /** Callers only the other route answers, who lose their answer if this one takes it. */
  alsoLoses: string[];
}

/** The callers a route is for: the named ones, or every caller sending its type. */
const served = (g: ApiGatewayDetail, callers: number[], typeId: number | null) =>
  callers.length === 0
    ? g.callers.filter((c) => c.informationTypeId === typeId)
    : g.callers.filter((c) => callers.includes(c.partnerId));

/**
 * The running routes that already answer a caller this route would answer. Empty unless the
 * route answers and runs. Mirrors the server's check, so the clash shows before Save.
 */
export function answerClashes(
  g: ApiGatewayDetail,
  routeId: number | "new",
  draft: RouteDraft,
  typeId: number | null,
): AnswerClash[] {
  if (!draft.answersCaller || draft.inactive) return [];
  const mine = served(g, draft.callers, typeId);
  const mineIds = new Set(mine.map((c) => c.partnerId));
  return g.routes
    .filter((r) => r.id !== routeId && r.answersCaller && !r.inactive)
    .flatMap((r) => {
      const theirs = served(g, r.callers, r.informationTypeId);
      const twins = draft.callers.length === 0 && r.callers.length === 0 && r.informationTypeId === typeId;
      const shared = theirs.filter((c) => mineIds.has(c.partnerId)).map((c) => c.partnerName);
      if (!twins && shared.length === 0) return [];
      return [{
        route: r,
        shared: shared.length ? shared : ["every caller of this type"],
        alsoLoses: theirs.filter((c) => !mineIds.has(c.partnerId)).map((c) => c.partnerName),
      }];
    });
}

/** A route's name on screen: its own, or its subscription's. */
export const routeLabel = (r: ApiGatewayRoute) => r.name?.trim() || r.subscriptionName;

/** "Aramex", "Aramex and Acme", "Aramex, Acme and DHL". */
export const andList = (names: string[]) =>
  names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
