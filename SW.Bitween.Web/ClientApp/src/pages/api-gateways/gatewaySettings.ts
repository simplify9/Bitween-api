import type { ApiGatewayDetail, GatewayAnswer, GatewayAnswerSettings, GatewayAuthentication, GatewayFailureAnswer, SyncAnswerSettings } from "../../api";
import { finishUrlName, urlNameProblem } from "../../lib/identifiers";
import { sameSyncAnswers, syncAnswersProblem } from "../../components/config/syncAnswers";
import { signatureProblems } from "./signatureProblems";

/**
 * The same key opens the gateway from any of three places, so a partner uses whichever their
 * system can send. Basic auth splits the username off at the first colon, so it can't carry a key
 * whose name has one.
 */
export const keyUsage = (header: string) => [
  {
    label: "Header",
    tip:
      header.toLowerCase() === "partnerkey"
        ? "Works from any system that can add a custom header."
        : "Works from any system that can add a custom header. partnerkey: <key> works too, so partners using the old name aren't cut off.",
    value: `${header}: <key>`,
  },
  {
    label: "Bearer token",
    tip: 'The standard Authorization header. Use it when the partner\'s tool has a "Bearer token" option.',
    value: "Authorization: Bearer <key>",
  },
  {
    label: "Basic auth",
    tip: "For tools that only ask for a username and password. The username is the key's name and the password is the key. Doesn't work for a key whose name has a colon in it.",
    value: "username: <the key's name>\npassword: <key>",
  },
];

export const AUTH_METHODS = [
  { value: "PartnerKey", label: "API keys" },
  { value: "Jwt", label: "Tokens from a login server (JWT)" },
  { value: "Signature", label: "Signed calls (webhooks)" },
];

export const trimmedAuth = (a: GatewayAuthentication): GatewayAuthentication => ({
  method: a.method,
  keyHeader: a.keyHeader.trim(),
  issuer: a.issuer.trim(),
  audience: a.audience.trim(),
  partnerClaim: a.partnerClaim.trim(),
  // Only once there is a signature setup, so a key or token gateway saves what it always did.
  ...((a.method === "Signature" || a.signatureHeader.trim()) && {
    signatureHeader: a.signatureHeader.trim(),
    signatureScheme: a.signatureScheme,
    signatureSecretProperty: a.signatureSecretProperty.trim(),
    signatureToleranceSeconds: a.signatureToleranceSeconds,
  }),
}) as GatewayAuthentication;

/** What the server refuses too; checked here so the field says so before a save is tried. */
export const authProblems = (a: GatewayAuthentication): { keyHeader?: string; issuer?: string; audience?: string } => {
  const keyHeader = a.keyHeader.trim();
  // An HTTP token; the server also refuses names that already mean something, like Authorization.
  if (keyHeader && !/^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,100}$/.test(keyHeader))
    return { keyHeader: "Letters, digits and - or _ only, with no spaces." };
  if (a.method !== "Jwt") return {};
  const issuer = a.issuer.trim();
  let url: URL | null = null;
  try {
    url = new URL(issuer);
  } catch {
    url = null;
  }
  const local = url?.hostname === "localhost" || url?.hostname === "127.0.0.1";
  return {
    issuer:
      url && (url.protocol === "https:" || (url.protocol === "http:" && local))
        ? undefined
        : "A full https:// address, exactly as its tokens name it in iss.",
    audience: a.audience.trim()
      ? undefined
      : "Required. Without one, a token the login server issued for any other system would be accepted.",
  };
};

/** The gateway's own settings, edited in its panels and saved from the studio's save bar. */
export interface ApiGatewaySettings {
  urlName: string;
  auth: GatewayAuthentication;
  failureAnswer: GatewayFailureAnswer;
  syncAnswers: SyncAnswerSettings;
  answers: GatewayAnswerSettings;
}

export const settingsOf = (g: ApiGatewayDetail): ApiGatewaySettings => ({
  urlName: g.urlName,
  auth: structuredClone(g.authentication),
  // Gateways made before the setting existed come back without one, and answer as they always did.
  failureAnswer: g.failureAnswer ?? "Legacy",
  syncAnswers: { ...g.syncAnswers },
  answers: structuredClone(g.answers),
});

const sameAnswers = (a: GatewayAnswerSettings, b: GatewayAnswerSettings) =>
  JSON.stringify(trimmedAnswers(a)) === JSON.stringify(trimmedAnswers(b));
export const trimmedAnswers = (a: GatewayAnswerSettings): GatewayAnswerSettings => ({
  noRoute: a.noRoute && { status: a.noRoute.status, body: a.noRoute.body?.trim() || null },
  unanswered: a.unanswered && { status: a.unanswered.status, body: a.unanswered.body?.trim() || null },
});

/** What changed, named for the save bar. */
export const settingsChanges = (d: ApiGatewaySettings, g: ApiGatewayDetail): string[] => {
  const saved = settingsOf(g);
  return [
    finishUrlName(d.urlName) !== saved.urlName && "the URL name",
    JSON.stringify(trimmedAuth(d.auth)) !== JSON.stringify(trimmedAuth(saved.auth)) && "how partners call it",
    d.failureAnswer !== saved.failureAnswer && "failed-delivery answers",
    !sameSyncAnswers(d.syncAnswers, saved.syncAnswers) && "the /sync answers",
    !sameAnswers(d.answers, saved.answers) && "the no-route answers",
  ].filter((x): x is string => typeof x === "string");
};

/** An answer's status has to be an HTTP status the server takes. */
export const answerProblem = (a: GatewayAnswerSettings): string | undefined =>
  [a.noRoute, a.unanswered].some((x) => x && (!Number.isInteger(x.status) || x.status < 200 || x.status > 599))
    ? "An answer's status is an HTTP status code, 200 to 599."
    : undefined;

/** What still blocks a save. */
export const settingsMissing = (d: ApiGatewaySettings): string[] => {
  const auth = authProblems(d.auth);
  return [
    urlNameProblem(d.urlName) && "a valid URL name",
    (auth.keyHeader || auth.issuer || auth.audience || Object.values(signatureProblems(d.auth)).some(Boolean)) &&
      "valid sign-in settings",
    syncAnswersProblem(d.syncAnswers) && "valid /sync answers",
    answerProblem(d.answers) && "valid no-route answers",
  ].filter((x): x is string => typeof x === "string");
};

/** An answer in words, for what applies while a level sets none. */
export const answerText = (a: GatewayAnswer | null | undefined, fallback: string) =>
  a ? `${a.status}${a.body ? ` ${a.body}` : ""}` : fallback;

export const DEFAULT_ANSWERS: Record<keyof GatewayAnswerSettings, string> = {
  noRoute: '422 {"error":"NO_ROUTE"} (default)',
  unanswered: "202 with the exchange id (default)",
};
