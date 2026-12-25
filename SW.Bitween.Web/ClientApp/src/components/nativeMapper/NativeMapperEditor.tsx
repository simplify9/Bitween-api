import { useCallback, useMemo, useState, type ReactNode } from "react";
import { useNavigate, useParams } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Check, ChevronDown, Eraser, Eye, EyeOff, Link2, Redo2, Undo2 } from "lucide-react";
import { api } from "../../api";
import { keys } from "../../api/queryKeys";
import { RulesEditorProvider } from "../../lib/nativeMapper/RulesEditorContext";
import { useMapperReadOnly, useRules, useRulesDispatch } from "../../lib/nativeMapper/rulesEditorHooks";
import {
  coverageByPath,
  parseSample,
  readablePaths,
} from "../../lib/nativeMapper/documentTree";
import { everyFieldRule } from "../../lib/nativeMapper/rulesReducer";
import type { MatchTally } from "../../lib/nativeMapper/scaffold";
import {
  CSV_DELIMITERS,
  DOCUMENT_FORMATS,
  defaultCsvOptions,
  defaultExcelOptions,
  defaultFixedWidthOptions,
  sideOptions,
  type CsvOptions,
  type DocumentFormatId,
  type ExcelOptions,
  type FixedWidthOptions,
} from "../../lib/nativeMapper/types";
import { Button, FormError } from "../ui/basics";
import { ConnectionLines, type Connection } from "../ui/ConnectionLines";
import { ConfirmDialog } from "../ui/overlays";
import { Popover } from "../ui/Popover";
import { Select } from "../ui/forms";
import { BuildFromSample } from "./BuildFromSample";
import { GenerateWithAi } from "./GenerateWithAi";
import { CheckExchanges } from "./CheckExchanges";
import { OutputPanel } from "./OutputPanel";
import { PreviewPanel } from "./PreviewPanel";
import { SourcePanel } from "./SourcePanel";
import { SourceValuesContext } from "./sourceValuesContext";
import { useSourceDocument } from "../config/sourceValues";
import {
  useMappingLoader,
  useMappingPreview,
  useMappingSave,
  useMappingShortcuts,
  type MappingTarget,
} from "./useMapping";
import { useLeaveGuard } from "../../lib/useLeaveGuard";
import { useMapperEditorServices } from "./editorServices";

/** Its own component, because only the editor's own page has one: over a create page, that page guards. */
function LeaveGuard({ dirty }: { dirty: boolean }) {
  return useLeaveGuard(dirty).dialog;
}

/**
 * @param target What the editor reads and writes. Omitted, it takes the subscription in
 * the route - which is how the `/subscriptions/:id/mapper` page has always opened it.
 * A create page passes a draft instead, so a mapping can be built before the
 * subscription it belongs to exists.
 * @param onClose Where "Back" goes. Omitted, it returns to the subscription's page; a
 * draft has no page to return to, so its host closes the overlay instead.
 * @param readOnly For a role that can see the mapping but not change it: the same editor, with
 * nothing that changes or saves it.
 * @param preview False where the server won't preview for this role: no preview pane, nothing sent.
 */
export default function NativeMapperEditor({
  target,
  onClose,
  readOnly = false,
  preview = true,
}: {
  target?: MappingTarget;
  onClose?: () => void;
  readOnly?: boolean;
  preview?: boolean;
} = {}) {
  return (
    <RulesEditorProvider readOnly={readOnly}>
      <Editor target={target} onClose={onClose} readOnly={readOnly} preview={preview} />
    </RulesEditorProvider>
  );
}

function Editor({
  target,
  onClose,
  readOnly,
  preview,
}: {
  target?: MappingTarget;
  onClose?: () => void;
  readOnly: boolean;
  preview: boolean;
}) {
  const { id } = useParams<{ id: string }>();
  const subscriptionId = Number(id);
  const navigate = useNavigate();
  const resolved: MappingTarget = target ?? { kind: "subscription", subscriptionId };

  const { rules, sourceSample, selectedId, hoveredPath, loadError, dirty, match, testPartnerId, past, future, ruleErrors } =
    useRules();
  const dispatch = useRulesDispatch();

  const { partnerId, subscription } = useMappingLoader(resolved);
  const savedSourceValues = useSourceDocument({
    type: subscription?.type,
    id: subscription?.id ?? null,
    informationTypeId: subscription?.informationTypeId,
  });
  const sourceValues =
    resolved.kind === "draft" ? (resolved.sourceValues ?? null) : savedSourceValues;

  const { isPreviewing } = useMappingPreview(testPartnerId ?? partnerId, preview);
  const services = useMapperEditorServices();

  // Hiding the preview gives the rules the whole width, which is what a big mapping
  // wants once it is built and being read rather than checked.
  const [showPreview, setShowPreview] = useState(true);
  const { save, isSaving, justSaved, saveError, replacing } = useMappingSave(resolved);

  // Everything that saves goes through here, so the keyboard cannot slip past the
  // question the Save button asks.
  const [confirming, setConfirming] = useState(false);
  // What the preview could not apply fails an exchange the same way, so it is said before saving.
  const failing = Object.entries(ruleErrors);
  const ask = !!replacing || failing.length > 0;
  const requestSave = useCallback(
    () => (ask ? setConfirming(true) : void save()),
    [ask, save],
  );
  useMappingShortcuts(readOnly ? noop : requestSave);

  const sample = useMemo(
    () => parseSample(sourceSample, rules.sourceFormat, "source", rules.sourceCsv, sideOptions(rules, "source")),
    [sourceSample, rules],
  );
  const sourcePaths = useMemo(() => readablePaths(sample.root), [sample.root]);

  /** Which source paths a rule already reads, for the dot beside each field. */
  const assignedPaths = useMemo(() => {
    const paths = new Set<string>();
    for (const { rule } of everyFieldRule(rules))
      if (rule.from.kind === "path" && rule.from.path) paths.add(rule.from.path);
    return paths;
  }, [rules]);

  /** Built once for the whole tree: every source row re-renders on hover. */
  const coverage = useMemo(
    () => coverageByPath(sample.root, assignedPaths),
    [sample.root, assignedPaths],
  );

  /**
   * One curve per rule that reads a field of the document.
   *
   * A rule inside a list reads a path relative to its entry, and the source panel
   * only lists what is readable at the top level - so those have no source row to
   * join and simply draw nothing, rather than joining the wrong one.
   */
  const connections = useMemo(() => {
    const out: Connection[] = [];
    for (const { rule } of everyFieldRule(rules)) {
      if (rule.from.kind !== "path" || !rule.from.path) continue;
      out.push({
        id: rule.id,
        source: rule.from.path,
        target: rule.id,
        emphasis: rule.id === selectedId || rule.from.path === hoveredPath,
      });
    }
    return out;
  }, [rules, selectedId, hoveredPath]);

  /** Clicking a source field fills whichever rule is selected. */
  const pickSourcePath = (path: string) => {
    if (!selectedId) return;
    dispatch({ type: "UPDATE_FIELD", id: selectedId, changes: { from: { kind: "path", path } } });
  };

  if (loadError) {
    return (
      <div className="fixed inset-0 z-40 flex flex-col items-center justify-center gap-4 bg-white px-6">
        <FormError>{loadError}</FormError>
        <p className="max-w-prose text-center text-sm text-ink-600">
          Nothing has been changed. Saving from here would replace the stored rules, so the editor
          will not open them.
        </p>
        <Button onClick={() => (onClose ? onClose() : navigate(`/subscriptions/${subscriptionId}`))}>
          {onClose ? "Back" : "Back to the subscription"}
        </Button>
      </div>
    );
  }

  /** Leaving with rules that were never saved throws them away, so it is asked first. */
  const leave = () => {
    // Its own page: LeaveGuard asks, as it does for the browser's Back, a link and a reload.
    if (!onClose) return void navigate(`/subscriptions/${subscriptionId}`);
    if (!readOnly && dirty && !window.confirm("This mapping has changes that have not been saved. Leave anyway?"))
      return;
    onClose();
  };

  return (
    <SourceValuesContext.Provider value={sourceValues}>
      {!onClose && !readOnly && <LeaveGuard dirty={dirty} />}
      <div className="fixed inset-0 z-40 flex flex-col overflow-hidden bg-white">
        {/* ── Toolbar ───────────────────────────────────────────────────────────── */}
        <div className="flex flex-shrink-0 flex-wrap items-center gap-2 border-b border-ink-200 px-3 py-2">
          <button
            type="button"
            onClick={leave}
            className="flex items-center gap-1 rounded px-1.5 py-1 text-sm text-ink-600 hover:bg-ink-50"
          >
            <ArrowLeft size={14} /> Back
          </button>

          <span className="text-sm font-semibold text-ink-900">Mapping</span>

          {readOnly && (
            <span
              className="rounded bg-ink-100 px-1.5 py-0.5 text-[11px] font-medium text-ink-600"
              title={
                preview
                  ? "Your role can see this mapping but not change it. You can still paste a document to see what it makes."
                  : "Your role can see this mapping but not change or preview it."
              }
            >
              Read only
            </span>
          )}

          <ToolbarDivider />

          <FormatSettings />

          {!readOnly && (
            <>
              <ToolbarDivider />

              <BuildFromSample />

              {services.ai && <GenerateWithAi partnerId={testPartnerId ?? partnerId} />}

              <ToolbarButton
                label="Match the source fields"
                title="Point every rule that reads nothing at the source field of the same name"
                icon={<Link2 size={12} aria-hidden />}
                onClick={() => dispatch({ type: "MATCH_SOURCES" })}
              />

              <ToolbarButton
                label="Clear all the rules"
                title="Remove every rule. Undo puts them back."
                icon={<Eraser size={12} aria-hidden />}
                onClick={() => dispatch({ type: "CLEAR_RULES" })}
              />

              {match && <MatchNote tally={match} />}
            </>
          )}

          {/* Needs the preview's right and the exchanges' - the services offer samples only with the latter. */}
          {preview && services.samples && resolved.kind === "subscription" && (
            <CheckExchanges subscriptionId={resolved.subscriptionId} samples={services.samples} />
          )}

          <div className="ml-auto flex items-center gap-1.5">
            {services.choosePartner && preview && (
              <TestPartnerSelect
                value={testPartnerId}
                onChange={(partner) => dispatch({ type: "SET_TEST_PARTNER", partnerId: partner })}
              />
            )}

            {preview && (
            <button
              type="button"
              onClick={() => setShowPreview((shown) => !shown)}
              aria-pressed={showPreview}
              aria-label={showPreview ? "Hide the preview" : "Show the preview"}
              title={showPreview ? "Hide the preview" : "Show the preview"}
              className="rounded p-1.5 text-ink-500 hover:bg-ink-50"
            >
              {showPreview ? <Eye size={14} /> : <EyeOff size={14} />}
            </button>
            )}

            {!readOnly && (
              <>
                <button
                  type="button"
                  onClick={() => dispatch({ type: "UNDO" })}
                  disabled={past.length === 0}
                  title="Undo"
                  aria-label="Undo"
                  className="rounded p-1.5 text-ink-500 hover:bg-ink-50 disabled:opacity-30"
                >
                  <Undo2 size={14} />
                </button>
                <button
                  type="button"
                  onClick={() => dispatch({ type: "REDO" })}
                  disabled={future.length === 0}
                  title="Redo"
                  aria-label="Redo"
                  className="rounded p-1.5 text-ink-500 hover:bg-ink-50 disabled:opacity-30"
                >
                  <Redo2 size={14} />
                </button>

                {justSaved ? (
                  <span className="flex items-center gap-1 text-sm font-medium text-ok-600">
                    <Check size={14} /> Saved
                  </span>
                ) : (
                  <Button variant="primary" busy={isSaving} disabled={!dirty} onClick={requestSave}>
                    Save
                  </Button>
                )}
              </>
            )}
          </div>
        </div>

        {saveError && (
          <div className="flex-shrink-0 border-b border-danger-100 bg-danger-50 px-3 py-2">
            <p className="text-xs text-danger-700">{saveError}</p>
          </div>
        )}

        {/* ── Panels ────────────────────────────────────────────────────────────── */}
        <div className="flex flex-1 overflow-hidden">
          <SourcePanel
            root={sample.root}
            parseError={sample.error}
            assignedPaths={assignedPaths}
            coverage={coverage}
            onPick={pickSourcePath}
          />

          {/* Narrow on purpose: the curves are drawn with overflow visible, so they
              reach the rows on either side without a wide empty column. */}
          <div className="relative w-20 flex-shrink-0 border-r border-ink-200 bg-ink-50/40">
            <ConnectionLines
              connections={connections}
              sourceAttribute="data-source-path"
              targetAttribute="data-rule-id"
              watchSelector="[data-mapper-scroll]"
            />
          </div>

          <div className="flex flex-1 divide-x divide-ink-200 overflow-hidden">
            <OutputPanel sourceRoot={sample.root} />
            {preview && showPreview && (
              <div className="w-[38%] min-w-[280px] overflow-hidden">
                <PreviewPanel isPreviewing={isPreviewing} />
              </div>
            )}
          </div>
        </div>

        {/* A rule has to be selected for a source click to land somewhere, so say so
            rather than letting the click appear to do nothing. */}
        <div className="flex-shrink-0 border-t border-ink-200 bg-ink-50 px-3 py-1.5">
          <p className="text-[11px] text-ink-500">
            {readOnly
              ? preview
                ? "Paste a document on the left to see what this mapping makes of it."
                : "Read only. Paste a document on the left to see which of its fields the rules read."
              : sourcePaths.length === 0 && sample.root?.kind !== "list"
              ? "Paste a sample document to see the fields you can map."
              : selectedId
                ? "Drag a source field onto a rule, or click one to fill the selected rule."
                : "Drag a source field onto a rule - or select a rule first, then click a field."}
          </p>
        </div>

        {confirming && ask && (
          <ConfirmDialog
            title={replacing ? "Replace the mapping this subscription already has?" : "Save rules that can't be applied?"}
            body={
              <div className="space-y-2 wrap-anywhere">
                {replacing && (
                  <p>
                    This subscription maps with{" "}
                    <strong className="font-medium text-ink-800">{replacing}</strong>, and saving
                    here switches it to the new mapper. The mapping built in the other editor is
                    discarded, and nothing else holds a copy of it.
                  </p>
                )}
                {failing.length > 0 && (
                  <>
                    <p>The preview could not apply these, and an exchange that can't apply them fails:</p>
                    <ul className="list-disc pl-5">
                      {failing.slice(0, 5).map(([target, reason]) => (
                        <li key={target}>
                          {target}: {reason}
                        </li>
                      ))}
                    </ul>
                    {failing.length > 5 && <p>And {failing.length - 5} more.</p>}
                  </>
                )}
              </div>
            }
            confirmLabel={replacing ? "Replace the mapping" : "Save anyway"}
            confirmVariant={replacing ? "danger" : "primary"}
            onConfirm={async () => {
              await save();
            }}
            onClose={() => setConfirming(false)}
          />
        )}
      </div>
    </SourceValuesContext.Provider>
  );
}

const noop = () => {};

/** Separates one kind of toolbar control from the next. */
function ToolbarDivider() {
  return <span aria-hidden className="h-5 w-px shrink-0 bg-ink-200" />;
}

/**
 * What the mapping reads and writes, behind a summary of itself.
 *
 * In a panel rather than in the toolbar because it is configuration, not an action:
 * it is the densest part of the toolbar and the part changed least often, and its
 * CSV controls only exist while a side is CSV - so in the row it moved everything
 * after it sideways each time a format changed.
 */
function FormatSettings() {
  const { rules } = useRules();
  const dispatch = useRulesDispatch();
  const readOnly = useMapperReadOnly();

  const name = (format: DocumentFormatId) =>
    DOCUMENT_FORMATS.find((f) => f.id === format)?.label ?? format;

  return (
    <Popover
      label="What this mapping reads and writes"
      // A fixed-width layout is a table of columns, which needs the room.
      width={rules.sourceFormat === "fixedwidth" || rules.targetFormat === "fixedwidth" ? "w-[32rem]" : "w-80"}
      // The toolbar is fixed, so the chip never scrolls away from its panel - and the
      // preview pane below re-renders on every server preview, which would otherwise
      // close this mid-edit.
      closeOnScroll={false}
      button={
        <span
          title="What this mapping reads and writes"
          className="flex items-center gap-1 rounded-lg border border-ink-200 bg-white px-2 py-1 text-xs font-medium text-ink-600 hover:border-ink-300 hover:bg-ink-50"
        >
          {name(rules.sourceFormat)}
          <span aria-hidden className="text-ink-300">
            →
          </span>
          {name(rules.targetFormat)}
          <ChevronDown size={12} aria-hidden className="text-ink-500" />
        </span>
      }
    >
      <fieldset disabled={readOnly} className="space-y-2">
        <FormatSelect
          label="From"
          value={rules.sourceFormat}
          onChange={(format) => dispatch({ type: "SET_SOURCE_FORMAT", format })}
        />
        {rules.sourceFormat === "csv" && (
          <CsvControls
            side="source"
            options={rules.sourceCsv ?? defaultCsvOptions()}
            onChange={(options) => dispatch({ type: "SET_CSV_OPTIONS", side: "source", options })}
          />
        )}
        {rules.sourceFormat === "fixedwidth" && (
          <FixedWidthControls
            side="source"
            options={rules.sourceFixedWidth ?? defaultFixedWidthOptions()}
            onChange={(options) => dispatch({ type: "SET_FIXED_WIDTH_OPTIONS", side: "source", options })}
          />
        )}
        {rules.sourceFormat === "excel" && (
          <ExcelControls
            side="source"
            options={rules.sourceExcel ?? defaultExcelOptions()}
            onChange={(options) => dispatch({ type: "SET_EXCEL_OPTIONS", side: "source", options })}
          />
        )}

        <hr className="border-ink-100" />

        <FormatSelect
          label="To"
          value={rules.targetFormat}
          onChange={(format) => dispatch({ type: "SET_TARGET_FORMAT", format })}
        />
        {rules.targetFormat === "csv" && (
          <CsvControls
            side="target"
            options={rules.targetCsv ?? defaultCsvOptions()}
            onChange={(options) => dispatch({ type: "SET_CSV_OPTIONS", side: "target", options })}
          />
        )}
        {rules.targetFormat === "fixedwidth" && (
          <FixedWidthControls
            side="target"
            options={rules.targetFixedWidth ?? defaultFixedWidthOptions()}
            onChange={(options) => dispatch({ type: "SET_FIXED_WIDTH_OPTIONS", side: "target", options })}
          />
        )}
        {rules.targetFormat === "excel" && (
          <ExcelControls
            side="target"
            options={rules.targetExcel ?? defaultExcelOptions()}
            onChange={(options) => dispatch({ type: "SET_EXCEL_OPTIONS", side: "target", options })}
          />
        )}
      </fieldset>
    </Popover>
  );
}

/** A toolbar action that looks like the "Build from a sample" trigger beside it. */
function ToolbarButton({
  label,
  title,
  icon,
  onClick,
}: {
  label: string;
  title: string;
  icon: ReactNode;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={title}
      className="flex items-center gap-1 rounded-lg border border-ink-200 bg-white px-2 py-1 text-xs font-medium text-ink-600 hover:border-ink-300 hover:bg-ink-50"
    >
      {icon} {label}
    </button>
  );
}

/** What the last press of "Match the source fields" did. */
function MatchNote({ tally }: { tally: MatchTally }) {
  if (tally.matched === 0 && tally.unmatched === 0)
    return <span className="text-[11px] text-ink-500">Every rule already reads something.</span>;

  return (
    <span className="text-[11px] text-ink-600">
      <span className={tally.matched > 0 ? "text-ok-700" : ""}>
        {tally.matched} matched
      </span>
      {tally.unmatched > 0 && (
        <span
          className="text-ink-500"
          title="Nothing in the sample clearly fitted, or two fields fitted equally well"
        >
          {" · "}
          {tally.unmatched} left empty
        </span>
      )}
    </span>
  );
}

/**
 * Which partner's values to preview with.
 *
 * The property count is on each option because an empty partner and a wrong key
 * both show as a blank field, and this tells the two apart without leaving the page.
 */
function TestPartnerSelect({
  value,
  onChange,
}: {
  value: number | null;
  onChange: (id: number | null) => void;
}) {
  const { data: partners } = useQuery({
    queryKey: keys.partners.list,
    queryFn: () => api.listPartners(),
  });

  return (
    <label className="flex shrink-0 items-center gap-1 whitespace-nowrap text-[11px] text-ink-500">
      Preview as
      {/* The box gives the width: a select on its own is as wide as its longest option. */}
      <span className="w-44">
        <Select
          className="h-8 text-xs"
          aria-label="Preview as partner"
          value={value === null ? "" : String(value)}
          onChange={(e) => onChange(e.target.value === "" ? null : Number(e.target.value))}
          options={[
            { value: "", label: "no partner" },
            ...[...(partners ?? [])]
              .sort((a, b) => a.name.localeCompare(b.name))
              .map((p) => ({
                value: String(p.id),
                label: `${p.name} · ${p.propertyKeys.length} properties`,
              })),
          ]}
        />
      </span>
    </label>
  );
}

/**
 * How one side's delimited text is separated, and whether its first line names the columns.
 *
 * Asked rather than sniffed. A guessed delimiter is right until the first field that
 * legitimately contains a comma, and a guessed header is right until a file whose first
 * data row happens to look like labels - both of which are found in production rather
 * than here. One client alone sends comma, semicolon and pipe, two of the three with no
 * header at all, so neither of these has a safe default to fall back on.
 */
function CsvControls({
  side,
  options,
  onChange,
}: {
  side: "source" | "target";
  options: CsvOptions;
  onChange: (options: CsvOptions) => void;
}) {
  const what = side === "source" ? "incoming" : "produced";

  return (
    <div className="space-y-1.5 pl-3">
      <SettingRow
        label="Separator"
        title={`What separates one field from the next in the ${what} file`}
      >
        <Select
          className="h-8 w-40 text-xs"
          aria-label={`${side} delimiter`}
          value={options.delimiter}
          onChange={(e) => onChange({ ...options, delimiter: e.target.value })}
          options={
            CSV_DELIMITERS.some((d) => d.value === options.delimiter)
              ? CSV_DELIMITERS
              : [...CSV_DELIMITERS, { value: options.delimiter, label: options.delimiter }]
          }
        />
      </SettingRow>
      <label
        className="flex items-center gap-1.5 text-[11px] text-ink-500"
        title={
          side === "source"
            ? "Whether the first line of the incoming file names the columns rather than carrying data"
            : "Whether to write a first line naming the columns"
        }
      >
        <input
          type="checkbox"
          aria-label={`${side} header row`}
          checked={options.hasHeader}
          onChange={(e) => onChange({ ...options, hasHeader: e.target.checked })}
          className="size-3.5 rounded border-ink-300"
        />
        header
      </label>
      {/* Only worth asking on the side that writes one. A mark on the way in is stripped
          whatever anyone thinks about it, because left in place it becomes part of the first
          column's name. */}
      {side === "target" && (
        <label
          className="flex items-center gap-1.5 text-[11px] text-ink-500"
          title="Start the file with the three bytes that tell Excel it is UTF-8. Without them an accented name opens as mangled text; with them, a strict parser on the partner's side can object."
        >
          <input
            type="checkbox"
            aria-label="write a byte-order mark"
            checked={options.byteOrderMark ?? false}
            onChange={(e) => onChange({ ...options, byteOrderMark: e.target.checked })}
            className="size-3.5 rounded border-ink-300"
          />
          for Excel
        </label>
      )}
    </div>
  );
}

/** A label on the left, its control on the right - the shape every row in the panel takes. */
function SettingRow({
  label,
  title,
  children,
}: {
  label: string;
  title?: string;
  children: ReactNode;
}) {
  return (
    <label className="flex items-center justify-between gap-2 text-[11px] text-ink-500" title={title}>
      {label}
      {children}
    </label>
  );
}

function FormatSelect({
  label,
  value,
  onChange,
}: {
  label: string;
  value: DocumentFormatId;
  onChange: (format: DocumentFormatId) => void;
}) {
  return (
    <SettingRow label={label}>
      <Select
        className="h-8 w-40 text-xs"
        aria-label={`${label} format`}
        value={value}
        onChange={(e) => onChange(e.target.value as DocumentFormatId)}
        options={DOCUMENT_FORMATS.map((f) => ({ value: f.id, label: f.label }))}
      />
    </SettingRow>
  );
}

/**
 * A fixed-width layout: each column's name, where it starts (the line's first character is 1)
 * and how long it is, as the partner's specification gives them. Nothing is inferred from the
 * sample, because nothing in a fixed-width file says where one field ends.
 */
function FixedWidthControls({
  side,
  options,
  onChange,
}: {
  side: "source" | "target";
  options: FixedWidthOptions;
  onChange: (options: FixedWidthOptions) => void;
}) {
  const columns = options.columns;
  const set = (at: number, change: Partial<FixedWidthOptions["columns"][number]>) =>
    onChange({ ...options, columns: columns.map((c, i) => (i === at ? { ...c, ...change } : c)) });
  const add = () => {
    const last = columns[columns.length - 1];
    onChange({
      ...options,
      columns: [...columns, { name: "", start: last ? last.start + last.length : 1, length: 10, align: "left", pad: " " }],
    });
  };
  // 0 while a box is being retyped, rather than snapping back to 1 under the cursor; the server
  // refuses a start or length below 1 with a message, which the preview shows.
  const number = (text: string) => Math.max(0, Math.floor(Number(text) || 0));
  const input = "h-7 rounded-md border border-ink-200 px-1.5 text-xs";

  return (
    <div className="space-y-1.5 pl-3">
      <table className="w-full text-[11px] text-ink-600">
        <thead className="text-left text-ink-500">
          <tr>
            <th className="font-medium">Column</th>
            <th className="w-14 font-medium">Start</th>
            <th className="w-14 font-medium">Length</th>
            {side === "target" && <th className="w-20 font-medium">Align</th>}
            {side === "target" && <th className="w-10 font-medium">Pad</th>}
            <th className="w-6" />
          </tr>
        </thead>
        <tbody>
          {columns.map((c, at) => (
            <tr key={at}>
              <td className="pr-1">
                <input aria-label={`${side} column ${at + 1} name`} className={`${input} w-full`} value={c.name}
                  onChange={(e) => set(at, { name: e.target.value })} />
              </td>
              <td className="pr-1">
                <input aria-label={`${side} column ${at + 1} start`} type="number" min={1} className={`${input} w-full`}
                  value={c.start} onChange={(e) => set(at, { start: number(e.target.value) })} />
              </td>
              <td className="pr-1">
                <input aria-label={`${side} column ${at + 1} length`} type="number" min={1} className={`${input} w-full`}
                  value={c.length} onChange={(e) => set(at, { length: number(e.target.value) })} />
              </td>
              {side === "target" && (
                <td className="pr-1">
                  <select aria-label={`${side} column ${at + 1} align`} className={`${input} w-full`} value={c.align ?? "left"}
                    onChange={(e) => set(at, { align: e.target.value as "left" | "right" })}>
                    <option value="left">Left</option>
                    <option value="right">Right</option>
                  </select>
                </td>
              )}
              {side === "target" && (
                <td className="pr-1">
                  <input aria-label={`${side} column ${at + 1} pad`} maxLength={1} className={`${input} w-full`}
                    value={c.pad === " " ? "" : (c.pad ?? "")} placeholder="␣"
                    onChange={(e) => set(at, { pad: e.target.value || " " })} />
                </td>
              )}
              <td>
                <button type="button" aria-label={`remove ${side} column ${at + 1}`} className="text-ink-400 hover:text-danger-700"
                  onClick={() => onChange({ ...options, columns: columns.filter((_, i) => i !== at) })}>
                  ×
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="flex items-center gap-3">
        <button type="button" className="text-[11px] font-medium link" onClick={add}>
          + Column
        </button>
        {side === "source" && (
          <>
            <label className="flex items-center gap-1 text-[11px] text-ink-500" title="Lines at the top that aren't records, such as a title">
              skip
              <input aria-label="source lines to skip" type="number" min={0} className={`${input} w-12`} value={options.skipLines ?? 0}
                onChange={(e) => onChange({ ...options, skipLines: Math.max(0, Math.floor(Number(e.target.value) || 0)) })} />
              lines
            </label>
            <label className="flex items-center gap-1.5 text-[11px] text-ink-500" title="Take the padding off each value read">
              <input type="checkbox" aria-label="trim source values" checked={options.trim !== false}
                onChange={(e) => onChange({ ...options, trim: e.target.checked })} className="size-3.5 rounded border-ink-300" />
              trim
            </label>
          </>
        )}
      </div>
      {side === "target" && (
        <p className="text-[11px] text-ink-500">A value longer than its column fails the exchange rather than being cut.</p>
      )}
    </div>
  );
}

/**
 * An Excel workbook's sheet and header. A workbook is binary, so it travels as base64: the
 * receiver's ResponseEncoding, or the upload handler's DataEncoding, has to be base64. The sample
 * here is cells pasted from Excel, which arrive as tab-separated text.
 */
function ExcelControls({
  side,
  options,
  onChange,
}: {
  side: "source" | "target";
  options: ExcelOptions;
  onChange: (options: ExcelOptions) => void;
}) {
  return (
    <div className="space-y-1.5 pl-3">
      <SettingRow label="Sheet" title={side === "source" ? "The sheet to read; the first one when empty" : "The sheet's name; Sheet1 when empty"}>
        <input
          aria-label={`${side} sheet`}
          className="h-8 w-40 rounded-md border border-ink-200 px-2 text-xs"
          placeholder={side === "source" ? "First sheet" : "Sheet1"}
          value={options.sheet ?? ""}
          onChange={(e) => onChange({ ...options, sheet: e.target.value })}
        />
      </SettingRow>
      <label className="flex items-center gap-1.5 text-[11px] text-ink-500">
        <input type="checkbox" aria-label={`${side} header row`} checked={options.hasHeader}
          onChange={(e) => onChange({ ...options, hasHeader: e.target.checked })} className="size-3.5 rounded border-ink-300" />
        header
      </label>
      <p className="text-[11px] text-ink-500">
        {side === "source"
          ? "Paste a few rows copied from Excel as the sample. The workbook itself arrives as base64: set the receiver's ResponseEncoding to base64."
          : "The workbook is written as base64: set the upload handler's DataEncoding to base64 to write the file."}
      </p>
    </div>
  );
}

