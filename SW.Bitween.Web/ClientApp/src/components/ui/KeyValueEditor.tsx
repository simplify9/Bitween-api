import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { Check, Copy, GripVertical, Lock, LockOpen, Plus, Trash2 } from "lucide-react";
import { SECRET_SENTINEL } from "../../api";
import { Button } from "./basics";

export interface KvRow {
  key: string;
  value: string;
  /** The key the row was loaded with, kept through edits and moves; absent on a row added here. */
  savedKey?: string;
}

const cellInput =
  "h-8.5 w-full rounded-md border border-ink-200 bg-white px-2.5 text-sm text-ink-900 placeholder:text-ink-400 focus:border-focus-400 focus:ring-2 focus:ring-focus-100 focus:outline-none disabled:border-transparent disabled:bg-transparent disabled:px-0";

/** Shared metrics so the textarea and its invisible sizing ghost stay identical. */
const growBox = "border px-2.5 py-1.5 text-sm leading-5 break-words whitespace-pre-wrap";

/**
 * A value box that starts one line tall and grows with its content.
 * An invisible ghost with the same text sits in the same grid cell,
 * so the textarea auto-sizes without any JS measuring.
 */
function GrowingValueInput({
  value,
  disabled,
  placeholder,
  ariaLabel,
  autoFocus,
  onChange,
}: {
  value: string;
  disabled: boolean;
  placeholder?: string;
  ariaLabel: string;
  autoFocus?: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)]">
      <textarea
        rows={1}
        value={value}
        disabled={disabled}
        placeholder={placeholder}
        autoFocus={autoFocus}
        onChange={(e) => onChange(e.target.value)}
        aria-label={ariaLabel}
        className={`${growBox} [grid-area:1/1] w-full resize-none overflow-hidden rounded-md border-ink-200 bg-white text-ink-900 placeholder:text-ink-400 focus:border-focus-400 focus:ring-2 focus:ring-focus-100 focus:outline-none disabled:border-transparent disabled:bg-transparent disabled:px-0`}
      />
      <span aria-hidden className={`${growBox} [grid-area:1/1] invisible border-transparent ${disabled ? "px-0" : ""}`}>
        {value || placeholder || " "}{" "}
      </span>
    </div>
  );
}

/**
 * A stored secret's value: dots, with a Replace button, exactly as adapter config
 * shows one. Used whenever the value is the sentinel, which covers both a row that
 * is still marked secret and one just unmarked - unmarking cannot reveal the value
 * on its own, because the browser was never sent it.
 */
function SecretValueCell({
  value,
  disabled,
  placeholder,
  ariaLabel,
  stillSecret,
  onChange,
}: {
  value: string;
  disabled: boolean;
  placeholder?: string;
  ariaLabel: string;
  stillSecret: boolean;
  onChange: (value: string) => void;
}) {
  // Keyed off "is the operator part-way through typing", not off whether the box
  // holds text - the latter re-masks on the first keystroke and hides what they typed.
  const [entering, setEntering] = useState(false);
  const lastEmitted = useRef<string | null>(null);

  // A save or a discard re-supplies the value from the server. Anything this field
  // did not emit means the draft was reset from outside, so mask it again.
  useEffect(() => {
    if (value !== lastEmitted.current) setEntering(false);
  }, [value]);

  const emit = (next: string) => {
    lastEmitted.current = next;
    setEntering(true);
    onChange(next);
  };

  if (!entering && value === SECRET_SENTINEL) {
    return (
      <div
        className="flex h-8.5 items-center justify-between rounded-md border border-ink-200 bg-ink-50 px-2.5"
        title={
          stillSecret
            ? "Stored and hidden. Replace it to set a new value."
            : "Still hidden - save to reveal this value."
        }
      >
        <span className="font-mono text-sm tracking-widest text-ink-500" aria-label={ariaLabel}>
          ••••••••
        </span>
        {!disabled && (
          <Button size="sm" variant="ghost" onClick={() => emit("")}>
            Replace
          </Button>
        )}
      </div>
    );
  }

  return (
    <GrowingValueInput
      value={value}
      disabled={disabled}
      placeholder={placeholder}
      ariaLabel={ariaLabel}
      autoFocus={entering}
      onChange={emit}
    />
  );
}

/**
 * The runtime reference token, click-to-copy. Wraps instead of truncating -
 * a cut-off token is useless since it can't be pasted correctly.
 */
function ReferenceToken({ token }: { token: string }) {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    await navigator.clipboard.writeText(token);
    setCopied(true);
    setTimeout(() => setCopied(false), 1400);
  };

  return (
    <button
      type="button"
      onClick={copy}
      title="Copy reference"
      className="group flex w-full items-start gap-1.5 rounded-md py-1 pr-1 text-left hover:bg-ink-100"
    >
      <code className="min-w-0 flex-1 font-mono text-xs break-all text-ink-500 group-hover:text-ink-700">
        {token}
      </code>
      {copied ? (
        <Check className="mt-0.5 size-3 shrink-0 text-ok-600" aria-hidden />
      ) : (
        <Copy className="mt-0.5 size-3 shrink-0 text-ink-300 group-hover:text-ink-500" aria-hidden />
      )}
    </button>
  );
}

/**
 * Inline key-value table used for partner properties, value sets and
 * promoted properties. Fully controlled: the parent owns the draft rows
 * and decides when to save. `token` renders the runtime reference for a
 * row (e.g. {{partner.KEY}}); `rowDetails` renders a per-row note under it
 * (e.g. "where is this used?"), always visible. `secrets` adds a lock column:
 * a locked value never leaves the server, so it reads back as the sentinel and
 * shows as dots until someone replaces it. `reorderable` adds a drag handle to each row - also
 * moved with the arrow keys - for editors whose order means something.
 */
export function KeyValueEditor({
  rows,
  onChange,
  keyLabel,
  addLabel,
  valueLabel,
  keyPlaceholder,
  valuePlaceholder,
  editable,
  token,
  emptyText,
  keyWidthClass = "w-40 sm:w-48 lg:w-56",
  valueWidthClass = "w-56 sm:w-72 lg:w-96",
  rowDetails,
  secrets,
  reorderable,
  valuesOnly,
}: {
  rows: KvRow[];
  onChange: (rows: KvRow[]) => void;
  keyLabel: string;
  /** The add button's words, when "Add <key label>" doesn't name the thing: "Add promoted property". */
  addLabel?: string;
  valueLabel: string;
  keyPlaceholder?: string;
  valuePlaceholder?: string;
  editable: boolean;
  token?: (row: KvRow) => string;
  emptyText: string;
  /** Fixed (not percentage) column widths - comfortable at rest, shrinks at narrower breakpoints. */
  keyWidthClass?: string;
  valueWidthClass?: string;
  rowDetails?: (row: KvRow) => ReactNode | null;
  /** Omit entirely for editors whose values are never secrets. */
  secrets?: { names: string[]; onChange: (names: string[]) => void };
  /** Rows can be put in order; `first` names what the first row is, for editors where it's special. */
  reorderable?: { first?: { label: string; title: string } };
  /**
   * The rows are fixed: none added, removed, renamed or locked, and a value changes only where this
   * says so. For a partner's people, who change only the values we let them.
   */
  valuesOnly?: (row: KvRow) => boolean;
}) {
  // Whether rows themselves may change, apart from their values.
  const structural = editable && !valuesOnly;
  const valueLocked = (row: KvRow) => !editable || (valuesOnly ? !valuesOnly(row) : false);
  const [focusLast, setFocusLast] = useState(false);
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [dropAt, setDropAt] = useState<number | null>(null);
  const handles = useRef<(HTMLButtonElement | null)[]>([]);
  const [focusHandle, setFocusHandle] = useState<number | null>(null);

  // Rows are keyed by position, so after a keyboard move the handle under the cursor belongs to a
  // different row; focus follows the row that moved.
  useEffect(() => {
    if (focusHandle === null) return;
    handles.current[focusHandle]?.focus();
    setFocusHandle(null);
  }, [focusHandle, rows]);

  const move = (from: number, to: number) => {
    if (from === to || to < 0 || to >= rows.length) return;
    const next = [...rows];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    onChange(next);
  };

  const ordering = !!reorderable && structural && rows.length > 1;

  // Names are compared case-insensitively, matching how the resolver looks a key up.
  const isSecret = (key: string) =>
    !!secrets && secrets.names.some((n) => n.toLowerCase() === key.trim().toLowerCase());

  const toggleSecret = (key: string) => {
    const name = key.trim();
    if (!secrets || !name) return;
    secrets.onChange(
      isSecret(name)
        ? secrets.names.filter((n) => n.toLowerCase() !== name.toLowerCase())
        : [...secrets.names, name],
    );
  };

  const update = (index: number, patch: Partial<KvRow>) =>
    onChange(rows.map((r, i) => (i === index ? { ...r, ...patch } : r)));

  const add = () => {
    onChange([...rows, { key: "", value: "" }]);
    setFocusLast(true);
  };

  const remove = (index: number) => onChange(rows.filter((_, x) => x !== index));

  if (rows.length === 0 && !editable) {
    return <p className="text-sm text-ink-500">{emptyText}</p>;
  }

  const columns = 2 + (ordering ? 1 : 0) + (token ? 1 : 0) + (secrets ? 1 : 0) + (structural ? 1 : 0);

  return (
    <div>
      {rows.length > 0 && (
        <table className="table-fixed text-sm">
          <thead>
            <tr className="text-left text-xs text-ink-500">
              {ordering && (
                <th className="w-7 pb-1.5" title="Drag a row by its handle, or focus the handle and use the arrow keys">
                  <span className="sr-only">Order</span>
                </th>
              )}
              <th className={`${keyWidthClass} pb-1.5 pr-3 font-medium`}>{keyLabel}</th>
              <th className={`${valueWidthClass} pb-1.5 pr-3 font-medium`}>{valueLabel}</th>
              {token && <th className="hidden w-56 pb-1.5 pr-3 font-medium xl:table-cell">Reference</th>}
              {secrets && (
                <th className="w-10 pb-1.5 pr-3 font-medium" title="Hide this value from the API and from this page">
                  Secret
                </th>
              )}
              {structural && <th className="w-8 pb-1.5" />}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => (
              <Fragment key={i}>
                <tr
                  className={`align-top ${
                    dropAt === i && dragFrom !== null && dragFrom !== i ? "bg-crimson-50 outline-2 outline-crimson-200" : ""
                  } ${dragFrom === i ? "opacity-50" : ""}`}
                  onDragOver={(e) => {
                    if (dragFrom === null) return;
                    e.preventDefault();
                    e.dataTransfer.dropEffect = "move";
                    setDropAt(i);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    if (dragFrom !== null) move(dragFrom, i);
                    setDragFrom(null);
                    setDropAt(null);
                  }}
                >
                  {ordering && (
                    <td className="pt-1.5 pb-1">
                      <button
                        type="button"
                        ref={(el) => {
                          handles.current[i] = el;
                        }}
                        draggable
                        onDragStart={(e) => {
                          setDragFrom(i);
                          e.dataTransfer.effectAllowed = "move";
                          e.dataTransfer.setData("text/plain", String(i));
                          const tr = e.currentTarget.closest("tr");
                          if (tr) e.dataTransfer.setDragImage(tr, 12, 12);
                        }}
                        onDragEnd={() => {
                          setDragFrom(null);
                          setDropAt(null);
                        }}
                        onKeyDown={(e) => {
                          const to = e.key === "ArrowUp" ? i - 1 : e.key === "ArrowDown" ? i + 1 : null;
                          if (to === null || to < 0 || to >= rows.length) return;
                          e.preventDefault();
                          move(i, to);
                          setFocusHandle(to);
                        }}
                        aria-label={`Move ${row.key.trim() || `row ${i + 1}`} (position ${i + 1} of ${rows.length}); use the arrow keys`}
                        title={
                          i === 0 && reorderable?.first
                            ? `${reorderable.first.title} Drag, or use the arrow keys, to change the order.`
                            : "Drag to change the order, or focus this and use the arrow keys."
                        }
                        className={`flex h-7 w-6 cursor-grab items-center justify-center rounded-md hover:bg-ink-100 active:cursor-grabbing ${
                          i === 0 && reorderable?.first ? "text-ink-700" : "text-ink-300 hover:text-ink-500"
                        }`}
                      >
                        <GripVertical className="size-3.5" aria-hidden />
                      </button>
                    </td>
                  )}
                  <td className="py-1 pr-3">
                    <input
                      value={row.key}
                      disabled={!structural}
                      placeholder={keyPlaceholder}
                      autoFocus={focusLast && i === rows.length - 1}
                      onChange={(e) => update(i, { key: e.target.value })}
                      aria-label={`${keyLabel} ${i + 1}`}
                      title={row.key || undefined}
                      className={`${cellInput} min-w-20 font-medium`}
                    />
                    {i === 0 && reorderable?.first && (
                      <span
                        className="mt-1 inline-block rounded bg-ink-100 px-1.5 py-0.5 text-[11px] font-medium text-ink-700"
                        title={reorderable.first.title}
                      >
                        {reorderable.first.label}
                      </span>
                    )}
                  </td>
                  <td className="py-1 pr-3">
                    {secrets && (isSecret(row.key) || row.value === SECRET_SENTINEL) ? (
                      <SecretValueCell
                        value={row.value}
                        disabled={valueLocked(row)}
                        placeholder={valuePlaceholder}
                        ariaLabel={`${valueLabel} ${i + 1}`}
                        stillSecret={isSecret(row.key)}
                        onChange={(value) => update(i, { value })}
                      />
                    ) : (
                      <GrowingValueInput
                        value={row.value}
                        disabled={valueLocked(row)}
                        placeholder={valuePlaceholder}
                        onChange={(value) => update(i, { value })}
                        ariaLabel={`${valueLabel} ${i + 1}`}
                      />
                    )}
                  </td>
                  {token && (
                    <td className="hidden pt-1.5 pb-1 pr-3 xl:table-cell">
                      {row.key.trim() && <ReferenceToken token={token(row)} />}
                    </td>
                  )}
                  {secrets && (
                    <td className="pt-1.5 pb-1 pr-3">
                      {row.key.trim() && (
                        <button
                          type="button"
                          disabled={!structural}
                          onClick={() => toggleSecret(row.key)}
                          aria-pressed={isSecret(row.key)}
                          aria-label={`Mark ${row.key.trim()} secret`}
                          title={
                            isSecret(row.key)
                              ? "Secret: the value is never sent back to this page. Click to unlock."
                              : "Ordinary value, readable by anyone who can open this page. Click to make it secret."
                          }
                          className={`rounded-md p-1.5 disabled:cursor-default ${
                            isSecret(row.key)
                              ? "text-ink-800 hover:bg-ink-100"
                              : "text-ink-300 hover:bg-ink-100 hover:text-ink-500"
                          }`}
                        >
                          {isSecret(row.key) ? (
                            <Lock className="size-3.5" />
                          ) : (
                            <LockOpen className="size-3.5" />
                          )}
                        </button>
                      )}
                    </td>
                  )}
                  {structural && (
                    <td className="pt-1.5 pb-1">
                      <button
                        onClick={() => remove(i)}
                        aria-label={`Remove ${row.key || "row"}`}
                        className="rounded-md p-1.5 text-ink-500 hover:bg-danger-50 hover:text-danger-700"
                      >
                        <Trash2 className="size-3.5" />
                      </button>
                    </td>
                  )}
                </tr>
                {rowDetails?.(row) !== null && rowDetails !== undefined && (
                  <tr>
                    <td colSpan={columns} className="pt-0.5 pb-2">
                      <div className="rounded-lg bg-ink-50 px-3 py-2">{rowDetails(row)}</div>
                    </td>
                  </tr>
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
      )}
      {rows.length === 0 && <p className="pb-2 text-sm text-ink-500">{emptyText}</p>}
      {structural && (
        <Button size="sm" onClick={add} className="mt-1.5">
          <Plus className="size-3.5" /> {addLabel ?? `Add ${keyLabel.toLowerCase()}`}
        </Button>
      )}
    </div>
  );
}
