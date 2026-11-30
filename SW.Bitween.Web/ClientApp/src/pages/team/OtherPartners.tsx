import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Trash2 } from "lucide-react";
import { api } from "../../api";
import { keys } from "../../api/queryKeys";
import { Button, FormError } from "../../components/ui/basics";
import { Select } from "../../components/ui/forms";
import { PartnerPicker } from "../../components/config/pickers";
import { rolesForSide } from "./teamSource";

/**
 * The other partners a partner's person also works for, each with the role they hold there: one
 * person mapping for DHL Saudi Arabia and DHL UAE, say. In the portal they choose which one they
 * work as, one at a time. Only our team adds them.
 */
export function OtherPartners({
  userId,
  ownPartnerId,
  editable,
}: {
  userId: string;
  ownPartnerId: string;
  editable: boolean;
}) {
  const queryClient = useQueryClient();
  const access = useQuery({ queryKey: keys.users.partnerAccess(userId), queryFn: () => api.listUserPartnerAccess(userId) });
  const roles = useQuery({ queryKey: keys.roles.list, queryFn: () => api.listRoles() });
  const [adding, setAdding] = useState<number | null>(null);
  const [role, setRole] = useState("");

  const refresh = () => void queryClient.invalidateQueries({ queryKey: keys.users.partnerAccess(userId) });
  const set = useMutation({
    mutationFn: ({ partnerId, roleId }: { partnerId: string; roleId: string }) => api.setUserPartnerAccess(userId, partnerId, roleId),
    onSuccess: () => {
      setAdding(null);
      setRole("");
      refresh();
    },
  });
  const remove = useMutation({ mutationFn: (partnerId: string) => api.removeUserPartnerAccess(userId, partnerId), onSuccess: refresh });

  /** The roles someone at that partner may hold: ours for partners, and that partner's own. */
  const rolesAt = (partnerId: string) =>
    rolesForSide(roles.data ?? [], partnerId).map((r) => ({ value: r.id, label: r.name }));
  const addingRoles = adding !== null ? rolesAt(String(adding)) : [];
  const chosenRole = role || addingRoles[0]?.value || "";

  return (
    <div className="space-y-3">
      <p className="text-[13px] text-ink-500">
        Other partners they also work for. In the portal they choose which one they work as, with the role they hold there.
      </p>
      {access.data && access.data.length > 0 && (
        <ul className="divide-y divide-ink-100 rounded-lg border border-ink-200">
          {access.data.map((a) => (
            <li key={a.partnerId} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
              <span className="min-w-0 flex-1 truncate font-medium text-ink-900">{a.partnerName ?? "Deleted partner"}</span>
              <div className="w-44">
                {roles.data ? (
                  <Select
                    aria-label={`Their role at ${a.partnerName ?? "this partner"}`}
                    value={a.roleId}
                    disabled={!editable || set.isPending}
                    onChange={(e) => set.mutate({ partnerId: a.partnerId, roleId: e.target.value })}
                    options={rolesAt(a.partnerId)}
                  />
                ) : (
                  // The role they hold, while the choices can't be read.
                  <span className="text-sm text-ink-700">{a.roleName ?? "Deleted role"}</span>
                )}
              </div>
              {editable && (
                <Button
                  size="sm"
                  onClick={() => remove.mutate(a.partnerId)}
                  busy={remove.isPending && remove.variables === a.partnerId}
                  aria-label={`Stop working for ${a.partnerName ?? "this partner"}`}
                  title="They stop working for this partner, at once"
                >
                  <Trash2 className="size-3.5" />
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {access.data?.length === 0 && !editable && <p className="text-sm text-ink-500">Only their own partner.</p>}

      {editable && (
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-52 flex-1" title="Another partner they also work for">
            <PartnerPicker
              id={`other-partner-${userId}`}
              value={adding}
              onChange={(v) => {
                setAdding(v === "none" ? null : v);
                setRole("");
              }}
              excludeIds={[Number(ownPartnerId), ...(access.data ?? []).map((a) => Number(a.partnerId))]}
            />
          </div>
          {adding !== null && (
            <div className="w-44">
              <Select
                aria-label="Their role there"
                value={chosenRole}
                onChange={(e) => setRole(e.target.value)}
                options={addingRoles}
              />
            </div>
          )}
          <Button
            disabled={adding === null || !chosenRole}
            busy={set.isPending && set.variables?.partnerId === String(adding)}
            onClick={() => adding !== null && set.mutate({ partnerId: String(adding), roleId: chosenRole })}
            title="They can work as this partner too, with this role"
          >
            Add partner
          </Button>
        </div>
      )}
      {roles.isError && (
        <p className="flex flex-wrap items-center gap-2 text-[13px] text-danger-700">
          The roles couldn&apos;t be loaded, so roles can&apos;t be chosen.
          <button type="button" className="font-medium underline" onClick={() => void roles.refetch()}>
            Try again
          </button>
        </p>
      )}
      <FormError>{(set.error ?? remove.error ?? access.error)?.message}</FormError>
    </div>
  );
}
