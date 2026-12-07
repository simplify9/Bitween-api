import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type SyncAnswerSettings } from "../../api";
import { Button, EmptyState, FormError, LoadError, LoadingBlock } from "../../components/ui/basics";
import { isNotFound } from "../../components/ui/isNotFound";
import { SubscriptionPicker } from "../../components/config/pickers";
import { BackLink } from "../../components/ui/BackLink";
import { keys } from "../../api/queryKeys";
import { useCrumbTitle, usePageTitle } from "../../lib/pageTitle";
import { SyncAnswerFields } from "../../components/config/SyncAnswerFields";
import { firstSet, syncAnswersProblem } from "../../components/config/syncAnswers";

/** Local draft state with the patch-and-clear shape the form bodies already use. */
function useDraft<T extends object>(initial: T) {
  const [draft, setDraft] = useState<T>(initial);
  const update = (patch: Partial<T>) => setDraft((d) => ({ ...d, ...patch }));
  const clear = () => setDraft(initial);
  return [draft, update, clear] as const;
}


interface Draft {
  subscriptionId: number | null;
  /** Null until the attachment loads; then its own sync answers. */
  syncAnswers: SyncAnswerSettings | null;
}

/** Routed edit page for one gateway attachment - reached from the gateway's own page. */
export function EditAttachmentPage() {
  const { id = "", partnerId = "" } = useParams();
  const gatewayId = Number(id);
  const pid = Number(partnerId);
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const gateway = useQuery({
    queryKey: keys.apiGateways.detail(gatewayId),
    queryFn: () => api.getApiGateway(gatewayId),
    retry: false,
  });
  const attachment = gateway.data?.attachments.find((a) => a.partnerId === pid);
  // The level above this attachment's own sync answers.
  const partner = useQuery({
    queryKey: keys.partners.detail(pid),
    queryFn: () => api.getPartner(pid),
    retry: false,
  });
  usePageTitle(attachment?.partnerName);
  useCrumbTitle("apiGateway", gateway.data?.name);

  const [draft, update, clear] = useDraft<Draft>({ subscriptionId: null, syncAnswers: null });

  // seed from the current attachment once it loads (skipped if a detour already picked something)
  useEffect(() => {
    if (draft.subscriptionId === null && attachment) {
      update({ subscriptionId: attachment.subscriptionId });
    }
    if (draft.syncAnswers === null && attachment) update({ syncAnswers: attachment.syncAnswers });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attachment]);


  const save = useMutation({
    mutationFn: () =>
      api.updateGatewayAttachment(gatewayId, {
        partnerId: pid,
        subscriptionId: draft.subscriptionId!,
        from: attachment!.subscriptionId,
        syncAnswers: draft.syncAnswers ?? undefined,
      }),
    onSuccess: () => {
      clear();
      void queryClient.invalidateQueries({ queryKey: keys.apiGateways.all });
      void queryClient.invalidateQueries({ queryKey: keys.subscriptions.all });
      navigate(`/api-gateways/${gatewayId}`, { replace: true });
    },
  });

  if (gateway.isPending) return <LoadingBlock label="Loading gateway…" />;
  if (gateway.isError && !isNotFound(gateway.error))
    return <LoadError error={gateway.error} what="this gateway" onRetry={() => void gateway.refetch()} />;
  if (gateway.isError || !attachment)
    return (
      <EmptyState title="This attachment no longer exists">
        <Link to={`/api-gateways/${gatewayId}`} className="font-medium link">
          Back to the gateway
        </Link>
      </EmptyState>
    );

  const g = gateway.data;
  const own = partner.data?.syncAnswers;
  const problem = draft.syncAnswers ? syncAnswersProblem(draft.syncAnswers) : undefined;

  return (
    <div className="pb-10">
      <BackLink to={`/api-gateways/${gatewayId}`} label={g.name} />

      <h1 className="text-[22px] font-semibold tracking-tight text-ink-900">
        {attachment.partnerName} on {g.name}
      </h1>
      <p className="mt-1 text-sm text-ink-500">
        What runs when {attachment.partnerName} calls {g.name}, and how its sync calls are answered.
      </p>

      <div className="mt-6 max-w-2xl space-y-4 rounded-xl border border-ink-200 bg-white p-5">
        <SubscriptionPicker
          type="GatewayApiCall"
          value={draft.subscriptionId}
          onChange={(subscriptionId) => update({ subscriptionId })}
        />
        {/* After the partner loads, or what an empty value follows would be shown wrong meanwhile. */}
        {draft.syncAnswers && !partner.isPending && (
          <div className="border-t border-ink-100 pt-4">
            <p className="mb-1.5 text-[12px] text-ink-500">
              Sync answers for {attachment.partnerName} on this gateway only. Empty follows the partner, then the
              gateway, then Settings.
            </p>
            <SyncAnswerFields
              idPrefix="attachment-sync"
              value={draft.syncAnswers}
              onChange={(syncAnswers) => update({ syncAnswers })}
              canEdit
              showIncludeError={(g.failureAnswer ?? "Legacy") === "Accurate"}
              inherited={
                // Not readable here (no right to view partners): what it sets is unknown, not unset.
                partner.isError
                  ? {
                      errorDetail: { from: "the partner or above" },
                      longestWaitSeconds: { from: "the partner or above" },
                    }
                  : {
                      errorDetail: firstSet(
                        [own?.errorDetail, "the partner"],
                        [g.syncAnswers.errorDetail, "the gateway"],
                        [g.defaultSyncAnswers.errorDetail, "Settings"],
                      ),
                      longestWaitSeconds: firstSet(
                        [own?.longestWaitSeconds, "the partner"],
                        [g.syncAnswers.longestWaitSeconds, "the gateway"],
                        [g.defaultSyncAnswers.longestWaitSeconds, "Settings"],
                      ),
                    }
              }
            />
          </div>
        )}
        <FormError>{save.error?.message}</FormError>
        <div className="flex justify-end gap-2 border-t border-ink-100 pt-4">
          <Button onClick={() => navigate(`/api-gateways/${gatewayId}`, { replace: true })}>Cancel</Button>
          <Button
            variant="primary"
            busy={save.isPending}
            disabled={draft.subscriptionId === null || !!problem}
            onClick={() => save.mutate()}
          >
            Save
          </Button>
        </div>
      </div>
    </div>
  );
}
