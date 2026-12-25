import { useState, type FormEvent } from "react";
import { Link } from "react-router";
import { Plus, Trash2 } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiRequestError, getAppConfig, type InviteResult } from "../../api";
import { Button, FormError } from "../../components/ui/basics";
import { CopyField } from "../../components/ui/CopyField";
import { Checkbox, Field, PasswordInput, TextInput } from "../../components/ui/forms";
import { SearchSelect } from "../../components/ui/SearchSelect";
import { Dialog } from "../../components/ui/overlays";
import { useDiscardGuard } from "../../components/layout/useDiscardGuard";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { PartnerPicker } from "../../components/config/pickers";
import { formatDateTime } from "../../lib/dates";
import { PASSWORD_HINT, validatePassword } from "../../lib/passwordPolicy";
import { keys } from "../../api/queryKeys";
import { rolesForSide as partnerRoles, useGrantableRoles, useTeamSource } from "./teamSource";

/** The built-in Viewer, seeded with this id on every installation (BitweenDbContext.SystemRoleSeed). */
const VIEWER_ROLE_ID = "3";

type Mode = "invite" | "password";

/** Another partner a partner's person also works for, with the role they hold there. */
type OtherPartner = { key: number; partnerId: number | null; roleId: string };

export function AddMemberDialog({ onClose }: { onClose: () => void }) {
  const queryClient = useQueryClient();
  const source = useTeamSource();
  const appConfig = useQuery({ queryKey: keys.appConfig, queryFn: getAppConfig });
  const mailOn = Boolean(appConfig.data?.mailServerConfigured);
  // Microsoft or single sign-on only: nobody has a password, so there is none to choose or set.
  const passwordsOff = Boolean(appConfig.data?.disableEmailPasswordLogin);

  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [mode, setMode] = useState<Mode>("invite");
  const [password, setPassword] = useState("");
  const [emailThem, setEmailThem] = useState(true);
  const [roleId, setRoleId] = useState<string | null>(null);
  // Whose person they are: ours, or a partner's, who sees only the partner portal. Each side has
  // its own roles, so switching clears the ones ticked.
  // A partner's admin adds only their own company's people.
  const [side, setSide] = useState<"team" | "partner">(source.partner ? "partner" : "team");
  const [partnerId, setPartnerId] = useState<number | null>(null);
  const forPartner = side === "partner";
  // Only our team adds the other partners someone works for.
  const [others, setOthers] = useState<OtherPartner[]>([]);
  const withOthers = forPartner && !source.partner;
  const allRoles = useQuery({ queryKey: keys.roles.list, queryFn: () => api.listRoles(), enabled: withOthers });
  // The pickers' own list, to name a partner that couldn't be added.
  const partners = useQuery({ queryKey: keys.partners.list, queryFn: () => api.listPartners(), enabled: withOthers });
  /** The roles someone at that partner may hold, the built-in partner role first, as the least. */
  const rolesAt = (id: number | null) =>
    id === null ? [] : [...partnerRoles(allRoles.data ?? [], String(id))].sort((a, b) => Number(b.isSystem) - Number(a.isSystem));
  const roleAt = (o: OtherPartner) => o.roleId || rolesAt(o.partnerId)[0]?.id || "";
  const setOther = (key: number, change: Partial<OtherPartner>) =>
    setOthers((list) => list.map((o) => (o.key === key ? { ...o, ...change } : o)));
  // Before a partner is chosen, only the partner roles every partner shares; then that partner's own too.
  const roles = useGrantableRoles(forPartner ? String(partnerId ?? "") : null);
  const rolesForSide = roles.data ?? [];
  // Least access by default: Viewer for one of us, the built-in partner role for a partner's person,
  // and the first a partner's admin may give, which is the least.
  const defaultRole = source.partner
    ? rolesForSide[0]
    : forPartner
      ? rolesForSide.find((r) => r.isSystem)
      : rolesForSide.find((r) => r.id === VIEWER_ROLE_ID);
  const chosenRole = roleId ?? defaultRole?.id ?? null;
  const chosenRoleDescription = rolesForSide.find((r) => r.id === chosenRole)?.description;
  const [passwordError, setPasswordError] = useState("");
  // An invite that wasn't emailed, for whoever added the member to pass on.
  // Or the other partners that couldn't be added.
  const [handOver, setHandOver] = useState<{ name: string; result: InviteResult | null; othersError: string } | null>(null);

  const create = useMutation({
    mutationFn: async () => {
      if (source.partner) {
        // Always an invite: their admin never sets a password for someone.
        const { id, ...result } = await api.addPortalPerson({ name: displayName.trim(), email: email.trim(), roleId: Number(chosenRole) });
        return { user: { id: String(id), displayName: displayName.trim() }, result, othersError: "" };
      }
      const inviting = !passwordsOff && mode === "invite";
      const user = await api.createUser({
        displayName,
        email,
        roleIds: chosenRole ? [chosenRole] : [],
        ...(inviting ? { invite: true } : passwordsOff ? {} : { password }),
        partnerId: forPartner && partnerId != null ? String(partnerId) : null,
      });
      // They're added either way; a partner that fails can be added again from their page.
      const failed: string[] = [];
      for (const o of withOthers ? others : []) {
        try {
          await api.setUserPartnerAccess(user.id, String(o.partnerId), roleAt(o));
        } catch (e) {
          const name = partners.data?.find((p) => p.id === o.partnerId)?.name ?? `Partner ${o.partnerId}`;
          failed.push(`${name}: ${e instanceof Error ? e.message : "it couldn't be added"}`);
        }
      }
      const othersError = failed.length ? `${failed.length} of the other partners couldn't be added: ${failed.join("; ")}` : "";
      if (!(inviting || (passwordsOff && mailOn && emailThem))) return { user, result: null, othersError };
      try {
        return { user, result: await api.inviteUser(user.id), othersError };
      } catch (e) {
        // They're added either way; the invite can be sent again from their page.
        const message = e instanceof Error ? e.message : "The invite couldn't be made.";
        return { user, result: { emailed: false, emailError: message, expiresOn: null, link: null }, othersError };
      }
    },
    onSuccess: ({ user, result, othersError }) => {
      for (const key of source.keys.all) void queryClient.invalidateQueries({ queryKey: key });
      if ((result && !result.emailed) || othersError) setHandOver({ name: user.displayName, result, othersError });
      else onClose();
    },
  });


  const guard = useDiscardGuard(Boolean(displayName || email || password || others.length), onClose);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!chosenRole) {
      setPasswordError("Choose a role.");
      return;
    }
    if (forPartner && partnerId == null && !source.partner) {
      setPasswordError("Choose the partner they belong to.");
      return;
    }
    if (withOthers && others.some((o) => o.partnerId === null || !roleAt(o))) {
      setPasswordError("Choose each other partner and their role there, or remove it.");
      return;
    }
    if (!source.partner && !passwordsOff && mode === "password") {
      // The server rejects a weak password too; checking here saves the round trip.
      const problems = validatePassword(password);
      if (problems.length > 0) {
        setPasswordError(problems.join(" "));
        return;
      }
    }
    setPasswordError("");
    create.mutate();
  };

  if (handOver) {
    const { name, result, othersError } = handOver;
    return (
      <Dialog title={`${name} is added`} onClose={onClose}>
        <div className="space-y-3">
          {othersError && <FormError>{othersError}. Open them in the list to add them again.</FormError>}
          {!result || result.emailed ? null : result.link ? (
            <>
              {result.emailError && (
                <FormError>The invite email couldn&apos;t be sent: {result.emailError}</FormError>
              )}
              <p className="text-sm text-ink-700">
                Send them this link to choose their password:
              </p>
              <CopyField value={result.link} label="Invite link" />
              <p className="text-[13px] text-ink-500">
                It works once{result.expiresOn ? `, until ${formatDateTime(result.expiresOn)}` : ""}. Bitween
                keeps no copy, so it can&apos;t show it again - you can make a new one from their page.
              </p>
            </>
          ) : (
            <FormError>
              They&apos;re added, but the invite failed: {result.emailError}. Open them in the list to send it
              again.
            </FormError>
          )}
          <div className="flex justify-end">
            <Button variant="primary" onClick={onClose}>
              Done
            </Button>
          </div>
        </div>
      </Dialog>
    );
  }

  return (
    <>
    <Dialog title={source.partner ? "Invite someone" : "Add a member"} onClose={guard.close} wide>
      <form onSubmit={submit} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Name" htmlFor="member-name">
          <TextInput
            id="member-name"
            required
            autoFocus
            maxLength={200}
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            placeholder="Jane Cooper"
          />
        </Field>

        <Field label="Email" htmlFor="member-email">
          <TextInput
            id="member-email"
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="colleague@company.com"
          />
        </Field>
        </div>

        {!source.partner && (
        <div className="space-y-2">
          <div className="text-[13px] font-medium text-ink-700">Who they are</div>
          <SegmentedControl
            label="Who they are"
            value={side}
            onChange={(v) => {
              if (v === side) return;
              setSide(v);
              // Each side has its own roles; back to that side's default.
              setRoleId(null);
            }}
            options={[
              { value: "team", label: "Our team", title: "One of us: signs in to Bitween itself, with what their roles allow." },
              {
                value: "partner",
                label: "A partner's person",
                title: "Someone at a partner: signs in to the partner portal and sees only that partner's data.",
              },
            ]}
          />
          {forPartner && (
            <Field label="Partner" htmlFor="member-partner" hint="Fixed once they're added.">
              <PartnerPicker
                id="member-partner"
                value={partnerId}
                onChange={(v) => {
                  setPartnerId(v === "none" ? null : v);
                  // Another partner's own roles aren't theirs to hold.
                  setRoleId(null);
                }}
                excludeIds={others.flatMap((o) => (o.partnerId === null ? [] : [o.partnerId]))}
              />
            </Field>
          )}
        </div>
        )}

        {source.partner ? (
          <p className="text-[13px] text-ink-500">
            {mailOn
              ? "We email them a link to choose their password. It works once, for 48 hours."
              : "You get a link to send them, to choose their password. It works once, for 48 hours."}
          </p>
        ) : passwordsOff ? (
          mailOn && (
            <Checkbox
              label="Email them that they've been added"
              description="With a link to sign in. They sign in with their company account."
              checked={emailThem}
              onChange={(e) => setEmailThem(e.target.checked)}
            />
          )
        ) : (
          <div className="space-y-2">
            <div className="text-[13px] font-medium text-ink-700">How they get in</div>
            <SegmentedControl
              label="How they get in"
              value={mode}
              onChange={setMode}
              options={[
                { value: "invite", label: "Send an invite", title: "They choose their own password from a link that works once, for 48 hours." },
                { value: "password", label: "Set a password now", title: "You choose it and pass it on to them yourself." },
              ]}
            />
            <p className="text-[13px] text-ink-500">
              {mode === "password"
                ? "You pass it on to them yourself. They can change it from their profile."
                : mailOn
                  ? "We email them a link to choose their password. It works once, for 48 hours."
                  : "You get a link to send them, to choose their password. It works once, for 48 hours."}
            </p>
          </div>
        )}

        {!source.partner && !passwordsOff && mode === "password" && (
          <Field label="Password" htmlFor="member-password" hint={PASSWORD_HINT}>
            <PasswordInput
              id="member-password"
              required
              minLength={8}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="At least 8 characters"
            />
          </Field>
        )}

        <Field label="Role" htmlFor="member-role">
          <div title="What they may see and do. Change it any time from their page.">
            <SearchSelect
              id="member-role"
              aria-label="Role"
              value={chosenRole ?? ""}
              disabled={rolesForSide.length === 0}
              onChange={setRoleId}
              placeholder="Pick a role…"
              // Built-in roles first, then custom ones, each with what it allows.
              options={[...rolesForSide.filter((r) => r.isSystem), ...rolesForSide.filter((r) => !r.isSystem)].map((r) => ({
                value: r.id,
                label: r.name,
                sublabel: r.description || undefined,
              }))}
            />
          </div>
          {chosenRoleDescription && <p className="mt-1.5 text-[13px] text-ink-500">{chosenRoleDescription}</p>}
        </Field>
        <FormError>{roles.error?.message}</FormError>
        {forPartner && !source.partner && roles.data && rolesForSide.length === 0 && (
          <p className="text-[13px] text-ink-500">
            No partner roles yet.{" "}
            <Link to="/team/roles/new?forPartners=1" className="text-ink-700 underline">
              Create one
            </Link>{" "}
            to choose what partners' people may see.
          </p>
        )}

        {withOthers && (
          <div className="space-y-2">
            {others.length > 0 && (
              <>
                <div className="text-[13px] font-medium text-ink-700">Also works for</div>
                <p className="text-[13px] text-ink-500">
                  In the portal they choose which partner they work as, with the role they hold there.
                </p>
                <ul className="space-y-2">
                  {others.map((o, i) => (
                    <li key={o.key} className="grid grid-cols-[minmax(0,1fr)_minmax(0,9rem)_auto] items-center gap-2 sm:grid-cols-[minmax(0,1fr)_11rem_auto]">
                      <div className="min-w-0">
                        <PartnerPicker
                          id={`member-other-partner-${o.key}`}
                          label={`Other partner ${i + 1}`}
                          links={false}
                          value={o.partnerId}
                          onChange={(v) => setOther(o.key, { partnerId: v === "none" ? null : v, roleId: "" })}
                          excludeIds={[
                            ...(partnerId === null ? [] : [partnerId]),
                            ...others.flatMap((x) => (x.key === o.key || x.partnerId === null ? [] : [x.partnerId])),
                          ]}
                        />
                      </div>
                      <div className="min-w-0" title="The role they hold at this partner">
                        <SearchSelect
                          aria-label={`Their role at other partner ${i + 1}`}
                          value={roleAt(o)}
                          disabled={o.partnerId === null}
                          onChange={(v) => setOther(o.key, { roleId: v })}
                          placeholder="Role…"
                          options={rolesAt(o.partnerId).map((r) => ({ value: r.id, label: r.name, sublabel: r.description || undefined }))}
                        />
                      </div>
                      <Button
                        onClick={() => setOthers((list) => list.filter((x) => x.key !== o.key))}
                        aria-label={`Remove other partner ${i + 1}`}
                        title="They won't work for this partner"
                      >
                        <Trash2 className="size-3.5" />
                      </Button>
                    </li>
                  ))}
                </ul>
              </>
            )}
            <button
              type="button"
              className="inline-flex items-center gap-1 text-[13px] font-medium text-ink-700 underline"
              title="Let them work for another partner too, with a role there. You can change this later from their page."
              onClick={() => setOthers((list) => [...list, { key: Date.now() + list.length, partnerId: null, roleId: "" }])}
            >
              <Plus className="size-3.5" />
              Also works for another partner
            </button>
          </div>
        )}

        <FormError>
          {passwordError ||
            (create.error instanceof ApiRequestError ? create.error.message : create.error?.message)}
        </FormError>

        {/* Stays in view while a long form scrolls. */}
        <div className="sticky -bottom-4 -mx-5 -mb-4 flex justify-end gap-2 rounded-b-2xl border-t border-ink-100 bg-white px-5 py-3">
          <Button onClick={onClose}>Cancel</Button>
          {/* Waits for the instance's settings: whether passwords and mail are on decides what is sent. */}
          <Button type="submit" variant="primary" busy={create.isPending} disabled={!appConfig.data}>
            {source.partner
              ? "Invite"
              : !passwordsOff && mode === "invite"
                ? mailOn
                  ? "Add and email invite"
                  : "Add and make invite link"
                : "Add member"}
          </Button>
        </div>
      </form>
    </Dialog>
    {guard.confirm}
    </>
  );
}
