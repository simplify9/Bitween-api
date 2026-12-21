import { useState } from "react";
import { Link } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { api, type ApiGatewayCaller, type ApiGatewayDetail, type GatewayAnswerSettings, type SyncAnswerSettings } from "../../api";
import { keys } from "../../api/queryKeys";
import { Badge, Button, FormError } from "../../components/ui/basics";
import { Field } from "../../components/ui/forms";
import { ConfirmDialog, Dialog } from "../../components/ui/overlays";
import { MiniTable } from "../../components/ui/Table";
import { InfoTypePicker, PartnerPicker } from "../../components/config/pickers";
import { SyncAnswerFields } from "../../components/config/SyncAnswerFields";
import { firstSet, syncAnswersProblem } from "../../components/config/syncAnswers";
import { GatewayAnswerFields } from "./GatewayAnswerFields";
import { answerProblem, answerText, DEFAULT_ANSWERS } from "./gatewaySettings";

/**
 * Who may call the gateway: each partner, the information type its calls carry, the route that
 * answers it, and the answers it gets that differ from the gateway's. A partner that isn't here is
 * refused with 401, however good its key.
 *
 * Added and changed in a dialog, saved there: a caller is a record of its own, like a partner, not a
 * setting of the gateway riding on the page's save bar.
 */
export function CallersSection({ gateway: g, canEdit }: { gateway: ApiGatewayDetail; canEdit: boolean }) {
  const queryClient = useQueryClient();
  /** undefined: closed. null: adding one. */
  const [editing, setEditing] = useState<ApiGatewayCaller | null | undefined>(undefined);
  const [removing, setRemoving] = useState<ApiGatewayCaller | null>(null);
  const takesTokens = g.authentication.method === "Jwt";

  const answeredBy = (c: ApiGatewayCaller) =>
    g.routes.find(
      (r) =>
        r.answersCaller &&
        !r.inactive &&
        (r.callers.length ? r.callers.includes(c.partnerId) : r.informationTypeId === c.informationTypeId),
    );
  const routeCount = (c: ApiGatewayCaller) =>
    g.routes.filter((r) => (r.callers.length ? r.callers.includes(c.partnerId) : r.informationTypeId === c.informationTypeId))
      .length;

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <p className="text-[13px] text-ink-500">
          Partners allowed to call it. A call runs every route for its caller whose condition it meets.
        </p>
        {canEdit && (
          <Button size="sm" onClick={() => setEditing(null)} title="Let another partner call this gateway.">
            <Plus className="size-3.5" /> Add caller
          </Button>
        )}
      </div>
      <MiniTable
        rows={g.callers}
        rowKey={(c) => c.partnerId}
        empty="No callers yet - every call is refused. Add the partners allowed to call it."
        search={{ noun: "callers", text: (c) => `${c.partnerName} ${c.informationTypeName}` }}
        columns={[
          {
            header: "Partner",
            cell: (c) => (
              <span className="flex flex-wrap items-center gap-1.5">
                <Link to={`/partners/${c.partnerId}`} className="font-medium text-ink-800 hover:link">
                  {c.partnerName}
                </Link>
                {takesTokens && c.partnerLoginIdentity && (
                  <code
                    className="font-mono text-[11px] text-ink-500"
                    title="The login server identity a token must name to call as this partner"
                  >
                    {c.partnerLoginIdentity}
                  </code>
                )}
                {takesTokens && !c.partnerLoginIdentity && (
                  <Badge
                    tone="warn"
                    title="No login server identity, so no token can name this partner. Set it on the partner's page."
                  >
                    No identity
                  </Badge>
                )}
              </span>
            ),
          },
          {
            header: "Sends",
            headerTitle: "The information type its calls carry: what the schema check, duplicate detection and route conditions read them as.",
            cell: (c) => (
              <Link to={`/information-types/${c.informationTypeId}`} className="text-ink-700 hover:link">
                {c.informationTypeName}
              </Link>
            ),
          },
          {
            header: "Routes",
            headerTitle: "How many routes are for it - named or for every caller of its type - and the one whose result answers its /sync calls.",
            cell: (c) => {
              const answering = answeredBy(c);
              return (
                <span className="text-[13px] text-ink-700">
                  {routeCount(c) || "None"}
                  {answering ? (
                    <span className="text-ink-500"> · answered by {answering.name || answering.subscriptionName}</span>
                  ) : routeCount(c) > 0 ? (
                    <span className="text-ink-500" title="When one of its routes runs, its /sync calls get the unanswered answer at once. When none runs (switched off, or no condition met), they get the no-route answer.">
                      {" "}· none answers
                    </span>
                  ) : null}
                </span>
              );
            },
          },
          {
            header: "Own answers",
            headerTitle: "Answers it gets that differ from the gateway's: /sync wait and error detail, and the no-route answers.",
            cell: (c) => {
              const own = [
                c.syncAnswers.longestWaitSeconds !== null && `wait ${c.syncAnswers.longestWaitSeconds}s`,
                c.syncAnswers.errorDetail !== null && "error detail",
                c.answers.noRoute && `no route ${c.answers.noRoute.status}`,
                c.answers.unanswered && `unanswered ${c.answers.unanswered.status}`,
              ].filter(Boolean);
              return own.length ? (
                <span className="text-[13px] text-ink-700">{own.join(", ")}</span>
              ) : (
                <span className="text-[13px] text-ink-500">The gateway's</span>
              );
            },
          },
          {
            header: "",
            className: "w-20 text-right",
            cell: (c) =>
              canEdit && (
                <span className="flex justify-end gap-1">
                  <button
                    type="button"
                    onClick={() => setEditing(c)}
                    title="Change what it sends and the answers it gets"
                    aria-label={`Edit ${c.partnerName}`}
                    className="rounded p-1 text-ink-500 hover:bg-ink-100 hover:text-ink-800"
                  >
                    <Pencil className="size-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setRemoving(c)}
                    title="Stop it calling this gateway"
                    aria-label={`Remove ${c.partnerName}`}
                    className="rounded p-1 text-ink-500 hover:bg-ink-100 hover:text-danger-700"
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                </span>
              ),
          },
        ]}
      />

      {editing !== undefined && (
        <CallerDialog gateway={g} caller={editing} onClose={() => setEditing(undefined)} />
      )}
      {removing && (
        <ConfirmDialog
          title={`Stop ${removing.partnerName} calling this gateway?`}
          body={
            <>
              Its calls are refused with 401 from now on. It is taken off the routes that name it; a route
              left for no one is removed. Routes for every caller are kept.
            </>
          }
          confirmLabel="Remove caller"
          onConfirm={async () => {
            await api.removeApiGatewayCaller(g.id, removing.partnerId);
            await queryClient.invalidateQueries({ queryKey: keys.apiGateways.all });
          }}
          onClose={() => setRemoving(null)}
        />
      )}
    </div>
  );
}

const NO_SYNC: SyncAnswerSettings = { errorDetail: null, longestWaitSeconds: null };
const NO_ANSWERS: GatewayAnswerSettings = { noRoute: null, unanswered: null };

/** Adds a caller, or changes one: what it sends, and the answers it gets that differ from the gateway's. */
function CallerDialog({
  gateway: g,
  caller,
  onClose,
}: {
  gateway: ApiGatewayDetail;
  caller: ApiGatewayCaller | null;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [partnerId, setPartnerId] = useState<number | null>(caller?.partnerId ?? null);
  const [informationTypeId, setInformationTypeId] = useState<number | null>(
    caller?.informationTypeId ?? g.callers[0]?.informationTypeId ?? null,
  );
  const [syncAnswers, setSyncAnswers] = useState<SyncAnswerSettings>(caller?.syncAnswers ?? NO_SYNC);
  const [answers, setAnswers] = useState<GatewayAnswerSettings>(caller?.answers ?? NO_ANSWERS);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const named = caller !== null && g.routes.some((r) => r.callers.includes(caller.partnerId));
  // The level above a caller's own sync answers: the partner's, on every gateway.
  const partner = useQuery({
    queryKey: keys.partners.detail(partnerId ?? 0),
    queryFn: () => api.getPartner(partnerId!),
    enabled: partnerId !== null,
    retry: false,
  });
  const own = partner.data?.syncAnswers;
  const problem =
    (partnerId === null && "Pick the partner.") ||
    (informationTypeId === null && "Pick what it sends.") ||
    syncAnswersProblem(syncAnswers) ||
    answerProblem(answers) ||
    "";

  const save = async () => {
    setBusy(true);
    setError("");
    try {
      await api.saveApiGatewayCaller(
        g.id,
        { partnerId: partnerId!, informationTypeId: informationTypeId!, syncAnswers, answers },
        caller === null,
      );
      await queryClient.invalidateQueries({ queryKey: keys.apiGateways.all });
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog title={caller ? `${caller.partnerName} on this gateway` : "Add a caller"} onClose={onClose} wide>
      <div className="space-y-5">
        <div className="grid gap-4 sm:grid-cols-2">
          {caller === null ? (
            <PartnerPicker
              id="caller-partner"
              value={partnerId}
              onChange={(v) => v !== "none" && setPartnerId(v)}
              excludeIds={g.callers.map((c) => c.partnerId)}
            />
          ) : (
            <Field label="Partner">
              <p className="py-1.5 text-sm font-medium text-ink-800">{caller.partnerName}</p>
            </Field>
          )}
          <Field
            label="Sends"
            htmlFor="caller-type"
            hint={
              named
                ? "Routes name it and run subscriptions of this type, so it can't change here."
                : "What its calls carry. Routes for it run subscriptions of this type."
            }
          >
            {named ? (
              <p className="py-1.5 text-sm text-ink-800">{caller!.informationTypeName}</p>
            ) : (
              <InfoTypePicker id="caller-type" value={informationTypeId} onChange={setInformationTypeId} />
            )}
          </Field>
        </div>

        <div>
          <p className="mb-2 text-[13px] font-medium text-ink-700">Its /sync answers</p>
          <p className="mb-1.5 text-[12px] text-ink-500">
            On this gateway only. Empty follows the partner, then the gateway, then Settings.
          </p>
          {/* After the partner loads, or what an empty value follows would be shown wrong meanwhile. */}
          {(partnerId === null || !partner.isPending) && (
            <SyncAnswerFields
              idPrefix="caller-sync"
              value={syncAnswers}
              onChange={setSyncAnswers}
              canEdit
              showIncludeError={(g.failureAnswer ?? "Legacy") === "Accurate"}
              inherited={
                // Not readable here (no right to view partners): what it sets is unknown, not unset.
                partner.isError
                  ? { errorDetail: { from: "the partner or above" }, longestWaitSeconds: { from: "the partner or above" } }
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
          )}
        </div>

        <div>
          <p className="mb-2 text-[13px] font-medium text-ink-700">When no route runs, or none answers it</p>
          <GatewayAnswerFields
            idPrefix="caller-answers"
            value={answers}
            onChange={setAnswers}
            canEdit
            inherited={{
              noRoute: answerText(g.answers.noRoute, DEFAULT_ANSWERS.noRoute),
              unanswered: answerText(g.answers.unanswered, DEFAULT_ANSWERS.unanswered),
            }}
          />
        </div>

        <FormError>{error || (problem && partnerId !== null ? problem : "")}</FormError>
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" busy={busy} disabled={!!problem} onClick={save}>
            {caller ? "Save" : "Add caller"}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
