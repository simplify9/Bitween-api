import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUpRight, Trash2 } from "lucide-react";
import { api } from "../../api";
import { Can } from "../../auth/guards";
import { useSessionCan } from "../../auth/useSessionCan";
import { HistoryCard } from "../../components/config/HistoryCard";
import { EmptyState, LoadError, LoadingBlock } from "../../components/ui/basics";
import { isNotFound } from "../../components/ui/isNotFound";
import { DeleteDialog, counted } from "../../components/ui/DeleteDialog";
import { MoreActionsMenu } from "../../components/layout/HeaderActions";
import {
  BusRenameConfirm,
  QueuedMessagesWarning,
  WorkGroupFields,
  type WorkGroupDraft,
} from "../../components/config/WorkGroupDialog";
import { renamesQueues, workGroupDraftOf, workGroupFaults } from "../../components/config/workGroupDraft";
import { EditableTitle, Panel, UnsavedBar } from "../../components/ui/Panel";
import { SetupList } from "../../components/config/shared";
import { LiveQueueStats } from "./LiveQueueStats";
import { BackLink } from "../../components/ui/BackLink";
import { keys } from "../../api/queryKeys";
import { useLeaveGuard } from "../../lib/useLeaveGuard";
import { usePageTitle } from "../../lib/pageTitle";

/**
 * This group's slice of the live RabbitMQ picture - the same numbers the
 * Queue health page shows, brought to where the group is configured.
 */
function LiveQueuePanel({ groupId }: { groupId: number }) {
  return (
    <Panel
      title="Live queue"
      description="This group's consumer, right now."
      action={
        <Link
          to="/queue-health"
          className="inline-flex items-center gap-1 text-[13px] font-medium link"
        >
          Queue health <ArrowUpRight className="size-3.5" aria-hidden />
        </Link>
      }
    >
      <LiveQueueStats groupId={groupId} />
    </Panel>
  );
}

export function WorkGroupPage() {
  const { id = "" } = useParams();
  const groupId = Number(id);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const canEdit = useSessionCan("workgroups.edit");
  const canDelete = useSessionCan("workgroups.delete");

  const group = useQuery({
    queryKey: keys.workGroups.detail(groupId),
    queryFn: () => api.getWorkGroup(groupId),
    retry: false,
  });
  usePageTitle(group.data?.name);

  const [draft, setDraft] = useState<WorkGroupDraft | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [confirmingRename, setConfirmingRename] = useState(false);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    if (!loaded && group.data) {
      setDraft(workGroupDraftOf(group.data));
      setLoaded(true);
    }
  }, [group.data, loaded]);

  const dirty = useMemo(() => {
    if (!group.data || !draft) return false;
    return JSON.stringify(draft) !== JSON.stringify(workGroupDraftOf(group.data));
  }, [group.data, draft]);

  const save = useMutation({
    mutationFn: () => api.updateWorkGroup(groupId, draft!),
    onSuccess: async () => {
      // Awaited before the draft is re-synced, or the re-sync would seed from stale data.
      await queryClient.invalidateQueries({ queryKey: keys.workGroups.all });
      setLoaded(false);
    },
  });

  const { leave, dialog: leaveDialog } = useLeaveGuard(dirty);

  if (group.isPending) return <LoadingBlock label="Loading work group…" />;
  if (group.isError && !isNotFound(group.error))
    return <LoadError error={group.error} what="this work group" onRetry={() => void group.refetch()} />;
  if (group.isError)
    return (
      <EmptyState title="This work group no longer exists">
        <Link to="/work-groups" className="font-medium link">
          Back to work groups
        </Link>
      </EmptyState>
    );

  const g = group.data;

  return (
    <div className="pb-24">
      {leaveDialog}
      <BackLink to="/work-groups" label="Work groups" />

      <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-[22px] font-semibold tracking-tight text-ink-900">
            <EditableTitle value={draft?.name ?? g.name} onChange={(name) => setDraft((d) => (d ? { ...d, name } : d))} disabled={!canEdit} placeholder="Work group name" />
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
          <Panel title="Queue settings" description="Groups get their own queue, priority and prefetch.">
            {draft && (
              <WorkGroupFields draft={draft} saved={workGroupDraftOf(g)} onChange={setDraft} canEdit={canEdit} />
            )}
          </Panel>
        </div>

        <div className="min-w-0 space-y-5">
          <Can permission="monitoring.view">
            <LiveQueuePanel groupId={groupId} />
          </Can>
          <Panel title="Used by" description="Subscriptions assigned to this work group.">
            <SetupList items={g.subscriptions} />
          </Panel>

          <HistoryCard entityName="WorkGroup" entityKey={id} />
        </div>
      </div>

      {canEdit && dirty && (
        <UnsavedBar
          busy={save.isPending}
          error={save.error?.message}
          blocked={
            draft && Object.keys(workGroupFaults(draft, workGroupDraftOf(g))).length > 0
              ? "Fix the fields marked above."
              : undefined
          }
          onSave={() =>
            draft && renamesQueues(g.busMessageName, draft.busMessageName) ? setConfirmingRename(true) : save.mutate()
          }
          onDiscard={() => setLoaded(false)}
        />
      )}

      {deleting && (
        <DeleteDialog
          title="Delete this work group?"
          name={g.name}
          blockers={[counted(g.subscriptions.length, "subscription assigned to it", "subscriptions assigned to it")]}
          body={
            <div className="space-y-2">
              <p>
                <strong className="font-medium text-ink-800">{g.name}</strong> and its queues will be
                gone for good. It can't be deleted while subscriptions still use it.
              </p>
              <QueuedMessagesWarning groupId={groupId} />
            </div>
          }
          confirmLabel="Delete work group"
          onConfirm={async () => {
            await api.deleteWorkGroup(groupId);
            // Only marked stale: asked for now, the deleted record is asked for too. The list asks as it opens.
            void queryClient.invalidateQueries({ queryKey: keys.workGroups.all, refetchType: "none" });
            leave(() => navigate("/work-groups", { replace: true }));
          }}
          onClose={() => setDeleting(false)}
        />
      )}

      {confirmingRename && draft && (
        <BusRenameConfirm
          groupId={groupId}
          busMessageName={draft.busMessageName}
          onConfirm={async () => {
            await save.mutateAsync();
          }}
          onClose={() => setConfirmingRename(false)}
        />
      )}
    </div>
  );
}
