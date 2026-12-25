# Approving a connection from your own app

A [connection](adapters.md#connections) that gets its tokens by **Approve once** (the OAuth2 authorization
code grant) needs a person to approve access at the provider one time. Usually that is someone signed in to
Bitween, who opens the connection and chooses **Authorize**.

An app that drives Bitween through the API, signed in as a [service account](client-sdk.md#a-service-account),
can have its **own** users approve instead. They never see Bitween's pages or need a Bitween account:

1. The app's server asks Bitween to start an approval, naming the connection and where to send the person back to.
2. The app sends the person's browser to the provider's page that Bitween answered with.
3. The person signs in at the provider and allows access.
4. The provider sends the browser to Bitween's `/oauth-callback`. Bitween trades the code for tokens on the
   server, keeps them on the connection, and sends the browser on to the app's return address with the outcome.

From then on Bitween renews the token by itself, as for any connection, and adapters use it through
`{{connections.NAME.accessToken}}`.

## Setting it up

Once per installation:

| What | Where | Why |
|---|---|---|
| The public address | `Bitween:PublicUrl` (the Helm chart sets it from its host name) | The provider is told to send people back to `{PublicUrl}/oauth-callback`. Without it, Bitween refuses to start an approval (`CONNECTION_PUBLIC_URL`), because the address a server-to-server call came in on is often an internal one. |
| The app's return addresses | **Settings › API behavior › Return addresses for apps** (`Bitween.ConnectionReturnUrls`) | Where an app may have people sent back to. Empty by default, which means no app can start an approval. See [Return addresses](#return-addresses). |
| A service account | **Administration › Service accounts**, with a role that has `global-values.edit` (the built-in Member role has it) and `global-values.view` to read the connection's status | The app signs in with its token. Keep the token on the app's server. |

Once per connection:

- Create it with **Approve once**. Register `{PublicUrl}/oauth-callback` at the provider as the redirect URI.
  It is the same address an approval started from Bitween's own page uses, so there is nothing more to register.
- Ask for a refresh token, or the person has to approve again whenever the token expires. Google needs
  `access_type=offline&prompt=consent` in **Extra approval parameters**. Microsoft needs the `offline_access` scope.

## Starting an approval

`POST /api/connections/approve`, signed in as the service account:

```json
{
  "name": "support-mailbox",
  "returnUrl": "https://app.example.com/settings/mail?attempt=4f9c2b",
  "onBehalfOf": "jane@example.com"
}
```

| Field | |
|---|---|
| `name` | The connection's name, as settings refer to it. Matched ignoring case. |
| `returnUrl` | Where the person goes after the provider answers. It must match the installation's return addresses. It may carry a query of the app's own. |
| `onBehalfOf` | Optional. Who the app is approving for, such as its user's email (up to 100 characters). The connection's page shows it beside **Authorized**, with the service account's name: `by jane@example.com (via Example app)`. Bitween records what the app says and can't check it. |

The answer:

```json
{ "url": "https://accounts.google.com/o/oauth2/v2/auth?response_type=code&client_id=…&state=a.…", "expiresOn": "2026-12-08T10:25:00Z" }
```

Send the person's browser to `url`, with a redirect or a link they click. The approval has to finish
before `expiresOn`, ten minutes after it started; after that, start another.

| Answer | Code | When |
|---|---|---|
| 400 | `CONNECTION_RETURN_URL` | The return address isn't on the list, isn't https, or has a fragment or a user name. |
| 400 | `CONNECTION_PUBLIC_URL` | `Bitween:PublicUrl` isn't set. |
| 400 | `CONNECTION_GRANT` | The connection isn't an **Approve once** one: it gets its tokens by itself. |
| 400 | `CONNECTION_AUTHORIZE_URL` | The connection has no authorize URL. |
| 400 | `CONNECTION_NAME` | No name was given. |
| 403 | | The service account's role lacks `global-values.edit`. |
| 404 | | There is no connection by that name. |

From .NET, with [SimplyWorks.Bitween.Client](client-sdk.md#connections):

```csharp
var approval = await bitween.Connections.ApproveAsync("support-mailbox",
    $"https://app.example.com/settings/mail?attempt={attempt}", onBehalfOf: user.Email);
return Redirect(approval.Url);
```

From JavaScript, with `@simplify9/bitween-client`:

```js
const { url } = await bitween.connections.approve("support-mailbox",
  `https://app.example.com/settings/mail?attempt=${attempt}`, { onBehalfOf: user.email });
```

## Coming back to the app

Bitween adds the outcome to the return address's query and redirects the browser there:

```text
https://app.example.com/settings/mail?attempt=4f9c2b&result=connected&connection=support-mailbox
https://app.example.com/settings/mail?attempt=4f9c2b&result=error&error=access_denied&connection=support-mailbox
```

| Parameter | |
|---|---|
| `result` | `connected` or `error`. |
| `error` | With `result=error`, one of the codes below. |
| `connection` | The connection's name, when it still exists. |

Nothing else is added: never the provider's code, a token, or the provider's wording, which can be anything.
Why a token exchange failed is on the connection's `lastError`, which the app can read.

| `error` | What happened | What the app does |
|---|---|---|
| `access_denied` | The person declined at the provider. Any other plain OAuth error code the provider sends is passed on the same way, such as `invalid_scope`. | Offer to try again. |
| `expired` | The person came back more than ten minutes after the approval started. | Start a new approval. |
| `already_used` | This approval already came back once, for example after a refresh or the back button. The first arrival may well have connected it. | Read the connection's status before saying anything. |
| `token_exchange_failed` | The provider refused to trade the code. The connection is now **Error**, and its `lastError` says why: often a wrong client secret, or a redirect URI the provider doesn't have. | Fix the connection, then start again. |
| `invalid_request` | The provider came back with neither a code nor an error. | Start again. |
| `connection_not_found` | The connection was deleted while the person was at the provider. | |
| `provider_error` | The provider sent an error that isn't a plain OAuth code. | Start again; look at the provider's side. |

Bitween can't send the browser back in two cases: the `state` is one Bitween didn't make, or the return address was
taken off the list after the approval started. Bitween then shows a short page saying the approval didn't finish,
with status 400, and nothing changes.

Treat `result=connected` as a hint and confirm with the API (`GET /api/connections/{id}`, or `Connections.FindAsync`
in the .NET client): its `status` is `Connected` and `authorizedOn` is recent.

## Return addresses

`Bitween.ConnectionReturnUrls` is a list separated by commas. Each entry is an https origin, optionally with a path:

| Entry | Allows | Doesn't allow |
|---|---|---|
| `https://app.example.com` | any page of `https://app.example.com` | `https://app.example.com:8443/…`, `http://app.example.com/…`, `https://other.example.com/…` |
| `https://app.example.com/settings/mail` | `/settings/mail`, `/settings/mail/`, `/settings/mail/inbox?x=1` | `/settings/mailbox`, `/settings`, `/settings/mail/../admin` (which is `/admin`) |

- Scheme, host and port must be the same. The host is compared ignoring case; the path isn't.
- A path matches whole segments, so `/settings/mail` doesn't allow `/settings/mailbox`.
- A return address may have a query, but not a fragment (`#…`) or a user name (`https://user@…`).
- The address is normalised (`..` and `.` segments resolved) before it is checked, and the browser is sent
  to the normalised address, so what was checked is what is used.
- http is accepted only to this machine itself (`localhost`, `127.0.0.1`), for trying an app locally.
- An entry can't have a query or fragment. The Settings page refuses one that isn't valid.
- Saving the setting applies on every node at once. The list is checked when an approval starts and again when
  the person comes back, so taking an address off stops approvals already under way from going there.
  At most 1,000 characters of return address are taken.

## Security

How the approval is protected, measured against the [OAuth 2.0 Security Best Current Practice (RFC 9700)](https://www.rfc-editor.org/rfc/rfc9700):

- **The state is sealed, not stored in a cookie.** What the callback needs travels inside the OAuth `state`,
  encrypted and authenticated with AES-256-GCM under a key derived from `Token:Key` for this purpose alone.
  That is the connection, the PKCE verifier, the redirect URI, the return address, who started it and when it
  expires. Only Bitween can read or make one, so a changed or made-up state is refused, and any node can finish an
  approval another node started. Approvals started from Bitween's own page keep their cookie and work as before;
  the callback tells the two apart by the `a.` that begins an app's state.
- **Once only.** On its first arrival, a random value from the state is recorded in the database (the table
  that also makes sign-in codes single-use), before the code is traded. Any later arrival, including one at the
  same moment on another node, trades nothing and is answered `already_used`.
- **Ten minutes.** An approval that comes back later is answered `expired` and trades nothing.
- **PKCE (S256)** on every approval. A code taken on its way back is no use without the verifier, which never
  leaves Bitween unencrypted. A code from another approval fails at the provider, because it was issued for
  another challenge.
- **One provider per approval.** The state names the connection, and the code is sent only to that connection's
  token endpoint, so a code can't be swapped onto another connection (a mix-up attack).
- **No open redirect.** Return addresses come from the installation's list, and are checked at the start and again
  on return.
- **Nothing secret leaves in an address.** The app is told only the outcome. The callback's answers carry
  `Cache-Control: no-store` and `Referrer-Policy: no-referrer`, and set no cookie.
- **Limited like any anonymous request.** `/oauth-callback` needs no sign-in, and it counts against the caller's
  address in the API's rate limit. A state is checked in memory before the database is touched.
- **Logs.** The approval's start and finish are logged with the connection's name and the return address's host,
  not who it was for. A web server or proxy that logs full request addresses records the code and the state; the
  verifier inside the state is encrypted, and the approval works once, so they let nobody else finish or repeat it.
- **Audit trail.** Authorizing the connection is recorded as a change by the service account that started it,
  with **via** `API approval`. The tokens are left out, as for every connection.

What Bitween can't do for the app, and the app has to:

- **Decide who may approve.** An approval started from Bitween's own page is tied to the browser that started it
  by a cookie. An app's approval can't be: whoever opens the provider's page within the ten minutes can approve,
  and the connection then signs in as **their** account at the provider. So the app lets only its users who may
  change that integration start one. It sends `url` only to that user's own browser, as a redirect, and never by
  email or chat, and it doesn't log it.
- **Know the return is its own.** Put a one-time value of the app's own in the return address, tied to the
  person's session, such as `?attempt=4f9c2b`, and check it when they come back. That way a return the app didn't
  start, or another user's, is ignored.
- **Confirm the outcome** through the API, as above, rather than trusting the query alone.
- Approving a connection that is already connected replaces its tokens, and with them the account it signs in as,
  as **Authorize again** does.

## See also

- [Connections](adapters.md#connections): the grants, references, renewal and encryption.
- [API reference: Connections](api-reference.md#connections).
- [Client SDK: Connections](client-sdk.md#connections).
