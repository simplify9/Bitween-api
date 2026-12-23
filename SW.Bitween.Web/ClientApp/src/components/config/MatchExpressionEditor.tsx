import { Plus, Trash2 } from "lucide-react";
import { Link } from "react-router";
import type { InformationTypeFormat, MatchCondition, MatchGroup, MatchNode } from "../../api";
import { useSessionCan } from "../../auth/useSessionCan";
import { formatLabel, readsContent } from "../../lib/informationTypeFormat";
import { matchSummary } from "../../lib/match";
import { Button, ProblemText } from "../ui/basics";
import { Select } from "../ui/forms";

const emptyCondition = (path: string): MatchCondition => ({ op: "oneOf", path, values: [] });

function ConditionRow({
  condition,
  properties,
  disabled,
  onChange,
  onRemove,
}: {
  condition: MatchCondition;
  properties: { key: string; path: string }[];
  disabled: boolean;
  onChange: (c: MatchCondition) => void;
  onRemove: () => void;
}) {
  // exists / notExists look at the path alone: no values to type.
  const checksValues = condition.op === "oneOf" || condition.op === "notOneOf";
  // A condition can test a path no promoted property carries - an array path, say, set from a
  // config file. Left out of the options, the select showed an empty box over a working filter.
  const unlisted = !properties.some((p) => p.path === condition.path);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Select
        aria-label="Property"
        value={condition.path}
        disabled={disabled}
        onChange={(e) => onChange({ ...condition, path: e.target.value })}
        options={[
          ...(unlisted ? [{ value: condition.path, label: condition.path.replace(/^\$\.?/, "") }] : []),
          ...properties.map((p) => ({ value: p.path, label: p.key })),
        ]}
        title={unlisted ? `${condition.path} - a path, not one of this type's promoted properties` : condition.path}
        className="!w-40"
      />
      <Select
        aria-label="Operator"
        value={condition.op}
        disabled={disabled}
        onChange={(e) => onChange({ ...condition, op: e.target.value as MatchCondition["op"] })}
        options={[
          { value: "oneOf", label: "is one of" },
          { value: "notOneOf", label: "is none of" },
          { value: "exists", label: "has a value" },
          { value: "notExists", label: "has no value" },
        ]}
        title="Has no value: the property is missing, null or blank in the message. Has a value: the opposite."
        className="!w-32"
      />
      {checksValues && (
        <input
          aria-label="Values"
          value={condition.values.join(", ")}
          disabled={disabled}
          placeholder="values, comma separated"
          onChange={(e) =>
            onChange({ ...condition, values: e.target.value.split(",").map((v) => v.trim()).filter(Boolean) })
          }
          className="h-9.5 min-w-40 flex-1 rounded-lg border border-ink-200 bg-white px-3 font-mono text-xs text-ink-900 placeholder:font-sans placeholder:text-sm placeholder:text-ink-400 focus:border-focus-400 focus:ring-2 focus:ring-focus-100 focus:outline-none disabled:bg-ink-50"
        />
      )}
      {!disabled && (
        <button
          onClick={onRemove}
          aria-label="Remove condition"
          className="rounded-md p-1.5 text-ink-500 hover:bg-danger-50 hover:text-danger-700"
        >
          <Trash2 className="size-3.5" />
        </button>
      )}
    </div>
  );
}

function GroupCard({
  group,
  properties,
  disabled,
  depth,
  onChange,
  onRemove,
}: {
  group: MatchGroup;
  properties: { key: string; path: string }[];
  disabled: boolean;
  depth: number;
  onChange: (g: MatchGroup) => void;
  onRemove?: () => void;
}) {
  const setChild = (index: number, node: MatchNode) =>
    onChange({ ...group, children: group.children.map((c, i) => (i === index ? node : c)) });
  const removeChild = (index: number) =>
    onChange({ ...group, children: group.children.filter((_, i) => i !== index) });

  return (
    <div className={`space-y-2.5 rounded-xl border border-ink-200 p-3 ${depth > 0 ? "bg-ink-50/50" : ""}`}>
      <div className="flex items-center gap-2">
        <span className="text-[13px] text-ink-500">Matches</span>
        <Select
          aria-label="Group operator"
          value={group.op}
          disabled={disabled}
          onChange={(e) => onChange({ ...group, op: e.target.value as MatchGroup["op"] })}
          options={[
            { value: "and", label: "all of" },
            { value: "or", label: "any of" },
          ]}
          className="!h-8 !w-24 text-[13px]"
        />
        {onRemove && !disabled && (
          <button
            onClick={onRemove}
            aria-label="Remove group"
            className="ml-auto rounded-md p-1.5 text-ink-500 hover:bg-danger-50 hover:text-danger-700"
          >
            <Trash2 className="size-3.5" />
          </button>
        )}
      </div>

      {group.children.length === 0 && (
        <p className="text-[13px] text-ink-500">Empty group - matches everything.</p>
      )}
      {group.children.map((child, i) =>
        "path" in child ? (
          <ConditionRow
            key={i}
            condition={child}
            properties={properties}
            disabled={disabled}
            onChange={(c) => setChild(i, c)}
            onRemove={() => removeChild(i)}
          />
        ) : (
          <GroupCard
            key={i}
            group={child}
            properties={properties}
            disabled={disabled}
            depth={depth + 1}
            onChange={(g) => setChild(i, g)}
            onRemove={() => removeChild(i)}
          />
        ),
      )}

      {!disabled && (
        <div className="flex gap-2">
          <Button
            size="sm"
            disabled={properties.length === 0}
            onClick={() => onChange({ ...group, children: [...group.children, emptyCondition(properties[0].path)] })}
          >
            <Plus className="size-3.5" /> Condition
          </Button>
          {depth < 2 && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => onChange({ ...group, children: [...group.children, { op: "or", children: [] }] })}
            >
              <Plus className="size-3.5" /> Nested group
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Message filter builder over an information type's promoted properties.
 * null = no filter (every message matches).
 */
export function MatchExpressionEditor({
  value,
  onChange,
  properties,
  disabled,
  informationTypeId,
  format,
  wording,
  item = "message",
}: {
  value: MatchGroup | null;
  onChange: (value: MatchGroup | null) => void;
  /** Promoted properties of the information type being filtered (friendly name + JSON path). */
  properties: { key: string; path: string }[];
  disabled: boolean;
  /**
   * The type those properties come from. Only used to point at it when it has none -
   * without it the empty state names the fix without offering it.
   */
  informationTypeId?: number | null;
  /** The type's format. CSV and Other are never read, so no filter on them can pass. */
  format?: InformationTypeFormat;
  /** What it says with no condition, and its add button, where it isn't a route's filter - a check's rule. */
  wording?: { empty: string; add: string };
  /** What it filters, in the singular: "message", "call", "item". */
  item?: string;
}) {
  // The summary reads as the cards on the canvas do: a property's name where it has one, not its path.
  const summary = (group: MatchGroup) => {
    const named = new Map(properties.map((p) => [p.path, p.key]));
    const rename = (node: MatchNode): MatchNode =>
      "path" in node ? { ...node, path: named.get(node.path) ?? node.path } : { ...node, children: node.children.map(rename) };
    return matchSummary(rename(group) as MatchGroup);
  };
  // Not `disabled`: that says whether this filter can be edited, which is a different
  // grant from the one that would let you go and add the properties it needs.
  const canEditTypes = useSessionCan("documents.edit");

  if (format && !readsContent(format)) {
    return (
      <div className="space-y-2.5">
        {value === null ? (
          <p className="text-sm text-ink-600">
            No filter - <strong className="font-medium">every {item}</strong> is picked up.
          </p>
        ) : (
          // Left over from before the type was switched: the server skips it on every message.
          <>
            <p role="alert">
              <ProblemText>
                This filter never passes - nothing reads {formatLabel(format)} content, so no {item} is picked up.
              </ProblemText>
            </p>
            <p className="rounded-lg bg-ink-50 px-3 py-2 font-mono text-xs text-ink-600">{summary(value)}</p>
            {!disabled && (
              <Button size="sm" onClick={() => onChange(null)}>
                Clear filter - match every {item}
              </Button>
            )}
          </>
        )}
        <p className="text-[13px] text-ink-500">
          Filters can't be used on {formatLabel(format)} information types: Bitween doesn't read their content.
        </p>
      </div>
    );
  }

  if (value === null) {
    return (
      <div className="space-y-2.5">
        <p className="text-sm text-ink-600">
          {wording ? (
            wording.empty
          ) : (
            <>
              No filter - <strong className="font-medium">every {item}</strong> is picked up.
            </>
          )}
        </p>
        {!disabled && (
          <Button
            size="sm"
            disabled={properties.length === 0}
            onClick={() =>
              onChange({ op: "and", children: properties.length ? [emptyCondition(properties[0].path)] : [] })
            }
          >
            <Plus className="size-3.5" /> {wording?.add ?? "Add a filter"}
          </Button>
        )}
        {properties.length === 0 && (
          <p className="text-[13px] text-ink-500">
            Filters match on promoted properties - this information type has none yet.{" "}
            {informationTypeId != null && canEditTypes && (
              <Link
                to={`/information-types/${informationTypeId}`}
                className="font-medium link"
              >
                Add some
              </Link>
            )}
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-2.5">
      <p className="rounded-lg bg-ink-50 px-3 py-2 font-mono text-xs text-ink-600">{summary(value)}</p>
      <GroupCard group={value} properties={properties} disabled={disabled} depth={0} onChange={onChange} />
      {!disabled && (
        <Button size="sm" variant="ghost" onClick={() => onChange(null)}>
          Clear filter - match every {item}
        </Button>
      )}
    </div>
  );
}
