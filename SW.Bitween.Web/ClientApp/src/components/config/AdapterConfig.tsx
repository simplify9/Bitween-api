import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight, Braces, ChevronDown, ChevronRight, Search } from "lucide-react";
import { api, SECRET_SENTINEL, type AdapterInfo, type AdapterKind, type Connection, type PartnerRow } from "../../api";
import { Button } from "../ui/basics";
import { Field } from "../ui/forms";
import { AdapterPicker } from "./AdapterPicker";
import { useAdapterCatalog } from "./adapterCatalog";
import { keys } from "../../api/queryKeys";
import { currentOf, runtimeLabel } from "../../lib/adapterInventory";
import { retypeMessage } from "../../lib/storedSecrets";
import { lackingPath, lackingPathWarning, type SourceDocument } from "./sourceValues";
import { usesVisualMappingEditor } from "./mapperEditors";
import { groupSettings, propertyLabel, sectionSummary } from "./propertyLabels";
import { SettingHint, SettingsSection } from "./SettingsSections";

// Lives with the picker, re-exported here because this is where every screen
// already imports it from.


/** What the picker is choosing, named for the band above the fields. */
const KIND_LABELS: Record<AdapterKind, string> = {
  receiver: "Receiver",
  validator: "Validator",
  mapper: "Mapper",
  handler: "Handler",
};

interface ReferenceToken {
  label: string;
  token: string;
  /** Globals resolve to one literal value; partner properties resolve per-exchange; an original-document path shows an example. */
  value?: string;
}

/** All insertable reference tokens: every global key + every known partner property. */
function useReferenceTokens() {
  const sets = useQuery({ queryKey: keys.valueSets.list, queryFn: () => api.listValueSets() });
  const partners = useQuery({ queryKey: keys.partners.list, queryFn: () => api.listPartners() });
  const globals: ReferenceToken[] = (sets.data ?? []).flatMap((s) =>
    Object.entries(s.values).map(([key, value]) => ({
      label: `${s.id}.${key}`,
      token: `{{globals.${s.id}.${key}}}`,
      // A locked value arrives as the sentinel. It is still perfectly usable as a
      // reference - the substitution happens on the server - so the token stays in
      // the list and only its preview is withheld.
      value: value === SECRET_SENTINEL ? undefined : value,
    })),
  );
  // propertyKeys, not adapterProperties: the list endpoint deliberately withholds
  // property values (they can be secrets) and sends only their names, which is all
  // a reference token needs.
  const partnerKeys: ReferenceToken[] = [
    ...new Set((partners.data ?? []).flatMap((p) => p.propertyKeys)),
  ].map((key) => ({ label: `partner.${key}`, token: `{{partner.${key}}}` }));
  // Without the global values permission the list is refused, and the menu just has no connections.
  const connections = useQuery({ queryKey: keys.connections.list, queryFn: () => api.listConnections() });
  const connectionTokens: ReferenceToken[] = (connections.data ?? []).flatMap((c) => [
    { label: `connections.${c.name}.accessToken`, token: `{{connections.${c.name}.accessToken}}`, value: "the token" },
    { label: `connections.${c.name}.authorization`, token: `{{connections.${c.name}.authorization}}`, value: "Bearer and the token" },
  ]);
  return {
    globals,
    partnerKeys,
    partners: partners.data ?? [],
    connectionTokens,
    connections: connections.data ?? [],
    connectionsState: connections.status,
  };
}

/**
 * One partner's value for a `{{partner.KEY}}` reference.
 *
 * Fetched per partner, and only once the row is expanded. The partners list
 * deliberately carries property names without their values, so that something like
 * an FTP password isn't sitting in the browser on every adapter screen; this pulls
 * the value on demand, for the handful of partners actually being inspected.
 */
function PartnerPropValue({ partnerId, propKey }: { partnerId: number; propKey: string }) {
  const props = useQuery({
    queryKey: keys.partners.adapterProperties(partnerId),
    queryFn: () => api.getPartnerAdapterProperties(partnerId),
  });
  if (props.isPending) return <span className="text-ink-300">loading…</span>;
  const value = props.data?.[propKey];
  if (value === SECRET_SENTINEL)
    return (
      <span className="text-ink-500" title="Locked on the partner - resolved on the server at run time">
        secret
      </span>
    );
  return (
    <code className="rounded bg-ink-100 px-1.5 py-0.5 font-mono text-[11px] break-all text-ink-700">
      {value === undefined || value === "" ? "-" : value}
    </code>
  );
}

/**
 * Searchable popover for inserting a `{{globals.…}}` / `{{partner.…}}` /
 * `{{source.…}}` reference. Globals show their literal value; partner properties
 * and source values resolve per-exchange, so they show a note instead.
 */
function ReferenceMenu({
  globals,
  partnerKeys,
  sourceKeys,
  connectionTokens,
  onPick,
  label,
}: {
  globals: ReferenceToken[];
  partnerKeys: ReferenceToken[];
  sourceKeys: ReferenceToken[];
  connectionTokens: ReferenceToken[];
  onPick: (token: string) => void;
  label: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const needle = query.trim().toLowerCase();
  const matches = (t: ReferenceToken) =>
    !needle || t.label.toLowerCase().includes(needle) || (t.value?.toLowerCase().includes(needle) ?? false);
  const filteredGlobals = globals.filter(matches);
  const filteredPartnerKeys = partnerKeys.filter(matches);
  const filteredSourceKeys = sourceKeys.filter(matches);
  const filteredConnections = connectionTokens.filter(matches);
  const noMatches =
    filteredGlobals.length === 0 &&
    filteredPartnerKeys.length === 0 &&
    filteredSourceKeys.length === 0 &&
    filteredConnections.length === 0;

  const pick = (token: string) => {
    onPick(token);
    setOpen(false);
    setQuery("");
  };

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        title="Insert a reference"
        aria-label={label}
        className="mt-1 rounded-md p-1.5 text-ink-500 hover:bg-ink-100 hover:text-ink-700"
      >
        <Braces className="size-4" />
      </button>
      {open && (
        <div className="absolute top-full right-0 z-40 mt-1.5 w-72 rounded-xl border border-ink-100 bg-white p-2 shadow-lg">
          <div className="relative mb-1.5">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-ink-500" />
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search references"
              aria-label="Search references"
              className="h-8 w-full rounded-md border border-ink-200 bg-white pr-2 pl-8 text-[13px] placeholder:text-ink-400 focus:border-focus-400 focus:ring-2 focus:ring-focus-100 focus:outline-none"
            />
          </div>
          <div className="max-h-64 space-y-1 overflow-y-auto">
            {noMatches && <p className="px-2 py-2 text-[13px] text-ink-500">No matches.</p>}
            {/* First: only a subscription fed by a delivery is offered these, and there they are
                what the field is most likely reaching for. Last, they sat below the scroll. */}
            {filteredSourceKeys.length > 0 && (
              <div>
                <p className="px-2 pt-1 text-[11px] font-medium tracking-wide text-ink-500 uppercase">
                  Original document
                </p>
                <p className="px-2 pb-1 text-[11px] leading-snug text-ink-500">
                  What the subscription feeding this received, such as the order. Each exchange reads its own;
                  the values are examples from the last one.
                </p>
                {filteredSourceKeys.map((t) => (
                  <button
                    key={t.token}
                    type="button"
                    onClick={() => pick(t.token)}
                    className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-ink-50"
                  >
                    <span className="min-w-0 truncate font-mono text-xs text-ink-800">{t.label}</span>
                    <span className="max-w-[45%] shrink-0 truncate text-xs text-ink-500" title={`Example: ${t.value}`}>
                      e.g. {t.value}
                    </span>
                  </button>
                ))}
              </div>
            )}
            {filteredConnections.length > 0 && (
              <div>
                <p className="px-2 pt-1 text-[11px] font-medium tracking-wide text-ink-500 uppercase">
                  Connections
                </p>
                <p className="px-2 pb-1 text-[11px] leading-snug text-ink-500">
                  A fresh OAuth2 token, put in as the adapter starts.
                </p>
                {filteredConnections.map((t) => (
                  <button
                    key={t.token}
                    type="button"
                    onClick={() => pick(t.token)}
                    title={t.token}
                    className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-ink-50"
                  >
                    <span className="min-w-0 truncate font-mono text-xs text-ink-800">{t.label}</span>
                    <span className="shrink-0 text-xs text-ink-500">{t.value}</span>
                  </button>
                ))}
              </div>
            )}
            {filteredGlobals.length > 0 && (
              <div>
                <p className="px-2 py-1 text-[11px] font-medium tracking-wide text-ink-500 uppercase">
                  Global values
                </p>
                {filteredGlobals.map((t) => (
                  <button
                    key={t.token}
                    type="button"
                    onClick={() => pick(t.token)}
                    className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-ink-50"
                  >
                    <span className="min-w-0 truncate font-mono text-xs text-ink-800">{t.label}</span>
                    <span
                      className="max-w-24 shrink-0 truncate text-xs text-ink-500"
                      title={t.value ?? "Locked - the value is never sent to this page"}
                    >
                      {t.value ?? "secret"}
                    </span>
                  </button>
                ))}
              </div>
            )}
            {filteredPartnerKeys.length > 0 && (
              <div>
                <p className="px-2 py-1 text-[11px] font-medium tracking-wide text-ink-500 uppercase">
                  Partner properties
                </p>
                {filteredPartnerKeys.map((t) => (
                  <button
                    key={t.token}
                    type="button"
                    onClick={() => pick(t.token)}
                    className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-ink-50"
                  >
                    <span className="min-w-0 truncate font-mono text-xs text-ink-800">{t.label}</span>
                    <span className="shrink-0 text-xs text-ink-500">resolved per partner</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * What the references inside a field's value resolve to, shown right under
 * it: globals show their literal value (linking to the set); partner
 * properties show how many partners define them and drill down to every
 * partner's value.
 */
function ReferenceHints({
  value,
  globals,
  partners,
  source,
  connections,
  connectionsState,
}: {
  value: string;
  globals: ReferenceToken[];
  partners: PartnerRow[];
  /** Null unless this is a response or bus gateway subscription - nothing else fills `{{source.…}}`. */
  source: SourceDocument | null;
  connections: Connection[];
  /** Whether the connections list came: a name is missing only once it has, and it's refused without the global values permission. */
  connectionsState: "pending" | "error" | "success";
}) {
  const [openKeys, setOpenKeys] = useState<Set<string>>(new Set());


  // Set ids and keys are free-form (spaces included) on the backend - match on the
  // `{{…}}` delimiters themselves, not a restrictive charset, or refs with a space
  // in the id/key (e.g. "schedule source url") silently fail to match here.
  // Case-insensitive throughout, as the server resolves them: `{{GLOBALS.Set.KEY}}` runs fine, so
  // calling it "not found" here would send someone hunting for a problem that isn't there.
  const globalRefs = [...new Set([...value.matchAll(/\{\{globals\.[^}]+\}\}/gi)].map((m) => m[0]))];
  const partnerRefs = [...new Set([...value.matchAll(/\{\{partner\.([^}]+)\}\}/gi)].map((m) => m[1]))];
  const sourceRefs = source
    ? [...new Set([...value.matchAll(/\{\{source\.([^}]+)\}\}/gi)].map((m) => m[1]))]
    : [];
  // What the server checks on save: a name, then what to give, typos too.
  const connectionRefs = [
    ...new Map([...value.matchAll(/\{\{connections\.([^.{}]+)\.([^{}]+)\}\}/gi)].map((m) => [m[0], m])).values(),
  ];
  if (globalRefs.length === 0 && partnerRefs.length === 0 && sourceRefs.length === 0 && connectionRefs.length === 0)
    return null;

  const realPartners = partners.filter((p) => !p.isSystem);
  const toggle = (key: string) =>
    setOpenKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  return (
    <div className="mt-1.5 space-y-1">
      {connectionRefs.map(([token, name, field]) => {
        const connection = connections.find((c) => sameName(c.name, name));
        const known = ["accesstoken", "authorization"].includes(field.toLowerCase());
        return (
          <div key={token} className="flex flex-wrap items-center gap-1.5 text-xs">
            <span className="font-mono text-ink-500">{token}</span>
            <span className="text-ink-300">→</span>
            {!known ? (
              <span className="font-medium text-danger-700" title="A connection gives its access token, or the header made of it, and nothing else.">
                use .accessToken or .authorization
              </span>
            ) : !connection && connectionsState === "pending" ? (
              <span className="text-ink-400">checking…</span>
            ) : !connection && connectionsState === "error" ? (
              <span className="text-ink-400" title="Seeing connections needs the global values permission.">
                status not shown
              </span>
            ) : !connection ? (
              <span className="font-medium text-danger-700" title="Exchanges that run this fail until a connection with this name exists.">
                no connection named {name} - add it on the Connections page
              </span>
            ) : (
              <>
                <Link to={`/connections/${connection.id}`} className="font-medium text-ink-700 hover:link">
                  {connection.name}
                </Link>
                <span
                  className={
                    connection.status === "Connected"
                      ? "text-ok-700"
                      : connection.status === "New"
                        ? "text-ink-500"
                        : "font-medium text-warn-700"
                  }
                  title={
                    connection.status === "Connected"
                      ? "Bitween has a token for it, or can get one by itself."
                      : connection.status === "New"
                        ? "Never used yet: it gets its first token when this adapter runs."
                        : "Exchanges that run this fail until the connection is fixed. Open it to see why."
                  }
                >
                  {connection.status === "Connected"
                    ? "connected"
                    : connection.status === "New"
                      ? "not used yet"
                      : connection.status === "NeedsAuthorizing"
                        ? "needs authorizing"
                        : "error"}
                </span>
              </>
            )}
          </div>
        );
      })}

      {globalRefs.map((token) => {
        const ref = globals.find((g) => sameName(g.token, token));
        // The set's own id when it is found, since that is the address its page is at.
        const setId = (ref?.token ?? token).match(/\{\{globals\.([^.]+)\./i)?.[1];
        return (
          <div key={token} className="flex flex-wrap items-center gap-1.5 text-xs">
            <Link
              to={`/global-values/${setId}`}
              className="font-mono text-ink-500 hover:link"
            >
              {token}
            </Link>
            <span className="text-ink-300">→</span>
            {ref ? (
              <code className="rounded bg-ink-100 px-1.5 py-0.5 font-mono text-[11px] break-all text-ink-700">
                {ref.value}
              </code>
            ) : (
              <span className="font-medium text-danger-700">not found - check the set and key</span>
            )}
          </div>
        );
      })}

      {partnerRefs.map((key) => {
        const keyOf = (p: PartnerRow) => p.propertyKeys.find((k) => sameName(k, key));
        const withValue = realPartners.filter((p) => keyOf(p) !== undefined);
        const without = realPartners.length - withValue.length;
        const open = openKeys.has(key);
        return (
          <div key={key} className="text-xs">
            <button
              type="button"
              onClick={() => toggle(key)}
              aria-expanded={open}
              className="flex items-center gap-1 text-ink-500 hover:text-ink-700"
            >
              {open ? <ChevronDown className="size-3" aria-hidden /> : <ChevronRight className="size-3" aria-hidden />}
              <span className="font-mono">{`{{partner.${key}}}`}</span>
              <span className="text-ink-300">→</span>
              <span className={withValue.length === 0 ? "font-medium text-danger-700" : "font-medium text-ink-700"}>
                {withValue.length === 0
                  ? "no partner defines it"
                  : `defined by ${withValue.length} of ${realPartners.length} partner${realPartners.length === 1 ? "" : "s"}`}
              </span>
            </button>
            {open && (
              <ul className="mt-1 ml-4 space-y-0.5 border-l border-ink-100 pl-2.5">
                {withValue.map((p) => (
                  <li key={p.id} className="flex flex-wrap items-center gap-1.5">
                    <Link
                      to={`/partners/${p.id}`}
                      className="font-medium text-ink-700 hover:link"
                    >
                      {p.name}
                    </Link>
                    <span className="text-ink-300">→</span>
                    <PartnerPropValue partnerId={p.id} propKey={keyOf(p)!} />
                  </li>
                ))}
                {without > 0 && (
                  <li className="text-ink-500">
                    {without} partner{without === 1 ? " doesn't" : "s don't"} set it - their exchanges resolve it
                    empty.
                  </li>
                )}
              </ul>
            )}
          </div>
        );
      })}

      {source &&
        sourceRefs.map((path) => {
          const lacking = lackingPath(source, path);
          const example = source.paths.find((p) => p.path === path);
          return (
            <div key={path} className="flex flex-wrap items-center gap-1.5 text-xs">
              <span className="font-mono text-ink-500">{`{{source.${path}}}`}</span>
              <span className="text-ink-300">→</span>
              {lacking.length > 0 ? (
                <span
                  className="font-medium text-warn-700"
                  title="Saved anyway: documents vary, and the next one may have it. An exchange whose original document has no value there fails, naming the path."
                >
                  ⚠ {lackingPathWarning(lacking)} - an exchange without it fails
                </span>
              ) : example !== undefined ? (
                <span
                  className="text-ink-500"
                  title={`${example.example} is only an example: the value in the last document "${example.from}" received. When an exchange runs, it reads this path from its own original document.`}
                >
                  e.g. <span className="font-medium text-ink-700">{example.example}</span> · each exchange reads its own
                </span>
              ) : (
                <span
                  className="text-ink-500"
                  title="Read from each exchange's original document when it runs. Nothing has run yet to show an example or check the path against."
                >
                  read from each exchange's original document · {source.fed ? "nothing has run yet" : "nothing feeds this yet"}
                </span>
              )}
            </div>
          );
        })}
    </div>
  );
}

/** Set ids, keys and whole tokens compare ignoring case, as the server's resolver does. */
const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/**
 * Whether a value is a reference and nothing else. Substitution happens on the
 * server, so what sits in the field is the pointer - worth showing even on a field
 * the adapter marked secure, because an operator who cannot see which partner
 * property a password comes from cannot tell a correct wiring from a typo.
 */
const isPureReference = (value: string): boolean =>
  /^\s*\{\{(globals\.[^.{}]+\.[^{}]+|partner\.[^{}]+|source\.[^{}]+|connections\.[A-Za-z0-9_-]+\.[A-Za-z]+)\}\}\s*$/i.test(value);

/**
 * One adapter property: grows with content, can insert reference tokens. Exported for forms that
 * lay out a known adapter's fields themselves - a notification channel's - and want the same
 * masking and `{ }` menu as everywhere else.
 */
export function PropField({
  prop,
  value,
  disabled,
  source,
  onChange,
  label,
}: {
  prop: AdapterInfo["props"][number];
  value: string;
  disabled: boolean;
  source: SourceDocument | null;
  onChange: (value: string) => void;
  /** Shown instead of the property's key, for a form that knows a friendlier name for it. */
  label?: string;
}) {
  const { globals, partnerKeys, partners, connectionTokens, connections, connectionsState } = useReferenceTokens();
  const sourceKeys: ReferenceToken[] = (source?.paths ?? []).map((p) => ({
    label: `source.${p.path}`,
    token: `{{source.${p.path}}}`,
    value: p.example,
  }));
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // Whether the user is part-way through entering a value. Masking has to key off
  // this rather than off whether the field currently holds text: the latter flipped
  // to masked on the very first keystroke, so typing a secret hid what you'd typed.
  const [entering, setEntering] = useState(false);
  const lastEmitted = useRef<string | null>(null);

  // The parent re-supplies values from the server after a save or a discard. When
  // what arrives isn't what this field last emitted, the draft was reset from the
  // outside, so a stored secret goes back to being masked.
  useEffect(() => {
    if (value !== lastEmitted.current) setEntering(false);
  }, [value]);

  const emit = (next: string) => {
    lastEmitted.current = next;
    setEntering(true);
    onChange(next);
  };

  // A value that is nothing but a reference token is a pointer, not a secret - masking
  // it would make the field uneditable and hide a config mistake behind dots.
  const masked = prop.secret && !!value && !entering && !isPureReference(value);

  // Insert at the cursor (or over the current selection) instead of always
  // appending, so picking a second reference doesn't just tack it onto the end.
  const insertToken = (token: string) => {
    const el = textareaRef.current;
    const start = el?.selectionStart ?? value.length;
    const end = el?.selectionEnd ?? value.length;
    emit(value.slice(0, start) + token + value.slice(end));
    const caret = start + token.length;
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(caret, caret);
    });
  };

  // The stored key is untouched; only what the label reads changes. A form's own name wins, then
  // the manifest's, then the key humanised.
  const shown = label ?? propertyLabel(prop.key, prop.displayName);

  return (
    <Field
      label={prop.optional ? shown : `${shown} *`}
      htmlFor={`prop-${prop.key}`}
      hint={
        shown !== prop.key || prop.description ? (
          <SettingHint rawKey={prop.key} label={shown} help={prop.description} />
        ) : undefined
      }
    >
      {masked ? (
        <div className="flex h-9.5 items-center justify-between rounded-lg border border-ink-200 bg-ink-50 px-3">
          <span className="font-mono text-sm tracking-widest text-ink-500">••••••••</span>
          {!disabled && (
            <Button size="sm" variant="ghost" onClick={() => emit("")}>
              Replace
            </Button>
          )}
        </div>
      ) : (
        <div className="flex items-start gap-1">
          <div className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)]">
            <textarea
              id={`prop-${prop.key}`}
              ref={textareaRef}
              rows={1}
              value={value}
              disabled={disabled}
              placeholder={prop.default}
              onChange={(e) => emit(e.target.value)}
              className="[grid-area:1/1] w-full resize-none overflow-hidden rounded-lg border border-ink-200 bg-white px-3 py-2 text-sm leading-5 break-words whitespace-pre-wrap text-ink-900 placeholder:text-ink-400 focus:border-focus-400 focus:ring-2 focus:ring-focus-100 focus:outline-none disabled:bg-ink-50 disabled:text-ink-500"
            />
            <span aria-hidden className="[grid-area:1/1] invisible border px-3 py-2 text-sm leading-5 break-words whitespace-pre-wrap">
              {value || prop.default || " "}{" "}
            </span>
          </div>
          {!disabled &&
            (globals.length > 0 || partnerKeys.length > 0 || sourceKeys.length > 0 || connectionTokens.length > 0) && (
            <ReferenceMenu
              globals={globals}
              partnerKeys={partnerKeys}
              sourceKeys={sourceKeys}
              connectionTokens={connectionTokens}
              onPick={insertToken}
              label={`Insert a reference into ${prop.key}`}
            />
          )}
        </div>
      )}
      {!masked && (
        <ReferenceHints
          value={value}
          globals={globals}
          partners={partners}
          source={source}
          connections={connections}
          connectionsState={connectionsState}
        />
      )}
    </Field>
  );
}

/**
 * One pipeline slot (receiver/validator/mapper/handler): pick an adapter,
 * then configure it through fields generated from its startup metadata.
 */
export function AdapterConfig({
  kind,
  adapterId,
  properties,
  onChange,
  disabled,
  required = false,
  noneLabel = "None",
  mapperEditorHref,
  onOpenMapperEditor,
  sourceValues = null,
  version,
  onVersionChange,
}: {
  kind: AdapterKind;
  adapterId: string | null;
  properties: Record<string, string>;
  onChange: (adapterId: string | null, properties: Record<string, string>) => void;
  disabled: boolean;
  required?: boolean;
  /** What "no adapter" means here, e.g. "None - payload passes through unchanged". */
  noneLabel?: string;
  /** When a mapper with a visual editor is selected, where that editor lives. */
  /** Null while the subscription is still a draft - there is no page to open yet. */
  mapperEditorHref?: string | null;
  /**
   * Opens the editor in place instead of navigating to it. The create pages hold their
   * subscription in memory, so there is no page to link to - but the editor no longer
   * needs one, and leaving the page would throw the draft away.
   */
  onOpenMapperEditor?: (() => void) | null;
  /**
   * A response or bus gateway subscription's handler can read the original document as
   * `{{source.PATH}}`. Null everywhere else, which is never handed one.
   */
  sourceValues?: SourceDocument | null;
  /**
   * The pinned version, null to follow the current one. Only screens that pass
   * `onVersionChange` offer the choice - the create pages don't, so a new subscription follows
   * whatever is current.
   */
  version?: string | null;
  onVersionChange?: (version: string | null) => void;
}) {
  const catalog = useAdapterCatalog(kind);
  const adapter = catalog.data?.find((a) => a.id === adapterId);

  // What the settings were when they last came from outside: loaded, saved or discarded.
  const [seen, setSeen] = useState(properties);
  const [emitted, setEmitted] = useState<Record<string, string> | null>(null);
  if (properties !== seen && JSON.stringify(properties) !== JSON.stringify(emitted)) setSeen(properties);
  const retype = disabled ? undefined : retypeMessage(seen, properties);

  // Required settings first and always on screen. The optional ones used to follow in one flat
  // grid, and on the busiest adapters (the HTTP handler has fifteen) a first-time user had to read
  // every one to learn that none of them matter for a plain POST. They now sit in sections that
  // name what is set while closed and open by themselves when anything in them has a value.
  const requiredProps = adapter?.props.filter((p) => !p.optional) ?? [];
  const optionalProps = adapter?.props.filter((p) => p.optional) ?? [];
  const sections = groupSettings(optionalProps);

  const renderProp = (prop: AdapterInfo["props"][number]) => (
    <PropField
      key={prop.key}
      prop={prop}
      value={properties[prop.key] ?? ""}
      disabled={disabled}
      source={sourceValues}
      onChange={(v) => {
        // An empty adapter property means "not set", so clearing a field has to
        // remove the key rather than leave it as "". Keeping it made a cleared
        // field compare unequal to saved data that never had the key, so the
        // Save bar stayed up after a change had been undone.
        const next = { ...properties };
        if (v === "") delete next[prop.key];
        else next[prop.key] = v;
        setEmitted(next);
        onChange(adapterId, next);
      }}
    />
  );

  const pick = (id: string) => {
    if (id === "") return onChange(null, {});
    const next = catalog.data?.find((a) => a.id === id);
    // prefill defaults so required fields with defaults start valid
    const seeded = Object.fromEntries(
      (next?.props ?? []).filter((p) => !p.optional && p.default).map((p) => [p.key, p.default!]),
    );
    onChange(id, seeded);
  };

  return (
    <div className="space-y-4">
      {/*
        The adapter is what this step *is*; the fields below are its settings.
        Left as a bare select at the top of the same stack it read as just another
        property - the first one, unlabelled - so it gets its own tinted band,
        outside the field grid, everywhere AdapterConfig is used.
      */}
      <div className="rounded-xl border border-ink-200 bg-ink-50/70 px-3.5 py-3">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <span className="text-[11px] font-medium tracking-wide text-ink-500 uppercase">
            {KIND_LABELS[kind]}
          </span>
          <div className="w-full max-w-sm">
            <AdapterPicker
              kind={kind}
              value={adapterId ?? ""}
              catalog={catalog.data ?? []}
              loading={catalog.isPending}
              disabled={disabled || catalog.isPending}
              onChange={pick}
              clearLabel={required ? undefined : noneLabel}
            />
          </div>
          {adapter && (
            <span className="text-[12px] text-ink-500">
              {adapter.native
                ? "Runs in-process"
                : [
                    "Custom",
                    pinnedRuntime(adapter, version ?? null),
                    (version ?? currentOf(adapter))
                      ? `v${version ?? currentOf(adapter)}`
                      : "package",
                  ]
                    .filter(Boolean)
                    .join(" · ")}
              {adapter.props.length > 0 &&
                ` · ${adapter.props.length} setting${adapter.props.length === 1 ? "" : "s"}`}
            </span>
          )}
          {adapter && !adapter.native && onVersionChange && (
            <VersionSelect
              adapter={adapter}
              version={version ?? null}
              disabled={disabled}
              onChange={onVersionChange}
            />
          )}
        </div>
        {adapter && (adapter.summary || adapter.icon || adapter.publisher) && (
          <div className="mt-2 flex items-start gap-2.5">
            {adapter.icon && (
              <img src={adapter.icon} alt="" className="mt-0.5 size-7 shrink-0 rounded-md object-contain" />
            )}
            <p className="text-[12.5px] leading-relaxed text-ink-600">
              {adapter.summary}
              {adapter.publisher && (
                <span className="text-ink-500">
                  {adapter.summary ? " · " : ""}by {adapter.publisher}
                </span>
              )}
            </p>
          </div>
        )}
      </div>
      {adapter && usesVisualMappingEditor(adapter.id) && (
        onOpenMapperEditor ? (
          <button
            type="button"
            onClick={onOpenMapperEditor}
            className="inline-flex items-center gap-1.5 rounded-lg border border-ink-200 bg-white px-3 py-2 text-[13px] font-medium text-ink-800 hover:border-ink-300 hover:bg-ink-50"
          >
            Open the visual mapping editor
            <ArrowUpRight className="size-3.5" aria-hidden />
          </button>
        ) : mapperEditorHref ? (
          <Link
            // Which mapper is *picked*, which is not yet which mapper is saved. Without
            // it the editor asks the server and gets the one being replaced, so choosing
            // a mapper and opening its editor gave you the other one until you saved
            // first - in both directions, and with nothing on screen to explain it.
            to={`${mapperEditorHref}?mapper=${encodeURIComponent(adapter.id)}`}
            className="inline-flex items-center gap-1.5 rounded-lg border border-ink-200 bg-white px-3 py-2 text-[13px] font-medium text-ink-800 hover:border-ink-300 hover:bg-ink-50"
          >
            Open the visual mapping editor
            <ArrowUpRight className="size-3.5" aria-hidden />
          </Link>
        ) : (
          <p className="rounded-lg bg-ink-50 px-3 py-2 text-[13px] text-ink-500">
            This mapper is configured through the visual mapping editor.
          </p>
        )
      )}
      {adapter && adapter.props.length > 0 && (
        /*
          Two columns are decided by how wide *this* box is, not how wide the window is.
          A `sm:` breakpoint reads the viewport, so a 360px side panel on a 2000px screen
          still got two columns, and every email address wrapped onto three lines. The
          container query asks the box instead, so a narrow one simply stacks.
        */
        <div className="@container space-y-4">
          {retype && (
            <p role="alert" className="rounded-lg border border-warn-300 bg-warn-100 px-3 py-2 text-[13px] text-ink-800">
              {retype}
            </p>
          )}
          {requiredProps.length > 0 && (
            <div className="grid gap-4 @lg:grid-cols-2">{requiredProps.map(renderProp)}</div>
          )}
          {sections.length > 0 && (
            <div className="border-t border-ink-100 pt-4">
              <p className="mb-2.5 text-[11px] font-medium tracking-wide text-ink-500 uppercase">
                Optional · {optionalProps.length} field{optionalProps.length === 1 ? "" : "s"}
              </p>
              <div className="space-y-2">
                {sections.map((section) => (
                  <SettingsSection
                    // Keyed by adapter too, so picking another adapter starts its sections afresh.
                    key={`${adapter.id}-${section.name}`}
                    title={section.name}
                    count={section.items.length}
                    hasValue={section.items.some((p) => !!properties[p.key])}
                    summary={sectionSummary(
                      section.items.map((p) => ({
                        label: propertyLabel(p.key, p.displayName),
                        value: properties[p.key] ?? "",
                        secret: p.secret,
                      })),
                    )}
                  >
                    <div className="grid gap-4 @lg:grid-cols-2">{section.items.map(renderProp)}</div>
                  </SettingsSection>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** What the pinned version, or the one followed, runs on: shown beside the adapter. */
function pinnedRuntime(adapter: AdapterInfo, version: string | null): string | null {
  const runs = version ?? currentOf(adapter);
  return runtimeLabel(adapter.versionHistory.find((v) => v.version === runs)?.runtime);
}

/**
 * Which published version a slot runs: the current one, or a version pinned so that publishing a
 * newer one doesn't change this subscription. A pinned version that has since been withdrawn stays
 * shown - it is what runs - but can't be picked again.
 */
function VersionSelect({
  adapter,
  version,
  disabled,
  onChange,
}: {
  adapter: AdapterInfo;
  version: string | null;
  disabled: boolean;
  onChange: (version: string | null) => void;
}) {
  const history = adapter.versionHistory.length > 0
    ? adapter.versionHistory
    : adapter.versions.map((v) => ({ version: v, publishedOn: null, publishedBy: null, releaseNotes: null, withdrawn: false }));
  if (history.length === 0 && version === null) return null;

  const pinned = version ? history.find((v) => v.version === version) : undefined;
  const current = currentOf(adapter);
  // Named on each option only when versions differ in what they run on: pinning a version can then
  // move a step to another runtime, and that should be visible before it is picked.
  const runtimes = new Set(history.map((v) => ("runtime" in v ? v.runtime : null) ?? null));
  const label = (v: (typeof history)[number]) =>
    runtimes.size > 1 && "runtime" in v && runtimeLabel(v.runtime) ? ` · ${runtimeLabel(v.runtime)}` : "";

  return (
    <label className="flex items-center gap-1.5 text-[12px] text-ink-500">
      <span>Version</span>
      <select
        aria-label="Adapter version"
        value={version ?? ""}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value === "" ? null : e.target.value)}
        className="rounded-md border border-ink-200 bg-white px-2 py-1 text-[12.5px] text-ink-800 disabled:bg-ink-50"
      >
        <option value="">{current ? `Follow current (v${current})` : "No current version yet"}</option>
        {[...history].reverse().map((v) => (
          <option
            key={v.version}
            value={v.version}
            disabled={v.withdrawn && v.version !== version}
            title={v.releaseNotes ?? undefined}
          >
            v{v.version}
            {label(v)}
            {v.withdrawn ? " (withdrawn)" : ""}
          </option>
        ))}
        {version && !pinned && <option value={version}>v{version} (not in catalog)</option>}
      </select>
    </label>
  );
}
