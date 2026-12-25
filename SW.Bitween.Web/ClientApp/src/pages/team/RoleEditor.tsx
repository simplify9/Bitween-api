import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, EyeOff, ShieldCheck, Trash2 } from "lucide-react";
import { type ActionId, type PermissionKey } from "../../api";
import {
  ACTION_LABELS,
  ACTION_ORDER,
  allKeysIn,
  areasFor,
  groupsIn,
  permissionKey,
  usePermissionCatalog,
} from "../../api/permissions";
import { useSession } from "../../auth/useSession";
import { HistoryCard } from "../../components/config/HistoryCard";
import { visibleGroups } from "../../nav";
import { Badge, Button, FormError, LoadError, LoadingBlock } from "../../components/ui/basics";
import { isNotFound } from "../../components/ui/isNotFound";
import { Field, TextInput } from "../../components/ui/forms";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { DeleteDialog, counted } from "../../components/ui/DeleteDialog";
import { MoreActionsMenu } from "../../components/layout/HeaderActions";
import { BackLink } from "../../components/ui/BackLink";
import { useTeamSource } from "./teamSource";
import { READY_MADE_TITLE } from "./RolesPage";
import { useLeaveGuard } from "../../lib/useLeaveGuard";
import { splitErrors } from "../../lib/fieldErrors";
import { usePageTitle } from "../../lib/pageTitle";
import { usePhone } from "../../lib/useMediaQuery";

/** The built-in Administrator, seeded with this id on every installation (BitweenDbContext.SystemRoleSeed). */
const ADMINISTRATOR_ROLE_ID = "1";

/** Live answer to "what would someone with this role actually see?" */
function AccessPreview({
  permissions,
  total,
  partner = false,
}: {
  permissions: Set<PermissionKey>;
  total: number;
  /** A partner role: their portal's sidebar, not ours. */
  partner?: boolean;
}) {
  const groups = visibleGroups([...permissions], partner);
  return (
    <div className="rounded-xl border border-ink-200 bg-white p-4">
      <h3 className="text-xs font-semibold tracking-wide text-ink-500 uppercase">
        What members with this role see
      </h3>
      <p className="mt-1 mb-3 text-[13px] text-ink-500">
        The navigation below updates as you change permissions.
      </p>
      {groups.length === 0 ? (
        <div className="flex items-center gap-2 rounded-lg bg-ink-50 px-3 py-2.5 text-[13px] text-ink-500">
          <EyeOff className="size-4 shrink-0" />
          No pages yet - grant a View permission.
        </div>
      ) : (
        <div className="space-y-3 rounded-lg bg-ink-950 p-3">
          {groups.map((group) => (
            <div key={group.label}>
              <p className="px-1 pb-1 text-[10px] font-semibold tracking-widest text-ink-400 uppercase">
                {group.label}
              </p>
              <ul className="space-y-0.5">
                {group.items.map((item) => (
                  <li key={item.path} className="flex items-center gap-2 rounded-md px-1.5 py-1 text-[13px] text-ink-200">
                    <item.icon className="size-3.5 shrink-0 text-ink-400" />
                    {item.label}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
      <p className="mt-3 font-mono text-xs text-ink-500">
        {permissions.size}/{total} permissions granted
      </p>
    </div>
  );
}

export function RoleEditor() {
  const { id } = useParams();
  const [searchParams] = useSearchParams();
  const isNew = id === undefined;
  const sourceId = isNew ? searchParams.get("from") : id;

  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { can } = useSession();
  const team = useTeamSource();
  const catalog = usePermissionCatalog();
  const phone = usePhone();

  const source = useQuery({
    queryKey: team.keys.role(sourceId),
    queryFn: () => team.getRole(sourceId!),
    enabled: sourceId !== null,
    retry: false,
  });
  usePageTitle(isNew ? null : source.data?.name);

  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [granted, setGranted] = useState<Set<PermissionKey> | null>(null);
  // A role for a partner's people holds partner portal permissions only, and ours never do; fixed
  // once the role exists.
  const [forPartners, setForPartners] = useState(false);
  const areas = areasFor(catalog.data ?? [], forPartners);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  // Which role this form is currently filled from. React Router reuses this component when the
  // route changes between /new and /:id, so tracking identity - not a plain "have we loaded"
  // flag - is what makes Duplicate refill instead of keeping the role it came from.
  const identity = isNew ? `new:${sourceId ?? ""}` : `edit:${id}`;
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  const loaded = loadedFor === identity;

  // prefill once the source role arrives (edit, or duplicate via ?from=)
  useEffect(() => {
    if (loaded) return;
    if (sourceId === null) {
      setName("");
      setDescription("");
      setGranted(new Set());
      // A partner's admin makes roles for their own people only.
      setForPartners(team.partner || searchParams.get("forPartners") === "1");
      setLoadedFor(identity);
    } else if (source.data) {
      setName(isNew ? `Copy of ${source.data.name}` : source.data.name);
      setDescription(source.data.description);
      setGranted(new Set(source.data.permissions));
      setForPartners(source.data.forPartners);
      setLoadedFor(identity);
    }
  }, [source.data, sourceId, isNew, loaded, identity, searchParams, team.partner]);

  const isSystem = !isNew && (source.data?.isSystem ?? false);
  // One we made, as a partner's admin sees it: theirs to give, not to change.
  const readyMade = team.partner && !isNew && !isSystem && source.data?.partnerId === null;
  const editable = !isSystem && !readyMade && (isNew ? team.can.createRole : team.can.editRole);
  // What a partner's admin may put in a role: what they hold, never managing people (only we make their admins).
  const offered = (key: PermissionKey) => !team.partner || (can(key) && key !== "portal-people.edit");

  const dirty = useMemo(() => {
    if (!granted) return false;
    if (isNew) return true;
    if (!source.data) return false;
    return (
      name !== source.data.name ||
      description !== source.data.description ||
      granted.size !== source.data.permissions.length ||
      source.data.permissions.some((p) => !granted.has(p))
    );
  }, [granted, name, description, isNew, source.data]);

  const save = useMutation({
    mutationFn: () => {
      // Only what the form shows: a duplicate of Administrator carries the partner portal keys too,
      // which a team role can't hold and this form doesn't offer.
      const shown = new Set(allKeysIn(areas));
      // And for a partner's admin, only what they may give: a duplicate of Partner admin manages people.
      const input = { name, description, permissions: [...granted!].filter((p) => shown.has(p) && offered(p)) };
      return team.saveRole(isNew ? null : id!, input, forPartners);
    },
    onSuccess: () => {
      for (const key of team.keys.all) void queryClient.invalidateQueries({ queryKey: key });
      leave(() => navigate(team.rolesPath, { replace: true }));
    },
  });
  // See Roles/RoleValidation.cs.
  const refused = splitErrors(save.error, { name: ["Name", "ROLE_EXISTS"] });

  const { leave, dialog: leaveDialog } = useLeaveGuard(dirty);

  if (catalog.isPending) return <LoadingBlock label="Loading permissions…" />;
  if (!loaded && source.isPending) return <LoadingBlock label="Loading role…" />;
  if (!isNew && source.isError && !isNotFound(source.error))
    return <LoadError error={source.error} what="this role" onRetry={() => void source.refetch()} />;
  if (!isNew && source.isError)
    return (
      <div className="py-16 text-center text-sm text-ink-500">
        This role no longer exists.{" "}
        <Link to={team.rolesPath} className="font-medium link">
          Back to roles
        </Link>
      </div>
    );
  if (!granted) return <LoadingBlock label="Loading role…" />;

  const toggle = (areaId: string, actionId: ActionId) => {
    if (!editable) return;
    const key = permissionKey(areaId, actionId);
    if (!offered(key)) return;
    const next = new Set(granted);
    if (next.has(key)) {
      next.delete(key);
      // an area you can't view is an area you can't use at all
      if (actionId === "view") {
        for (const action of ACTION_ORDER) next.delete(permissionKey(areaId, action));
      }
    } else {
      next.add(key);
      if (actionId !== "view" && offered(permissionKey(areaId, "view"))) next.add(permissionKey(areaId, "view"));
    }
    setGranted(next);
  };

  const toggleArea = (areaId: string, actionIds: ActionId[], allOn: boolean) => {
    if (!editable) return;
    const next = new Set(granted);
    for (const action of actionIds) {
      const key = permissionKey(areaId, action);
      if (!offered(key)) continue;
      if (allOn) next.delete(key);
      else next.add(key);
    }
    setGranted(next);
  };
  // "All" counts the boxes that can be ticked, or it could never tick and so never untick.
  const allState = (areaId: string, actionIds: ActionId[]) => {
    const tickable = editable ? actionIds.filter((a) => offered(permissionKey(areaId, a))) : actionIds;
    return {
      allOn: tickable.length > 0 && tickable.every((a) => granted.has(permissionKey(areaId, a))),
      none: tickable.length === 0,
    };
  };
  // Shown to a partner's admin beside a box they can't tick.
  const notOffered = (key: PermissionKey) =>
    key === "portal-people.edit" ? "Only we can let someone manage your people." : "You can only give what you can do yourself.";

  return (
    <div className="pb-24">
      {leaveDialog}
      <BackLink to={team.rolesPath} label="Roles" />

      <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2.5 text-[22px] font-semibold tracking-tight text-ink-900">
            {isNew ? "New role" : source.data?.name}
            {isSystem && !team.partner && (
              <Badge tone="ink">
                <ShieldCheck className="size-3" /> Built-in
              </Badge>
            )}
            {(readyMade || (isSystem && team.partner)) && (
              <Badge tone="ink" title={READY_MADE_TITLE}>
                <ShieldCheck className="size-3" /> Ready-made
              </Badge>
            )}
            {!team.partner && source.data?.partnerName && (
              <Badge tone="ink" title={`Made by ${source.data.partnerName}'s admin, for ${source.data.partnerName}'s people only.`}>
                {source.data.partnerName}&apos;s own
              </Badge>
            )}
            {!isNew && forPartners && !team.partner && (
              <Badge tone="ink" title="For a partner's people: holds partner portal permissions only, and only partner accounts can hold it.">
                Partner role
              </Badge>
            )}
          </h1>
          {!isNew && source.data && (
            <p className="mt-1 text-sm text-ink-500">
              {team.partner
                ? `${source.data.memberCount} of your people ${source.data.memberCount === 1 ? "holds" : "hold"} this role.`
                : `${source.data.memberCount} member${source.data.memberCount === 1 ? "" : "s"} hold this role.`}
            </p>
          )}
        </div>
        {/* The same header as every other detail page: Delete used to sit in a Danger zone
            at the bottom of the sidebar here, the one page that did it differently. */}
        {!isNew && (
          <MoreActionsMenu
            actions={[
              {
                label: "Duplicate",
                icon: <Copy className="size-4" />,
                onSelect: () => navigate(`${team.rolesPath}/new?from=${id}`),
                hidden: !team.can.createRole,
              },
              {
                label: "Delete",
                icon: <Trash2 className="size-4" />,
                danger: true,
                onSelect: () => setConfirmingDelete(true),
                hidden: isSystem || readyMade || !team.can.deleteRole,
              },
            ]}
          />
        )}
      </div>

      {(isSystem || readyMade) && (
        <div className="mb-6 rounded-xl border border-ink-200 bg-ink-50 px-4 py-3 text-sm text-ink-600">
          {team.partner
            ? "We made this role. You can give it to your people, and Duplicate it to make your own from it."
            : forPartners
            ? "This role is built in and ready to give to a partner's people. It picks up new partner portal permissions as they arrive, and can't be edited or deleted. Create a role to choose permissions yourself."
            : id === ADMINISTRATOR_ROLE_ID
            ? "This role is built in: it always holds every permission, so there's always someone who can manage the instance. It can't be edited or deleted."
            : "This role is built in. It can't be edited or deleted; duplicate it to make your own."}
        </div>
      )}

      <div className="grid gap-6 xl:grid-cols-[1fr_300px]">
        <div className="min-w-0 space-y-6">
          {!isSystem && (
            <div className="grid gap-4 rounded-xl border border-ink-200 bg-white p-5 sm:grid-cols-2">
              <Field label="Name" htmlFor="role-name" error={refused.byField.name}>
                <TextInput
                  id="role-name"
                  maxLength={100}
                  value={name}
                  disabled={!editable}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Night-shift operator"
                />
              </Field>
              <Field label="Description" htmlFor="role-desc" hint="Shown wherever the role is picked.">
                <TextInput
                  id="role-desc"
                  maxLength={500}
                  value={description}
                  disabled={!editable}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="What is this role for?"
                />
              </Field>
              {isNew && !team.partner && (
                <div className="sm:col-span-2">
                  <div className="mb-1.5 text-[13px] font-medium text-ink-700">Who it's for</div>
                  <SegmentedControl
                    label="Who it's for"
                    value={forPartners ? "partners" : "team"}
                    disabled={!editable}
                    onChange={(v) => {
                      if ((v === "partners") === forPartners) return;
                      setForPartners(v === "partners");
                      // Neither side's permissions fit the other's roles.
                      setGranted(new Set());
                    }}
                    options={[
                      { value: "team", label: "Our team", title: "For our own people, signing in to Bitween itself." },
                      {
                        value: "partners",
                        label: "A partner's people",
                        title: "For people at a partner, signing in to the partner portal. Each sees only their own partner's data.",
                      },
                    ]}
                  />
                  <p className="mt-1 text-[13px] text-ink-500">Fixed once the role is created.</p>
                </div>
              )}
            </div>
          )}

          {groupsIn(areas).map((group) => {
            const groupAreas = areas.filter((a) => a.group === group);
            // On a phone the matrix squeezed every description one word to a line and the page ran
            // to nine metres. Stacked, each area keeps the full width for its words and its boxes
            // sit underneath with their names beside them, since there is no column header to
            // read them from.
            if (phone)
              return (
                <section key={group} aria-label={group} className="rounded-xl border border-ink-200 bg-white">
                  <h2 className="border-b border-ink-100 px-4 py-3 text-xs font-semibold tracking-wide text-ink-500 uppercase">
                    {group}
                  </h2>
                  <ul className="divide-y divide-ink-100">
                    {groupAreas.map((area) => {
                      const actionIds = area.actions.map((a) => a.id);
                      const { allOn, none } = allState(area.id, actionIds);
                      const box = "flex min-h-11 cursor-pointer items-center gap-2 pr-2 text-[13px] text-ink-700";
                      return (
                        <li key={area.id} className="px-4 py-3">
                          <p className="font-medium text-ink-800">{area.label}</p>
                          <p className="text-[13px] text-ink-500">{area.description}</p>
                          <div className="mt-1 flex flex-wrap gap-x-3">
                            {ACTION_ORDER.map((action) => {
                              const def = area.actions.find((a) => a.id === action);
                              if (!def) return null;
                              const key = permissionKey(area.id, action);
                              return (
                                <label key={action} className={box}>
                                  <input
                                    type="checkbox"
                                    aria-label={`${area.label}: ${ACTION_LABELS[action]}`}
                                    title={offered(key) ? `${key} - ${def.description}` : notOffered(key)}
                                    checked={granted.has(key)}
                                    disabled={!editable || !offered(key)}
                                    onChange={() => toggle(area.id, action)}
                                    className="size-5 cursor-pointer rounded accent-crimson-600 disabled:cursor-default"
                                  />
                                  {ACTION_LABELS[action]}
                                </label>
                              );
                            })}
                            <label className={`${box} font-medium`}>
                              <input
                                type="checkbox"
                                aria-label={`${area.label}: everything`}
                                checked={allOn}
                                disabled={!editable || none}
                                onChange={() => toggleArea(area.id, actionIds, allOn)}
                                className="size-5 cursor-pointer rounded accent-ink-700 disabled:cursor-default"
                              />
                              All
                            </label>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              );
            return (
              <section key={group} className="overflow-x-auto rounded-xl border border-ink-200 bg-white">
                <table className="w-full min-w-130 text-sm">
                  <thead>
                    <tr className="border-b border-ink-100">
                      <th className="px-5 py-3 text-left text-xs font-semibold tracking-wide text-ink-500 uppercase">
                        {group}
                      </th>
                      {ACTION_ORDER.map((action) => (
                        <th key={action} className="w-18 px-2 py-3 text-center text-xs font-medium text-ink-500">
                          {ACTION_LABELS[action]}
                        </th>
                      ))}
                      <th className="w-14 px-3 py-3 text-center text-xs font-medium text-ink-500">All</th>
                    </tr>
                  </thead>
                  <tbody>
                    {groupAreas.map((area) => {
                      const actionIds = area.actions.map((a) => a.id);
                      const { allOn, none } = allState(area.id, actionIds);
                      return (
                        <tr key={area.id} className="border-b border-ink-100 last:border-b-0">
                          <td className="px-5 py-3">
                            <p className="font-medium text-ink-800">{area.label}</p>
                            <p className="text-[13px] text-ink-500">{area.description}</p>
                          </td>
                          {ACTION_ORDER.map((action) => {
                            const def = area.actions.find((a) => a.id === action);
                            if (!def)
                              return (
                                <td key={action} className="px-2 py-3 text-center text-ink-200">
                                  -
                                </td>
                              );
                            const key = permissionKey(area.id, action);
                            return (
                              <td key={action} className="px-2 py-3 text-center">
                                <input
                                  type="checkbox"
                                  aria-label={`${area.label}: ${ACTION_LABELS[action]}`}
                                  title={offered(key) ? `${key} - ${def.description}` : notOffered(key)}
                                  checked={granted.has(key)}
                                  disabled={!editable || !offered(key)}
                                  onChange={() => toggle(area.id, action)}
                                  className="size-4 cursor-pointer rounded accent-crimson-600 disabled:cursor-default"
                                />
                              </td>
                            );
                          })}
                          <td className="px-3 py-3 text-center">
                            <input
                              type="checkbox"
                              aria-label={`${area.label}: everything`}
                              checked={allOn}
                              disabled={!editable || none}
                              onChange={() => toggleArea(area.id, actionIds, allOn)}
                              className="size-4 cursor-pointer rounded accent-ink-700 disabled:cursor-default"
                            />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </section>
            );
          })}
        </div>

        <div className="space-y-4 xl:sticky xl:top-8 xl:self-start">
          {forPartners ? (
            <div className="rounded-xl border border-ink-200 bg-white p-4 text-sm text-ink-600">
              <h2 className="mb-1 text-[15px] font-semibold text-ink-900">Partner portal</h2>
              {team.partner
                ? "Whoever holds this role sees only your company's data, whatever is ticked here."
                : "Whoever holds this role signs in to the partner portal and sees only their own partner's data, whatever is ticked here. Nothing else in Bitween opens for them."}
            </div>
          ) : (
            <AccessPreview permissions={granted} total={allKeysIn(areas).length} partner={forPartners} />
          )}

          {/* A role that doesn't exist yet has no history, and a system role's grants are
              computed rather than stored, so nothing ever edits one. */}
          {!isNew && !isSystem && !team.partner && <HistoryCard entityName="Role" entityKey={id} />}
        </div>
      </div>

      {editable && dirty && (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-ink-200 bg-white/95 backdrop-blur lg:left-[var(--sidebar-w,15.5rem)]">
          {/* On a phone a reason takes its own line, above the buttons. */}
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-4 py-2.5 sm:flex-nowrap sm:pr-40 sm:pl-6">
            <div className="min-w-0">
              <p className="truncate text-sm font-medium text-ink-800">
                {isNew ? "New role" : "Unsaved changes"}
              </p>
              <FormError>{refused.rest}</FormError>
            </div>
            <div className="flex shrink-0 gap-2">
              <Button onClick={() => leave(() => navigate(team.rolesPath, { replace: true }))}>Cancel</Button>
              <Button variant="primary" busy={save.isPending || save.isSuccess} onClick={() => save.mutate()}>
                {isNew ? "Create role" : "Save changes"}
              </Button>
            </div>
          </div>
        </div>
      )}

      {confirmingDelete && (
        <DeleteDialog
          title="Delete this role?"
          name={source.data?.name ?? ""}
          blockers={[counted(source.data?.memberCount ?? 0, "member holding it", "members holding it")]}
          body={
            <>
              <strong className="font-medium text-ink-800">{source.data?.name}</strong> will be gone
              for good. {team.partner ? "People" : "Members"} holding it must be moved to another role first.
            </>
          }
          confirmLabel="Delete role"
          onConfirm={async () => {
            await team.deleteRole(id!);
            // Only marked stale: asked for now, the deleted role is asked for too. The list asks as it opens.
            for (const key of team.keys.all) void queryClient.invalidateQueries({ queryKey: key, refetchType: "none" });
            leave(() => navigate(team.rolesPath, { replace: true }));
          }}
          onClose={() => setConfirmingDelete(false)}
        />
      )}
    </div>
  );
}
