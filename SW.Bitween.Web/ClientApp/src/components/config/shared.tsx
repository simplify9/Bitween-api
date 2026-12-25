import { Fragment, useState, type ReactNode } from "react";
import { Link } from "react-router";
import { Check, ChevronDown, Copy } from "lucide-react";
import {
  type ExchangeRef,
  type SubscriptionInfo,
  type SubscriptionRow,
  type SubscriptionSetupRef,
  type SubscriptionType,
  type AuditChange,
  type TrailEntry,
} from "../../api";
import { Badge } from "../ui/basics";
import { Popover } from "../ui/Popover";
import { MiniTable } from "../ui/Table";
import { formatDate, timeAgo } from "../../lib/dates";
import { useSessionCan } from "../../auth/useSessionCan";
import { propertyLabel } from "../../lib/auditLabels";
import {
  ACTION_LABEL,
  ACTION_TONE,
  actorName,
  collapseMachineRuns,
  isRun,
  summarizeChange,
  type MachineRun,
} from "../../lib/auditSummary";
import { DIRECT_TRIGGER, SUBSCRIPTION_TYPE_LABELS, namesSomething } from "./subscriptionLabels";
import { useFailingSubscriptions } from "../metrics/useFailingSubscriptions";

/**
 * A subscription's type. The two direct types read "Direct" with a quiet note on how they
 * are called, rather than the warning-yellow "Legacy" they used to carry beside a healthy
 * row: nothing is wrong with them, they just have no gateway in front.
 */
export function TypeBadge({ type }: { type: SubscriptionType }) {
  const how = DIRECT_TRIGGER[type];
  if (!how) return <Badge>{SUBSCRIPTION_TYPE_LABELS[type]}</Badge>;
  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap">
      <Badge title="Runs when something calls it directly, not through a gateway or a schedule.">Direct</Badge>
      <span className="text-[11px] text-ink-500">{how}</span>
    </span>
  );
}

/** Enabled/paused pair - a subscription can be both enabled and paused. */
export function SubscriptionStatusBadges({
  enabled,
  paused,
}: {
  enabled: boolean;
  paused: boolean;
}) {
  return (
    <span className="inline-flex items-center gap-1">
      {enabled ? (
        <Badge tone="ok" title="Runs when its trigger fires.">Active</Badge>
      ) : (
        <Badge title="Turned off - nothing will run it, even if a trigger fires.">Disabled</Badge>
      )}
      {paused && (
        <Badge
          tone="warn"
          title="Paused, not off. What reaches it by content, a bus route or a Then step is held; API calls and scheduled runs go ahead all the same."
        >
          Paused
        </Badge>
      )}
    </span>
  );
}

export function HealthBadge({
  isRunning,
  consecutiveFailures,
}: {
  isRunning: boolean;
  consecutiveFailures: number;
}) {
  if (consecutiveFailures > 0)
    return (
      <Badge
        tone="danger"
        title="Runs in a row that ended in an error since the last success - check its retry policy and last exception."
      >
        {consecutiveFailures} failure{consecutiveFailures === 1 ? "" : "s"}
      </Badge>
    );
  if (isRunning) return <Badge tone="ok" title="Executing right now.">Running</Badge>;
  return <Badge title="Not executing right now - normal between runs.">Idle</Badge>;
}

export function ExchangeStatusBadge({
  status,
}: {
  status: ExchangeRef["status"];
}) {
  if (status === "success") return <Badge tone="ok" title="Delivered without error.">Success</Badge>;
  if (status === "failed")
    return (
      <Badge tone="danger" title="The exchange itself couldn't be processed or delivered.">
        Failed
      </Badge>
    );
  if (status === "badResponse")
    return (
      <Badge
        tone="warn"
        title="Delivered fine, but the receiver's own reply reports an error."
      >
        Bad response
      </Badge>
    );
  return <Badge tone="neutral" title="Still in progress.">Processing</Badge>;
}

export function PromotedProps({
  properties,
  max = 3,
  fallbackId,
}: {
  properties: Record<string, string | null> | null;
  max?: number;
  /**
   * Shown when the information type promotes nothing, or promotes nothing this
   * payload carried. A bare em dash left the row with no identity at all - the id
   * is a poor name but it is the only one left, and it makes the row addressable.
   * Shown whole: an id cut to its first eight characters is not something you can
   * match against a log line or quote to anyone, which is the only thing it is for.
   */
  fallbackId?: string;
}) {
  // The backend hands the promoted bag over as it found it, so a promoted path
  // that resolved to nothing arrives as a null value rather than as an empty
  // string. Normalise once, here, so nothing downstream has to keep asking.
  const entries: [string, string][] = Object.entries(properties ?? {}).map(([k, v]) => [k, v ?? ""]);

  // Keys whose values are all empty are treated like no promoted properties at all. An
  // information type can promote three paths that a payload never filled, and
  // "merchant= orderRef= destination=" then names every exchange of that type equally - three
  // chips that say which fields exist and nothing about which record this is.
  // break-all: the id is one unbroken run of hex with nowhere natural to wrap, and
  // these lists also sit in ~360px side panels, where nowrap pushed the last column
  // off the edge.
  if (!namesSomething(properties))
    return fallbackId ? (
      <span className="font-mono text-xs break-all text-ink-500">{fallbackId}</span>
    ) : (
      <span className="text-[13px] text-ink-500">-</span>
    );

  const shown = entries.slice(0, max);
  const rest = entries.length - shown.length;
  // A value the chip had to cut is every bit as hidden as one that didn't fit in
  // the cell at all, so either is reason enough to offer the panel. Cutting by
  // characters rather than by CSS is what makes that knowable here.
  const cut = shown.some(([, v]) => v.length > VALUE_CHIP_CAP);

  return (
    <span className="flex flex-wrap items-center gap-1">
      {shown.map(([k, v]) => (
        <code
          key={k}
          className="max-w-full rounded bg-ink-100 px-1.5 py-0.5 font-mono text-[11px] wrap-anywhere text-ink-700"
        >
          <span className="text-ink-500">{k}=</span>
          {v.length > VALUE_CHIP_CAP ? `${v.slice(0, VALUE_CHIP_CAP)}…` : v}
        </code>
      ))}
      {(rest > 0 || cut) && (
        <Popover
          label={`Show all ${entries.length} promoted properties`}
          width="w-96"
          button={
            // A chevron rather than another ellipsis when nothing overflowed:
            // the cut value already ends in one, and two in a row read as one
            // more character of the value instead of as a control.
            <span className="flex items-center rounded bg-ink-100 px-1.5 py-0.5 font-mono text-[11px]">
              {rest > 0 ? `+${rest}` : <ChevronDown className="size-3" aria-hidden />}
            </span>
          }
        >
          <PromotedPropsPanel entries={entries} />
        </Popover>
      )}
    </span>
  );
}

/**
 * How much of one value a chip shows before the panel has to carry it. Long
 * enough for a trace code or a hostname, short enough that one runaway value
 * can't take the column away from every other row on the page.
 */
const VALUE_CHIP_CAP = 28;

/**
 * Every promoted property, in full.
 *
 * The row can only afford three chips and a cut value, and these are the fields
 * people actually search on - "which of these is Northwind's order" is answered
 * here, so it can't be a `title` attribute: a tooltip can't be selected, copied,
 * or scrolled, and ten properties don't fit in one. Keys and values line up in
 * two columns and long values wrap, because a value cut twice is no better than
 * a value cut once.
 */
function PromotedPropsPanel({ entries }: { entries: [string, string][] }) {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    await navigator.clipboard.writeText(entries.map(([k, v]) => `${k}=${v}`).join("\n"));
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };

  return (
    <>
      <div className="flex items-center justify-between gap-2 px-1.5 pb-1.5">
        <p className="text-[11px] font-medium tracking-wide text-ink-500 uppercase">
          {entries.length} promoted {entries.length === 1 ? "property" : "properties"}
        </p>
        <button
          type="button"
          onClick={copy}
          className="flex shrink-0 cursor-pointer items-center gap-1 rounded px-1 py-0.5 text-[11px] font-medium text-ink-500 hover:bg-ink-50 hover:text-ink-800"
        >
          {copied ? <Check className="size-3 text-ok-600" /> : <Copy className="size-3" />}
          {copied ? "Copied" : "Copy all"}
        </button>
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 border-t border-ink-100 px-1.5 pt-2">
        {entries.map(([k, v]) => (
          <Fragment key={k}>
            <dt className="font-mono text-[11px] text-ink-500">{k}</dt>
            <dd className="font-mono text-[11px] break-words text-ink-800">{v}</dd>
          </Fragment>
        ))}
      </dl>
    </>
  );
}

/**
 * Recent exchanges for one partner / information type / subscription.
 *
 * Leads with the promoted properties, because they are the only column that says
 * what the exchange *was*. The id led before and answered the question nobody
 * asks - it's a 32-character guid, so all you could fit was the first eight
 * characters of something meaningless even in full. "Northwind says three orders
 * are missing" is answered by reading order numbers off these rows; it used to
 * take eight clicks.
 *
 * The id gets no column of its own. These panels are ~360px wide and a complete
 * guid would spend most of that on 32 characters nobody reads. Clicking the row
 * opens it in Exchanges, where the full id is shown and copyable.
 *
 * When an exchange has no promoted properties there is nothing to lead with, so
 * the short id stands in - a row still needs a handle, and admitting "no
 * properties, here's the id" beats an empty cell.
 *
 * `hide` drops a column that is constant for the host page - Partner on a
 * partner's page, Type on an information type's - which is where the width for
 * the properties comes from.
 */
export function ExchangesList({
  items,
  hide = [],
}: {
  items: ExchangeRef[];
  hide?: ("partner" | "type")[];
}) {
  const columns = [
    {
      header: "What",
      wrap: true,
      cell: (x: ExchangeRef) => {
        const properties = Object.entries(x.promotedProperties ?? {});
        return (
          <Link
            to={`/exchanges?ids=${encodeURIComponent(x.id)}`}
            title={
              properties.length > 0
                ? `${x.id}\n\n${properties.map(([k, v]) => `${k}=${v}`).join("\n")}`
                : x.id
            }
            className="block hover:opacity-70"
          >
            <PromotedProps
              properties={x.promotedProperties ?? null}
              max={1}
              fallbackId={x.id}
            />
          </Link>
        );
      },
    },
    ...(hide.includes("type")
      ? []
      : [
          {
            header: "Type",
            cell: (x: ExchangeRef) => (
              <code className="font-mono text-xs text-ink-500">
                {x.informationTypeCode}
              </code>
            ),
          },
        ]),
    ...(hide.includes("partner")
      ? []
      : [
          {
            header: "Partner",
            truncate: true,
            cell: (x: ExchangeRef) => (
              <span className="block truncate text-[13px] text-ink-600" title={x.partnerName}>
                {x.partnerName ?? "-"}
              </span>
            ),
          },
        ]),
    {
      header: "Status",
      cell: (x: ExchangeRef) => <ExchangeStatusBadge status={x.status} />,
    },
    {
      header: "When",
      align: "right" as const,
      className: "whitespace-nowrap",
      cell: (x: ExchangeRef) => (
        <span className="text-xs text-ink-500">{timeAgo(x.on)}</span>
      ),
    },
  ];

  return (
    <MiniTable
      rows={items}
      rowKey={(x) => x.id}
      empty="No exchanges yet."
      columns={columns}
    />
  );
}

/** Subscriptions referencing this entity, each linking to its page. */
export function SetupList({ items }: { items: SubscriptionSetupRef[] }) {
  return (
    <MiniTable
      rows={items}
      rowKey={(s) => s.id}
      search={{ text: (s) => s.name, noun: "subscriptions" }}
      empty="Not used by any subscription."
      columns={[
        {
          header: "Subscription",
          wrap: true,
          cell: (s) => (
            <Link
              to={`/subscriptions/${s.id}`}
              className="block font-medium text-ink-800 hover:link"
            >
              {s.name}
            </Link>
          ),
        },
        {
          header: "Type",
          align: "right",
          cell: (s) => <TypeBadge type={s.type} />,
        },
      ]}
    />
  );
}

/**
 * Roll-up health for what a gateway feeds. A gateway itself has no state worth
 * reporting - it is only as healthy as the pipelines behind it, and "3 partners
 * attached" says nothing about whether any of them currently works.
 */
export function WiredHealthBadge({
  rows,
  empty,
}: {
  rows: SubscriptionRow[];
  empty: string;
}) {
  const failingIds = useFailingSubscriptions();
  if (rows.length === 0) return <Badge tone="warn" title={empty}>{empty}</Badge>;
  const failing = rows.filter((r) => r.consecutiveFailures > 0 || failingIds.has(r.id)).length;
  if (failing > 0)
    return (
      <Badge tone="danger" title="Subscriptions behind this whose latest runs failed, or fewer than 90% of whose exchanges succeeded in the last 7 days.">
        {failing} failing
      </Badge>
    );
  const paused = rows.filter((r) => r.paused).length;
  if (paused > 0)
    return (
      <Badge tone="warn" title="At least one subscription behind this gateway is paused.">
        {paused} paused
      </Badge>
    );
  const disabled = rows.filter((r) => !r.enabled).length;
  if (disabled > 0)
    return (
      <Badge title="At least one subscription behind this gateway is disabled.">{disabled} disabled</Badge>
    );
  return (
    <Badge tone="ok" title="Nothing behind this is failing over the last 7 days, paused or disabled.">
      Healthy
    </Badge>
  );
}

/**
 * The columns describing the pipeline behind one gateway attachment or route.
 *
 * These tables are the only 1:1 place in the gateway story - one row is exactly
 * one partner and one subscription - so this is where its configuration can be
 * stated in separate columns without the reader having to guess which value
 * pairs with which. The parent list can't do it: two parallel lists in a row
 * lose their pairing, which is why the gateway tables carry only aggregates.
 *
 * Everything here comes from caches the app already holds, keyed by subscription
 * id; the gateway endpoints know none of it.
 */
export interface CellLink {
  key: string | number;
  name: string;
  href: string;
  /** Shown beside the name inside the popover, e.g. the record's type. */
  note?: ReactNode;
}

/**
 * A cell listing the records something is wired to: the first couple inline,
 * the rest behind a popover.
 *
 * "3 places" tells you a thing is in use but nothing you can act on - you still
 * have to open the row to learn whether it's safe to touch. Names answer that in
 * the table. The overflow goes into a popover rather than wrapping, so row
 * height stays fixed and the table keeps its rhythm, and nothing ends up
 * reachable only by opening the record's own page.
 */
export function LinkListCell({
  items,
  label,
}: {
  items: CellLink[];
  /** Plural noun for the popover heading, e.g. "subscriptions". */
  label: string;
}) {
  if (items.length === 0) return <span className="text-ink-500">-</span>;

  // One of something is just that thing. A chip reading "1" would cost the name and
  // buy a popover with a single row in it.
  if (items.length === 1) {
    const only = items[0];
    const link = (
      <Link
        to={only.href}
        onClick={(e) => e.stopPropagation()}
        title={only.name}
        // Beside its note the name gets the room that is left, which in a tight table was one letter.
        // A short one says nowrap too, or the table sizes the column as if it broke and cuts the note.
        className={`block text-[13px] text-ink-700 hover:link ${
          !only.note ? "min-w-0" : only.name.length > 16 ? "min-w-28" : "shrink-0 whitespace-nowrap"
        }`}
      >
        {only.name}
      </Link>
    );
    // Its note says as much about one as it does inside the popover about many.
    return only.note ? (
      <span className="flex items-center gap-1.5">
        {link}
        <span className="shrink-0">{only.note}</span>
      </span>
    ) : (
      link
    );
  }

  return (
    <span className="flex items-baseline gap-1 text-[13px]">
      <Popover
        label={`Show all ${items.length} ${label}`}
        width="w-80"
        button={
          // The noun rides along with the count because the column header often can't
          // supply it - "Used by" alone never says used by *what*. A bare digit also
          // reads as data you can't act on, so the list behind it would never be found.
          <span
            className="rounded bg-ink-100 px-1.5 py-0.5 text-[12px] font-medium text-ink-700"
            title={items.map((s) => s.name).join(", ")}
          >
            <span className="tabular-nums">{items.length}</span> {label}
          </span>
        }
      >
        <p className="px-1.5 pb-1.5 text-[11px] font-medium tracking-wide text-ink-500 uppercase">
          {items.length} {label}
        </p>
        <ul className="border-t border-ink-100 pt-1">
          {items.map((s) => (
            <li key={s.key}>
              <Link
                to={s.href}
                className="flex items-center justify-between gap-2 rounded-lg px-1.5 py-1.5 hover:bg-ink-50"
              >
                <span className="truncate text-[13px] font-medium text-ink-800">
                  {s.name}
                </span>
                {s.note}
              </Link>
            </li>
          ))}
        </ul>
      </Popover>
    </span>
  );
}

/** `LinkListCell` for the commonest case: the subscriptions using something. */
export function UsedByCell({ items }: { items: SubscriptionInfo[] }) {
  return (
    <LinkListCell
      label="subscriptions"
      items={items.map((s) => ({
        key: s.id,
        name: s.name,
        href: `/subscriptions/${s.id}`,
        note: <TypeBadge type={s.type} />,
      }))}
    />
  );
}

/** How one value reads in the panel: quoted if text, "empty" if there is nothing. */
const showValue = (v: unknown) =>
  v === null || v === undefined ? "empty" : typeof v === "string" ? `"${v}"` : JSON.stringify(v);

/**
 * The property names, with the before/after values behind a popover.
 *
 * A created row is recorded as a full snapshot rather than a diff, so its list runs to every
 * column the entity has - unreadable as a cell. The values used to live in a `title`, which
 * only a mouse can reach; this is a real control, so it works from the keyboard and on touch.
 *
 * `subject` names the row itself, for a list that mixes rows of one kind: the settings history
 * was eight lines of "Added, Value, System" that never said which setting.
 */
export function ChangedCell({
  changes: all,
  entity,
  action = "Modified",
  subject,
}: {
  changes: AuditChange[];
  entity?: string;
  action?: TrailEntry["action"];
  subject?: string;
}) {
  // Ids and timestamps the database keeps for itself are not what anyone changed: a new row used
  // to read "Id, CreatedBy, CreatedOn +3 more". A creation also leaves out the columns left empty.
  const { changes, shown, more } = summarizeChange(entity, action, all);
  if (changes.length === 0 && !subject) return <span className="text-ink-500">-</span>;
  if (changes.length === 0) return <span className="block text-[13px] font-medium text-ink-800">{subject}</span>;

  const label = (c: AuditChange) => propertyLabel(entity, c.property);
  // A setting is one value, so its name already says what changed; "Value" after it adds nothing.
  const fields = subject && changes.every((c) => c.property === "Value") ? [] : shown;

  return (
    <Popover
      label={`Show what changed${subject ? ` in ${subject}` : ""}: ${changes.map(label).join(", ")}`}
      width="w-96"
      button={
        <span className="block text-left text-[13px] text-ink-600">
          {subject && <span className="font-medium text-ink-800">{subject}</span>}
          {subject && fields.length > 0 && ": "}
          {fields.join(", ")}
          {more > 0 && fields.length > 0 && <span className="text-ink-500"> +{more} more</span>}
        </span>
      }
    >
      <dl className="space-y-2">
        {changes.map((c) => (
          <div key={c.property}>
            <dt className="text-[12px] font-medium text-ink-800">{label(c)}</dt>
            <dd className="mt-0.5 font-mono text-[11px] break-all text-ink-600">
              <span className="text-ink-500">{showValue(c.old)}</span>
              <span aria-hidden> → </span>
              <span className="sr-only"> changed to </span>
              {showValue(c.new)}
            </dd>
          </div>
        ))}
      </dl>
    </Popover>
  );
}

const ACTION_TITLE: Record<TrailEntry["action"], string> = {
  Added: "This row was created.",
  Modified: "Some of this row's fields were changed.",
  Deleted: "This row was deleted. The values shown are what it held.",
};

/** Created, Changed or Deleted, as a chip in the app's own tones. Shared with the audit trail page. */
export function ActionBadge({ action }: { action: TrailEntry["action"] }) {
  return (
    <Badge tone={ACTION_TONE[action]} title={ACTION_TITLE[action]}>
      {ACTION_LABEL[action]}
    </Badge>
  );
}

/** Who saved a change: a link to the member, or the machine's name in plain text. */
export function Actor({ entry }: { entry: TrailEntry }) {
  const canOpen = useSessionCan(entry.byServiceAccount ? "service-accounts.view" : "users.view");
  if (entry.byUserId && !canOpen) return <span className="block text-ink-600">{entry.by}</span>;
  return entry.byUserId ? (
    <Link
      to={`/team/${entry.byServiceAccount ? "service-accounts" : "members"}/${entry.byUserId}`}
      className="block text-ink-600 hover:link"
    >
      {entry.by}
    </Link>
  ) : (
    <span className="block text-ink-600" title="No signed-in user - a scheduled job or a bus consumer.">
      {actorName(entry)}
    </span>
  );
}

/** One line of the table: an entry, a folded run of machine writes, or an entry shown from an opened run. */
type TrailLine = { entry: TrailEntry; run?: MachineRun; inRun?: boolean };

/**
 * Audit trail for an entity, newest first. Shared by every hub page that has one.
 *
 * Every column is derived from the change tracker rather than written by hand at each
 * call site, which is why deletions appear here at all - the trails this replaced only
 * ever recorded creates and updates.
 *
 * Back-to-back identical writes by a machine (the scheduler noting a job's next run) fold into
 * one line with a count, opened on request; four of them used to fill half the card.
 */
export function TrailTable({
  entries,
  subjectOf,
}: {
  entries: TrailEntry[];
  /** Names the row each entry is about, where the list covers a whole kind (see `ChangedCell`). */
  subjectOf?: (entry: TrailEntry) => string | undefined;
}) {
  const [opened, setOpened] = useState<string[]>([]);
  const toggle = (id: string) =>
    setOpened((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  const lines: TrailLine[] = collapseMachineRuns(entries).flatMap((row) =>
    isRun(row)
      ? [
          { entry: row.entries[0], run: row },
          ...(opened.includes(row.id) ? row.entries.map((entry) => ({ entry, inRun: true })) : []),
        ]
      : [{ entry: row }],
  );

  return (
    <MiniTable
      rows={lines}
      rowKey={(l) => (l.run ? `run:${l.run.id}` : l.entry.id)}
      empty="Nothing recorded yet."
      columns={[
        {
          header: "Action",
          headerTitle: "Whether the row was created, changed or deleted.",
          // An entry shown from an opened run hangs off the run's line rather than repeating its chip.
          cell: ({ entry, inRun }) =>
            inRun ? (
              <span aria-hidden className="ml-3 block h-4 border-l-2 border-ink-200" />
            ) : (
              <ActionBadge action={entry.action} />
            ),
        },
        {
          header: "Changed",
          headerTitle: "The fields this change touched. Open one to see the values.",
          wrap: true,
          cell: ({ entry }) => (
            <ChangedCell
              changes={entry.changes}
              entity={entry.entityName}
              action={entry.action}
              subject={subjectOf?.(entry)}
            />
          ),
        },
        {
          header: "By",
          wrap: true,
          cell: ({ entry, run }) =>
            run ? (
              <span className="block text-ink-600">
                {actorName(entry)}, {run.entries.length} times{" "}
                <button
                  type="button"
                  onClick={() => toggle(run.id)}
                  aria-expanded={opened.includes(run.id)}
                  className="text-xs link"
                >
                  {opened.includes(run.id) ? "Hide" : "Show each"}
                </button>
              </span>
            ) : (
              <Actor entry={entry} />
            ),
        },
        {
          header: "When",
          align: "right",
          className: "whitespace-nowrap",
          cell: ({ entry, run }) => (
            <span className="text-xs text-ink-500" title={run ? formatDate(entry.on) : undefined}>
              {run ? `last ${timeAgo(entry.on)}` : formatDate(entry.on)}
            </span>
          ),
        },
      ]}
    />
  );
}

/** Subscriptions referencing one particular key or value, with their type. */
export function SubscriptionMiniList({
  items,
  emptyText,
}: {
  items: SubscriptionInfo[];
  emptyText: string;
}) {
  return (
    <MiniTable
      rows={items}
      rowKey={(s) => s.id}
      search={{ text: (s) => s.name, noun: "subscriptions" }}
      empty={emptyText}
      columns={[
        {
          header: "Subscription",
          wrap: true,
          cell: (s) => (
            <Link
              to={`/subscriptions/${s.id}`}
              className="block font-medium text-ink-800 hover:link"
            >
              {s.name}
            </Link>
          ),
        },
        {
          header: "Type",
          align: "right",
          cell: (s) => <TypeBadge type={s.type} />,
        },
      ]}
    />
  );
}
