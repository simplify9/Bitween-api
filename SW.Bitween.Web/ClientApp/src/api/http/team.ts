import type { ApiClient } from "../client";
import {
  ApiRequestError,
  type InviteResult,
  type PermissionArea,
  type PermissionKey,
  type Role,
  type User,
  type UserPartnerAccess,
} from "../types";
import { get, post, request } from "./request";

interface SearchyResponse<T> {
  result: T[];
  totalCount: number;
}

interface RawRoleSummary {
  id: number;
  name: string;
}

interface RawAccount {
  id: number;
  name: string;
  email: string;
  role: string;
  disabled: boolean;
  /** Set by the backend's failed-sign-in lockout; null or in the past means not locked. */
  lockoutEnd: string | null;
  createdOn: string;
  lastSignInOn?: string | null;
  microsoftLinked?: boolean;
  roles: RawRoleSummary[] | null;
  hasPassword?: boolean;
  invite?: { expiresOn: string; emailedOn: string | null; emailError: string | null } | null;
  partnerId?: number | null;
  partnerName?: string | null;
}

export interface RawRole {
  id: number;
  name: string;
  description: string | null;
  isSystem: boolean;
  forPartners?: boolean;
  partnerId?: number | null;
  partnerName?: string | null;
  permissions: string[] | null;
  memberCount: number;
  createdOn: string;
}

const toUser = (r: RawAccount): User => ({
  id: String(r.id),
  displayName: r.name,
  email: r.email,
  roleIds: (r.roles ?? []).map((role) => String(role.id)),
  status: r.disabled ? "disabled" : "active",
  // Past lockouts are not state anyone can act on, so they read as no lockout at all.
  lockedUntil: r.lockoutEnd && new Date(r.lockoutEnd) > new Date() ? r.lockoutEnd : null,
  microsoftLinked: r.microsoftLinked ?? false,
  createdOn: r.createdOn,
  // The last sign-in, not the last request: a session renewing itself doesn't count.
  lastActiveOn: r.lastSignInOn ?? undefined,
  // Missing from an older backend, whose members all have passwords.
  hasPassword: r.hasPassword ?? true,
  invite: r.invite ?? null,
  partner: r.partnerId != null ? { id: String(r.partnerId), name: r.partnerName ?? null } : null,
});

export const toRole = (r: RawRole): Role => ({
  id: String(r.id),
  name: r.name,
  description: r.description ?? "",
  permissions: r.permissions ?? [],
  isSystem: r.isSystem,
  forPartners: r.forPartners ?? false,
  partnerId: r.partnerId != null ? String(r.partnerId) : null,
  partnerName: r.partnerName ?? null,
  createdOn: r.createdOn,
  memberCount: r.memberCount,
});

/** One page big enough for any realistic team - the backend defaults to 20. */
const ALL_MEMBERS = 500;

async function fetchUsers(): Promise<User[]> {
  const res = await get<SearchyResponse<RawAccount>>(`/accounts?limit=${ALL_MEMBERS}`);
  return (res.result ?? []).map(toUser);
}

async function fetchUser(id: string): Promise<User> {
  // No GET /accounts/{id} exists, so read the member out of the list.
  const user = (await fetchUsers()).find((u) => u.id === id);
  if (!user) throw new ApiRequestError("NOT_FOUND", "This member no longer exists.");
  return user;
}

export const teamMethods = {
  // - permission catalog -
  async getPermissionCatalog(): Promise<PermissionArea[]> {
    return await get<PermissionArea[]>("/permissions");
  },
  /** The partner portal's areas only: all a partner's admin needs, and all the portal hands out. */
  async getPortalPermissionCatalog(): Promise<PermissionArea[]> {
    return await get<PermissionArea[]>("/portal/permissions");
  },

  // - members -
  listUsers: fetchUsers,
  getUser: fetchUser,

  async createUser({
    displayName,
    email,
    password,
    invite,
    roleIds,
    partnerId,
  }: {
    displayName: string;
    email: string;
    password?: string;
    invite?: boolean;
    roleIds: string[];
    partnerId?: string | null;
  }): Promise<User> {
    const id = await post<number>("/accounts", {
      name: displayName,
      email,
      ...(invite ? { invite: true } : { password }),
      roleIds: roleIds.map(Number),
      ...(partnerId ? { partnerId: Number(partnerId) } : {}),
    });
    return fetchUser(String(id));
  },

  async inviteUser(id: string): Promise<InviteResult> {
    const r = await post<Partial<InviteResult>>(`/accounts/${id}/invite`, {});
    return {
      emailed: r.emailed ?? false,
      emailError: r.emailError ?? null,
      expiresOn: r.expiresOn ?? null,
      // Built on the address the admin is using when the instance has no public one.
      link: r.link ? new URL(r.link, window.location.origin).toString() : null,
    };
  },

  async setUserPassword(id: string, password: string): Promise<void> {
    await post(`/accounts/${id}/setPassword`, { password });
  },

  async listUserPartnerAccess(id: string): Promise<UserPartnerAccess[]> {
    const rows = await get<{ partnerId: number; partnerName: string | null; roleId: number; roleName: string | null }[]>(
      `/accounts/${id}/partneraccess`,
    );
    return rows.map((r) => ({ ...r, partnerId: String(r.partnerId), roleId: String(r.roleId) }));
  },

  async setUserPartnerAccess(id: string, partnerId: string, roleId: string): Promise<void> {
    await post(`/accounts/${id}/setpartneraccess`, { partnerId: Number(partnerId), roleId: Number(roleId) });
  },

  async removeUserPartnerAccess(id: string, partnerId: string): Promise<void> {
    await post(`/accounts/${id}/removepartneraccess`, { partnerId: Number(partnerId) });
  },

  // Doesn't read the member back: someone who gave up their own admin role may no longer be allowed to.
  async updateUserRoles(id: string, roleIds: string[]): Promise<void> {
    await post(`/accounts/${id}/setRoles`, { roleIds: roleIds.map(Number) });
  },

  /** Clears a failed-sign-in lockout early, rather than waiting it out. */
  async unlockUser(id: string): Promise<User> {
    await post(`/accounts/${id}/unlock`, {});
    return fetchUser(id);
  },

  async setUserDisabled(id: string, disabled: boolean): Promise<User> {
    await post(`/accounts/${id}/setDisabled`, { disabled });
    return fetchUser(id);
  },

  async deleteUser(id: string): Promise<void> {
    await post(`/accounts/${id}/remove`, {});
  },

  // - roles -
  async listRoles(): Promise<Role[]> {
    const res = await get<SearchyResponse<RawRole>>("/roles?pageSize=200");
    return (res.result ?? []).map(toRole);
  },

  async getRole(id: string): Promise<Role> {
    const raw = await get<RawRole | null>(`/roles/${id}`);
    if (!raw) throw new ApiRequestError("NOT_FOUND", "This role no longer exists.");
    return toRole(raw);
  },

  async createRole(input: {
    name: string;
    description: string;
    permissions: PermissionKey[];
    forPartners?: boolean;
  }): Promise<Role> {
    const id = await post<number>("/roles", input);
    return teamMethods.getRole(String(id));
  },

  async updateRole(
    id: string,
    input: { name: string; description: string; permissions: PermissionKey[] },
  ): Promise<Role> {
    await post(`/roles/${id}`, input);
    return teamMethods.getRole(id);
  },

  async deleteRole(id: string): Promise<void> {
    await request(`/roles/${id}`, { method: "DELETE" });
  },
} satisfies Partial<ApiClient>;
