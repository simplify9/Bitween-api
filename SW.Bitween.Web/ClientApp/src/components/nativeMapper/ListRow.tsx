import { useState } from "react";
import { ChevronDown, ChevronRight, Repeat, Trash2 } from "lucide-react";
import { listPaths, singlePaths, type DocumentNode } from "../../lib/nativeMapper/documentTree";
import type { OutputListNode } from "../../lib/nativeMapper/outputTree";
import { useMapperReadOnly, useRules, useRulesDispatch } from "../../lib/nativeMapper/rulesEditorHooks";
import {
  describeCondition,
} from "../../lib/nativeMapper/types";
import { Checkbox } from "../ui/forms";
import { RowInput, RowSelect } from "./rowControls";
import { ConditionFields } from "./ConditionFields";

/**
 * The three states of a list's source, encoded for a select.
 *
 * A select hands back one string, and "" already means "the source document is
 * itself the list" - so "walks nothing" needs a value of its own rather than
 * being confused with it.
 */
const NO_SOURCE_LIST = "none";

const encodeOver = (over: string | undefined) =>
  over === undefined ? NO_SOURCE_LIST : `p:${over}`;

const decodeOver = (value: string) =>
  value === NO_SOURCE_LIST ? undefined : value.slice(2);

/**
 * A list in the output: one entry per entry of a list on the way in.
 *
 * The header is one line like a field's, and what the list walks sits on it because
 * that is the thing you check when reading a mapping. The filter is behind the
 * chevron. What each entry holds is not a setting at all - it is the rows in the
 * list, the same as everywhere else in the tree.
 */
export function ListRow({
  node,
  /** The source node this list's own list is named against. */
  scope,
  prefix,
  collapsed,
  onToggleCollapsed,
}: {
  node: OutputListNode;
  scope: DocumentNode | null;
  prefix: string[];
  collapsed: boolean;
  onToggleCollapsed: () => void;
}) {
  const { list, errorKey } = node;
  const dispatch = useRulesDispatch();
  const readOnly = useMapperReadOnly();
  const { ruleErrors, ai, rules } = useRules();

  const error = ruleErrors[errorKey];
  // As on a field row: what "Generate with AI" missed here, and whether it changed this list.
  const missed = ai?.byRow[errorKey];
  const flash = ai?.changed.includes(errorKey) ?? false;
  const listOptions = listPaths(scope);
  // XML repeats a name to make a list, so an element that is there once may be one: the mapper walks
  // it as a list of one. Listed apart, since the sample can't tell.
  const singles = rules.sourceFormat === "xml" ? singlePaths(scope) : [];

  // Two separate things, which one chevron used to do at once: the left one folds
  // the list's own rules away, like an object's does; this one shows the list's
  // settings. Kept shut, a list that uses neither costs one line like anything else.
  const [detail, setDetail] = useState(false);
  const settings = list.where ? 1 : 0;

  const update = (changes: Partial<Omit<typeof list, "id" | "fields" | "lists">>) =>
    dispatch({ type: "UPDATE_LIST", id: list.id, changes });


  return (
    <div
      // As with a field row: clicking the row itself shows the settings behind the
      // chevron, and clicking a control in it does that control's job.
      onClick={(e) => {
        // `label` matters as much as `input`: a checkbox's text is a label that
        // forwards the click to its box, so treating it as the row's own click
        // toggled the box and folded the panel away in the same tick - which read
        // as the box refusing to tick at all.
        if (
          (e.target as HTMLElement).closest(
            "input, select, textarea, button, label, [role='radio']",
          )
        )
          return;
        setDetail((d) => !d);
      }}
      data-error-key={errorKey}
      className={`rounded border ${flash ? "ai-flash" : ""} ${
        error
          ? "border-danger-300 bg-danger-50"
          : missed
            ? "border-warn-400 bg-warn-100/60"
            : "border-warn-200 bg-warn-100/30"
      }`}
    >
      <div className="flex items-center gap-1.5 px-1.5 py-0.5">
        <button
          type="button"
          onClick={onToggleCollapsed}
          aria-expanded={!collapsed}
          aria-label={`${collapsed ? "Expand" : "Collapse"} the list ${node.name || "at the root"}`}
          className="flex-shrink-0 rounded p-0.5 text-ink-500 hover:bg-ink-100"
        >
          {collapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
        </button>

        <Repeat size={11} className="flex-shrink-0 text-warn-700" aria-hidden />

        {node.isRoot ? (
          <span className="flex-shrink-0 font-mono text-[11px] font-semibold text-warn-700">
            the whole output
          </span>
        ) : (
          <RowInput
            className="w-28 flex-shrink-0 border-transparent bg-transparent font-mono font-semibold hover:border-ink-200 focus:bg-white"
            aria-label="Output list name"
            placeholder="lines"
            title="The name of the list in the output. Use dots to nest."
            value={node.name}
            onChange={(e) =>
              update({
                target: [...prefix, ...(e.target.value === "" ? [] : e.target.value.split("."))],
              })
            }
          />
        )}

        <span className="flex-shrink-0 text-[10px] text-ink-500">
          {list.over === undefined ? "made of" : "for each of"}
        </span>

        <RowSelect
          className="min-w-0 flex-1 font-mono"
          aria-label="Source list"
          title="Which list to walk. A list inside another is named relative to its entry."
          value={encodeOver(list.over)}
          onChange={(e) => update({ over: decodeOver(e.target.value) })}
          options={[
            // Not the same as choosing nothing: this list is exactly the entries
            // written into it, rather than one per entry of a source list.
            { value: NO_SOURCE_LIST, label: "- just the entries below -" },
            ...(list.over !== undefined && !listOptions.includes(list.over) && !singles.includes(list.over)
              ? [{ value: encodeOver(list.over), label: list.over || "choose a list…" }]
              : []),
            ...listOptions.map((p) => ({
              value: encodeOver(p),
              label: p === "" ? "(the document)" : p,
            })),
            ...singles.map((p) => ({ value: encodeOver(p), label: `${p} (once in the sample)` })),
          ]}
        />

        {list.where && (
          <span
            className="flex-shrink-0 rounded bg-warn-100 px-1 font-mono text-[10px] text-warn-700"
            title="Only entries matching this condition are included"
          >
            {describeCondition(list.where)}
          </span>
        )}
        {list.first && (
          <span
            className="flex-shrink-0 rounded bg-warn-100 px-1 text-[10px] text-warn-700"
            title="Writes the first entry itself, not a list. Set in the rules' JSON or by Generate with AI."
          >
            first only
          </span>
        )}
        {list.item && (
          <span
            className="flex-shrink-0 rounded bg-warn-100 px-1 text-[10px] text-warn-700"
            title="Each entry becomes a single value rather than an object"
          >
            values
          </span>
        )}

        <button
          type="button"
          onClick={() => setDetail((d) => !d)}
          aria-expanded={detail}
          aria-label={`Settings for the list ${node.name || "at the root"}`}
          title="Skip some of the entries"
          className={`flex flex-shrink-0 items-center gap-0.5 rounded px-1 py-0.5 hover:bg-ink-100 ${
            settings > 0 ? "text-crimson-600" : "text-ink-500 hover:text-ink-700"
          }`}
        >
          {detail ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          {settings > 0 && <span aria-hidden className="size-1 rounded-full bg-crimson-500" />}
        </button>

        {!readOnly && (
        <button
          type="button"
          onClick={() => dispatch({ type: "REMOVE_LIST", id: list.id })}
          aria-label={node.isRoot ? "Remove the root list" : `Remove the list ${node.name}`}
          title="Remove this list"
          className="flex-shrink-0 rounded p-0.5 text-ink-300 hover:bg-danger-50 hover:text-danger-700"
        >
          <Trash2 size={12} />
        </button>
        )}
      </div>

      {detail && (
        <div className="space-y-1.5 px-1.5 pb-1.5">
          <div className="ml-4 space-y-1.5 border-l-2 border-warn-200 pl-2.5">
            <Checkbox
              label="Only some entries"
              checked={list.where !== undefined}
              onChange={(e) =>
                update({
                  where: e.target.checked
                    ? { field: "", operator: "equal", value: "" }
                    : undefined,
                })
              }
            />
            {list.where && (
              <ConditionFields
                label="Filter"
                fieldTitle="A field of the entry, not of the whole document"
                condition={list.where}
                onChange={(where) => update({ where })}
              />
            )}
          </div>
        </div>
      )}

      {error && (
        <p role="alert" className="px-1.5 pb-1 font-mono text-[10px] text-danger-700">
          {error}
        </p>
      )}

      {!error &&
        missed?.map((difference) => (
          <p key={difference} className="px-1.5 pb-1 font-mono text-[10px] text-warn-700">
            {difference}
          </p>
        ))}
    </div>
  );
}
