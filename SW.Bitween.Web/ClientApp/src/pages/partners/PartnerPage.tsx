import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Trash2 } from "lucide-react";
import { api, SECRET_SENTINEL, type PortalProperties, type SyncAnswerSettings } from "../../api";
import { Can } from "../../auth/guards";
import { useSessionCan } from "../../auth/useSessionCan";
import { useSession } from "../../auth/useSession";
import { HistoryCard } from "../../components/config/HistoryCard";
import { Badge, Button, EmptyState, FormError, LoadError, LoadingBlock } from "../../components/ui/basics";
import { Checkbox } from "../../components/ui/forms";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { isNotFound } from "../../components/ui/isNotFound";
import { DeleteDialog, counted } from "../../components/ui/DeleteDialog";
import { MoreActionsMenu } from "../../components/layout/HeaderActions";
import { EditableTitle, Panel, UnsavedBar } from "../../components/ui/Panel";
import { MiniTable } from "../../components/ui/Table";
import { ExchangesList, SetupList } from "../../components/config/shared";
import { usePartnerSubscriptions } from "../../components/config/lookups";
import { BackLink } from "../../components/ui/BackLink";
import { PartnerRoutes } from "./PartnerRoutes";
import { keys } from "../../api/queryKeys";
import { useLeaveGuard } from "../../lib/useLeaveGuard";
import { PartnerFields, type PartnerDraft } from "../../components/config/PartnerFields";
import { accessLevel, partnerChanges, partnerDirty, partnerDraftOf, partnerProblem } from "../../components/config/partnerDraft";
import { usePageTitle } from "../../lib/pageTitle";
import { SyncAnswerFields } from "../../components/config/SyncAnswerFields";
import { sameSyncAnswers, syncAnswersProblem } from "../../components/config/syncAnswers";
import { formatDateTime, timeAgo } from "../../lib/dates";

/**
 * A partner's page. With `portal`, their own partner as their people see it, under Your details:
 * the same page, with only the properties we show them and nothing that is ours to set.
 */
export function PartnerPage({ portal = false }: { portal?: boolean }) {
  return portal ? <TheirPartnerPage /> : <OurPartnerPage />;
}

function OurPartnerPage() {
  const { id = "" } = useParams();
  const partnerId = Number(id);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const canEdit = useSessionCan("partners.edit");
  const canDelete = useSessionCan("partners.delete");

  const partner = useQuery({
    queryKey: keys.partners.detail(partnerId),
    queryFn: () => api.getPartner(partnerId),
    enabled: Number.isInteger(partnerId),
    retry: false,
  });
  usePageTitle(partner.data?.name);
  // Keyed by partner so gateway-linked subscriptions are included, not just the
  // legacy ones that carry their own partnerId.
  const partnerSubscriptions = usePartnerSubscriptions();

  const [draft, setDraft] = useState<PartnerDraft | null>(null);
  // Not one of the partner's details, so kept out of the draft its dialog shares; saved with them all the same.
  const [syncAnswers, setSyncAnswers] = useState<SyncAnswerSettings | null>(null);
  // What the page loaded them as. Compared with this, not the latest fetch, so another admin's change
  // that a refetch brings in never reads as an edit here and is never sent back over.
  const [syncLoaded, setSyncLoaded] = useState<SyncAnswerSettings | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    if (!loaded && partner.data) {
      setDraft(partnerDraftOf(partner.data));
      setSyncAnswers(partner.data.syncAnswers);
      setSyncLoaded(partner.data.syncAnswers);
      setLoaded(true);
    }
  }, [partner.data, loaded]);

  const syncDirty = !!syncLoaded && !!syncAnswers && !sameSyncAnswers(syncAnswers, syncLoaded);
  const dirty = useMemo(
    () => !!partner.data && !!draft && (partnerDirty(draft, partnerDraftOf(partner.data)) || syncDirty),
    [partner.data, draft, syncDirty],
  );
  const syncProblem = syncAnswers ? syncAnswersProblem(syncAnswers) : undefined;

  const save = useMutation({
    // Sent only when changed here, so a save from a page that loaded before them never clears them.
    mutationFn: () =>
      api.updatePartner(partnerId, { ...partnerChanges(draft!), ...(syncDirty && syncAnswers ? { syncAnswers } : {}) }),
    onSuccess: async () => {
      // Awaited BEFORE the draft is re-synced, so the re-sync effect reads the
      // freshly-saved server data (not the stale cache).
      await queryClient.invalidateQueries({ queryKey: keys.partners.all });
      setLoaded(false);
    },
  });

  // Saved the moment it's ticked, apart from the rest of the page: it isn't one of the partner's details.
  const approval = useMutation({
    mutationFn: (needed: boolean) => api.setPartnerApproval(partnerId, needed),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: keys.partners.detail(partnerId) }),
  });

  const { leave, dialog: leaveDialog } = useLeaveGuard(dirty);

  const gone = (
    <EmptyState title="This partner no longer exists">
      <Link to="/partners" className="font-medium link">
        Back to partners
      </Link>
    </EmptyState>
  );
  // An address like /partners/abc names nobody, which is nothing to ask the server about.
  if (!Number.isInteger(partnerId)) return gone;
  if (partner.isPending) return <LoadingBlock label="Loading partner…" />;
  if (partner.isError && !isNotFound(partner.error))
    return <LoadError error={partner.error} what="this partner" onRetry={() => void partner.refetch()} />;
  if (partner.isError) return gone;

  const p = partner.data;

  // Both gateway kinds in one table - a partner is reached through gateways,
  // and which mechanism it is belongs in a column, not in a separate list.

  return (
    <div className="pb-24">
      {leaveDialog}
      <BackLink to="/partners" label="Partners" />

      <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2.5 text-[22px] font-semibold tracking-tight text-ink-900">
            <EditableTitle
              value={draft?.name ?? p.name}
              onChange={(name) => setDraft((d) => (d ? { ...d, name } : d))}
              disabled={!canEdit || p.isSystem}
              placeholder="Partner name"
              maxLength={200}
            />
            {p.isSystem && <Badge tone="ink">Built-in</Badge>}
          </h1>
          {p.isSystem && (
            <p className="mt-1 text-sm text-ink-500">
              The built-in partner Bitween uses internally.
            </p>
          )}
        </div>
        <MoreActionsMenu
          actions={[
            {
              label: "Delete",
              icon: <Trash2 className="size-4" />,
              danger: true,
              onSelect: () => setDeleting(true),
              hidden: p.isSystem || !canDelete,
            },
          ]}
        />
      </div>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="min-w-0">
          {draft && (
            <PartnerFields
              draft={draft}
              onChange={setDraft}
              canEdit={canEdit}
              isSystem={p.isSystem}
              partnerId={partnerId}
              credentials={p.apiCredentials}
            />
          )}
        </div>

        <div className="min-w-0 space-y-5">
          <Panel title="Used by" description="Everything that references this partner.">
            <div className="space-y-4">
              {/* Not p.subscriptionSetups: Partners/Get returns only the partner's
                  own subscriptions, so a partner reached through a gateway read
                  "Not used by any subscription" while the row below listed the route. */}
              <SetupList items={partnerSubscriptions.get(partnerId) ?? []} />
              <PartnerRoutes partner={p} />
            </div>
          </Panel>

          {!p.isSystem && (
            <Panel title="Partner portal" description="What their people may change when they sign in to Bitween.">
              <Checkbox
                label="Their changes need our approval"
                description={
                  p.changesNeedApproval
                    ? "What they change in the portal waits on the Partner changes page until someone approves it."
                    : "What they change in the portal is used from their next exchange, and kept in its history."
                }
                checked={approval.isPending ? approval.variables : p.changesNeedApproval}
                disabled={!canEdit || approval.isPending}
                onChange={(e) => approval.mutate(e.target.checked)}
                title="Changes already waiting keep waiting either way"
              />
              <FormError>{approval.error?.message}</FormError>
              {draft && draft.properties.some((r) => r.key.trim()) && (
                <div className="mt-3 border-t border-ink-100 pt-3">
                  <h3
                    className="text-[13px] font-semibold text-ink-800"
                    title="Hidden properties stay ours. Visible ones show under Your details in their portal, a secret one without its value."
                  >
                    What they see of the properties
                  </h3>
                  <ul className="mt-1.5 space-y-1.5">
                    {draft.properties
                      .filter((r) => r.key.trim())
                      .map((r) => {
                        const key = r.key.trim();
                        const level = accessLevel(draft, r);
                        return (
                          <li key={key} className="flex items-center justify-between gap-2">
                            <code className="min-w-0 truncate font-mono text-xs text-ink-700" title={key}>
                              {key}
                            </code>
                            <SegmentedControl
                              size="sm"
                              label={`What they see of ${key}`}
                              disabled={!canEdit}
                              value={level}
                              onChange={(next) =>
                                setDraft((d) => {
                                  if (!d) return d;
                                  const access = { ...(d.portalAccess ?? {}) };
                                  // Hidden is the absence of a setting on a property kept under its saved
                                  // name; a new or renamed one holds it, or its other default would show.
                                  if (next === "hidden" && r.savedKey === key) delete access[key];
                                  else access[key] = next;
                                  return { ...d, portalAccess: access };
                                })
                              }
                              options={[
                                { value: "hidden", label: "Hidden", title: "Not shown in their portal" },
                                { value: "visible", label: "Visible", title: "Shown in their portal; a secret one without its value" },
                                { value: "editable", label: "Can edit", title: "They can change it; a secret one they can replace" },
                              ]}
                            />
                          </li>
                        );
                      })}
                  </ul>
                </div>
              )}
            </Panel>
          )}

          {!p.isSystem && syncAnswers && (
            <Panel
              title="Sync gateway calls"
              description="How this partner's /sync calls are answered on every gateway. Its attachment to one gateway can still set its own."
            >
              <SyncAnswerFields
                idPrefix="partner-sync"
                value={syncAnswers}
                onChange={setSyncAnswers}
                canEdit={canEdit}
                // What empty comes to differs by gateway, so only where it comes from is said.
                inherited={{
                  errorDetail: { from: "each gateway" },
                  longestWaitSeconds: { from: "each gateway" },
                }}
              />
            </Panel>
          )}

          {!p.isSystem && <OwnMappingsPanel partnerId={partnerId} />}

          <Can permission="exchanges.view">
            <RecentExchangesPanel partnerId={partnerId} />
          </Can>

          <HistoryCard entityName="Partner" entityKey={id} />
        </div>
      </div>

      {canEdit && dirty && (
        <UnsavedBar
          busy={save.isPending}
          error={syncProblem ?? save.error?.message}
          blocked={draft ? partnerProblem(draft, partnerDraftOf(p)) : undefined}
          onSave={() => {
            if (!syncProblem) save.mutate();
          }}
          onDiscard={() => setLoaded(false)}
        />
      )}

      {deleting && (
        <DeleteDialog
          title="Delete this partner?"
          name={p.name}
          blockers={[
            counted((partnerSubscriptions.get(partnerId) ?? []).length, "subscription"),
            counted(p.apiGateways.length, "API gateway attachment"),
            counted(p.busGatewayRoutes.length, "bus gateway route"),
          ]}
          body={
            <>
              <strong className="font-medium text-ink-800">{p.name}</strong>, its properties and its
              API keys will be gone for good.
            </>
          }
          confirmLabel="Delete partner"
          onConfirm={async () => {
            await api.deletePartner(partnerId);
            // Only marked stale: asked for now, the deleted partner is asked for too. The list asks as it opens.
            void queryClient.invalidateQueries({ queryKey: keys.partners.all, refetchType: "none" });
            leave(() => navigate("/partners", { replace: true }));
          }}
          onClose={() => setDeleting(false)}
        />
      )}
    </div>
  );
}

/**
 * The partner's latest exchanges, read apart from the partner: on a large database the search can
 * run out of time, and the rest of the page must open without it.
 */
function RecentExchangesPanel({ partnerId }: { partnerId: number }) {
  const recent = useQuery({
    queryKey: keys.exchanges.search(`recentPartner=${partnerId}`),
    queryFn: () => api.searchExchanges({ partnerIds: [partnerId], offset: 0, limit: 8 }, { count: false, partnerNames: false }),
    retry: false,
  });
  return (
    <Panel title="Recent exchanges" description="Latest traffic involving this partner.">
      {recent.isFetching && !recent.data ? (
        <p className="text-[13px] text-ink-500">Loading recent exchanges…</p>
      ) : !recent.data ? (
        <div className="flex items-center justify-between gap-3">
          <p className="text-[13px] text-ink-500">Recent exchanges couldn&apos;t be loaded.</p>
          <Button size="sm" onClick={() => void recent.refetch()}>
            Try again
          </Button>
        </div>
      ) : (
        <ExchangesList
          items={recent.data.result.map(({ id, informationTypeCode, status, startedOn, promotedProperties }) => ({
            id,
            informationTypeCode,
            status,
            on: startedOn,
            promotedProperties,
          }))}
          hide={["partner"]}
        />
      )}
    </Panel>
  );
}

/** The subscriptions this partner maps their own way, from the portal; each opens where the rules and history are. */
function OwnMappingsPanel({ partnerId }: { partnerId: number }) {
  const own = useQuery({ queryKey: keys.partners.ownMappings(partnerId), queryFn: () => api.listPartnerOwnMappings(partnerId) });
  if (own.isPending || (own.data && own.data.length === 0)) return null;
  return (
    <Panel
      title="Their own mappings"
      description="Subscriptions they map their own way, made in the partner portal. Open one for the rules and history."
    >
      {own.isError ? (
        <LoadError error={own.error} what="their own mappings" onRetry={() => void own.refetch()} />
      ) : (
        <MiniTable
          rows={own.data}
          rowKey={(m) => m.subscriptionId}
          empty=""
          columns={[
            {
              header: "Subscription",
              wrap: true,
              cell: (m) => (
                <Link to={`/subscriptions/${m.subscriptionId}`} className="block font-medium text-ink-800 hover:link">
                  {m.subscriptionName}
                </Link>
              ),
            },
            {
              header: "Changed",
              headerTitle: "When they last changed it, and who",
              cell: (m) =>
                m.changedOn ? (
                  <span className="text-[12.5px] text-ink-600" title={`${formatDateTime(m.changedOn)}${m.changedBy ? ` by ${m.changedBy}` : ""}`}>
                    {timeAgo(m.changedOn)}
                  </span>
                ) : (
                  "-"
                ),
            },
            {
              header: "",
              align: "right",
              cell: (m) =>
                m.waiting ? (
                  <Badge tone="warn" title="A change of theirs waits for approval on Partner changes">
                    Waiting
                  </Badge>
                ) : null,
            },
          ]}
        />
      )}
    </Panel>
  );
}

/** Their own partner under Your details: the properties we show them, changed where we let them, through approval when it's on. */
function TheirPartnerPage() {
  const { session, can } = useSession();
  const queryClient = useQueryClient();
  const canEdit = can("portal-properties.edit");
  const details = useQuery({ queryKey: keys.portal.properties, queryFn: () => api.getPortalProperties() });
  const [draft, setDraft] = useState<PartnerDraft | null>(null);
  const [loaded, setLoaded] = useState(false);
  // A change sent for approval says so in the waiting notice instead.
  const [saved, setSaved] = useState(false);
  const name = session?.partner?.name ?? "Your details";
  usePageTitle(name);

  const draftOf = useCallback(
    (d: PortalProperties): PartnerDraft => ({
      name,
      // A secret one arrives without its value, and shows masked until they replace it.
      properties: d.properties.map((p) => ({ key: p.key, value: p.secret ? SECRET_SENTINEL : (p.value ?? "") })),
      secretProperties: d.properties.filter((p) => p.secret).map((p) => p.key),
      loginIdentity: "",
    }),
    [name],
  );

  useEffect(() => {
    if (!loaded && details.data) {
      setDraft(draftOf(details.data));
      setLoaded(true);
    }
  }, [details.data, loaded, draftOf]);

  const editable = new Set((details.data?.properties ?? []).filter((p) => p.editable).map((p) => p.key));
  const dirty = !!details.data && !!draft && partnerDirty(draft, draftOf(details.data));

  const save = useMutation({
    // A secret left masked is sent empty, which keeps it.
    mutationFn: () =>
      api.savePortalProperties(
        Object.fromEntries(
          draft!.properties.filter((r) => editable.has(r.key)).map((r) => [r.key, r.value === SECRET_SENTINEL ? "" : r.value]),
        ),
      ),
    onSuccess: async (result) => {
      setSaved(!result.waiting);
      await queryClient.invalidateQueries({ queryKey: keys.portal.properties });
      setLoaded(false);
    },
  });
  const withdraw = useMutation({
    mutationFn: () => api.withdrawPortalProperties(),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: keys.portal.properties }),
  });
  const { dialog: leaveDialog } = useLeaveGuard(dirty);

  if (details.isPending) return <LoadingBlock label="Loading your details…" />;
  if (details.isError)
    return <LoadError error={details.error} what="your details" onRetry={() => void details.refetch()} />;
  const d = details.data;

  return (
    <div className="pb-24">
      {leaveDialog}
      <div className="mb-6">
        <h1 className="text-[22px] font-semibold tracking-tight text-ink-900">{name}</h1>
        <p className="mt-1 text-sm text-ink-500">
          {d.needsApproval ? "Your changes wait for our approval before they're used." : "Your changes are used from your next exchange."}
        </p>
      </div>

      <div className="max-w-3xl space-y-4">
        {d.waiting ? (
          <div className="flex flex-wrap items-center gap-2 rounded-lg bg-warn-100 px-3 py-2 text-[13px] text-ink-700">
            <div className="min-w-0 flex-1">
              <p>Your change from {formatDateTime(d.waiting.requestedOn)} waits for our approval.</p>
              <ul className="mt-1 space-y-0.5 break-all">
                {Object.entries(d.waiting.values).map(([key, asked]) => {
                  const now = d.properties.find((p) => p.key === key);
                  return (
                    <li key={key}>
                      <code className="font-mono text-xs">{key}</code>:{" "}
                      {now?.secret ? "new secret value" : `${now?.value || "(empty)"} → ${asked || "(empty)"}`}
                    </li>
                  );
                })}
              </ul>
            </div>
            {canEdit && (
              <Button size="sm" busy={withdraw.isPending} onClick={() => withdraw.mutate()} title="Take your change back before we decide on it">
                Take it back
              </Button>
            )}
          </div>
        ) : (
          d.rejected && (
            <p className="rounded-lg bg-ink-100 px-3 py-2 text-[13px] text-ink-700">
              We didn&apos;t approve your last change ({formatDateTime(d.rejected.decidedOn)})
              {d.rejected.note ? `: ${d.rejected.note}` : "."}
            </p>
          )
        )}
        {saved && !d.waiting && !dirty && <p className="text-[13px] text-ok-700">Saved.</p>}
        <FormError>{withdraw.error?.message}</FormError>

        {draft && (
          <PartnerFields
            draft={draft}
            onChange={setDraft}
            canEdit={canEdit}
            partnerId={null}
            credentials={[]}
            portal={{ editable: (key) => editable.has(key) }}
          />
        )}
      </div>

      {canEdit && dirty && (
        <UnsavedBar
          busy={save.isPending}
          error={save.error?.message}
          onSave={() => save.mutate()}
          onDiscard={() => setLoaded(false)}
          saveLabel={d.needsApproval ? "Send for approval" : "Save changes"}
        />
      )}
    </div>
  );
}
