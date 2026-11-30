import { ApiRequestError, type PasswordLinkInfo, type Session, type User } from "../types";
import { getAppConfig } from "./appConfig";
import {
  clearToken,
  get,
  getActingPartner,
  getToken,
  mayHaveSession,
  post,
  request,
  setActingPartner,
  setToken,
  silentRefresh,
} from "./request";

/** GET /accounts/profile - camelCase ProfileModel. */
interface Profile {
  id: number;
  email: string;
  name: string;
  /** Legacy coarse role, kept for older API clients. Authorization uses `permissions`. */
  role: string;
  disabled: boolean;
  createdOn: string;
  roles: { id: number; name: string }[] | null;
  permissions: string[] | null;
  mustChangePassword?: boolean;
  partnerId?: number | null;
  partnerName?: string | null;
  /** Every partner a partner's person works for, their own first. */
  partners?: { id: number; name: string; roleName: string | null }[] | null;
}

/** POST /accounts/login → { jwt }. */
interface LoginResult {
  jwt: string;
}

const buildSession = (profile: Profile): Session => {
  const user: User = {
    id: String(profile.id),
    displayName: profile.name,
    email: profile.email,
    roleIds: (profile.roles ?? []).map((r) => String(r.id)),
    status: profile.disabled ? "disabled" : "active",
    // Always null here: you cannot be signed in and locked out at the same time.
    lockedUntil: null,
    microsoftLinked: false,
    createdOn: profile.createdOn,
    // Signed in, so they have whatever it takes to sign in; nothing on the profile reads these.
    hasPassword: true,
    invite: null,
  };
  return {
    user,
    roles: (profile.roles ?? []).map((r) => ({ id: String(r.id), name: r.name })),
    // Resolved server-side from the user's roles, so a revoked role takes effect on next load.
    permissions: profile.permissions ?? [],
    mustChangePassword: profile.mustChangePassword ?? false,
    partner: profile.partnerId != null ? { id: String(profile.partnerId), name: profile.partnerName ?? "" } : null,
    partners: (profile.partners ?? []).map((p) => ({ id: String(p.id), name: p.name, roleName: p.roleName })),
  };
};

const loadSession = async (): Promise<Session> => {
  try {
    return buildSession(await get<Profile>("/accounts/profile"));
  } catch (e) {
    // A partner chosen in this tab that they no longer work for, or a tab now signed in as someone
    // else: refused by the server, so back to their own partner rather than locked out.
    if (!getActingPartner() || !(e instanceof ApiRequestError) || e.status !== 403) throw e;
    setActingPartner(null);
    return buildSession(await get<Profile>("/accounts/profile"));
  }
};

/**
 * The sign-out request that may still be in flight, so a sign-in can cancel it.
 *
 * Its response carries `Clear-Site-Data: "cookies", "storage"`, which the browser
 * applies to the whole origin the moment it arrives - so landing *after* a fresh
 * sign-in, it wipes that sign-in's Jwt and refresh cookie and throws the user back
 * to the page they just left. The two genuinely can overlap now that signing out
 * no longer blocks the UI: the login page appears at once, and a password manager
 * can fill and submit it before the logout lands.
 *
 * Waiting for the logout first was the obvious guard and the wrong one - a request
 * that hangs rather than fails would block sign-in for as long as it hung. Nothing
 * in the response is worth waiting for: it was already sent, so the server deletes
 * the refresh token either way, and only the header we don't want is discarded.
 */
let logoutInFlight: AbortController | null = null;

/** A sign-in supersedes any sign-out still in flight. */
const abortPendingLogout = () => logoutInFlight?.abort();

export const sessionMethods = {
  /**
   * The session this browser already holds, or null when there genuinely isn't one.
   *
   * Only an answer from the server counts as "signed out". This used to swallow every
   * failure and return null, which reads as "no session" and sends the caller to the
   * sign-in page - so a rate-limited or momentarily unreachable server signed people
   * out mid-task while their token sat in localStorage, still perfectly good. Anything
   * that is not an answer about *this* token is rethrown for the caller to show as the
   * outage it is.
   */
  async getSession(): Promise<Session | null> {
    // The Jwt lives in memory, so a reload or a new tab starts without one. When this
    // browser held a session, the refresh cookie gets a new one; when it never did,
    // don't probe the backend - that would spend the sign-in rate limit on page loads.
    if (!getToken()) {
      if (!mayHaveSession()) return null;
      if (!(await silentRefresh())) return null;
    }
    try {
      return await loadSession();
    } catch (e) {
      // Token refused and no refresh cookie left to replace it → signed out for real.
      // `request()` has already cleared the token and told the app by this point.
      if (e instanceof ApiRequestError && (e.code === "UNAUTHENTICATED" || e.code === "HTTP_403"))
        return null;
      throw e;
    }
  },

  async login(email: string, password: string): Promise<Session> {
    abortPendingLogout();
    // Whoever signs in starts at their own partner.
    setActingPartner(null);
    const { jwt } = await post<LoginResult>("/accounts/login", {
      Username: email,
      Password: password,
    });
    setToken(jwt);
    return loadSession();
  },

  async loginWithMicrosoft(): Promise<Session> {
    abortPendingLogout();
    const cfg = await getAppConfig();
    if (!cfg.msalClientId)
      throw new ApiRequestError("MS_NOT_CONFIGURED", "Microsoft sign-in isn't configured.");

    // Lazy so MSAL stays out of the initial bundle.
    const { PublicClientApplication } = await import("@azure/msal-browser");
    const msal = new PublicClientApplication({
      auth: {
        clientId: cfg.msalClientId,
        ...(cfg.msalTenantId
          ? { authority: `https://login.microsoftonline.com/${cfg.msalTenantId}` }
          : {}),
      },
    });
    await msal.initialize();
    const result = await msal.loginPopup({
      ...(cfg.msalRedirectUri ? { redirectUri: cfg.msalRedirectUri } : {}),
      scopes: ["openid"],
    });
    if (!result.idToken)
      throw new ApiRequestError("MS_LOGIN_FAILED", "Microsoft didn't return a sign-in token.");

    const { jwt } = await post<LoginResult>("/accounts/login", { MsToken: result.idToken });
    setToken(jwt);
    return loadSession();
  },

  async startOidc(): Promise<string> {
    abortPendingLogout();
    const { url } = await post<{ url: string }>("/accounts/oidcstart", {});
    return url;
  },

  async loginWithOidc(code: string, state: string): Promise<Session> {
    abortPendingLogout();
    const { jwt } = await post<LoginResult>("/accounts/login", { OidcCode: code, OidcState: state });
    setToken(jwt);
    return loadSession();
  },

  async logout(): Promise<void> {
    // Cleared first and unconditionally. This used to run in a `finally`, which
    // deleted the Jwt and then let the error through - the worst pairing, because
    // the caller aborted before it could end the session and the app carried on
    // rendering as if signed in. Clearing it here is also what tells the other
    // tabs (see `onSignedOutElsewhere` in SessionContext).
    clearToken();
    const controller = new AbortController();
    logoutInFlight = controller;
    try {
      await request("/accounts/logout", { method: "POST", signal: controller.signal });
    } catch {
      // Swallowed on purpose: signing out must not depend on the server answering,
      // and a sign-in aborting this is a normal outcome rather than a fault. Only
      // the server can invalidate the refresh cookie - it is HttpOnly, so JS cannot
      // touch it - so if this never lands the cookie outlives the sign-out. This
      // browser has no Jwt to pair with it, and the next sign-in replaces it.
    } finally {
      if (logoutInFlight === controller) logoutInFlight = null;
    }
  },

  async updateProfile(changes: { displayName: string }): Promise<Session> {
    const current = await loadSession();
    await post(`/accounts/${current.user.id}`, { name: changes.displayName });
    return loadSession();
  },

  async changePassword(currentPassword: string, newPassword: string): Promise<void> {
    await post("/accounts/changePassword", {
      oldPassword: currentPassword,
      newPassword,
    });
  },

  async forgotPassword(email: string): Promise<void> {
    await post("/accounts/forgotPassword", { email });
  },

  async readPasswordLink(token: string): Promise<PasswordLinkInfo> {
    return await post<PasswordLinkInfo>("/accounts/passwordLink", { token });
  },

  async usePasswordLink(token: string, password: string): Promise<{ email: string }> {
    return await post<{ email: string }>("/accounts/usePasswordLink", { token, password });
  },
};
