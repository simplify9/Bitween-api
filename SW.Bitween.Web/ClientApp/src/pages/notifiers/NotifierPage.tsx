import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUpRight, Trash2 } from "lucide-react";
import { api, type NotificationEntry, type Notifier } from "../../api";
import { useSessionCan } from "../../auth/useSessionCan";
import { HistoryCard } from "../../components/config/HistoryCard";
import { Badge, EmptyState, LoadError, LoadingBlock } from "../../components/ui/basics";
import { isNotFound } from "../../components/ui/isNotFound";
import { Checkbox, Field, TextInput } from "../../components/ui/forms";
import { EditableTitle, Panel, UnsavedBar } from "../../components/ui/Panel";
import { ConfirmDialog } from "../../components/ui/overlays";
import { MoreActionsMenu } from "../../components/layout/HeaderActions";
import { MiniTable } from "../../components/ui/Table";
import { AdapterPicker } from "../../components/config/AdapterPicker";
import { useAdapterCatalog } from "../../components/config/adapterCatalog";
import { propertyLabel } from "../../components/config/propertyLabels";
import { SettingHint } from "../../components/config/SettingsSections";
import { useSubscriptionsCache } from "../../components/config/lookups";
import { timeAgo } from "../../lib/dates";
import { BackLink } from "../../components/ui/BackLink";
import { keys } from "../../api/queryKeys";
import { ExceptionLine } from "../../components/ui/Exception";
import { useLeaveGuard } from "../../lib/useLeaveGuard";
import { usePageTitle } from "../../lib/pageTitle";
import { SearchBox } from "../../components/ui/SearchBox";
import { TypeBadge } from "../../components/config/shared";

type Draft = Omit<Notifier, "id" | "createdOn">;

/** Delivery history. The failure reason is a column, not a drill-down. */
function NotificationsList({ items }: { items: NotificationEntry[] }) {
  return (
    <MiniTable
      rows={items}
      rowKey={(n) => `${n.xchangeId}-${n.on}`}
      empty="Nothing sent yet."
      columns={[
        {
          header: "Exchange",
          wrap: true,
          cell: (n) => (
            <Link
              to={`/exchanges?ids=${encodeURIComponent(n.xchangeId)}`}
              className="block font-mono text-xs text-ink-600 hover:link"
            >
              {n.xchangeId}
            </Link>
          ),
        },
        {
          header: "Result",
          cell: (n) => (n.success ? <Badge tone="ok">Sent</Badge> : <Badge tone="danger">Failed</Badge>),
        },
        {
          header: "Reason",
          truncate: true,
          cell: (n) =>
            n.exception ? (
              <ExceptionLine text={n.exception} icon className="text-[12px] text-danger-700" />
            ) : (
              <span className="text-ink-500">-</span>
            ),
        },
        {
          header: "When",
          align: "right",
          className: "whitespace-nowrap",
          cell: (n) => <span className="text-xs text-ink-500">{timeAgo(n.on)}</span>,
        },
      ]}
    />
  );
}

export function NotifierPage() {
  const { id = "" } = useParams();
  const notifierId = Number(id);
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const canEdit = useSessionCan("notifiers.edit");
  const canDelete = useSessionCan("notifiers.delete");

  const notifier = useQuery({
    queryKey: keys.notifiers.detail(notifierId),
    queryFn: () => api.getNotifier(notifierId),
    retry: false,
  });
  usePageTitle(notifier.data?.name);
  const channels = useAdapterCatalog("handler");
  const subscriptions = useSubscriptionsCache();

  const [draft, setDraft] = useState<Draft | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [watchSearch, setWatchSearch] = useState("");
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    if (!loaded && notifier.data) {
      const { id: _id, createdOn: _c, recentNotifications: _r, ...rest } = notifier.data;
      setDraft(structuredClone(rest));
      setLoaded(true);
    }
  }, [notifier.data, loaded]);

  const dirty = useMemo(() => {
    if (!notifier.data || !draft) return false;
    const { id: _id, createdOn: _c, recentNotifications: _r, ...saved } = notifier.data;
    return JSON.stringify(draft) !== JSON.stringify(saved);
  }, [notifier.data, draft]);

  const save = useMutation({
    mutationFn: () => api.updateNotifier(notifierId, draft!),
    onSuccess: async () => {
      // Awaited before the draft is re-synced, or the re-sync would seed from stale data.
      await queryClient.invalidateQueries({ queryKey: keys.notifiers.all });
      setLoaded(false);
    },
  });

  const { leave, dialog: leaveDialog } = useLeaveGuard(dirty);

  if (notifier.isPending) return <LoadingBlock label="Loading notifier…" />;
  if (notifier.isError && !isNotFound(notifier.error))
    return <LoadError error={notifier.error} what="this notifier" onRetry={() => void notifier.refetch()} />;
  if (notifier.isError)
    return (
      <EmptyState title="This notifier no longer exists">
        <Link to="/notifiers" className="font-medium link">
          Back to notifiers
        </Link>
      </EmptyState>
    );

  const n = notifier.data;
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) =>
    setDraft((d) => (d ? { ...d, [key]: value } : d));

  const channel = channels.data?.find((c) => c.id === draft?.channelId);
  const watchesNothing = draft !== null && draft.subscriptionIds.length === 0;

  const needle = watchSearch.trim().toLowerCase();
  const filteredSubscriptions = (subscriptions.data ?? []).filter(
    (s) => !needle || s.name.toLowerCase().includes(needle),
  );

  const toggleSubscription = (setupId: number, include: boolean) =>
    setDraft((d) =>
      d
        ? {
            ...d,
            subscriptionIds: include
              ? [...d.subscriptionIds, setupId]
              : d.subscriptionIds.filter((x) => x !== setupId),
          }
        : d,
    );

  return (
    <div className="pb-24">
      {leaveDialog}
      <BackLink to="/notifiers" label="Notifiers" />

      <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2.5 text-[22px] font-semibold tracking-tight text-ink-900">
            <EditableTitle
              value={draft?.name ?? n.name}
              onChange={(value) => set("name", value)}
              disabled={!canEdit}
              placeholder="Notifier name" maxLength={100}
            />
            {draft && (
              <button
                type="button"
                disabled={!canEdit}
                onClick={() => set("enabled", !draft.enabled)}
                title="Turn off to pause this notifier without losing its setup."
                className={`shrink-0 rounded-md px-2 py-0.5 text-xs font-medium disabled:cursor-not-allowed ${
                  draft.enabled ? "bg-ok-100 text-ok-600 hover:bg-ok-200/70" : "bg-ink-100 text-ink-700 hover:bg-ink-200"
                }`}
              >
                {draft.enabled ? "Active" : "Off"}
              </button>
            )}
          </h1>
        </div>

        <MoreActionsMenu
          actions={[
            {
              label: "Delete",
              icon: <Trash2 className="size-4" />,
              danger: true,
              onSelect: () => setDeleting(true),
              hidden: !canDelete,
            },
          ]}
        />
      </div>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="min-w-0 space-y-5">
          <Panel title="Send when" description="Which exchange outcomes trigger a notification.">
            {draft && (
              <div className="space-y-3">
                <Checkbox
                  label="An exchange fails"
                  description="The pipeline errored and the exchange didn't complete."
                  checked={draft.onFailed}
                  disabled={!canEdit}
                  onChange={(e) => set("onFailed", e.target.checked)}
                />
                <Checkbox
                  label="A result comes back bad"
                  description="The exchange completed, but the reply reported a failure."
                  checked={draft.onBadResult}
                  disabled={!canEdit}
                  onChange={(e) => set("onBadResult", e.target.checked)}
                />
                <Checkbox
                  label="An exchange succeeds"
                  description="For confirmations on critical flows."
                  checked={draft.onSuccess}
                  disabled={!canEdit}
                  onChange={(e) => set("onSuccess", e.target.checked)}
                />
                {!draft.onFailed && !draft.onBadResult && !draft.onSuccess && (
                  <p className="rounded-lg bg-warn-100 px-3 py-2 text-[13px] text-warn-700">
                    No outcomes selected - this notifier never sends anything.
                  </p>
                )}
              </div>
            )}
          </Panel>

          <Panel title="Channel" description="How notifications are delivered.">
            {draft && (
              <div className="space-y-4">
                <div className="max-w-sm">
                  <Field label="Deliver via" htmlFor="nf-channel">
                    <AdapterPicker
                      id="nf-channel"
                      kind="handler"
                      label="Deliver via"
                      value={draft.channelId}
                      catalog={channels.data ?? []}
                      loading={channels.isPending}
                      disabled={!canEdit || channels.isPending}
                      onChange={(v) => set("channelId", v)}
                    />
                  </Field>
                </div>
                {channel && channel.props.length > 0 && (
                  <div className="grid gap-4 sm:grid-cols-2">
                    {channel.props.map((prop) => (
                      <Field
                        key={prop.key}
                        label={prop.optional ? propertyLabel(prop.key, prop.displayName) : `${propertyLabel(prop.key, prop.displayName)} *`}
                        htmlFor={`nf-prop-${prop.key}`}
                        hint={
                          <SettingHint
                            rawKey={prop.key}
                            label={propertyLabel(prop.key, prop.displayName)}
                            help={prop.description}
                          />
                        }
                      >
                        <TextInput
                          id={`nf-prop-${prop.key}`}
                          type={prop.secret ? "password" : "text"}
                          value={draft.channelProperties[prop.key] ?? ""}
                          disabled={!canEdit}
                          placeholder={prop.default}
                          onChange={(e) =>
                            set("channelProperties", {
                              ...draft.channelProperties,
                              [prop.key]: e.target.value,
                            })
                          }
                        />
                      </Field>
                    ))}
                  </div>
                )}
              </div>
            )}
          </Panel>
        </div>

        <div className="min-w-0 space-y-5">
          <Panel title="Watches" description="The subscriptions this notifier fires for.">
            {subscriptions.isPending || !draft ? (
              <LoadingBlock label="Loading subscriptions…" />
            ) : (
              <div className="space-y-3">
                {watchesNothing && (
                  <p className="rounded-lg bg-warn-100 px-3 py-2 text-[13px] text-warn-700">
                    This notifier watches nothing, so it never sends anything. Pick at least one
                    subscription.
                  </p>
                )}
                <SearchBox value={watchSearch} onChange={setWatchSearch} label="Search subscriptions" className="" />
                <ul className="max-h-80 space-y-1.5 overflow-y-auto pr-1">
                  {filteredSubscriptions.map((s) => (
                    <li key={s.id} className="flex items-center gap-1">
                      <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 text-sm">
                        <input
                          type="checkbox"
                          checked={draft.subscriptionIds.includes(s.id)}
                          disabled={!canEdit}
                          onChange={(e) => toggleSubscription(s.id, e.target.checked)}
                          className="size-4 shrink-0 cursor-pointer rounded accent-crimson-600"
                        />
                        <span className="min-w-0 flex-1 truncate font-medium text-ink-800">
                          {s.name}
                        </span>
                        <TypeBadge type={s.type} />
                      </label>
                      <Link
                        to={`/subscriptions/${s.id}`}
                        aria-label={`Open ${s.name}`}
                        title="Open"
                        className="shrink-0 rounded-md p-1 text-ink-500 hover:bg-ink-100 hover:text-ink-700"
                      >
                        <ArrowUpRight className="size-3.5" />
                      </Link>
                    </li>
                  ))}
                  {filteredSubscriptions.length === 0 && (
                    <li className="px-1 py-2 text-sm text-ink-500">No subscriptions match.</li>
                  )}
                </ul>
              </div>
            )}
          </Panel>

          <Panel
            title="Recent notifications"
            description="Every delivery attempt - expand a failed one to see why."
          >
            <NotificationsList items={n.recentNotifications} />
          </Panel>

          <HistoryCard entityName="Notifier" entityKey={id} />
        </div>
      </div>

      {canEdit && dirty && (
        <UnsavedBar
          busy={save.isPending}
          error={save.error?.message}
          blocked={draft && !draft.channelId ? "Pick how to deliver it." : undefined}
          onSave={() => save.mutate()}
          onDiscard={() => setLoaded(false)}
        />
      )}

      {deleting && (
        <ConfirmDialog
          title="Delete this notifier?"
          body={
            <>
              <strong className="font-medium text-ink-800">{n.name}</strong> will be gone for good,
              along with the list of subscriptions it watches. The notifications it already sent are
              kept.
            </>
          }
          confirmLabel="Delete notifier"
          onConfirm={async () => {
            await api.deleteNotifier(notifierId);
            // Only marked stale: asked for now, the deleted record is asked for too. The list asks as it opens.
            void queryClient.invalidateQueries({ queryKey: keys.notifiers.all, refetchType: "none" });
            leave(() => navigate("/notifiers", { replace: true }));
          }}
          onClose={() => setDeleting(false)}
        />
      )}
    </div>
  );
}
