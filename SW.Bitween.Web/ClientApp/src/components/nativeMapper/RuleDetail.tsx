import {
  TRANSFORMS,
  type TransformArg,
  VALUE_TYPES,
  freshSource,
  operandSourceKey,
  sourceKindsFor,
  type EditorFieldRule,
  type TransformRule,
  type ValueSource,
  type ValueSourceKind,
} from "../../lib/nativeMapper/types";
import { useMapperReadOnly } from "../../lib/nativeMapper/rulesEditorHooks";
import { Checkbox } from "../ui/forms";
import { SegmentedControl } from "../ui/SegmentedControl";
import { ConditionFields } from "./ConditionFields";
import { RowInput, RowSelect, RowSuggestInput } from "./rowControls";
import { LookupFields } from "./LookupFields";
import { useMapperEditorServices } from "./editorServices";
import { useSourceValues } from "./sourceValuesContext";
import { ValueCell, type SourcePaths } from "./ValueCell";


/**
 * Everything about one rule that does not fit on its line.
 *
 * Laid out in the order the mapper applies it - the value, then the transform,
 * then the table, then the type - so the panel reads as the pipeline it is.
 */
/**
 * A numeric argument as a number, unless that would change what was typed.
 *
 * `Number("1.")` is 1, so storing the number and rendering it back deleted the point
 * as it was typed and made "1.16" impossible to enter. Text is kept whenever the
 * number would not round-trip to the same characters - the server parses a numeric
 * string for these arguments either way.
 */
function numericOrText(kind: TransformArg["kind"], text: string): string | number {
  if (kind !== "number") return text;
  const asNumber = Number(text);
  return !isNaN(asNumber) && String(asNumber) === text.trim() ? asNumber : text;
}

export function RuleDetail({
  rule,
  paths,
  inList,
  onChange,
}: {
  rule: EditorFieldRule;
  /** What a value read by this rule's operand or otherwise may be, as on the row. */
  paths: SourcePaths;
  inList: boolean;
  onChange: (changes: Partial<Omit<EditorFieldRule, "id">>) => void;
}) {
  return (
    <div className="mt-1 ml-4 space-y-2 border-l-2 border-ink-100 pl-2.5">
      <Step n={2} label="Change it">
        <TransformFields
          transform={rule.transform}
          paths={paths}
          inList={inList}
          onChange={(transform) => onChange({ transform })}
        />
      </Step>

      <Step n={3} label="Substitute it">
        <LookupFields lookup={rule.lookup} onChange={(lookup) => onChange({ lookup })} />
      </Step>

      <Step n={4} label="Write it as">
        <RowSelect
          className="w-32"
          aria-label="Value type"
          title="A value that cannot be converted fails the exchange rather than arriving empty."
          value={rule.type ?? ""}
          onChange={(e) =>
            onChange({ type: e.target.value === "" ? undefined : (e.target.value as never) })
          }
          options={VALUE_TYPES}
        />
      </Step>

      <Step label="Only when">
        <WhenFields rule={rule} paths={paths} inList={inList} onChange={onChange} />
      </Step>
    </div>
  );
}

/**
 * The step's place in the pipeline, numbered from the value on the row itself. The condition is
 * unnumbered: it is asked before anything else, and decides whether the steps run at all.
 */
function Step({ n, label, children }: { n?: number; label: string; children: React.ReactNode }) {
  return (
    <div>
      <p className="mb-1 text-[10px] font-semibold tracking-wide text-ink-500 uppercase">
        {n !== undefined && `${n}. `}
        {label}
      </p>
      {children}
    </div>
  );
}

/**
 * The kinds a second value can be read from on this rule: as the row offers, without counting outside
 * a list. Global stays while it is the current choice, so the control still has a selected option.
 */
function useOperandKinds(inList: boolean, current?: ValueSourceKind) {
  const original = useSourceValues() !== null;
  const { globals } = useMapperEditorServices();
  return sourceKindsFor(inList, original).filter((k) => globals || k.value !== "global" || current === "global");
}

/** A value source chosen the way a row chooses one: where from, then which. */
function SourcePicker({
  source,
  paths,
  inList,
  numeric,
  label,
  onChange,
}: {
  source: ValueSource;
  paths: SourcePaths;
  inList: boolean;
  numeric?: boolean;
  label: string;
  onChange: (source: ValueSource) => void;
}) {
  const readOnly = useMapperReadOnly();
  const kinds = useOperandKinds(inList, source.kind);
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      <SegmentedControl
        size="sm"
        label={label}
        disabled={readOnly}
        options={kinds}
        value={source.kind === "rootPath" ? "path" : source.kind}
        onChange={(kind) => onChange(freshSource(kind as ValueSourceKind))}
      />
      <ValueCell source={source} paths={paths} valueType={numeric ? "number" : undefined} onChange={onChange} />
    </span>
  );
}

/**
 * Whether the rule writes at all, and what it writes when it doesn't hold.
 *
 * Read from the scope the rule reads from - the entry inside a list - like a list's filter. Leaving
 * the field out is the default, as a template's `if` without an `else` did.
 */
function WhenFields({
  rule,
  paths,
  inList,
  onChange,
}: {
  rule: EditorFieldRule;
  paths: SourcePaths;
  inList: boolean;
  onChange: (changes: Partial<Omit<EditorFieldRule, "id">>) => void;
}) {
  const readOnly = useMapperReadOnly();
  const kinds = useOperandKinds(inList, rule.otherwise?.kind);
  const fieldTitle = inList ? "A field of the entry, not of the whole document" : "A field of the document";

  return (
    <div className="space-y-1.5">
      <Checkbox
        label="Only write it when a field says so"
        title="For a value a template wrote inside {{ if }}: a COD amount only when the payment is COD."
        checked={rule.when !== undefined}
        disabled={readOnly}
        onChange={(e) =>
          onChange(
            e.target.checked
              ? { when: { field: "", operator: "equal", value: "" } }
              : { when: undefined, otherwise: undefined },
          )
        }
      />
      {rule.when && (
        <>
          <ConditionFields
            label="Condition"
            fieldTitle={fieldTitle}
            condition={rule.when}
            onChange={(when) => onChange({ when })}
          />
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] text-ink-500">Otherwise</span>
            <SegmentedControl
              size="sm"
              label="What is written otherwise"
              disabled={readOnly}
              options={[
                { value: "none", label: "Leave out", title: "The field isn't written at all" },
                ...kinds,
              ]}
              value={rule.otherwise ? (rule.otherwise.kind === "rootPath" ? "path" : rule.otherwise.kind) : "none"}
              onChange={(kind) =>
                onChange({ otherwise: kind === "none" ? undefined : freshSource(kind as ValueSourceKind) })
              }
            />
            {rule.otherwise && (
              <ValueCell
                source={rule.otherwise}
                paths={paths}
                valueType={rule.type}
                onChange={(otherwise) => onChange({ otherwise })}
              />
            )}
          </div>
          <p className="text-[10px] text-ink-500">
            Written as the type in step 4. The transform and the table change only the value the row reads.
          </p>
        </>
      )}
    </div>
  );
}

/**
 * The transform dropdown and whatever arguments the chosen function takes.
 *
 * A closed list rather than a free-text expression, so there is no syntax to learn
 * and nothing to parse on the server. The names mirror the functions the mapper
 * implements, and a test on each side keeps the two lists in step.
 *
 * One transform per rule: they do not chain.
 */
export function TransformFields({
  transform,
  paths,
  inList,
  onChange,
}: {
  transform: TransformRule | undefined;
  paths: SourcePaths;
  inList: boolean;
  onChange: (transform: TransformRule | undefined) => void;
}) {
  const chosen = TRANSFORMS.find((t) => t.fn === transform?.fn);

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <RowSelect
        className="w-44"
        aria-label="Transform"
        value={transform?.fn ?? ""}
        onChange={(e) => onChange(e.target.value === "" ? undefined : { fn: e.target.value })}
        options={[
          { value: "", label: "No transform" },
          ...TRANSFORMS.map((t) => ({ value: t.fn, label: t.label })),
        ]}
      />

      {chosen?.args.map((arg) => {
        const value = String(transform?.[arg.name] ?? "");
        const label = `${chosen.label} - ${arg.label}`;

        const set = (next: string) => {
          const changed: TransformRule = { ...(transform ?? { fn: chosen.fn }) };
          if (next === "") delete changed[arg.name];
          else changed[arg.name] = numericOrText(arg.kind, next);
          onChange(changed);
        };

        // The other value: typed in, it is the argument itself; read, it is a value source under
        // `…From`. One or the other, never both - the engine refuses both.
        if (arg.kind === "operand") {
          const fromKey = operandSourceKey(arg);
          const read = transform?.[fromKey] as ValueSource | undefined;
          const source: ValueSource = read ?? { kind: "fixed", value: transform?.[arg.name] ?? "" };
          return (
            <SourcePicker
              key={arg.name}
              label={label}
              source={source}
              paths={paths}
              inList={inList}
              numeric={arg.numeric}
              onChange={(next) => {
                const changed: TransformRule = { ...(transform ?? { fn: chosen.fn }) };
                delete changed[arg.name];
                delete changed[fromKey];
                if (next.kind === "fixed") {
                  if (next.value !== "" && next.value !== undefined)
                    changed[arg.name] = arg.numeric ? numericOrText("number", String(next.value)) : next.value;
                } else changed[fromKey] = next;
                onChange(changed);
              }}
            />
          );
        }

        // A closed list, so there is no format string to look up and nothing to type.
        //
        // A stored value the list does not offer is kept as its own option. The engine
        // formats with any .NET pattern, so a mapping can legitimately hold one that was
        // set through the API or listed here under a label that has since changed - and a
        // select with no matching option shows nothing selected, which reads as "no
        // format chosen" and would be saved back as exactly that.
        if (arg.kind === "choice") {
          const options = arg.options ?? [];
          const shown = options.some((o) => o.value === value)
            ? options
            : [...options, { value, label: value }];

          return (
            <RowSelect
              key={arg.name}
              className="w-52"
              aria-label={label}
              title={arg.label}
              value={value}
              onChange={(e) => set(e.target.value)}
              options={shown}
            />
          );
        }

        if (arg.kind === "suggest")
          return (
            <RowSuggestInput
              key={arg.name}
              className="w-40 font-mono"
              aria-label={label}
              placeholder={arg.label}
              title={arg.label}
              suggestions={(arg.options ?? []).map((o) => o.value)}
              value={value}
              onChange={(e) => set(e.target.value)}
            />
          );

        return (
          <RowInput
            key={arg.name}
            className="w-28"
            aria-label={label}
            placeholder={arg.label}
            inputMode={arg.kind === "number" ? "decimal" : undefined}
            value={value}
            onChange={(e) => set(e.target.value)}
          />
        );
      })}
    </div>
  );
}
