import { SECRET_SENTINEL } from "../api";

/** The words the server knows a destination by (AdapterSecretProperties.IsDestination). */
const DESTINATION_WORDS = ["url", "uri", "host", "server", "endpoint", "address", "domain", "port", "connectionstring"];

const isDestination = (key: string) => {
  const plain = key.replace(/[_-]/g, "").toLowerCase();
  return DESTINATION_WORDS.some((w) => plain.includes(w));
};

/**
 * Stored secrets the server won't keep on this save, because a setting saying where they are sent
 * has changed: it drops them, so that nobody can point a password they never saw at a server of
 * their own. Said before the save, or the password is gone with nothing on screen about it.
 */
export function secretsToRetype(
  saved: Record<string, string>,
  next: Record<string, string>,
): { changed: string; secrets: string[] } | null {
  const secrets = Object.keys(next).filter((k) => next[k] === SECRET_SENTINEL);
  if (secrets.length === 0) return null;

  const byName = (r: Record<string, string>) => new Map(Object.entries(r).map(([k, v]) => [k.toLowerCase(), v]));
  const [was, now] = [byName(saved), byName(next)];
  const changed = [...new Set([...Object.keys(next), ...Object.keys(saved)])].find((k) => {
    const value = now.get(k.toLowerCase()) ?? "";
    return isDestination(k) && value !== SECRET_SENTINEL && value !== (was.get(k.toLowerCase()) ?? "");
  });
  return changed ? { changed, secrets } : null;
}

/** The same, as a sentence for a save bar or a form. */
export function retypeMessage(saved: Record<string, string>, next: Record<string, string>): string | undefined {
  const found = secretsToRetype(saved, next);
  return found
    ? `${found.changed} changed, so stored secrets aren't kept. Enter ${found.secrets.join(", ")} again.`
    : undefined;
}
