import type { MatchGroup, MatchNode } from "../api";

/**
 * Human-readable summary of a message filter, e.g.
 * `Store is CR-114 and Status is one of SHIPPED, DELIVERED`.
 * null (or an empty group) means the filter matches everything.
 */
export const matchSummary = (expr: MatchGroup | null): string => {
  if (!expr || expr.children.length === 0) return "All messages";
  return nodeSummary(expr, true);
};

const nodeSummary = (node: MatchNode, topLevel = false): string => {
  if ("children" in node && node.children.length === 0) return "(anything)";
  if ("path" in node) {
    if (node.op === "exists") return `${node.path} has a value`;
    if (node.op === "notExists") return `${node.path} has no value`;
    const verb =
      node.values.length > 1 ? (node.op === "oneOf" ? "is one of" : "is none of") : node.op === "oneOf" ? "is" : "is not";
    return `${node.path} ${verb} ${node.values.join(", ")}`;
  }
  const joined = node.children.map((c) => nodeSummary(c)).join(node.op === "and" ? " and " : " or ");
  return topLevel || node.children.length < 2 ? joined : `(${joined})`;
};

/** An empty starting group for filter editors. */
export const emptyMatchGroup = (): MatchGroup => ({ op: "and", children: [] });

/** The same, with JSONPath's `$.` taken off each path: how a condition reads on a card. */
export const conditionSummary = (expr: MatchGroup | null): string => {
  const strip = (node: MatchNode): MatchNode =>
    "path" in node ? { ...node, path: node.path.replace(/^\$\.?/, "") } : { ...node, children: node.children.map(strip) };
  return matchSummary(expr && (strip(expr) as MatchGroup));
};

/** A condition split for a card: one line per top-level clause, and whether all or any must hold. */
export interface ConditionLines {
  /** "all of" / "any of" when there are several lines; null for one line or none. */
  joiner: "all of" | "any of" | null;
  /** Empty when the filter matches everything. */
  lines: string[];
}

/** Paths read without JSONPath's `$.` unless a caller names them better. */
const stripPath = (path: string) => path.replace(/^\$\.?/, "");

export const conditionLines = (expr: MatchGroup | null, pathName: (path: string) => string = stripPath): ConditionLines => {
  if (!expr || expr.children.length === 0) return { joiner: null, lines: [] };
  const rename = (node: MatchNode): MatchNode =>
    "path" in node ? { ...node, path: pathName(node.path) } : { ...node, children: node.children.map(rename) };
  let group = rename(expr) as MatchGroup;
  // A group holding only one group says nothing of its own: read the inner one.
  while (group.children.length === 1 && !("path" in group.children[0])) group = group.children[0] as MatchGroup;
  return {
    joiner: group.children.length > 1 ? (group.op === "and" ? "all of" : "any of") : null,
    lines: group.children.map((c) => nodeSummary(c)),
  };
};

/** When a Then step runs, in a few words: its condition, "otherwise" for the fallback, or "every time". */
export const thenStepWhen = (step: { fallback?: boolean; matchExpression: MatchGroup | null }): string =>
  step.fallback
    ? "when no other step ran"
    : step.matchExpression && step.matchExpression.children.length > 0
      ? `when ${conditionSummary(step.matchExpression)}`
      : "every time";
