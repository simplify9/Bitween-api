import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Trash2 } from "lucide-react";
import { api, referencesGlobal } from "../../api";
import { useSessionCan } from "../../auth/useSessionCan";
import { HistoryCard } from "../../components/config/HistoryCard";
import { EmptyState, LoadError, LoadingBlock } from "../../components/ui/basics";
import { isNotFound } from "../../components/ui/isNotFound";
import { DeleteDialog, counted } from "../../components/ui/DeleteDialog";
import { MoreActionsMenu } from "../../components/layout/HeaderActions";
import { KeyValueEditor, type KvRow } from "../../components/ui/KeyValueEditor";
import { newRowsProblem, toRecord, toRows } from "../../components/ui/keyValueRows";
import { EditableTitle, Panel, UnsavedBar } from "../../components/ui/Panel";
import { MiniTable } from "../../components/ui/Table";
import { BackLink } from "../../components/ui/BackLink";
import { keys } from "../../api/queryKeys";
import { useLeaveGuard } from "../../lib/useLeaveGuard";
import { SubscriptionMiniList, TypeBadge } from "../../components/config/shared";
import { useSubscriptionsCache } from "../../components/config/lookups";
import { usePageTitle } from "../../lib/pageTitle";
import { retypeMessage } from "../../lib/storedSecrets";

export function GlobalValueSetPage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const canEdit = useSessionCan("global-values.edit");
  const canDelete = useSessionCan("global-values.delete");

  const set = useQuery({
    queryKey: keys.valueSets.detail(id),
    queryFn: () => api.getValueSet(id),
    retry: false,
  });
  usePageTitle(set.data?.name);
  const subscriptions = useSubscriptionsCache();

  const [name, setName] = useState("");
  const [rows, setRows] = useState<KvRow[] | null>(null);
  const [secretKeys, setSecretKeys] = useState<string[]>([]);
  const [deleting, setDeleting] = useState(false);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    if (!loaded && set.data) {
      setName(set.data.name);
      setRows(toRows(set.data.values));
      setSecretKeys([...set.data.secretProperties]);
      setLoaded(true);
    }
  }, [set.data, loaded]);

  const dirty = useMemo(() => {
    if (!set.data || rows === null) return false;
    return (
      name !== set.data.name ||
      JSON.stringify(toRecord(rows)) !== JSON.stringify(set.data.values) ||
      !!newRowsProblem(rows, toRows(set.data.values)) ||
      // Locking a value leaves the value itself untouched, so the comparison above
      // cannot see it on its own.
      JSON.stringify([...secretKeys].sort()) !==
        JSON.stringify([...set.data.secretProperties].sort())
    );
  }, [set.data, name, rows, secretKeys]);

  const save = useMutation({
    mutationFn: () =>
      api.updateValueSet(id, {
        name,
        values: toRecord(rows ?? []),
        // A lock left behind by a renamed or deleted key would linger forever.
        secretProperties: secretKeys.filter((n) =>
          (rows ?? []).some((r) => r.key.trim().toLowerCase() === n.toLowerCase()),
        ),
      }),
    onSuccess: async () => {
      // Awaited before the draft is re-synced, or the re-sync would seed from stale data.
      await queryClient.invalidateQueries({ queryKey: keys.valueSets.all });
      setLoaded(false);
    },
  });

  const { leave, dialog: leaveDialog } = useLeaveGuard(dirty);

  if (set.isPending) return <LoadingBlock label="Loading value set…" />;
  if (set.isError && !isNotFound(set.error))
    return <LoadError error={set.error} what="this value set" onRetry={() => void set.refetch()} />;
  if (set.isError)
    return (
      <EmptyState title="This value set no longer exists">
        <Link to="/global-values" className="font-medium link">
          Back to global values
        </Link>
      </EmptyState>
    );

  const s = set.data;

  return (
    <div className="pb-24">
      {leaveDialog}
      <BackLink to="/global-values" label="Global values" />

      <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2.5 text-[22px] font-semibold tracking-tight text-ink-900">
            <EditableTitle value={name} onChange={setName} disabled={!canEdit} placeholder="Value set name" />
            <code className="shrink-0 rounded-md bg-ink-100 px-1.5 py-0.5 font-mono text-xs text-ink-700">
              {s.id}
            </code>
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
          <Panel
            title="Values"
            description="Paste a reference into any adapter field to use a value. Lock one to keep it out of the API and off this page."
          >
            <KeyValueEditor
              rows={rows ?? []}
              onChange={setRows}
              keyLabel="Key"
              valueLabel="Value"
              keyPlaceholder="baseUrl"
              valuePlaceholder="https://…"
              editable={canEdit}
              token={(row) => `{{globals.${s.id}.${row.key.trim()}}}`}
              secrets={{ names: secretKeys, onChange: setSecretKeys }}
              emptyText="No values yet."
              rowDetails={(row) => {
                if (!row.key.trim()) return null;
                const users = (subscriptions.data ?? []).filter((setup) =>
                  referencesGlobal(setup, id, row.key.trim()),
                );
                return (
                  <SubscriptionMiniList
                    items={users}
                    emptyText="Not referenced by any subscription - safe to change or remove."
                  />
                );
              }}
            />
          </Panel>
        </div>

        <div className="min-w-0">
          <Panel
            title="Used by"
            description="Subscriptions whose adapters reference this set."
          >
            <MiniTable
              rows={s.usedBy}
              rowKey={(u) => u.subscriptionSetup.id}
              search={{ text: (u) => u.subscriptionSetup.name, noun: "subscriptions" }}
              empty="Not referenced anywhere yet - safe to delete."
              columns={[
                {
                  header: "Subscription",
                  wrap: true,
                  cell: (u) => (
                    <Link
                      to={`/subscriptions/${u.subscriptionSetup.id}`}
                      className="block font-medium text-ink-800 hover:link"
                    >
                      {u.subscriptionSetup.name}
                    </Link>
                  ),
                },
                {
                  header: "Type",
                  cell: (u) => <TypeBadge type={u.subscriptionSetup.type} />,
                },
                {
                  header: "References",
                  truncate: true,
                  cell: (u) => (
                    <span
                      className="block truncate font-mono text-xs text-ink-500"
                      title={u.keys.map((k) => `${s.id}.${k}`).join("  ·  ")}
                    >
                      {u.keys.map((k) => `${s.id}.${k}`).join("  ·  ")}
                    </span>
                  ),
                },
              ]}
            />
          </Panel>

          <HistoryCard entityName="GlobalAdapterValuesSet" entityKey={id} />
        </div>
      </div>

      {canEdit && dirty && (
        <UnsavedBar
          busy={save.isPending}
          error={save.error?.message}
          blocked={newRowsProblem(rows ?? [], toRows(s.values)) ?? retypeMessage(s.values, toRecord(rows ?? []))}
          onSave={() => save.mutate()}
          onDiscard={() => setLoaded(false)}
        />
      )}

      {deleting && (
        <DeleteDialog
          title="Delete this value set?"
          name={s.name}
          blockers={[counted(s.usedBy.length, "subscription referencing it", "subscriptions referencing it")]}
          body={
            <>
              <strong className="font-medium text-ink-800">{s.name}</strong> and all its values will
              be gone for good. Sets still referenced by subscriptions can't be deleted.
            </>
          }
          confirmLabel="Delete value set"
          onConfirm={async () => {
            await api.deleteValueSet(id);
            // Only marked stale: asked for now, the deleted record is asked for too. The list asks as it opens.
            void queryClient.invalidateQueries({ queryKey: keys.valueSets.all, refetchType: "none" });
            leave(() => navigate("/global-values", { replace: true }));
          }}
          onClose={() => setDeleting(false)}
        />
      )}
    </div>
  );
}
