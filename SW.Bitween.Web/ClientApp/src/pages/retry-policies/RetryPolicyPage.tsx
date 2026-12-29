import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FlaskConical, Pencil, Plus, Trash2 } from "lucide-react";
import { api, type RetryGroup, type RetryMatcher, type RetryResultType } from "../../api";
import { useSessionCan } from "../../auth/useSessionCan";
import { HistoryCard } from "../../components/config/HistoryCard";
import { Badge, Button, EmptyState, FormError, LoadError, LoadingBlock } from "../../components/ui/basics";
import { isNotFound } from "../../components/ui/isNotFound";
import { Field, Select, TextInput } from "../../components/ui/forms";
import { ConfirmDialog } from "../../components/ui/overlays";
import { DeleteDialog, counted } from "../../components/ui/DeleteDialog";
import { MoreActionsMenu } from "../../components/layout/HeaderActions";
import { EditableTitle, Panel, UnsavedBar } from "../../components/ui/Panel";
import { MiniTable } from "../../components/ui/Table";
import { NotificationChannelPicker } from "../../components/config/pickers";
import { useNotificationChannelNames } from "../../lib/notificationChannels";
import { UsagePanel } from "./UsagePanel";
import { BackLink } from "../../components/ui/BackLink";
import { keys } from "../../api/queryKeys";
import { useLeaveGuard } from "../../lib/useLeaveGuard";
import { usePageTitle } from "../../lib/pageTitle";
import { useDetour } from "../../lib/detour";

/** What the page itself edits; groups save from their own pages. */
interface PolicyDraft {
  name: string;
  alertChannelId: number | null;
}

const matcherSummary = (m: RetryMatcher): string => {
  switch (m.type) {
    case "contains":
      return `contains "${m.value}"`;
    case "regex":
      return `matches /${m.pattern}/${m.flags}`;
    case "exceptionType":
      return `exception ${m.value}`;
    case "jsonPath":
      return `${m.path} ${m.op.toLowerCase()}${m.value ? ` "${m.value}"` : ""}`;
  }
};

/** Dry-run the draft groups against a sample failure, right on the page. */
function TestPanel({ groups }: { groups: RetryGroup[] }) {
  const [resultType, setResultType] = useState<RetryResultType>("Error");
  const [attempts, setAttempts] = useState(5);
  const [content, setContent] = useState("");

  const test = useMutation({
    mutationFn: () => api.testRetryPolicy({ groups, resultType, content, attempts }),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    test.mutate();
  };

  return (
    <Panel
      title="Try it out"
      description="Simulate a failure against the groups above, as saved."
    >
      <form onSubmit={submit} className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Failure kind" htmlFor="tp-kind">
            <Select
              id="tp-kind"
              value={resultType}
              onChange={(e) => setResultType(e.target.value as RetryResultType)}
              options={[
                { value: "Error", label: "Error (exception)" },
                { value: "BadResult", label: "Bad result (reply says failed)" },
              ]}
            />
          </Field>
          <Field label="Attempts to simulate" htmlFor="tp-attempts">
            <TextInput
              id="tp-attempts"
              type="number"
              min={1}
              max={20}
              value={attempts}
              onChange={(e) => setAttempts(Number(e.target.value))}
            />
          </Field>
        </div>
        <Field
          label={resultType === "Error" ? "Error text" : "Result body (JSON)"}
          htmlFor="tp-content"
        >
          <textarea
            id="tp-content"
            rows={3}
            value={content}
            onChange={(e) => setContent(e.target.value)}
            placeholder={
              resultType === "Error"
                ? "e.g. HttpRequestException: The request timed out"
                : 'e.g. { "status": "REJECTED", "reason": "…" }'
            }
            className="w-full rounded-lg border border-ink-200 bg-white px-3 py-2 font-mono text-xs text-ink-900 placeholder:text-ink-400 focus:border-focus-400 focus:ring-2 focus:ring-focus-100 focus:outline-none"
          />
        </Field>
        <FormError>{test.error?.message}</FormError>
        <Button type="submit" variant="primary" size="sm" busy={test.isPending}>
          <FlaskConical className="size-3.5" /> Run simulation
        </Button>
      </form>

      {test.data && (
        <ol className="mt-4 space-y-1.5 border-t border-ink-100 pt-3">
          {test.data.map((a) => (
            <li key={a.attempt} className="flex items-start gap-2.5 text-[13px]">
              <span className="mt-0.5 w-14 shrink-0 font-mono text-xs text-ink-500">#{a.attempt}</span>
              {a.shouldRetry ? <Badge tone="ok">Retries</Badge> : <Badge tone="danger">Stops</Badge>}
              <span className="min-w-0 flex-1 text-ink-600">
                {a.matchedGroup && <strong className="font-medium text-ink-800">{a.matchedGroup}: </strong>}
                {a.reason}
                {a.delaySeconds !== undefined && ` Next try in ${a.delaySeconds}s.`}
              </span>
            </li>
          ))}
        </ol>
      )}
    </Panel>
  );
}

/**
 * The policy-wide alert: which notification channel it goes through, staged into the page's save
 * bar like everything else. A group routes its own alert on its page, and one
 * subscription-and-group pair in the override dialog.
 */
function PolicyAlertCard({
  channelId,
  groups,
  canEdit,
  onChange,
  onNewChannel,
  onEditChannel,
}: {
  channelId: number | null;
  groups: RetryGroup[];
  canEdit: boolean;
  onChange: (channelId: number | null) => void;
  onNewChannel: () => void;
  onEditChannel: (channelId: number) => void;
}) {
  const channels = useNotificationChannelNames();
  const channelName = channels.data?.find((c) => c.id === channelId)?.name;

  // Only a group that retries within a total can exhaust a budget, so only those can inherit an alert.
  const canAlert = groups.filter((g) => g.action === "Allow" && g.budget?.maxAttemptsTotal !== null);
  const inheriting = canAlert.filter((g) => g.alertMode === "Inherit");

  return (
    <Panel
      title="Budget-exhausted alert"
      description="Sent when a group stops retrying. Groups and single subscriptions can each route their own instead."
    >
      {canEdit ? (
        <NotificationChannelPicker
          value={channelId}
          onChange={onChange}
          clearLabel="No alert"
          onNew={onNewChannel}
          onEdit={onEditChannel}
        />
      ) : (
        <p className="text-[13px] text-ink-800">{channelName ?? (channelId === null ? "No alert" : "…")}</p>
      )}
      <p className="mt-2 text-[13px] text-ink-500">
        {channelId === null
          ? "Nothing is sent when a budget runs out, unless a group or a single subscription routes one itself."
          : inheriting.length === 0
            ? "No group inherits it - each one routes its own alert, or is silent."
            : `${inheriting.length} of ${canAlert.length} ${canAlert.length === 1 ? "group sends" : "groups send"} here.`}
      </p>
    </Panel>
  );
}

export function RetryPolicyPage() {
  const { id = "" } = useParams();
  const policyId = Number(id);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const canEdit = useSessionCan("retry-policies.edit");
  const canDelete = useSessionCan("retry-policies.delete");
  const channelNames = useNotificationChannelNames();

  const policy = useQuery({
    queryKey: keys.retryPolicies.detail(policyId),
    queryFn: () => api.getRetryPolicy(policyId),
    retry: false,
  });
  usePageTitle(policy.data?.name);

  const [name, setName] = useState("");
  const [alertChannelId, setAlertChannelId] = useState<number | null>(null);
  const [removingGroup, setRemovingGroup] = useState<RetryGroup | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [loaded, setLoaded] = useState(false);
  /** Back from making a channel for one pair's override: that override reopens with it picked. */
  const [reopenOverride, setReopenOverride] = useState<{ key: string; channelId: number } | null>(null);

  // Leaving for a group's page or a channel's keeps the unsaved name and alert, and the trip back
  // restores them - with the new channel, when that is what the trip was for.
  const detour = useDetour<PolicyDraft>();
  const returning = useRef({ kept: detour.kept, slot: detour.slot, pickedChannel: detour.pickedChannel });

  useEffect(() => {
    if (!loaded && policy.data) {
      const { kept, slot, pickedChannel } = returning.current;
      returning.current = { kept: null, slot: null, pickedChannel: null };
      setName(kept?.name ?? policy.data.name);
      setAlertChannelId(
        pickedChannel !== null && slot === "policy"
          ? pickedChannel
          : kept
            ? kept.alertChannelId
            : policy.data.alertChannelId,
      );
      if (pickedChannel !== null && slot?.startsWith("override:"))
        setReopenOverride({ key: slot.slice("override:".length), channelId: pickedChannel });
      setLoaded(true);
    }
  }, [policy.data, loaded]);

  const dirty = useMemo(() => {
    if (!policy.data || !loaded) return false;
    return name !== policy.data.name || alertChannelId !== policy.data.alertChannelId;
  }, [policy.data, loaded, name, alertChannelId]);

  const save = useMutation({
    // The groups as the server has them now, not as cached: another tab may have changed one
    // since, and writing the cached copy back would undo it - a group set to Hold among them.
    mutationFn: async () => {
      const fresh = await api.getRetryPolicy(policyId);
      await api.updateRetryPolicy(policyId, { name, groups: fresh.groups, alertChannelId });
    },
    onSuccess: async () => {
      // Awaited before the draft is re-synced, or the re-sync would seed from stale data.
      await queryClient.invalidateQueries({ queryKey: keys.retryPolicies.all });
      void queryClient.invalidateQueries({ queryKey: keys.retryUsage.all });
      setLoaded(false);
    },
  });

  const { leave, dialog: leaveDialog } = useLeaveGuard(dirty);
  /**
   * Takes a group out straight away, like saving one on its page does. Written against the policy
   * as the server has it, so the name and alert being edited here stay unsaved, not half-saved.
   */
  const removeGroup = useMutation({
    mutationFn: async (groupId: string) => {
      const fresh = await api.getRetryPolicy(policyId);
      await api.updateRetryPolicy(policyId, {
        name: fresh.name,
        groups: fresh.groups.filter((g) => g.id !== groupId),
        alertChannelId: fresh.alertChannelId,
      });
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: keys.retryPolicies.all });
      // Its budgets go with it, so the usage report is stale too.
      void queryClient.invalidateQueries({ queryKey: keys.retryUsage.all });
      setRemovingGroup(null);
    },
  });

  if (policy.isPending) return <LoadingBlock label="Loading retry policy…" />;
  if (policy.isError && !isNotFound(policy.error))
    return <LoadError error={policy.error} what="this retry policy" onRetry={() => void policy.refetch()} />;
  if (policy.isError)
    return (
      <EmptyState title="This retry policy no longer exists">
        <Link to="/retry-policies" className="font-medium link">
          Back to retry policies
        </Link>
      </EmptyState>
    );

  const p = policy.data;
  const sortedGroups = [...p.groups].sort((a, b) => a.priority - b.priority);
  const draft: PolicyDraft = { name, alertChannelId };
  // The draft goes along and comes back, so leaving for these is not leaving the changes behind.
  const openGroup = (groupId: string) =>
    leave(() =>
      detour.away(draft, (back) => `/retry-policies/${policyId}/groups/${groupId}?return=${encodeURIComponent(back)}`),
    );

  return (
    <div className="pb-24">
      {leaveDialog}
      <BackLink to="/retry-policies" label="Retry policies" />

      <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-[22px] font-semibold tracking-tight text-ink-900">
            <EditableTitle value={name} onChange={setName} disabled={!canEdit} placeholder="Policy name" maxLength={200} />
          </h1>
          <p className="mt-1 text-sm text-ink-500">
            Groups are checked top to bottom - the first match decides.
          </p>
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
            title="Groups"
            action={
              canEdit ? (
                <Button size="sm" onClick={() => openGroup("new")}>
                  <Plus className="size-3.5" /> Add group
                </Button>
              ) : undefined
            }
          >
            <MiniTable
              rows={sortedGroups}
              rowKey={(g) => g.id}
              onRowClick={(g) => openGroup(g.id)}
              empty="No groups yet - failures under this policy are never retried."
              columns={[
                {
                  header: "#",
                  className: "w-8",
                  cell: (g) => <span className="font-mono text-xs text-ink-500">{g.priority}</span>,
                },
                {
                  header: "Group",
                  wrap: true,
                  cell: (g) => (
                    <span
                      title={g.notes ? `${g.name} - ${g.notes}` : g.name}
                      className={`block font-medium text-ink-900 ${g.enabled ? "" : "opacity-60"}`}
                    >
                      {g.name}
                    </span>
                  ),
                },
                {
                  header: "Action",
                  cell: (g) => (
                    <span className="flex flex-wrap gap-1">
                      {g.action === "Allow" ? <Badge tone="ok">Retries</Badge> : <Badge tone="danger">Blocks</Badge>}
                      {!g.enabled && <Badge>Disabled</Badge>}
                    </span>
                  ),
                },
                {
                  header: "Applies to",
                  wrap: true,
                  cell: (g) => {
                    // Scope first and short, conditions second: every row in a policy tends to
                    // share the scope, so leading with "errors matching " spent the column's
                    // width on the one part that never tells them apart.
                    const scope =
                      g.appliesTo.length === 1 && g.appliesTo[0] === "Error"
                        ? null
                        : g.appliesTo.map((t) => (t === "Error" ? "Errors" : "Bad results")).join(" + ");
                    const conditions =
                      g.matchers.length === 0
                        ? "any failure"
                        : g.matchers.map((m) => matcherSummary(m)).join(" or ");
                    return (
                      <span
                        className="block text-[13px] text-ink-600"
                        title={scope ? `${scope} · ${conditions}` : conditions}
                      >
                        {scope && <span className="text-ink-500">{scope} · </span>}
                        {conditions}
                      </span>
                    );
                  },
                },
                {
                  // Bounded text - two numbers and one of three delay names - so it shrinks to
                  // fit instead of truncating, leaving the slack to the columns that need it.
                  header: "Budget",
                  cell: (g) =>
                    g.action === "Allow" && g.budget ? (
                      <span className="text-[13px] text-ink-600">
                        {g.budget.maxAttemptsPerError} tries (
                        {g.budget.maxAttemptsTotal == null ? "no total limit" : `${g.budget.maxAttemptsTotal} total`}) ·{" "}
                        {g.budget.delay.type}
                        {g.budget.maxAttemptsTotal != null && g.budget.whenExhausted === "Hold" && (
                          <span title="Once the total is spent, messages wait and are retried when the subscription succeeds again">
                            {" "}
                            · holds when spent
                          </span>
                        )}
                      </span>
                    ) : (
                      <span className="text-ink-500">-</span>
                    ),
                },
                {
                  header: "Alert",
                  truncate: true,
                  cell: (g) =>
                    g.action !== "Allow" ? (
                      <span className="text-ink-500">-</span>
                    ) : g.budget && g.budget.maxAttemptsTotal === null ? (
                      <span className="text-ink-500" title="No total limit, so the budget never runs out and there is nothing to alert on.">
                        -
                      </span>
                    ) : g.alertMode === "Silent" ? (
                      <span className="text-[13px] text-ink-500">Silent</span>
                    ) : g.alertMode === "Send" && g.alertChannelId !== null ? (
                      <span className="block truncate text-[13px] text-ink-700">
                        {channelNames.data?.find((c) => c.id === g.alertChannelId)?.name ?? "…"}
                      </span>
                    ) : (
                      <span className="text-[13px] text-ink-500 italic">
                        {alertChannelId !== null ? "Inherited" : "Nobody"}
                      </span>
                    ),
                },
                {
                  header: "",
                  align: "right",
                  cell: (g) =>
                    canEdit ? (
                      <span className="flex justify-end gap-1" onClick={(e) => e.stopPropagation()}>
                        <button
                          onClick={() => openGroup(g.id)}
                          aria-label={`Edit ${g.name}`}
                          className="rounded-md p-1.5 text-ink-500 hover:bg-ink-100 hover:text-ink-700"
                        >
                          <Pencil className="size-3.5" />
                        </button>
                        <button
                          onClick={() => setRemovingGroup(g)}
                          aria-label={`Remove ${g.name}`}
                          className="rounded-md p-1.5 text-ink-500 hover:bg-danger-50 hover:text-danger-700"
                        >
                          <Trash2 className="size-3.5" />
                        </button>
                      </span>
                    ) : null,
                },
              ]}
            />
          </Panel>

        </div>

        <div className="min-w-0 space-y-5">
          <PolicyAlertCard
            channelId={alertChannelId}
            groups={sortedGroups}
            canEdit={canEdit}
            onChange={setAlertChannelId}
            onNewChannel={() => leave(() => detour.newChannel(draft, "policy"))}
            onEditChannel={(channelId) => leave(() => detour.openChannel(draft, channelId))}
          />
        </div>
      </div>

      <div className="mt-5 space-y-5">
        <UsagePanel
          policyId={policyId}
          subscriptions={p.subscriptions}
          canEdit={canEdit}
          onNewOverrideChannel={(row) =>
            leave(() => detour.newChannel(draft, `override:${row.subscriptionId}:${row.groupId}`))
          }
          onOpenChannel={(channelId) => leave(() => detour.openChannel(draft, channelId))}
          reopen={reopenOverride}
          onReopened={() => setReopenOverride(null)}
        />
        <TestPanel groups={p.groups} />
        <HistoryCard entityName="RetryPolicy" entityKey={policyId} />
      </div>

      {canEdit && dirty && (
        <UnsavedBar
          busy={save.isPending}
          error={save.error?.message}
          onSave={() => save.mutate()}
          onDiscard={() => setLoaded(false)}
        />
      )}

      {removingGroup && (
        <ConfirmDialog
          title={`Remove ${removingGroup.name}?`}
          body={
            <>
              <p>
                Failures it caught fall through to the groups below it - or, with none left to match, aren't
                retried. Its spent budgets go with it.
              </p>
              <FormError>{removeGroup.error?.message}</FormError>
            </>
          }
          confirmLabel="Remove group"
          onConfirm={async () => {
            await removeGroup.mutateAsync(removingGroup.id);
          }}
          onClose={() => setRemovingGroup(null)}
        />
      )}

      {deleting && (
        <DeleteDialog
          title="Delete this retry policy?"
          name={p.name}
          blockers={[counted(p.subscriptions.length, "subscription assigned to it", "subscriptions assigned to it")]}
          body={
            <>
              <strong className="font-medium text-ink-800">{p.name}</strong> will be gone for good.
              Policies still assigned to subscriptions can't be deleted.
            </>
          }
          confirmLabel="Delete policy"
          onConfirm={async () => {
            await api.deleteRetryPolicy(policyId);
            // Not the deleted one's own read: this page is still on it, and asking again only finds nothing.
            void queryClient.invalidateQueries({
              queryKey: keys.retryPolicies.all,
              predicate: (q) => q.queryKey[1] !== "detail",
            });
            leave(() => navigate("/retry-policies", { replace: true }));
          }}
          onClose={() => setDeleting(false)}
        />
      )}
    </div>
  );
}
