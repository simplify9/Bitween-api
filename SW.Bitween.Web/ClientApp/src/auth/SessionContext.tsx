import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api, onSessionEnded, onSignedOutElsewhere, type PermissionKey, type Session } from "../api";
import { useIdleLogout } from "./useIdleLogout";
import { SessionContext } from "./useSession";

export interface SessionContextValue {
  session: Session | null;
  /** True until the stored session has been checked once at startup. */
  initializing: boolean;
  can: (permission: PermissionKey) => boolean;
  signIn: (email: string, password: string) => Promise<Session>;
  signInWithMicrosoft: () => Promise<Session>;
  signInWithOidc: (code: string, state: string) => Promise<Session>;
  /** Adopt a session produced elsewhere (invite acceptance, demo switch). */
  adoptSession: (session: Session) => void;
  /** Re-fetch the session after profile or role changes; answers with what it read. */
  refresh: () => Promise<Session | null>;
  signOut: () => Promise<void>;
  /** Why the session ended when nobody asked it to, for the sign-in page to say; null otherwise. */
  ended: string | null;
  /** Changes the password and signs back in with it, so this tab carries on. */
  changePassword: (currentPassword: string, newPassword: string) => Promise<void>;
  /**
   * Set when the server could not be asked whether this browser's token is still good
   * - rate limited, down, or unreachable. Distinct from `session === null`, which
   * means it answered and the answer was no.
   */
  unreachable: boolean;
  /** Ask again after `unreachable`. */
  retry: () => void;
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [initializing, setInitializing] = useState(true);
  const queryClient = useQueryClient();
  /**
   * Bumped whenever the session is authoritatively replaced or ended.
   *
   * `getSession()` cannot be cancelled, so a slow one can resolve *after* a
   * sign-out and hand `setSession` the very session that was just discarded -
   * signing the user back in. Each caller notes the generation it started under
   * and drops its own result if that is no longer current.
   */
  const generation = useRef(0);

  const [ended, setEnded] = useState<string | null>(null);
  // Whether anyone is signed in, for the listeners below: a late refused request after signing out
  // is not a session ending.
  const signedIn = useRef(false);
  signedIn.current = !!session;

  const [unreachable, setUnreachable] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => {
    setUnreachable(false);
    setInitializing(true);
    setAttempt((n) => n + 1);
  }, []);

  useEffect(() => {
    const startedAt = generation.current;
    api
      .getSession()
      .then((next) => {
        if (generation.current !== startedAt) return;
        setSession(next);
        setUnreachable(false);
      })
      .catch(() => {
        // Not "signed out": `getSession` only resolves to null when the server said so.
        // Reaching here means it could not be asked, and the token this browser holds
        // may well still be good - so keep it and say the server is unreachable rather
        // than sending someone to sign in again for a blip.
        if (generation.current === startedAt) setUnreachable(true);
      })
      .finally(() => setInitializing(false));
  }, [attempt]);

  const adoptSession = useCallback(
    (next: Session) => {
      // a different identity invalidates everything previously fetched
      generation.current += 1;
      queryClient.clear();
      setEnded(null);
      setSession(next);
    },
    [queryClient],
  );

  const signIn = useCallback(
    async (email: string, password: string) => {
      const next = await api.login(email, password);
      adoptSession(next);
      return next;
    },
    [adoptSession],
  );

  const signInWithMicrosoft = useCallback(async () => {
    const next = await api.loginWithMicrosoft();
    adoptSession(next);
    return next;
  }, [adoptSession]);

  const signInWithOidc = useCallback(
    async (code: string, state: string) => {
      const next = await api.loginWithOidc(code, state);
      adoptSession(next);
      return next;
    },
    [adoptSession],
  );

  const refresh = useCallback(async () => {
    const startedAt = generation.current;
    const next = await api.getSession();
    if (generation.current === startedAt) setSession(next);
    return next;
  }, []);

  /** Ends the session locally, then tells the server. Never the other way round. */
  const endSession = useCallback(() => {
    generation.current += 1;
    setSession(null);
    queryClient.clear();
  }, [queryClient]);

  const signOut = useCallback(async () => {
    // The session ends here, whatever the server says. `await api.logout()` used to
    // come first, so any failure - a backend restart, a blip, an unreachable host -
    // threw before the two lines below ran: signed out everywhere except the one
    // place that decides what you see, which then needed a manual refresh. Ending it
    // first also means the login page appears immediately rather than after the
    // round trip, which is what made signing out feel slow.
    endSession();
    await api.logout();
  }, [endSession]);

  /**
   * Changing a password ends every session the account holds, this one included: the server
   * deletes its refresh tokens, and a token issued while the password still had to change grants
   * nothing even after it has. Signing straight back in with the new password is what lets this
   * tab carry on - otherwise the forced change left a working-looking app with no permissions,
   * and an ordinary change signed you out whenever the current token expired.
   */
  const changePassword = useCallback(
    async (currentPassword: string, newPassword: string) => {
      const email = session?.user.email ?? "";
      await api.changePassword(currentPassword, newPassword);
      try {
        await signIn(email, newPassword);
      } catch {
        // The password did change; only the new session failed. Signing out sends them to sign
        // in with it, rather than leaving them in the session that just stopped counting.
        await signOut();
      }
    },
    [session, signIn, signOut],
  );

  /**
   * Ends the session here when it ends in another tab.
   *
   * The refresh cookie is shared by every tab of this origin, so a sign-out in one
   * tab really has ended the session in all of them; the others simply never found
   * out and kept rendering the whole app over reads that could only fail. The tab
   * that signs out says so over a BroadcastChannel, which reaches only the others.
   */
  useEffect(() => {
    onSignedOutElsewhere(endSession);
    return () => onSignedOutElsewhere(null);
  }, [endSession]);

  /**
   * Ends the session here when a request proves it is already over.
   *
   * Covers what no `storage` event can: a Jwt and refresh cookie that both expired
   * while a tab sat open, or an administrator disabling the account. `request()`
   * already knew - it writes "Your session has ended" - but it could only throw that
   * at whichever page happened to be asking, and a page's error state cannot sign
   * anyone out.
   */
  useEffect(() => {
    onSessionEnded(() => {
      if (signedIn.current) setEnded("Your session ended. Sign in again to carry on.");
      endSession();
    });
    return () => onSessionEnded(null);
  }, [endSession]);

  // Finding #4 in the 9USRCraft pen test: an authenticated session stayed usable
  // indefinitely. Signs out after 30 minutes with no activity in any tab.
  const signOutIdle = useCallback(() => {
    setEnded("You were signed out after 30 minutes without activity.");
    return signOut();
  }, [signOut]);
  useIdleLogout(!!session, signOutIdle);

  const value = useMemo<SessionContextValue>(
    () => ({
      session,
      initializing,
      can: (permission) => session?.permissions.includes(permission) ?? false,
      signIn,
      signInWithMicrosoft,
      signInWithOidc,
      adoptSession,
      refresh,
      signOut,
      ended,
      changePassword,
      unreachable,
      retry,
    }),
    [
      session,
      initializing,
      signIn,
      signInWithMicrosoft,
      signInWithOidc,
      adoptSession,
      refresh,
      signOut,
      ended,
      changePassword,
      unreachable,
      retry,
    ],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}
