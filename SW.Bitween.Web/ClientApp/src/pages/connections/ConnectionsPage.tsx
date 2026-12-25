import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { KeyRound, Plus, Trash2 } from "lucide-react";
import { api, type Connection, type ConnectionGrant, type ConnectionInput, type ConnectionStatus, type ConnectionUse } from "../../api";
import { Can } from "../../auth/guards";
import { useSessionCan } from "../../auth/useSessionCan";
import { HistoryCard } from "../../components/config/HistoryCard";
import { PageHeader } from "../../components/layout/PageHeader";
import { Badge, Button, EmptyState, FormError, LoadError, LoadingBlock } from "../../components/ui/basics";
import { BackLink } from "../../components/ui/BackLink";
import { CopyField } from "../../components/ui/CopyField";
import { Field, PasswordInput, Select, TextInput } from "../../components/ui/forms";
import { isNotFound } from "../../components/ui/isNotFound";
import { ConfirmDialog, Dialog } from "../../components/ui/overlays";
import { Panel, UnsavedBar } from "../../components/ui/Panel";
import { MiniTable, Table } from "../../components/ui/Table";
import { keys } from "../../api/queryKeys";
import { usePageTitle } from "../../lib/pageTitle";
import { useLeaveGuard } from "../../lib/useLeaveGuard";
import { formatDateTime, timeUntil } from "../../lib/dates";
import { AuthLayout } from "../auth/AuthLayout";

const PRIVATE = "__private__";

const GRANTS: { value: ConnectionGrant; label: string; hint: string }[] = [
  {
    value: "AuthorizationCode",
    label: "Approve once (authorization code)",
    hint: "A person approves once on the provider's page, then Bitween renews the token by itself. QuickBooks, Salesforce, Zoho, Shopify, Dynamics and Google.",
  },
  {
    value: "ClientCredentials",
    label: "Client ID and secret (client credentials)",
    hint: "The app's ID and secret alone get tokens; nobody approves anything. ServiceNow and most partner APIs.",
  },
  {
    value: "Password",
    label: "Service user (password grant)",
    hint: "A service account's name and password get tokens, for providers that still allow it.",
  },
];

const STATUS: Record<ConnectionStatus, { tone: "ok" | "warn" | "danger" | "neutral"; label: string }> = {
  Connected: { tone: "ok", label: "Connected" },
  NeedsAuthorizing: { tone: "warn", label: "Needs authorizing" },
  Error: { tone: "danger", label: "Error" },
  New: { tone: "neutral", label: "Not used yet" },
};

const STATUS_TITLES: Record<ConnectionStatus, string> = {
  Connected: "Bitween has a token, or can get one by itself.",
  NeedsAuthorizing: "Someone has to approve it at the provider: choose Authorize.",
  Error: "The last try to get a token failed. The connection's page says why.",
  New: "Saved and never used. It gets its first token when an adapter needs one, or on Test.",
};

export function StatusBadge({ status }: { status: ConnectionStatus }) {
  const s = STATUS[status] ?? STATUS.New;
  return <Badge tone={s.tone} title={STATUS_TITLES[status] ?? STATUS_TITLES.New}>{s.label}</Badge>;
}

/** When the token runs out, as "in 58m"; a run-out one is renewed the next time an adapter needs it. */
function TokenExpiry({ iso }: { iso: string | null }) {
  if (!iso) return <span className="text-ink-400" title="No token yet.">-</span>;
  if (new Date(iso).getTime() <= Date.now())
    return <span className="text-ink-500" title={`Ran out ${formatDateTime(iso)}. Renewed the next time an adapter needs it.`}>Ran out</span>;
  return <span className="text-ink-800" title={formatDateTime(iso)}>{timeUntil(iso)}</span>;
}

/**
 * What Test just did, in words. The status alone can't say a new token came or the refresh token
 * rotated, and tokens never reach the page, so the server says.
 */
function TestOutcome({ tested }: { tested: Connection }) {
  if (!tested.test?.renewed)
    return (
      <p className="mt-3 text-[13px] font-medium text-danger-700">
        Test didn't get a new token.{tested.lastError ? " The reason is below." : ""}
      </p>
    );
  return (
    <p role="status" className="mt-3 rounded-lg bg-ok-50 p-2.5 text-[13px] text-ok-700">
      Renewed just now.
      {tested.accessTokenExpiresOn ? ` The new token is good until ${formatDateTime(tested.accessTokenExpiresOn)}.` : ""}
      {tested.grant === "AuthorizationCode" &&
        (tested.test.refreshTokenRotated
          ? " The provider sent a new refresh token: Bitween keeps it and has forgotten the old one."
          : " The provider kept the same refresh token.")}
    </p>
  );
}

/** Where a use of a connection is set up, for a link to it. */
const linkTo = (u: ConnectionUse): string =>
  ({
    subscription: `/subscriptions/${u.id}`,
    "notification channel": `/settings/notification-channels/${u.id}`,
    notifier: `/notifiers/${u.id}`,
    "retry policy": `/retry-policies/${u.id}`,
    partner: `/partners/${u.id}`,
    "global values": `/global-values/${encodeURIComponent(u.id)}`,
  })[u.kind];

const blank: ConnectionInput = { name: "", grant: "AuthorizationCode", tokenAuth: "post" };

const inputOf = (c: Connection): ConnectionInput => ({
  name: c.name,
  grant: c.grant,
  authorizeUrl: c.authorizeUrl,
  tokenUrl: c.tokenUrl,
  clientId: c.clientId,
  clientSecret: c.clientSecret,
  scopes: c.scopes,
  authorizeParameters: c.authorizeParameters,
  tokenAuth: c.tokenAuth ?? "post",
  username: c.username,
  password: c.password,
});

/**
 * Where the provider sends people back after they approve, which has to be registered there first.
 * The server's own answer, so it is what an approval will actually send the provider.
 */
function RedirectUriField() {
  const redirect = useQuery({
    queryKey: keys.connections.redirectUri,
    queryFn: () => api.getConnectionRedirectUri(),
    staleTime: Infinity,
  });
  return (
    <Field
      label="Redirect URI"
      hint="Register this at the provider, exactly as written. After someone approves, the provider sends them back here, whether they chose Authorize in Bitween or an app started the approval through the API."
    >
      {redirect.data ? (
        <CopyField value={redirect.data} />
      ) : (
        <p className="text-sm text-ink-500">{redirect.isError ? "Couldn't read it. Reload the page." : "Loading…"}</p>
      )}
    </Field>
  );
}

/** The fields, for a new connection and an existing one alike. */
function ConnectionFields({
  value,
  onChange,
  disabled,
}: {
  value: ConnectionInput;
  onChange: (next: ConnectionInput) => void;
  disabled?: boolean;
}) {
  const set = (patch: Partial<ConnectionInput>) => onChange({ ...value, ...patch });
  const grant = GRANTS.find((g) => g.value === value.grant) ?? GRANTS[0];
  // A stored secret comes back masked; editing the field replaces it, leaving it keeps it.
  const secretValue = (v?: string | null) => (v === PRIVATE ? "" : (v ?? ""));
  const secretPlaceholder = (v?: string | null) => (v === PRIVATE ? "Saved - type to replace it" : "");

  return (
    <div className="space-y-4">
      <Field label="Name" htmlFor="cn-name"
        hint={`A short name you choose. Settings use it as {{connections.${value.name || "NAME"}.accessToken}}. Letters, digits, - and _.`}>
        <TextInput id="cn-name" required disabled={disabled} value={value.name} placeholder="quickbooks"
          title="Settings refer to the connection by this name, so it can't change while something uses it."
          onChange={(e) => set({ name: e.target.value })} />
      </Field>
      <Field label="How it gets tokens" htmlFor="cn-grant" hint={grant.hint}>
        <Select id="cn-grant" disabled={disabled} value={value.grant} options={GRANTS}
          title="The provider's developer docs say which of these it offers."
          onChange={(e) => set({ grant: e.target.value as ConnectionGrant })} />
      </Field>
      {value.grant === "AuthorizationCode" && (
        <Field label="Authorize URL" htmlFor="cn-authorize"
          hint="The provider's approval page, where a person signs in and clicks Allow. Only the browser goes there.">
          <TextInput id="cn-authorize" required disabled={disabled} value={value.authorizeUrl ?? ""}
            placeholder="https://appcenter.intuit.com/connect/oauth2"
            title="In the provider's OAuth docs, often called the authorization endpoint."
            onChange={(e) => set({ authorizeUrl: e.target.value })} />
        </Field>
      )}
      {value.grant === "AuthorizationCode" && <RedirectUriField />}
      <Field label="Token URL" htmlFor="cn-token"
        hint="Where Bitween's server trades an approval, a refresh token or the app's credentials for a new token. No browser goes here.">
        <TextInput id="cn-token" required disabled={disabled} value={value.tokenUrl ?? ""}
          placeholder="https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer"
          title="In the provider's OAuth docs, often called the token endpoint."
          onChange={(e) => set({ tokenUrl: e.target.value })} />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Client ID" htmlFor="cn-client"
          hint="Your app's public name at the provider. It shows in the browser during approval, so it isn't a secret.">
          <TextInput id="cn-client" required disabled={disabled} value={value.clientId ?? ""}
            title="From the app you registered at the provider, usually under Keys or Credentials."
            onChange={(e) => set({ clientId: e.target.value })} />
        </Field>
        <Field label="Client secret" htmlFor="cn-secret"
          hint="Your app's password at the provider. Only Bitween's server sends it, and it's never shown again.">
          <PasswordInput id="cn-secret" disabled={disabled} value={secretValue(value.clientSecret)}
            placeholder={secretPlaceholder(value.clientSecret)} autoComplete="off"
            title="Next to the client ID at the provider. Left empty, the saved one is kept."
            onChange={(e) => set({ clientSecret: e.target.value })} />
        </Field>
      </div>
      {value.grant === "Password" && (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Username" htmlFor="cn-user" hint="A service account at the provider, not a person's own login.">
            <TextInput id="cn-user" required disabled={disabled} value={value.username ?? ""} autoComplete="off"
              title="Changing it forgets the tokens the connection has."
              onChange={(e) => set({ username: e.target.value })} />
          </Field>
          <Field label="Password" htmlFor="cn-password" hint="The service account's password. Never shown again.">
            <PasswordInput id="cn-password" disabled={disabled} value={secretValue(value.password)}
              placeholder={secretPlaceholder(value.password)} autoComplete="off"
              title="Left empty, the saved one is kept."
              onChange={(e) => set({ password: e.target.value })} />
          </Field>
        </div>
      )}
      <Field label="Scopes" htmlFor="cn-scopes"
        hint="What access to ask for, separated by spaces. The person approving sees them. Some providers give a refresh token only for one, such as offline_access.">
        <TextInput id="cn-scopes" disabled={disabled} value={value.scopes ?? ""}
          placeholder="com.intuit.quickbooks.accounting"
          title="Listed in the provider's API docs."
          onChange={(e) => set({ scopes: e.target.value })} />
      </Field>
      {value.grant === "AuthorizationCode" && (
        <Field label="Extra approval parameters" htmlFor="cn-params"
          hint="Added to the approval page's address. Google needs access_type=offline&prompt=consent before it gives a refresh token.">
          <TextInput id="cn-params" disabled={disabled} value={value.authorizeParameters ?? ""}
            title="Leave it empty unless the provider's docs ask for one."
            onChange={(e) => set({ authorizeParameters: e.target.value })} />
        </Field>
      )}
      <Field label="Client authentication" htmlFor="cn-auth"
        hint="Where the client ID and secret go when Bitween calls the token URL. The provider decides which it reads; the wrong one fails with invalid_client.">
        <Select id="cn-auth" disabled={disabled} value={value.tokenAuth ?? "post"}
          title="QuickBooks wants the header. Many others take the form."
          options={[
            { value: "post", label: "In the form (client_secret_post)" },
            { value: "basic", label: "In an Authorization header (client_secret_basic)" },
          ]}
          onChange={(e) => set({ tokenAuth: e.target.value })} />
      </Field>
    </div>
  );
}

/** The secret as the API takes it: unchanged when the field was left empty over a saved one. */
const toSave = (draft: ConnectionInput, stored?: Connection): ConnectionInput => ({
  ...draft,
  clientSecret: draft.clientSecret === "" && stored?.clientSecret === PRIVATE ? PRIVATE : draft.clientSecret,
  password: draft.password === "" && stored?.password === PRIVATE ? PRIVATE : draft.password,
});

function CreateConnectionDialog({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<ConnectionInput>(blank);
  const create = useMutation({
    mutationFn: () => api.createConnection(draft),
    onSuccess: (c) => {
      void queryClient.invalidateQueries({ queryKey: keys.connections.all });
      navigate(`/connections/${c.id}`, { replace: true });
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    create.mutate();
  };
  return (
    <Dialog title="New connection" onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <ConnectionFields value={draft} onChange={setDraft} />
        <FormError>{create.error?.message}</FormError>
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" busy={create.isPending || create.isSuccess}>
            Create connection
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

export function ConnectionsPage() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const creating = params.get("new") === "1";
  const connections = useQuery({ queryKey: keys.connections.list, queryFn: () => api.listConnections() });

  const createAction = (
    <Can permission="global-values.create">
      <Button variant="primary" onClick={() => setParams({ new: "1" })}>
        <Plus className="size-4" /> New connection
      </Button>
    </Can>
  );

  return (
    <div>
      <PageHeader
        title="Connections"
        description="Sign-ins Bitween keeps fresh for adapters: OAuth2 tokens it asks for, renews and rotates."
        help={{
          title: "How connections work",
          body: (
            <>
              <p>
                A connection is an OAuth2 client. Write <code>{"{{connections.NAME.accessToken}}"}</code> in any adapter
                setting, such as a bearer token, and the adapter gets a valid token each time it runs. Bitween renews it
                before it expires, and keeps the new refresh token when the provider rotates it.
              </p>
              <p>
                <code>{"{{connections.NAME.authorization}}"}</code> gives <code>Bearer</code> and the token, for a header.
                Tokens are never stored on exchanges, so a retry hours later still gets one that works.
              </p>
            </>
          ),
        }}
        actions={createAction}
      />
      {connections.isPending ? (
        <LoadingBlock label="Loading connections…" />
      ) : connections.isError ? (
        <LoadError error={connections.error} what="connections" onRetry={() => void connections.refetch()} />
      ) : connections.data.length === 0 ? (
        <EmptyState icon={<KeyRound />} title="No connections yet" action={createAction}>
          Add one to let adapters sign in to an API with OAuth2, without handling tokens themselves.
        </EmptyState>
      ) : (
        <Table
          rows={connections.data}
          rowKey={(c) => c.id}
          onRowClick={(c) => navigate(`/connections/${c.id}`)}
          columns={[
            { header: "Connection", cell: (c) => <span className="font-medium text-ink-900">{c.name}</span> },
            {
              header: "Gets tokens by",
              headerTitle: "Approve once, client ID and secret, or service user: how Bitween gets a new token.",
              cell: (c) => <span className="text-ink-600">{GRANTS.find((g) => g.value === c.grant)?.label}</span>,
            },
            { header: "Status", headerTitle: "Whether Bitween can get a token for it right now.", cell: (c) => <StatusBadge status={c.status} /> },
            {
              header: "Token good until",
              headerTitle: "When the current token runs out. Bitween renews it by itself the next time an adapter needs one.",
              cell: (c) => <TokenExpiry iso={c.accessTokenExpiresOn} />,
            },
            {
              header: "Used by",
              headerTitle: "How many subscriptions, channels, partners and other settings refer to it. One in use can't be deleted or renamed.",
              align: "right",
              cell: (c) => (
                <span className={`tabular-nums ${c.usedByCount ? "text-ink-800" : "text-ink-400"}`}>{c.usedByCount ?? 0}</span>
              ),
            },
            {
              header: "Reference",
              headerTitle: "What an adapter setting writes to use it. .authorization gives Bearer and the token, for a header.",
              cell: (c) => <span className="font-mono text-xs text-ink-500">{c.reference}</span>,
            },
          ]}
        />
      )}
      {/* Replaced, or Back would open the dialog again. */}
      {creating && <CreateConnectionDialog onClose={() => setParams({}, { replace: true })} />}
    </div>
  );
}

export function ConnectionPage() {
  const id = Number(useParams().id);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const canEdit = useSessionCan("global-values.edit");
  const connection = useQuery({ queryKey: keys.connections.detail(id), queryFn: () => api.getConnection(id), retry: false });
  usePageTitle(connection.data?.name);

  const [draft, setDraft] = useState<ConnectionInput | null>(null);
  const [deleting, setDeleting] = useState(false);
  // Set by the approval's way back here, so the page can say it worked.
  const justAuthorized = (useLocation().state as { authorized?: boolean } | null)?.authorized === true;
  useEffect(() => {
    if (connection.data && draft === null) setDraft(inputOf(connection.data));
  }, [connection.data, draft]);

  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: keys.connections.all });
    setDraft(null);
  };
  const dirty =
    canEdit && !!draft && !!connection.data &&
    JSON.stringify(toSave(draft, connection.data)) !== JSON.stringify(inputOf(connection.data));
  const { leave, dialog: leaveDialog } = useLeaveGuard(dirty);
  const form = useRef<HTMLFormElement>(null);
  // A test says how the saved connection does; it leaves what is being typed alone.
  const test = useMutation({
    mutationFn: () => api.testConnection(id),
    onSuccess: () => (dirty ? queryClient.invalidateQueries({ queryKey: keys.connections.all }) : refresh()),
  });
  // A save can make Bitween forget the tokens a test just told about, so its outcome goes with it.
  const save = useMutation({
    mutationFn: () => api.updateConnection(id, toSave(draft!, connection.data)),
    onSuccess: () => {
      test.reset();
      return refresh();
    },
  });
  const tested = test.data;
  const authorize = useMutation({
    mutationFn: () => api.authorizeConnection(id),
    onSuccess: (url) => window.location.assign(url),
  });

  if (connection.isPending) return <LoadingBlock label="Loading connection…" />;
  if (connection.isError)
    return isNotFound(connection.error) ? (
      <EmptyState icon={<KeyRound />} title="Connection not found">
        <Link to="/connections" className="font-medium link">Back to connections</Link>
      </EmptyState>
    ) : (
      <LoadError error={connection.error} what="the connection" onRetry={() => void connection.refetch()} />
    );

  const c = connection.data;
  return (
    <div className={dirty ? "pb-24" : undefined}>
      {leaveDialog}
      <BackLink to="/connections" label="Connections" />
      <PageHeader
        title={c.name}
        description={c.reference}
        actions={
          <div className="flex gap-2">
            {c.grant === "AuthorizationCode" && (
              <Can permission="global-values.edit">
                <Button variant={c.status === "Connected" ? undefined : "primary"} busy={authorize.isPending} onClick={() => authorize.mutate()}
                  title="Opens the provider's approval page. Sign in and allow access there, and you come back here.">
                  {c.status === "Connected" ? "Authorize again" : "Authorize"}
                </Button>
              </Can>
            )}
            <Can permission="global-values.edit">
              <Button busy={test.isPending} onClick={() => test.mutate()}
                title="Gets a new token now, even if the current one is still good, and says how it went.">
                Test
              </Button>
            </Can>
            <Can permission="global-values.delete">
              <Button variant="ghost" aria-label="Delete connection" title="Delete connection. One that settings still use can't be deleted."
                onClick={() => setDeleting(true)}>
                <Trash2 className="size-4" />
              </Button>
            </Can>
          </div>
        }
      />
      <div className="grid gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Panel title="Settings" description="Changing who the client is, or where its tokens come from, forgets the tokens it has.">
          {draft && (
            <form ref={form} onSubmit={(e) => { e.preventDefault(); if (dirty) save.mutate(); }} className="space-y-4">
              <ConnectionFields value={draft} onChange={setDraft} disabled={!canEdit} />
              {/* So Enter in a field saves; the bar below is the button people see. */}
              <button type="submit" hidden />
            </form>
          )}
        </Panel>
        <div className="min-w-0 space-y-5">
          <Panel title="Status">
            <dl className="space-y-2 text-sm">
              <div className="flex justify-between gap-3"><dt className="text-ink-500">Status</dt><dd><StatusBadge status={c.status} /></dd></div>
              {c.accessTokenExpiresOn && (
                <div className="flex justify-between gap-3">
                  <dt className="text-ink-500" title="When the current token runs out. Bitween renews it by itself the next time an adapter needs one.">Token good until</dt>
                  <dd className="text-right text-ink-800">{formatDateTime(c.accessTokenExpiresOn)} · <TokenExpiry iso={c.accessTokenExpiresOn} /></dd>
                </div>
              )}
              {c.grant === "AuthorizationCode" && (
                <div className="flex justify-between gap-3">
                  <dt className="text-ink-500" title="The long-term pass that gets new tokens with nobody involved. Without one, someone has to approve again when the token runs out.">Refresh token</dt>
                  <dd className="text-ink-800">{c.hasRefreshToken ? "Kept" : "None"}</dd>
                </div>
              )}
              {c.authorizedOn && (
                <div className="flex justify-between gap-3"><dt className="text-ink-500">Authorized</dt>
                  <dd className="text-right text-ink-800">{formatDateTime(c.authorizedOn)}{c.authorizedBy ? ` by ${c.authorizedBy}` : ""}</dd></div>
              )}
            </dl>
            {justAuthorized && !tested && c.status === "Connected" && (
              <p role="status" className="mt-3 rounded-lg bg-ok-50 p-2.5 text-[13px] text-ok-700">
                Authorized. Bitween has a token
                {c.hasRefreshToken
                  ? " and a refresh token, so it renews by itself from now on."
                  : ", but the provider gave no refresh token: someone has to approve again when the token runs out."}
              </p>
            )}
            {tested && <TestOutcome tested={tested} />}
            {c.lastError && <p className="mt-3 rounded-lg bg-danger-50 p-2.5 text-[13px] text-danger-700">{c.lastError}</p>}
            <FormError>{test.error?.message ?? authorize.error?.message}</FormError>
          </Panel>
          <Panel title="Use it in a setting" description="Write one of these in any adapter setting. Bitween puts a fresh token in as the adapter starts.">
            <div className="space-y-3">
              <div className="space-y-1">
                <CopyField label="The token" value={`{{connections.${c.name}.accessToken}}`} />
                <p className="text-[12px] text-ink-500">HTTP handler: Auth type Bearer, then this in Login password.</p>
              </div>
              <div className="space-y-1">
                <CopyField label="Bearer and the token, for a header" value={`{{connections.${c.name}.authorization}}`} />
                <p className="text-[12px] text-ink-500">HTTP handler: in Headers, as Authorization:{`{{connections.${c.name}.authorization}}`}</p>
              </div>
              <p className="text-[12px] text-ink-500">The {"{ }"} button beside any adapter setting offers it too.</p>
            </div>
          </Panel>
          <Panel title="Used by" description="Settings that refer to it. While any do, it can't be deleted or renamed.">
            <MiniTable
              rows={c.usedBy ?? []}
              rowKey={(u) => `${u.kind}:${u.id}`}
              empty="Nothing uses it yet."
              columns={[
                {
                  header: "Name",
                  wrap: true,
                  cell: (u) => (
                    <Link to={linkTo(u)} className="block font-medium text-ink-800 hover:link">{u.name}</Link>
                  ),
                },
                {
                  header: "Kind",
                  headerTitle: "Subscription, notification channel, notifier, retry policy, partner or global values set.",
                  cell: (u) => <span className="inline-block text-ink-600 first-letter:uppercase">{u.kind}</span>,
                },
              ]}
            />
          </Panel>
          <HistoryCard entityName="Connection" entityKey={String(id)} />
        </div>
      </div>
      {dirty && (
        <UnsavedBar
          busy={save.isPending}
          error={save.error?.message}
          // Through the form, so a required box left empty is still pointed at.
          onSave={() => form.current?.requestSubmit()}
          onDiscard={() => {
            save.reset();
            setDraft(inputOf(c));
          }}
        />
      )}
      {deleting && (
        <ConfirmDialog
          title="Delete this connection?"
          body={<><strong className="font-medium text-ink-800">{c.name}</strong> and its tokens will be gone. A connection settings still refer to can't be deleted.</>}
          confirmLabel="Delete connection"
          onConfirm={async () => {
            await api.deleteConnection(id);
            // Only marked stale: asked for now, the deleted record is asked for too. The list asks as it opens.
            void queryClient.invalidateQueries({ queryKey: keys.connections.all, refetchType: "none" });
            leave(() => navigate("/connections", { replace: true }));
          }}
          onClose={() => setDeleting(false)}
        />
      )}
    </div>
  );
}

/**
 * Where a provider sends the browser back after approving a connection. The code it brings is
 * handed to the server, which keeps the tokens; a code is good once, so this runs once.
 */
export function OAuthCallbackPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [params] = useSearchParams();
  const [error, setError] = useState("");
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const code = params.get("code");
    const state = params.get("state");
    const refused = params.get("error_description") || params.get("error");
    if (refused || !code || !state) {
      setError(refused ? `The provider didn't approve the connection: ${refused}` : "The provider sent no code.");
      return;
    }
    api
      .completeConnection(code, state)
      .then(async ({ id }) => {
        await queryClient.invalidateQueries({ queryKey: keys.connections.all });
        navigate(`/connections/${id}`, { replace: true, state: { authorized: true } });
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : "Authorizing failed."));
  }, [params, navigate, queryClient]);

  return (
    <AuthLayout>
      <h1 className="text-xl font-semibold tracking-tight text-ink-900">Authorizing the connection</h1>
      {error ? (
        <div className="mt-4 space-y-4">
          <FormError>{error}</FormError>
          <Link to="/connections" className="text-sm font-medium link">Back to connections</Link>
        </div>
      ) : (
        <LoadingBlock />
      )}
    </AuthLayout>
  );
}
