import { useState, type FormEvent, type ReactNode } from "react";
import { Link } from "react-router";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Check, ShieldCheck } from "lucide-react";
import { api, getAppConfig } from "../api";
import { keys } from "../api/queryKeys";
import { useLeaveGuard } from "../lib/useLeaveGuard";
import { allKeysIn, areasFor, usePermissionCatalog } from "../api/permissions";
import { useSession } from "../auth/useSession";
import { PageHeader } from "../components/layout/PageHeader";
import { Avatar } from "../components/ui/Avatar";
import { Badge, Button, FormError } from "../components/ui/basics";
import { Field, PasswordInput, TextInput } from "../components/ui/forms";
import { PASSWORD_HINT, validatePassword } from "../lib/passwordPolicy";
import { ConnectedAppsList } from "./team/ConnectedApps";

function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="rounded-xl border border-ink-200 bg-white p-5">
      <h2 className="mb-4 text-[15px] font-semibold text-ink-900">{title}</h2>
      {children}
    </section>
  );
}

function SavedFlash({ show }: { show: boolean }) {
  if (!show) return null;
  return (
    <span className="inline-flex items-center gap-1 text-[13px] font-medium text-ok-600">
      <Check className="size-3.5" /> Saved
    </span>
  );
}

export function ProfilePage() {
  const { session, refresh, can, changePassword } = useSession();
  // Counted on their own side, as Roles counts: the portal's permissions are no part of a team role.
  const catalog = usePermissionCatalog().data ?? [];
  const sideKeys = new Set(allKeysIn(areasFor(catalog, !!session?.partner)));
  const appConfig = useQuery({ queryKey: keys.appConfig, queryFn: getAppConfig });

  const [displayName, setDisplayName] = useState(session?.user.displayName ?? "");
  const [identitySaved, setIdentitySaved] = useState(false);

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordError, setPasswordError] = useState("");
  const [passwordSaved, setPasswordSaved] = useState(false);

  const identity = useMutation({
    mutationFn: () => api.updateProfile({ displayName }),
    onSuccess: async () => {
      await refresh();
      setIdentitySaved(true);
      setTimeout(() => setIdentitySaved(false), 2500);
    },
  });

  const password = useMutation({
    mutationFn: () => changePassword(currentPassword, newPassword),
    onSuccess: () => {
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setPasswordSaved(true);
      setTimeout(() => setPasswordSaved(false), 2500);
    },
  });

  const { dialog: leaveDialog } = useLeaveGuard(!!session && displayName !== session.user.displayName);

  if (!session) return null;
  const { user, roles, permissions } = session;

  const identityDirty = displayName !== user.displayName;

  const submitIdentity = (e: FormEvent) => {
    e.preventDefault();
    identity.mutate();
  };

  const submitPassword = (e: FormEvent) => {
    e.preventDefault();
    setPasswordError("");
    if (newPassword !== confirmPassword) {
      setPasswordError("The new passwords don't match.");
      return;
    }
    // The server rejects a weak password too; checking here saves the round trip.
    const problems = validatePassword(newPassword);
    if (problems.length > 0) {
      setPasswordError(problems.join(" "));
      return;
    }
    password.mutate();
  };

  return (
    <div>
      {leaveDialog}
      <PageHeader title="Your profile" description="How you appear to teammates, and how you sign in." />

      <div className="grid max-w-4xl gap-5 lg:grid-cols-2">
        <div className="space-y-5">
          <Card title="Identity">
            <div className="mb-5 flex items-center gap-4">
              <Avatar name={user.displayName} size="lg" />
              <div className="min-w-0">
                <p className="truncate font-semibold text-ink-900">{user.displayName}</p>
                <p className="truncate font-mono text-[13px] text-ink-500">{user.email}</p>
              </div>
            </div>
            <form onSubmit={submitIdentity} className="space-y-4">
              <Field label="Display name" htmlFor="pf-name">
                <TextInput id="pf-name" maxLength={200} value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
              </Field>
              <Field label="Email" htmlFor="pf-email" hint="Your sign-in identity. Ask an administrator to change it.">
                <TextInput id="pf-email" value={user.email} disabled />
              </Field>
              <FormError>{identity.error?.message}</FormError>
              <div className="flex items-center gap-3">
                <Button type="submit" variant="primary" busy={identity.isPending} disabled={!identityDirty}>
                  Save changes
                </Button>
                <SavedFlash show={identitySaved} />
              </div>
            </form>
          </Card>

          <Card title="Your access">
            <ul className="space-y-2.5">
              {roles.map((role) => (
                <li key={role.id} className="flex items-start gap-2.5">
                  <ShieldCheck className="mt-0.5 size-4 shrink-0 text-ink-500" />
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-ink-800">{role.name}</p>
                  </div>
                </li>
              ))}
            </ul>
            <p className="mt-4 font-mono text-xs text-ink-500">
              {permissions.filter((p) => sideKeys.has(p)).length}/{sideKeys.size} permissions via {roles.length} role
              {roles.length === 1 ? "" : "s"}
            </p>
            {can("roles.view") && (
              <p className="mt-2 text-[13px] text-ink-500">
                See what each role unlocks under{" "}
                <Link to="/team/roles" className="font-medium link">
                  Team → Roles
                </Link>
                .
              </p>
            )}
          </Card>
        </div>

        <div className="space-y-5">
          <Card title="Password">
            <form onSubmit={submitPassword} className="space-y-4">
              <Field label="Current password" htmlFor="pf-current">
                <PasswordInput
                  id="pf-current"
                  autoComplete="current-password"
                  required
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                />
              </Field>
              <Field label="New password" htmlFor="pf-new" hint={PASSWORD_HINT}>
                <PasswordInput
                  id="pf-new"
                  autoComplete="new-password"
                  required
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                />
              </Field>
              <Field label="Confirm new password" htmlFor="pf-confirm">
                <PasswordInput
                  id="pf-confirm"
                  autoComplete="new-password"
                  required
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                />
              </Field>
              <FormError>{passwordError || password.error?.message}</FormError>
              <div className="flex items-center gap-3">
                <Button type="submit" variant="primary" busy={password.isPending}>
                  Change password
                </Button>
                <SavedFlash show={passwordSaved} />
              </div>
            </form>
          </Card>

          {(appConfig.data?.msalClientId || user.microsoftLinked) && (
          <Card title="Connected sign-in">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-sm font-medium text-ink-800">Microsoft account</p>
                <p className="text-[13px] text-ink-500">
                  {user.microsoftLinked
                    ? "Linked - you can sign in with Microsoft."
                    : "Not linked. Signing in with a Microsoft account that matches your email links it automatically."}
                </p>
              </div>
              {user.microsoftLinked ? <Badge tone="ok">Linked</Badge> : <Badge>Not linked</Badge>}
            </div>
          </Card>
          )}

          <Card title="Connected apps">
            <ConnectedAppsList canDisconnect />
          </Card>
        </div>
      </div>
    </div>
  );
}
