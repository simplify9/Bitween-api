import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil, Plus, Search, Trash2 } from "lucide-react";
import {
  api,
  type ApiGatewayAttachment,
  type GatewayAuthentication,
  type GatewayFailureAnswer,
  type SyncAnswerSettings,
} from "../../api";
import { Can } from "../../auth/guards";
import { useSessionCan } from "../../auth/useSessionCan";
import { finishUrlName, toUrlName, urlNameProblem } from "../../lib/identifiers";
import { HistoryCard } from "../../components/config/HistoryCard";
import { Badge, Button, EmptyState, LoadError, LoadingBlock } from "../../components/ui/basics";
import { isNotFound } from "../../components/ui/isNotFound";
import { Field, Select, TextInput } from "../../components/ui/forms";
import { ConfirmDialog } from "../../components/ui/overlays";
import { DeleteDialog, counted } from "../../components/ui/DeleteDialog";
import { MoreActionsMenu, RunStateControl, type RunStateOption } from "../../components/layout/HeaderActions";
import { CopyField } from "../../components/ui/CopyField";
import { EditableTitle, Panel, UnsavedBar } from "../../components/ui/Panel";
import { MiniTable } from "../../components/ui/Table";
import { Pagination } from "../../components/ui/Pagination";
import { useSubscriptionsCache, useWiredSubscriptionColumns } from "../../components/config/lookups";
import { BackLink } from "../../components/ui/BackLink";
import { keys } from "../../api/queryKeys";
import { GatewayRejections } from "./GatewayRejections";
import { useLeaveGuard } from "../../lib/useLeaveGuard";
import { splitErrors } from "../../lib/fieldErrors";
import { GATEWAY_ERRORS } from "./gatewayErrors";
import { usePageTitle } from "../../lib/pageTitle";
import { SignatureFields, SignedCallHowTo } from "./SignatureAuth";
import { signatureProblems } from "./signatureProblems";
import { SyncAnswers } from "./SyncAnswers";
import { SyncAnswerFields } from "../../components/config/SyncAnswerFields";
import { ERROR_DETAIL_LABELS, firstSet, sameSyncAnswers, syncAnswersProblem } from "../../components/config/syncAnswers";

const ATTACHMENTS_PAGE_SIZE = 10;

// No Paused for a gateway: switched off, it refuses calls rather than holding them.
const gatewayRunStates: RunStateOption<"running" | "off">[] = [
  { value: "running", label: "Running", caption: "Running: accepts partner calls and hands them on." },
  { value: "off", label: "Off", caption: "Off: partners get a 503. Nothing they send is kept." },
];

/**
 * The same key opens the gateway from any of three places, so a partner uses whichever their
 * system can send. Basic auth splits the username off at the first colon, so it can't carry a key
 * whose name has one.
 */
const keyUsage = (header: string) => [
  {
    label: "Header",
    tip:
      header.toLowerCase() === "partnerkey"
        ? "Works from any system that can add a custom header."
        : "Works from any system that can add a custom header. partnerkey: <key> works too, so partners using the old name aren't cut off.",
    value: `${header}: <key>`,
  },
  {
    label: "Bearer token",
    tip: 'The standard Authorization header. Use it when the partner\'s tool has a "Bearer token" option.',
    value: "Authorization: Bearer <key>",
  },
  {
    label: "Basic auth",
    tip: "For tools that only ask for a username and password. The username is the key's name and the password is the key. Doesn't work for a key whose name has a colon in it.",
    value: "username: <the key's name>\npassword: <key>",
  },
];

const AUTH_METHODS = [
  { value: "PartnerKey", label: "API keys" },
  { value: "Jwt", label: "Tokens from a login server (JWT)" },
  { value: "Signature", label: "Signed calls (webhooks)" },
];

const trimmedAuth = (a: GatewayAuthentication): GatewayAuthentication => ({
  method: a.method,
  keyHeader: a.keyHeader.trim(),
  issuer: a.issuer.trim(),
  audience: a.audience.trim(),
  partnerClaim: a.partnerClaim.trim(),
  // Only once there is a signature setup, so a key or token gateway saves what it always did.
  ...((a.method === "Signature" || a.signatureHeader.trim()) && {
    signatureHeader: a.signatureHeader.trim(),
    signatureScheme: a.signatureScheme,
    signatureSecretProperty: a.signatureSecretProperty.trim(),
    signatureToleranceSeconds: a.signatureToleranceSeconds,
  }),
}) as GatewayAuthentication;

/** What the server refuses too; checked here so the field says so before a save is tried. */
const authProblems = (a: GatewayAuthentication): { keyHeader?: string; issuer?: string; audience?: string } => {
  const keyHeader = a.keyHeader.trim();
  // An HTTP token; the server also refuses names that already mean something, like Authorization.
  if (keyHeader && !/^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,100}$/.test(keyHeader))
    return { keyHeader: "Letters, digits and - or _ only, with no spaces." };
  if (a.method !== "Jwt") return {};
  const issuer = a.issuer.trim();
  let url: URL | null = null;
  try {
    url = new URL(issuer);
  } catch {
    url = null;
  }
  const local = url?.hostname === "localhost" || url?.hostname === "127.0.0.1";
  return {
    issuer:
      url && (url.protocol === "https:" || (url.protocol === "http:" && local))
        ? undefined
        : "A full https:// address, exactly as its tokens name it in iss.",
    audience: a.audience.trim()
      ? undefined
      : "Required. Without one, a token the login server issued for any other system would be accepted.",
  };
};

/** What an attachment sets for itself, for its badge's hover; the rest follows the partner and gateway. */
const ownSyncAnswers = (s: SyncAnswerSettings) =>
  [
    s.errorDetail !== null && `Error in failed answers: ${ERROR_DETAIL_LABELS[s.errorDetail].toLowerCase()}`,
    s.longestWaitSeconds !== null && `Longest sync wait: ${s.longestWaitSeconds} seconds`,
  ]
    .filter(Boolean)
    .join(". ") + ", on this gateway only. Change it with the pencil.";

export function ApiGatewayPage() {
  const { id = "" } = useParams();
  const gatewayId = Number(id);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const canEdit = useSessionCan("api-gateways.edit");
  const canDelete = useSessionCan("api-gateways.delete");
  const wiredColumns = useWiredSubscriptionColumns<ApiGatewayAttachment>((a) => a.subscriptionId);
  // Where each attached subscription's response goes - not on the attachment rows themselves.
  const cachedSetups = useSubscriptionsCache().data;
  const setups = useMemo(() => cachedSetups ?? [], [cachedSetups]);
  const setupById = useMemo(() => new Map(setups.map((s) => [s.id, s])), [setups]);

  const gateway = useQuery({
    queryKey: keys.apiGateways.detail(gatewayId),
    queryFn: () => api.getApiGateway(gatewayId),
    retry: false,
  });
  usePageTitle(gateway.data?.name);

  const attachmentsQuery = searchParams.get("aq") ?? "";
  const attachmentsOffset = searchParams.get("aoffset") ? Number(searchParams.get("aoffset")) : 0;
  const attachments = useQuery({
    queryKey: keys.apiGateways.attachments(gatewayId, { q: attachmentsQuery, offset: attachmentsOffset }),
    queryFn: () =>
      api.searchGatewayAttachments(gatewayId, {
        search: attachmentsQuery,
        offset: attachmentsOffset,
        limit: ATTACHMENTS_PAGE_SIZE,
      }),
    placeholderData: keepPreviousData,
  });

  const setAttachmentsParam = (key: "aq" | "aoffset", value: string | null, resetOffset = key === "aq") =>
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (value) next.set(key, value);
        else next.delete(key);
        if (resetOffset) next.delete("aoffset");
        return next;
      },
      { replace: key === "aq" },
    );

  const [name, setName] = useState("");
  const [urlName, setUrlName] = useState("");
  const [auth, setAuth] = useState<GatewayAuthentication>({
    method: "PartnerKey",
    keyHeader: "",
    issuer: "",
    audience: "",
    partnerClaim: "",
    signatureHeader: "",
    signatureScheme: "TimestampedHmacSha256",
    signatureSecretProperty: "",
    signatureToleranceSeconds: null,
  });
  const [removing, setRemoving] = useState<{ partnerId: number; partnerName: string } | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [confirmingActive, setConfirmingActive] = useState(false);
  const [confirmingSave, setConfirmingSave] = useState(false);
  // The failure answer it would switch to. Applied at once, not through the draft: it is set once.
  const [switchingAnswer, setSwitchingAnswer] = useState<GatewayFailureAnswer | null>(null);
  // The gateway's own sync answers, saved with the rest of the page.
  const [syncAnswers, setSyncAnswers] = useState<SyncAnswerSettings>({ errorDetail: null, longestWaitSeconds: null });
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    if (!loaded && gateway.data) {
      setName(gateway.data.name);
      setUrlName(gateway.data.urlName);
      setAuth(gateway.data.authentication);
      setSyncAnswers(gateway.data.syncAnswers);
      setLoaded(true);
    }
  }, [gateway.data, loaded]);

  const dirty = useMemo(
    () =>
      !!gateway.data &&
      (name !== gateway.data.name ||
        urlName !== gateway.data.urlName ||
        JSON.stringify(trimmedAuth(auth)) !== JSON.stringify(trimmedAuth(gateway.data.authentication)) ||
        !sameSyncAnswers(syncAnswers, gateway.data.syncAnswers)),
    [gateway.data, name, urlName, auth, syncAnswers],
  );

  const save = useMutation({
    mutationFn: () =>
      api.updateApiGateway(gatewayId, {
        name,
        urlName: finishUrlName(urlName),
        // Round-tripped, never edited here - Update replaces the record, so leaving it
        // out would reactivate a deactivated gateway on an unrelated rename.
        inactive: gateway.data?.inactive ?? false,
        authentication: trimmedAuth(auth),
        syncAnswers,
      }),
    onSuccess: async () => {
      // Awaited before the draft is re-synced, or the re-sync would seed from stale data.
      await queryClient.invalidateQueries({ queryKey: keys.apiGateways.all });
      setLoaded(false);
    },
  });

  const { leave, dialog: leaveDialog } = useLeaveGuard(dirty);

  if (gateway.isPending) return <LoadingBlock label="Loading API gateway…" />;
  if (gateway.isError && !isNotFound(gateway.error))
    return <LoadError error={gateway.error} what="this API gateway" onRetry={() => void gateway.refetch()} />;
  if (gateway.isError)
    return (
      <EmptyState title="This API gateway no longer exists">
        <Link to="/api-gateways" className="font-medium link">
          Back to API gateways
        </Link>
      </EmptyState>
    );

  const g = gateway.data;
  // Gateways made before the setting existed come back without one, and answer as they always did.
  const failureAnswer = g.failureAnswer ?? "Legacy";
  const urlProblem = urlNameProblem(urlName);
  const refused = splitErrors(save.error, GATEWAY_ERRORS);
  const authProblem = authProblems(auth);
  const signatureProblem = Object.values(signatureProblems(auth)).find(Boolean);
  const urlChanged = finishUrlName(urlName) !== g.urlName;
  const methodChanged = auth.method !== g.authentication.method;
  const callChanged =
    urlChanged || JSON.stringify(trimmedAuth(auth)) !== JSON.stringify(trimmedAuth(g.authentication));
  // The saved method, not the draft: the table shows who can call the gateway as it stands.
  const takesTokens = g.authentication.method === "Jwt";
  const claim = auth.partnerClaim.trim() || "sub";
  const keyHeader = auth.keyHeader.trim() || g.defaultKeyHeader;
  const savedKeyHeader = g.authentication.keyHeader.trim() || g.defaultKeyHeader;
  // partnerkey always works, so only partners sending a name of our choosing can be cut off.
  const keyHeaderChanged =
    !methodChanged &&
    auth.method === "PartnerKey" &&
    keyHeader.toLowerCase() !== savedKeyHeader.toLowerCase() &&
    savedKeyHeader.toLowerCase() !== "partnerkey";

  return (
    <div className="pb-24">
      {leaveDialog}
      <BackLink to="/api-gateways" label="API gateways" />

      <div className="mb-2 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex flex-wrap items-center gap-2 text-[22px] font-semibold tracking-tight text-ink-900">
            <EditableTitle value={name} onChange={setName} disabled={!canEdit} placeholder="Gateway name" />
            {g.inactive && <Badge tone="warn">Deactivated</Badge>}
          </h1>
        </div>
        <div className="flex shrink-0 items-start gap-2">
          <RunStateControl
            label="Running state"
            options={gatewayRunStates}
            value={g.inactive ? "off" : "running"}
            onChange={() => setConfirmingActive(true)}
            disabled={!canEdit}
          />
          <MoreActionsMenu
            actions={[
              {
                label: "Answer failed deliveries with 400",
                title: "Only for partners whose systems were written against the 400 every gateway used to answer.",
                onSelect: () => setSwitchingAnswer("Legacy"),
                hidden: !canEdit || failureAnswer === "Legacy",
                // It sends the saved name and URL, which a save in flight is replacing.
                disabled: save.isPending,
              },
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
      </div>

      {/* What gets copied most, so always in view, on a row of its own so a phone keeps the title whole.
          The URL name that shapes them is set under How partners call it. */}
      <div className="mb-5 grid max-w-3xl gap-2 sm:grid-cols-2">
        <div title="Synchronous: waits for the result and answers with it. What it answers is under What /sync answers.">
          <CopyField value={`/api/gateway/${urlName}/sync`} />
        </div>
        <div title="Asynchronous: answers 202 with the exchange id at once.">
          <CopyField value={`/api/gateway/${urlName}/async`} />
        </div>
      </div>

      {/* Partners first: the table used day to day, full width for its column per configuration
          field. The setup below it is done once, so it sits side by side underneath. */}
      <div className="space-y-5">
        <Panel
          title="Partners"
          description={
            takesTokens
              ? "Each attached partner calls this gateway with a token carrying its login server identity. Partners can share one subscription or each run their own."
              : "Each attached partner calls this gateway with its API key. Partners can share one subscription or each run their own."
          }
          action={
            <Can permission="api-gateways.edit">
              <Button size="sm" variant="primary" onClick={() => navigate(`/api-gateways/${gatewayId}/attach`)}>
                <Plus className="size-3.5" /> Attach partner
              </Button>
            </Can>
          }
        >
          <div className="relative mb-3 max-w-xs">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-500" />
            <input
              type="search"
              value={attachmentsQuery}
              onChange={(e) => setAttachmentsParam("aq", e.target.value || null)}
              placeholder="Search attached partners"
              aria-label="Search attached partners"
              className="h-9 w-full rounded-lg border border-ink-200 bg-white pr-3 pl-9 text-sm placeholder:text-ink-400 focus:border-focus-400 focus:ring-2 focus:ring-focus-100 focus:outline-none"
            />
          </div>
          {attachments.isPending ? (
            <LoadingBlock label="Loading attached partners…" />
          ) : (
            <MiniTable
              rows={attachments.data?.result ?? []}
              rowKey={(a) => a.partnerId}
              empty={
                attachmentsQuery
                  ? "No attached partners match."
                  : "No partners attached - the gateway answers 401 to everyone. Attach a partner to bring it to life."
              }
              columns={[
                {
                  header: "Partner",
                  // Both name columns wrap rather than shrink to fit. Every column here but
                  // "Last error" was shrink-to-content, so all the slack in a full-width panel
                  // pooled in that one column and left the other six bunched against each other
                  // down the left-hand side - which is what read as cramped, more than the
                  // padding did. `wrap` is what the width strategy says a name should use anyway.
                  wrap: true,
                  cell: (a) => (
                    <span className="inline-flex flex-wrap items-center gap-1.5">
                      <Link
                        to={`/partners/${a.partnerId}`}
                        className="font-medium text-ink-800 hover:link"
                      >
                        {a.partnerName}
                      </Link>
                      {a.ownMapping && (
                        <Badge tone="ink" title="They map this subscription their own way, made in the partner portal. The subscription's Transformation panel has their rules and history.">
                          Own mapping
                        </Badge>
                      )}
                      {(a.syncAnswers.errorDetail !== null || a.syncAnswers.longestWaitSeconds !== null) && (
                        <Badge tone="neutral" title={ownSyncAnswers(a.syncAnswers)}>
                          Own sync answers
                        </Badge>
                      )}
                    </span>
                  ),
                },
                ...(takesTokens
                  ? [
                      {
                        header: "Login identity",
                        headerTitle:
                          "The value this partner's tokens must carry in the partner claim. Set on the partner's page.",
                        cell: (a: ApiGatewayAttachment) =>
                          a.partnerLoginIdentity ? (
                            <code className="font-mono text-[12px] text-ink-700">{a.partnerLoginIdentity}</code>
                          ) : (
                            <Badge tone="warn" title="No login server identity, so no token can name this partner. Set it on the partner's page.">
                              Not set
                            </Badge>
                          ),
                      },
                    ]
                  : []),
                {
                  header: "Runs",
                  wrap: true,
                  cell: (a) => (
                    <Link
                      to={`/subscriptions/${a.subscriptionId}`}
                      className="text-[13px] text-ink-700 hover:link"
                    >
                      {a.subscriptionName}
                    </Link>
                  ),
                },
                {
                  header: "Then",
                  headerTitle:
                    "What runs after the delivery: the response subscriptions its Then steps run, the bus message its reply is published as, or nothing.",
                  wrap: true,
                  cell: (a) => {
                    const s = setupById.get(a.subscriptionId);
                    if (!s) return <span className="text-ink-500">-</span>;
                    if (s.handlerId === null)
                      return (
                        <span className="text-[13px] text-ink-500" title="It delivers nothing, so there is no response.">
                          Nothing delivered
                        </span>
                      );
                    if (s.then.length === 0 && !s.responseMessageTypeName)
                      return <span className="text-[13px] text-ink-500">Recorded only</span>;
                    return (
                      <span className="block space-y-0.5">
                        {s.then.map((t, i) => (
                          <Link
                            key={i}
                            to={`/subscriptions/${t.subscriptionId}`}
                            className="block text-[13px] text-ink-700 hover:link"
                            title={t.passOn === "Original" ? "Runs on the original file" : "Runs on the reply"}
                          >
                            {setups.find((x) => x.id === t.subscriptionId)?.name ?? `Subscription ${t.subscriptionId}`}
                          </Link>
                        ))}
                        {s.responseMessageTypeName && (
                          <code
                            className="block font-mono text-[11px] text-ink-500"
                            title="Published on the bus as this message"
                          >
                            {s.responseMessageTypeName}
                          </code>
                        )}
                      </span>
                    );
                  },
                },
                ...wiredColumns,
                {
                  header: "",
                  align: "right",
                  cell: (a) => (
                    <Can permission="api-gateways.edit">
                      <span className="flex justify-end gap-1">
                        <button
                          onClick={() => navigate(`/api-gateways/${gatewayId}/attachments/${a.partnerId}`)}
                          aria-label={`Edit attachment for ${a.partnerName}`}
                          className="rounded-md p-1.5 text-ink-500 hover:bg-ink-100 hover:text-ink-700"
                        >
                          <Pencil className="size-3.5" />
                        </button>
                        <button
                          onClick={() => setRemoving({ partnerId: a.partnerId, partnerName: a.partnerName })}
                          aria-label={`Detach ${a.partnerName}`}
                          className="rounded-md p-1.5 text-ink-500 hover:bg-danger-50 hover:text-danger-700"
                        >
                          <Trash2 className="size-3.5" />
                        </button>
                      </span>
                    </Can>
                  ),
                },
              ]}
            />
          )}
          <div className="-mx-4 -mb-3.5 mt-1">
            <Pagination
              offset={attachmentsOffset}
              limit={ATTACHMENTS_PAGE_SIZE}
              total={attachments.data?.total ?? 0}
              onOffsetChange={(o) => setAttachmentsParam("aoffset", String(o), false)}
            />
          </div>
        </Panel>

        <div className="grid items-start gap-5 *:min-w-0 xl:grid-cols-2">
          <Panel
            title="How partners call it"
            description="The address, and how partners prove who they are. The gateway decides; a partner can't pick another way."
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="URL name" htmlFor="ag-url" error={urlProblem ?? refused.byField.url}>
                <TextInput
                  id="ag-url"
                  value={urlName}
                  disabled={!canEdit}
                  className="font-mono"
                  title="The last part of the gateway's address. Partners calling the old one get 404s once it changes."
                  onChange={(e) => setUrlName(toUrlName(e.target.value))}
                />
              </Field>
              <Field label="Partners send" htmlFor="ag-auth-method">
                <Select
                  id="ag-auth-method"
                  value={auth.method}
                  disabled={!canEdit}
                  options={AUTH_METHODS}
                  title="API keys are issued on each partner's page. Tokens come from a login server the partner already signs in with."
                  onChange={(e) => setAuth({ ...auth, method: e.target.value as GatewayAuthentication["method"] })}
                />
              </Field>
              {auth.method === "PartnerKey" && (
                <Field label="Key header" htmlFor="ag-key-header" error={authProblem.keyHeader}>
                  {/* Empty means "the system-wide one", which is a real header partners send, not
                      a missing setting: it is drawn as a value, with a "default" tag, rather than
                      in placeholder grey, which read as nothing set. Kept empty underneath so the
                      gateway still follows a later change to the system-wide header. */}
                  <div className="relative">
                    <TextInput
                      id="ag-key-header"
                      value={auth.keyHeader}
                      disabled={!canEdit}
                      className={`font-mono ${auth.keyHeader ? "" : "pr-20 placeholder:text-ink-800"}`}
                      placeholder={g.defaultKeyHeader}
                      title={`The header partners send their key in. Leave empty to use the system-wide one (${g.defaultKeyHeader}), set in Settings under API behavior. partnerkey always works too.`}
                      onChange={(e) => setAuth({ ...auth, keyHeader: e.target.value })}
                    />
                    {!auth.keyHeader && (
                      <span className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 rounded bg-ink-100 px-1.5 py-0.5 text-[11px] text-ink-600">
                        default
                      </span>
                    )}
                  </div>
                </Field>
              )}
              {auth.method === "Signature" && <SignatureFields auth={auth} canEdit={canEdit} onChange={setAuth} />}
              {auth.method === "Jwt" && (
                <>
                  <Field label="Login server" htmlFor="ag-jwt-issuer" error={authProblem.issuer}>
                    <TextInput
                      id="ag-jwt-issuer"
                      value={auth.issuer}
                      disabled={!canEdit}
                      className="font-mono"
                      placeholder="https://login.example.com"
                      title="Exactly as its tokens name it in iss. Bitween reads its public keys from this address."
                      onChange={(e) => setAuth({ ...auth, issuer: e.target.value })}
                    />
                  </Field>
                  <Field label="Audience" htmlFor="ag-jwt-audience" error={authProblem.audience}>
                    <TextInput
                      id="ag-jwt-audience"
                      value={auth.audience}
                      disabled={!canEdit}
                      className="font-mono"
                      placeholder="bitween"
                      title="The aud a token must carry, so tokens the login server issued for other systems are refused."
                      onChange={(e) => setAuth({ ...auth, audience: e.target.value })}
                    />
                  </Field>
                  <Field label="Partner claim" htmlFor="ag-jwt-claim">
                    <TextInput
                      id="ag-jwt-claim"
                      value={auth.partnerClaim}
                      disabled={!canEdit}
                      className="font-mono"
                      placeholder="sub"
                      title="The claim whose value is a partner's login server identity. sub when left empty."
                      onChange={(e) => setAuth({ ...auth, partnerClaim: e.target.value })}
                    />
                  </Field>
                </>
              )}
            </div>

            {/*
              The URLs alone are not enough to make a call, and how to prove who is calling
              appears nowhere else in the product - it is only in the C# that checks it.
              Without this, handing a partner the endpoint still leaves them guessing.
            */}
            <div className="mt-4 border-t border-ink-100 pt-4">
              <p className="mb-2 text-[11px] font-medium tracking-wide text-ink-500 uppercase">
                Example call
                {/* It previews the draft, so an admin copying it before saving would hand out a
                    call the gateway doesn't take yet. */}
                {callChanged && (
                  <span
                    className="ml-2 tracking-normal text-warn-700 normal-case"
                    title="Partners can't call it this way until you save."
                  >
                    - with your unsaved changes
                  </span>
                )}
              </p>
              {auth.method === "Signature" ? (
                <SignedCallHowTo urlName={urlName} auth={auth} />
              ) : auth.method === "Jwt" ? (
                <>
                  <pre className="overflow-x-auto rounded-lg bg-ink-50 px-3 py-2.5 font-mono text-[12px] leading-relaxed text-ink-700">
                    {`POST /api/gateway/${urlName}/sync\nAuthorization: Bearer <a token from the login server>\n\n<the document, as the body>`}
                  </pre>
                  <dl
                    aria-label="What the token must carry"
                    className="mt-2 divide-y divide-ink-100 rounded-lg border border-ink-200"
                  >
                    {[
                      { label: "iss", tip: "Who issued the token: the login server above.", value: auth.issuer.trim() || "-" },
                      { label: "aud", tip: "Who the token is for: the audience above.", value: auth.audience.trim() || "-" },
                      {
                        label: claim,
                        tip: "Who is calling: must equal the login server identity on one attached partner's page.",
                        value: "<the partner's login server identity>",
                      },
                      { label: "exp", tip: "When the token stops working. Expired tokens are refused.", value: "<not passed yet>" },
                    ].map((w) => (
                      <div key={w.label} className="flex items-baseline gap-3 px-3 py-2">
                        <dt title={w.tip} className="w-24 shrink-0 cursor-help font-mono text-[12px] text-ink-600">
                          {w.label}
                        </dt>
                        <dd className="min-w-0 font-mono text-[12px] break-all text-ink-700">{w.value}</dd>
                      </div>
                    ))}
                  </dl>
                  <p className="mt-2 text-[12px] text-ink-500">
                    The token's <code className="rounded bg-ink-100 px-1 py-0.5 font-mono text-[11px]">{claim}</code>{" "}
                    is what identifies the caller - it decides which attached partner the exchange runs as. Each
                    partner's identity is set on its{" "}
                    <Link to="/partners" className="font-medium link">
                      partner page
                    </Link>
                    . API keys are refused.
                  </p>
                </>
              ) : (
                <>
                  <pre className="overflow-x-auto rounded-lg bg-ink-50 px-3 py-2.5 font-mono text-[12px] leading-relaxed text-ink-700">
                    {`POST /api/gateway/${urlName}/sync\n<the partner's API key, sent one of the ways below>\n\n<the document, as the body>`}
                  </pre>
                  <dl
                    aria-label="Ways to send the key"
                    className="mt-2 divide-y divide-ink-100 rounded-lg border border-ink-200"
                  >
                    {keyUsage(keyHeader).map((w) => (
                      <div key={w.label} className="flex items-baseline gap-3 px-3 py-2">
                        <dt title={w.tip} className="w-24 shrink-0 cursor-help text-[12px] text-ink-600">
                          {w.label}
                        </dt>
                        <dd className="min-w-0 font-mono text-[12px] break-all whitespace-pre-wrap text-ink-700">
                          {w.value}
                        </dd>
                      </div>
                    ))}
                  </dl>
                  <p className="mt-2 text-[12px] text-ink-500">
                    The key is what identifies the caller - it decides which attached partner the exchange
                    runs as, so each partner sends its own. Keys are issued on a{" "}
                    <Link to="/partners" className="font-medium link">
                      partner's page
                    </Link>
                    , and only shown once when created.
                  </p>
                </>
              )}
            </div>
          </Panel>

          <Panel
            title="What /sync answers"
            description="Every answer about a delivery carries the exchange id in the Bitween-Exchange-Id header. /async answers 202 at once."
          >
            <SyncAnswers
              mode={failureAnswer}
              // The switch sends the saved name and URL, which a save in flight is replacing.
              canEdit={canEdit && !save.isPending}
              onSwitch={() => setSwitchingAnswer("Accurate")}
            >
              <SyncAnswerFields
                idPrefix="ag-sync"
                value={syncAnswers}
                onChange={setSyncAnswers}
                canEdit={canEdit}
                showIncludeError={failureAnswer === "Accurate"}
                inherited={{
                  errorDetail: firstSet([g.defaultSyncAnswers.errorDetail, "Settings"]),
                  longestWaitSeconds: firstSet([g.defaultSyncAnswers.longestWaitSeconds, "Settings"]),
                }}
              />
            </SyncAnswers>
          </Panel>
        </div>

        <div className="grid items-start gap-5 *:min-w-0 xl:grid-cols-2">
          <GatewayRejections gatewayId={gatewayId} />
          <HistoryCard entityName="ApiGateway" entityKey={id} />
        </div>
      </div>

      {canEdit && dirty && (
        <UnsavedBar
          busy={save.isPending}
          error={
            urlProblem ??
            authProblem.keyHeader ??
            authProblem.issuer ??
            authProblem.audience ??
            signatureProblem ??
            syncAnswersProblem(syncAnswers) ??
            refused.rest
          }
          onSave={() => {
            if (
              urlProblem ||
              authProblem.keyHeader ||
              authProblem.issuer ||
              authProblem.audience ||
              signatureProblem ||
              syncAnswersProblem(syncAnswers)
            )
              return;
            // Each cuts partners off: the URL is what they hold, and the method and key header are
            // how they prove who they are.
            if (urlChanged || methodChanged || keyHeaderChanged) setConfirmingSave(true);
            else save.mutate();
          }}
          onDiscard={() => setLoaded(false)}
        />
      )}

      {removing && (
        <ConfirmDialog
          title="Detach this partner?"
          body={
            <>
              <strong className="font-medium text-ink-800">{removing.partnerName}</strong> will get
              401s from this gateway immediately. The subscription itself is kept.
            </>
          }
          confirmLabel="Detach partner"
          onConfirm={async () => {
            await api.removeGatewayAttachment(gatewayId, removing.partnerId);
            void queryClient.invalidateQueries({ queryKey: keys.apiGateways.all });
            void queryClient.invalidateQueries({ queryKey: keys.subscriptions.all });
          }}
          onClose={() => setRemoving(null)}
        />
      )}

      {confirmingSave && (
        <ConfirmDialog
          title={
            [urlChanged, methodChanged, keyHeaderChanged].filter(Boolean).length > 1
              ? "Save these changes?"
              : urlChanged
                ? "Change this gateway's URL?"
                : methodChanged
                  ? "Change how partners authenticate?"
                  : "Change the key header?"
          }
          body={
            <div className="space-y-2">
              {urlChanged && (
                <p>
                  Partners calling{" "}
                  <code className="font-mono text-[12px]">/api/gateway/{g.urlName}</code> will get 404s
                  until they switch to{" "}
                  <code className="font-mono text-[12px]">/api/gateway/{finishUrlName(urlName)}</code>.
                </p>
              )}
              {methodChanged && (
                <p>
                  {auth.method === "Jwt"
                    ? "Partners calling with API keys will get 401s. Only tokens from the login server are accepted, and only for partners whose login server identity is set."
                    : auth.method === "Signature"
                      ? "Partners calling with API keys or tokens will get 401s. Only calls signed with an attached partner's secret are accepted."
                      : "Signed calls and tokens stop being accepted. Partners will need an API key."}
                </p>
              )}
              {keyHeaderChanged && (
                <p>
                  Partners sending their key in{" "}
                  <code className="font-mono text-[12px]">{savedKeyHeader}</code> will get 401s.{" "}
                  <code className="font-mono text-[12px]">{keyHeader}</code> and{" "}
                  <code className="font-mono text-[12px]">partnerkey</code> work.
                </p>
              )}
            </div>
          }
          confirmLabel={urlChanged && !methodChanged && !keyHeaderChanged ? "Change URL" : "Save changes"}
          onConfirm={async () => {
            await save.mutateAsync();
          }}
          onClose={() => setConfirmingSave(false)}
        />
      )}

      {switchingAnswer && (
        <ConfirmDialog
          title={switchingAnswer === "Accurate" ? "Switch to clear answers?" : "Go back to 400 for failed deliveries?"}
          body={
            switchingAnswer === "Accurate" ? (
              <div className="space-y-2">
                <p>
                  Partners calling /sync stop getting 400 for a failed delivery. They get 202 when Bitween
                  still has it (don't send it again), 422 when it couldn't be mapped and 502 when it failed
                  for good, each with the exchange id and a short reason.
                </p>
                <p>Tell the partners on this gateway first if their systems act on the 400.</p>
              </div>
            ) : (
              "Partners calling /sync get 400 with no detail for every failed delivery, including ones Bitween will retry and deliver later. Only for partners whose systems were written against it."
            )
          }
          confirmLabel={switchingAnswer === "Accurate" ? "Switch" : "Go back to 400"}
          confirmVariant="primary"
          onConfirm={async () => {
            // The saved name and URL, not the draft: this applies on its own, like the running state.
            await api.updateApiGateway(gatewayId, {
              name: g.name,
              urlName: g.urlName,
              inactive: g.inactive,
              failureAnswer: switchingAnswer,
            });
            await queryClient.invalidateQueries({ queryKey: keys.apiGateways.all });
          }}
          onClose={() => setSwitchingAnswer(null)}
        />
      )}

      {confirmingActive && (
        <ConfirmDialog
          title={g.inactive ? `Turn ${g.name} on?` : `Turn ${g.name} off?`}
          body={
            g.inactive
              ? "Partners can call it again immediately. Nothing they sent while it was off was kept."
              : `Partners calling /api/gateway/${g.urlName} get a 503 until it is activated again. Its ${g.attachments.length} attachment${g.attachments.length === 1 ? "" : "s"} stay as they are.`
          }
          confirmLabel={g.inactive ? "Turn on" : "Turn off"}
          onConfirm={async () => {
            await api.updateApiGateway(gatewayId, {
              name: g.name,
              urlName: g.urlName,
              inactive: !g.inactive,
            });
            await queryClient.invalidateQueries({ queryKey: keys.apiGateways.all });
          }}
          onClose={() => setConfirmingActive(false)}
        />
      )}

      {deleting && (
        <DeleteDialog
          title="Delete this API gateway?"
          name={g.name}
          impact={[counted(g.attachments.length, "partner attachment")]}
          body={
            <>
              <strong className="font-medium text-ink-800">{g.name}</strong> and its partner
              attachments will be gone; partners calling it start getting 404s. The subscriptions
              behind it are kept.
            </>
          }
          confirmLabel="Delete gateway"
          onConfirm={async () => {
            await api.deleteApiGateway(gatewayId);
            void queryClient.invalidateQueries({ queryKey: keys.apiGateways.all });
            void queryClient.invalidateQueries({ queryKey: keys.subscriptions.all });
            leave(() => navigate("/api-gateways", { replace: true }));
          }}
          onClose={() => setDeleting(false)}
        />
      )}
    </div>
  );
}
