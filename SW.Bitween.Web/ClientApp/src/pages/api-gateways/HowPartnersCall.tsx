import { Link } from "react-router";
import type { ApiGatewayDetail, GatewayAuthentication } from "../../api";
import { Field, Select, TextInput } from "../../components/ui/forms";
import { finishUrlName, toUrlName, urlNameProblem } from "../../lib/identifiers";
import { SignatureFields, SignedCallHowTo } from "./SignatureAuth";
import { AUTH_METHODS, authProblems, keyUsage, trimmedAuth, type ApiGatewaySettings } from "./gatewaySettings";

/**
 * The gateway's address, and how partners prove who they are: the gateway decides, a partner can't
 * pick another way. With an example call, since how to prove who is calling appears nowhere else.
 */
export function HowPartnersCall({
  gateway: g,
  value,
  onChange,
  canEdit,
}: {
  gateway: ApiGatewayDetail;
  value: ApiGatewaySettings;
  onChange: (patch: Partial<ApiGatewaySettings>) => void;
  canEdit: boolean;
}) {
  const { urlName, auth } = value;
  const setAuth = (patch: Partial<GatewayAuthentication>) => onChange({ auth: { ...auth, ...patch } });
  const urlProblem = urlNameProblem(urlName);
  const authProblem = authProblems(auth);
  const callChanged =
    finishUrlName(urlName) !== g.urlName || JSON.stringify(trimmedAuth(auth)) !== JSON.stringify(trimmedAuth(g.authentication));
  const claim = auth.partnerClaim.trim() || "sub";
  const keyHeader = auth.keyHeader.trim() || g.defaultKeyHeader;
  const methodChanged = auth.method !== g.authentication.method;
  const savedKeyHeader = g.authentication.keyHeader.trim() || g.defaultKeyHeader;
  // partnerkey always works, so only partners sending a name of our choosing can be cut off.
  const keyHeaderChanged =
    !methodChanged &&
    auth.method === "PartnerKey" &&
    keyHeader.toLowerCase() !== savedKeyHeader.toLowerCase() &&
    savedKeyHeader.toLowerCase() !== "partnerkey";

  return (
    <div>
    <div className="grid gap-4 sm:grid-cols-2">
      <Field label="URL name" htmlFor="ag-url" error={urlProblem ?? undefined}>
        <TextInput
          id="ag-url"
          value={urlName}
          disabled={!canEdit}
          className="font-mono"
          title="The last part of the gateway's address. Partners calling the old one get 404s once it changes."
          onChange={(e) => onChange({ urlName: toUrlName(e.target.value) })}
        />
      </Field>
      <Field label="Partners send" htmlFor="ag-auth-method">
        <Select
          id="ag-auth-method"
          value={auth.method}
          disabled={!canEdit}
          options={AUTH_METHODS}
          title="API keys are issued on each partner's page. Tokens come from a login server the partner already signs in with."
          onChange={(e) => setAuth({ method: e.target.value as GatewayAuthentication["method"] })}
        />
      </Field>
      {auth.method === "PartnerKey" && (
        <Field label="Key header" htmlFor="ag-key-header" error={authProblem.keyHeader}>
          {/* Empty means "the system-wide one", which is a real header partners send, not
              a missing setting: it is drawn as a value, with a "default" tag, rather than
              in placeholder grey, which read as nothing set. Kept empty underneath so the
              gateway still follows a later change to the system-wide header. */}
          <div className="relative">
            <TextInput
              id="ag-key-header"
              value={auth.keyHeader}
              disabled={!canEdit}
              className={`font-mono ${auth.keyHeader ? "" : "pr-20 placeholder:text-ink-800"}`}
              placeholder={g.defaultKeyHeader}
              title={`The header partners send their key in. Leave empty to use the system-wide one (${g.defaultKeyHeader}), set in Settings under API behavior. partnerkey always works too.`}
              onChange={(e) => setAuth({ keyHeader: e.target.value })}
            />
            {!auth.keyHeader && (
              <span className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 rounded bg-ink-100 px-1.5 py-0.5 text-[11px] text-ink-600">
                default
              </span>
            )}
          </div>
        </Field>
      )}
      {auth.method === "Signature" && <SignatureFields auth={auth} canEdit={canEdit} onChange={(next) => onChange({ auth: next })} />}
      {auth.method === "Jwt" && (
        <>
          <Field label="Login server" htmlFor="ag-jwt-issuer" error={authProblem.issuer}>
            <TextInput
              id="ag-jwt-issuer"
              value={auth.issuer}
              disabled={!canEdit}
              className="font-mono"
              placeholder="https://login.example.com"
              title="Exactly as its tokens name it in iss. Bitween reads its public keys from this address."
              onChange={(e) => setAuth({ issuer: e.target.value })}
            />
          </Field>
          <Field label="Audience" htmlFor="ag-jwt-audience" error={authProblem.audience}>
            <TextInput
              id="ag-jwt-audience"
              value={auth.audience}
              disabled={!canEdit}
              className="font-mono"
              placeholder="bitween"
              title="The aud a token must carry, so tokens the login server issued for other systems are refused."
              onChange={(e) => setAuth({ audience: e.target.value })}
            />
          </Field>
          <Field label="Partner claim" htmlFor="ag-jwt-claim">
            <TextInput
              id="ag-jwt-claim"
              value={auth.partnerClaim}
              disabled={!canEdit}
              className="font-mono"
              placeholder="sub"
              title="The claim whose value is a partner's login server identity. sub when left empty."
              onChange={(e) => setAuth({ partnerClaim: e.target.value })}
            />
          </Field>
        </>
      )}
    </div>

    {/*
      The URLs alone are not enough to make a call, and how to prove who is calling
      appears nowhere else in the product - it is only in the C# that checks it.
      Without this, handing a partner the endpoint still leaves them guessing.
    */}
    <div className="mt-4 border-t border-ink-100 pt-4">
      <p className="mb-2 text-[11px] font-medium tracking-wide text-ink-500 uppercase">
        Example call
        {/* It previews the draft, so an admin copying it before saving would hand out a
            call the gateway doesn't take yet. */}
        {callChanged && (
          <span
            className="ml-2 tracking-normal text-warn-700 normal-case"
            title="Partners can't call it this way until you save."
          >
            - with your unsaved changes
          </span>
        )}
      </p>
      {auth.method === "Signature" ? (
        <SignedCallHowTo urlName={urlName} auth={auth} />
      ) : auth.method === "Jwt" ? (
        <>
          <pre className="overflow-x-auto rounded-lg bg-ink-50 px-3 py-2.5 font-mono text-[12px] leading-relaxed text-ink-700">
            {`POST /api/gateway/${urlName}/sync\nAuthorization: Bearer <a token from the login server>\n\n<the document, as the body>`}
          </pre>
          <dl
            aria-label="What the token must carry"
            className="mt-2 divide-y divide-ink-100 rounded-lg border border-ink-200"
          >
            {[
              { label: "iss", tip: "Who issued the token: the login server above.", value: auth.issuer.trim() || "-" },
              { label: "aud", tip: "Who the token is for: the audience above.", value: auth.audience.trim() || "-" },
              {
                label: claim,
                tip: "Who is calling: must equal the login server identity on one caller's partner page.",
                value: "<the partner's login server identity>",
              },
              { label: "exp", tip: "When the token stops working. Expired tokens are refused.", value: "<not passed yet>" },
            ].map((w) => (
              <div key={w.label} className="flex items-baseline gap-3 px-3 py-2">
                <dt title={w.tip} className="w-24 shrink-0 cursor-help font-mono text-[12px] text-ink-600">
                  {w.label}
                </dt>
                <dd className="min-w-0 font-mono text-[12px] break-all text-ink-700">{w.value}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-2 text-[12px] text-ink-500">
            The token's <code className="rounded bg-ink-100 px-1 py-0.5 font-mono text-[11px]">{claim}</code>{" "}
            is what identifies the caller - it decides which routes run and as whom. Each
            partner's identity is set on its{" "}
            <Link to="/partners" className="font-medium link">
              partner page
            </Link>
            . API keys are refused.
          </p>
        </>
      ) : (
        <>
          <pre className="overflow-x-auto rounded-lg bg-ink-50 px-3 py-2.5 font-mono text-[12px] leading-relaxed text-ink-700">
            {`POST /api/gateway/${urlName}/sync\n<the partner's API key, sent one of the ways below>\n\n<the document, as the body>`}
          </pre>
          <dl
            aria-label="Ways to send the key"
            className="mt-2 divide-y divide-ink-100 rounded-lg border border-ink-200"
          >
            {keyUsage(keyHeader).map((w) => (
              <div key={w.label} className="flex items-baseline gap-3 px-3 py-2">
                <dt title={w.tip} className="w-24 shrink-0 cursor-help text-[12px] text-ink-600">
                  {w.label}
                </dt>
                <dd className="min-w-0 font-mono text-[12px] break-all whitespace-pre-wrap text-ink-700">
                  {w.value}
                </dd>
              </div>
            ))}
          </dl>
          <p className="mt-2 text-[12px] text-ink-500">
            The key is what identifies the caller - it decides which routes run and as whom, so each
            partner sends its own. Keys are issued on a{" "}
            <Link to="/partners" className="font-medium link">
              partner's page
            </Link>
            , and only shown once when created.
          </p>
        </>
      )}
    </div>
      {/* Each cuts partners off: the URL is what they hold, and the method and key header are how they
          prove who they are. Said here, before the save bar's Save. */}
      {(finishUrlName(urlName) !== g.urlName || methodChanged || keyHeaderChanged) && (
        <ul className="mt-3 space-y-1 rounded-lg bg-warn-100 px-2.5 py-2 text-[12px] text-warn-700" aria-label="Who this cuts off">
          {finishUrlName(urlName) !== g.urlName && <li>Partners calling the old address get 404s once this is saved.</li>}
          {methodChanged && (
            <li>
              Partners calling with {g.authentication.method === "Jwt" ? "tokens" : g.authentication.method === "Signature" ? "signatures" : "API keys"} will get 401s once this is saved.
            </li>
          )}
          {keyHeaderChanged && (
            <li>Partners sending their key in {savedKeyHeader} will get 401s once this is saved. partnerkey keeps working.</li>
          )}
        </ul>
      )}
    </div>
  );
}
