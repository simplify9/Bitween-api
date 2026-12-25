import { useState, type FormEvent } from "react";
import { RolePicker } from "./RolePicker";
import { useNavigate, useParams, useSearchParams } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bot, Plus } from "lucide-react";
import { api, ApiRequestError, type ServiceAccount } from "../../api";
import { Can } from "../../auth/guards";
import { PageHeader } from "../../components/layout/PageHeader";
import { clickableRow, clickableRowClass } from "../../components/ui/clickableRow";
import { Badge, Button, EmptyState, FormError, LoadError, LoadingBlock } from "../../components/ui/basics";
import { Field, TextInput } from "../../components/ui/forms";
import { Dialog } from "../../components/ui/overlays";
import { useDiscardGuard } from "../../components/layout/useDiscardGuard";
import { timeAgo, timeUntil } from "../../lib/dates";
import { keys } from "../../api/queryKeys";
import { ServiceAccountDrawer } from "./ServiceAccountDrawer";
import { usePageTitle } from "../../lib/pageTitle";
import { SearchBox } from "../../components/ui/SearchBox";
import { useSearchText } from "../../lib/useSearchText";

export const SERVICE_ACCOUNTS_PATH = "/team/service-accounts";

const activeTokens = (account: ServiceAccount) => account.tokens.filter((t) => t.status === "active");

export function ServiceAccountsPage() {
  const navigate = useNavigate();
  const { id: openId } = useParams();
  const [adding, setAdding] = useState(false);

  const accounts = useQuery({ queryKey: keys.serviceAccounts.all, queryFn: () => api.listServiceAccounts() });
  // The open account's drawer has its own address, so the breadcrumb names it.
  usePageTitle(openId ? accounts.data?.find((a) => String(a.id) === openId)?.name : null);
  const [params, setParams] = useSearchParams();
  const q = params.get("q") ?? "";
  const [searchText, setSearchText] = useSearchText(q, (text) => setParams(text ? { q: text } : {}, { replace: true }));
  const needle = q.trim().toLowerCase();
  const shown = (accounts.data ?? []).filter(
    (a) => a.name.toLowerCase().includes(needle) || a.roles.some((r) => r.name.toLowerCase().includes(needle)),
  );
  // The open account's address and closing it both keep the search.
  const search = params.size ? `?${params}` : "";

  return (
    <div>
      <PageHeader
        title="Service accounts"
        description="Accounts for programs, such as a job applying configuration or a pipeline publishing adapters. They sign in with tokens, never with a password."
        help={{
          title: "How service accounts work",
          body: (
            <>
              <p>
                A service account holds one <strong>role</strong> like a member does, and can do exactly what it allows.
                It can't sign in to this site.
              </p>
              <p>
                It signs in with a <strong>token</strong>, shown once when you issue it. Every token expires, and you
                can revoke one at any time; disabling the account stops all of its tokens at once. An account can hold
                two active tokens, so a new one can be put in place before the old one is revoked.
              </p>
              <p>
                With the bitween command, set <code>BITWEEN_URL</code> and <code>BITWEEN_TOKEN</code> and it signs in on
                its own.
              </p>
            </>
          ),
        }}
        actions={
          <Can permission="service-accounts.create">
            <Button variant="primary" onClick={() => setAdding(true)}>
              <Plus className="size-4" /> New service account
            </Button>
          </Can>
        }
      />

      {accounts.data && accounts.data.length > 0 && (
        <SearchBox
          value={searchText}
          onChange={setSearchText}
          label="Search service accounts"
          placeholder="Search by name or role"
          className="mb-4 w-full max-w-xs"
        />
      )}

      {accounts.isPending ? (
        <LoadingBlock label="Loading service accounts…" />
      ) : accounts.isError ? (
        <LoadError error={accounts.error} what="service accounts" onRetry={() => void accounts.refetch()} />
      ) : accounts.data.length === 0 ? (
        <EmptyState
          icon={<Bot />}
          title="No service accounts yet"
          action={
            <Can permission="service-accounts.create">
              <Button variant="primary" onClick={() => setAdding(true)}>
                <Plus className="size-4" /> New service account
              </Button>
            </Can>
          }
        >
          Make one for each program that works with Bitween on its own, so each can be given only what it needs.
        </EmptyState>
      ) : shown.length === 0 ? (
        <EmptyState icon={<Bot />} title="No service accounts match">
          Try a different search.
        </EmptyState>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-ink-200 bg-white">
          <table className="w-full min-w-160 text-sm">
            <thead>
              <tr className="border-b border-ink-100 text-left text-xs text-ink-500">
                <th className="px-4 py-2.5 font-medium">Service account</th>
                <th className="px-4 py-2.5 font-medium" title="What it can do">Role</th>
                <th className="px-4 py-2.5 font-medium">Tokens</th>
                <th className="px-4 py-2.5 font-medium">Last signed in</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((account) => {
                const active = activeTokens(account);
                const soonest = active.map((t) => t.expiresOn).sort()[0];
                return (
                  <tr
                    key={account.id}
                    {...clickableRow(() => navigate(`${SERVICE_ACCOUNTS_PATH}/${account.id}${search}`))}
                    className={`cursor-pointer border-b border-ink-100 last:border-b-0 hover:bg-ink-50 ${clickableRowClass}`}
                  >
                    <td className="px-4 py-2.5">
                      <div className="flex items-center gap-2">
                        <Bot className="size-4 shrink-0 text-ink-500" aria-hidden />
                        <span className={`font-medium ${account.disabled ? "text-ink-500" : "text-ink-900"}`}>
                          {account.name}
                        </span>
                        {account.disabled && <Badge>Disabled</Badge>}
                      </div>
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="flex flex-wrap gap-1">
                        {account.roles.map((r) => (
                          <Badge key={r.id}>{r.name}</Badge>
                        ))}
                      </div>
                    </td>
                    <td className="px-4 py-2.5 text-ink-700">
                      {active.length === 0 ? (
                        <span className="text-ink-500">None active</span>
                      ) : (
                        <>
                          {active.length} active
                          <span className="text-ink-500">, next expires {timeUntil(soonest)}</span>
                        </>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-ink-500">
                      {account.lastSignInOn ? timeAgo(account.lastSignInOn) : "Never"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {adding && (
        <NewServiceAccountDialog
          onClose={() => setAdding(false)}
          onCreated={(id) => {
            setAdding(false);
            navigate(`${SERVICE_ACCOUNTS_PATH}/${id}`);
          }}
        />
      )}
      {openId && (
        <ServiceAccountDrawer key={openId} accountId={Number(openId)} onClose={() => navigate(`${SERVICE_ACCOUNTS_PATH}${search}`)} />
      )}
    </div>
  );
}

function NewServiceAccountDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (id: number) => void }) {
  const queryClient = useQueryClient();
  const roles = useQuery({ queryKey: keys.roles.list, queryFn: () => api.listRoles() });
  const [name, setName] = useState("");
  const [roleIds, setRoleIds] = useState<string[]>([]);

  const create = useMutation({
    mutationFn: () => api.createServiceAccount({ name: name.trim(), roleIds: roleIds.map(Number) }),
    onSuccess: (id) => {
      void queryClient.invalidateQueries({ queryKey: keys.serviceAccounts.all });
      onCreated(id);
    },
  });

  const guard = useDiscardGuard(Boolean(name), onClose);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    create.mutate();
  };

  return (
    <>
    <Dialog title="New service account" onClose={guard.close}>
      <form onSubmit={submit} className="space-y-4">
        <Field
          label="Name"
          htmlFor="service-account-name"
          hint="What it's for, so it's recognisable in the audit trail."
        >
          <TextInput
            id="service-account-name"
            required
            autoFocus
            maxLength={200}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="lab-apply"
          />
        </Field>

        <RolePicker
          roles={(roles.data ?? []).filter((role) => !role.forPartners)}
          value={roleIds}
          onChange={(roleId) => setRoleIds([roleId])}
          hint="Give it only what its job needs. You issue its tokens next."
        />

        <FormError>{create.error instanceof ApiRequestError ? create.error.message : create.error?.message}</FormError>

        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" busy={create.isPending}>
            Create
          </Button>
        </div>
      </form>
    </Dialog>
    {guard.confirm}
    </>
  );
}
