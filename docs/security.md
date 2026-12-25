# Security

## Sign-in

Bitween supports four ways to sign in.

### Email and password

`POST /api/accounts/login` with `{ "Username": "...", "Password": "..." }`.

- Five wrong passwords from one address lock that address out of the account for 15 minutes, and 20 from anywhere lock the account itself for 15 minutes. Both end by themselves. An administrator can lift the account's lock early with **Unlock** on the member's page under Members, which also clears the address locks on the replica that serves it (`POST /api/accounts/{id}/unlock`). A lock on one address alone doesn't show on that page.
- Disabled accounts cannot sign in.
- Changing your own password checks the old one, and that check is limited as sign-in is: five wrong ones from one address lock the change out for 15 minutes, so a session left open can't be used to guess the password.
- Passwords need at least 8 characters, including an upper-case letter, a lower-case letter, a digit and a symbol. A password given when adding a member follows the same rules; when an administrator sets a new password for an existing member, only the 8-character minimum applies.
- Passwords are hashed with PBKDF2-HMAC-SHA256, 210,000 iterations and a random salt, and compared in constant time. Hashes stored before September 2026 use PBKDF2-SHA1 with 10,000 iterations. They still verify, and each is replaced with the current hash the next time that person signs in with their password.
- With a mail server and a public address, the sign-in page offers **Forgot password?**: see [Invites and password resets](#invites-and-password-resets). Without them, an administrator sets a new password instead.

Turning on the **Microsoft sign-in only** setting disables this method, for Microsoft and OpenID Connect sign-in alike. New accounts are then created without a password.

### Invites and password resets

Account emails go to one person, through the mail server set in **Settings, Mail server** (the one Email channels use), never through a notification channel.

- **Invites.** A member can be added with an invite instead of a password (`POST /api/accounts` with `invite: true`, then `POST /api/accounts/{id}/invite`). They choose their own password from a link that works once, for 48 hours. With a mail server the link is emailed; without one it is handed back once to whoever invited, to pass on. Sending another invite stops the earlier link working. Inviting needs `users.create`, and, as setting a password does, every permission the member holds. On an instance with **Microsoft sign-in only** an invite is an email saying where to sign in, and needs a mail server.
- **Resets.** **Forgot password?** emails a link that works once, for one hour. It needs a mail server and `Bitween:PublicUrl`: a link built on the address a request came in on could be pointed at another site with a forged `Host` header. The answer is the same whether the address has an account or not, and the email is sent after the answer, so neither says who has one. A member gets at most one reset email a minute.
- **Using a link** sets the password, clears a lockout, and ends every session the member had. Every other link they had stops working.
- **Notices.** A member is emailed when their password is changed (by them, by an administrator, or with a reset link) and when their account is locked after 20 wrong passwords.
- Only a SHA-256 hash of each link is stored, so the database can't be used to sign in. `POST /api/accounts/forgotPassword`, `passwordLink` and `usePasswordLink` need no session, and share the sign-in rate limit.

### Microsoft

The sign-in page offers Microsoft once the Azure AD client id, tenant id and redirect URI settings are all set.

1. The browser signs in through an MSAL popup and gets an ID token.
2. It posts `{ "MsToken": "<id token>" }` to `POST /api/accounts/login`.
3. Bitween validates the token's signature and lifetime against Microsoft's published signing keys, and checks that it was issued for this app's client id by the token's own tenant, pinned to the configured tenant when that is a tenant id.
4. It signs in the account bound to the token's Microsoft identity (object id and tenant). An account with none bound yet is found by the token's address, and the identity is bound to it on that first sign-in; after that, another Microsoft identity with the same address is refused.

Accounts are never created automatically. Add each person on the Team page first.

The redirect URI must be `/blank.html` on the Bitween host, such as `https://bitween.example.com/blank.html`, and must be registered on the Azure AD app. Other pages send a cross-origin opener policy that breaks the popup. Bitween logs a warning at startup when the redirect URI does not end in `/blank.html`.

### OpenID Connect

The sign-in page offers any OpenID Connect provider, such as Keycloak, Okta, Entra ID, Google or ADFS, once its **Provider address** (the issuer) and **Client ID** are set under **Settings, Single sign-on (OpenID Connect)**. The button reads "Continue with" the **Button label**, or "single sign-on". It can be offered beside Microsoft and passwords, or alone.

1. `POST /api/accounts/oidcstart` returns the provider's sign-in address, read from its `/.well-known/openid-configuration`, for the authorization code flow with PKCE. The state, nonce and PKCE verifier go in an HttpOnly cookie encrypted with a key derived from `Token:Key`, valid for 10 minutes, so any node can finish a sign-in another started.
2. The provider sends the browser back to `/oidc-callback`, which posts `{ "OidcCode": "...", "OidcState": "..." }` to `POST /api/accounts/login`.
3. Bitween checks the state against the cookie, exchanges the code at the provider's token endpoint itself, with the verifier and, for a confidential client, the **Client secret**, and validates the ID token: its signature against the provider's keys, its issuer, its audience (the client id), its lifetime and its nonce.
4. It signs in the account bound to the token's subject and issuer. An account with none bound is found by the token's `email`, unless the provider says the address isn't verified (`email_verified` false), and the identity is bound on that first sign-in. After that another identity with the same address is refused.

Register `https://<bitween host>/oidc-callback` as the redirect URI at the provider, or set **Redirect URI** when the public address isn't the one requests arrive on. The scopes asked are `openid email profile` unless **Scopes** says otherwise. Accounts are never created automatically.

### Service accounts

A program signs in as a service account (**Administration › Service accounts**) with one of its `bwt_` tokens: `POST /api/accounts/servicetoken` with `{ "token": "bwt_..." }` returns a session like a member's, without a refresh token. It holds one role, like a person. A token lasts 90 days unless issued for another length, up to 365; an account can have two active at once, so one can be replaced without an outage. It is shown only when issued, and only its hash is stored. Disabling the account or revoking the token stops it, and disabling also ends sessions already open. Wrong tokens count against the address they come from, as wrong passwords do.

### Break-glass login (removed)

`POST /api/login` signed in against `Bitween:AdminCredentials` and returned a token with every
permission, without touching the database and with no lockout. It shipped with a working default -
`admin:1234512345`, published in this repository - and neither the current nor the legacy UI ever
called it. A penetration test signed in with it. The endpoint and the setting are gone.

There is now no sign-in that bypasses the database. If the last account holding Administrator loses
the role, no request can restore it and the database has to be repaired directly.

## Tokens and sessions

- Sign-in returns `{ "jwt": "..." }`. Send it as `Authorization: Bearer <jwt>`.
- The JWT is signed with `Token:Key` and carries `Token:Issuer` and `Token:Audience`. It lasts for the **Sign-in session length** setting, 60 minutes by default.
- Sign-in also sets a `refresh_token` cookie that is `HttpOnly`, `Secure` and `SameSite=Lax`, valid for 30 days. Posting to the login endpoint with that cookie and no credentials returns a new JWT and replaces the refresh token. A client without cookies, such as the [bitween CLI](cli.md), sends the token as `refreshToken` in the body instead. Each renewal issues a new refresh token, so the 30 days are a limit on inactivity.
- `POST /api/accounts/logout` deletes the refresh token and tells the browser to clear site data. The JWT stays valid until it expires. A client without cookies sends the refresh token to end in the body; `bitween logout` does.
- The [bitween CLI](cli.md) signs in through the browser: the admin UI's `/cli-login` page asks the signed-in member to confirm, then hands the CLI a one-time code on its loopback (`127.0.0.1`), or shows it to paste. The code is signed with a key derived from `Token:Key`, so any node can redeem it and it can't be used as an access token; it lasts two minutes and is redeemed only with the verifier the CLI kept (PKCE S256). It works for every account, Microsoft-only ones included. An account that must change its password can't confirm until it has.
- AI apps sign in to `/mcp` with OAuth the same way, through the admin UI's **Connect** page (`/oauth/authorize`), or with a service account's token. Their codes are bound to the app and the address it goes back to, and each works once, as the CLI's now do too. What they're given works at `/mcp` alone, renews only for that app, and never renews a browser session. See [AI apps (MCP)](mcp.md).
- An app signed in as a service account with `global-values.edit` can have its own users approve a [connection](adapters.md#connections) without a Bitween session: `POST /api/connections/approve` answers with the provider's page, and `/oauth-callback` finishes it and sends the browser to one of the installation's return addresses (`Bitween.ConnectionReturnUrls`, empty by default). The OAuth state is sealed with a key derived from `Token:Key`, works once and for ten minutes, and nothing secret goes back in the address. It isn't tied to a browser, so the app decides who may start one. See [Approving a connection from your own app](connection-approval.md#security).
- The admin UI signs out after 30 minutes without activity in any tab.
- Permissions are not in the token. They are read from the database on every request, so removing a role takes effect at once.

## Roles and permissions

A permission is written `area.action`. Every account, person or service account, holds exactly one role. To give someone a little more than a built-in role allows, duplicate it under **Roles** and add what they need: a custom role is a whole set, not an add-on. Accounts given several roles before this rule keep them, and those still add up, until someone changes their role; their page then asks for one.

| Group | Area | Actions |
|---|---|---|
| Operate | `exchanges` | view, operate |
| Operate | `monitoring` | view, operate |
| Operate | `dashboard` | view |
| Subscriptions | `subscriptions` | view, create, edit, delete, operate |
| Subscriptions | `partners` | view, create, edit, delete |
| Subscriptions | `partner-changes` | view, operate |
| Subscriptions | `documents` | view, create, edit, delete |
| Subscriptions | `global-values` | view, create, edit, delete |
| Subscriptions | `notifiers` | view, create, edit, delete. Covers notification channels and legacy notifiers. |
| Subscriptions | `api-gateways` | view, create, edit, delete |
| Subscriptions | `bus-gateways` | view, create, edit, delete |
| Configuration | `data-sources` | view, create, edit, delete, operate |
| Configuration | `data-source-statements` | view, create, edit, delete |
| Configuration | `workgroups` | view, create, edit, delete |
| Configuration | `retry-policies` | view, create, edit, delete |
| Administration | `users` | view, create, edit, delete |
| Administration | `service-accounts` | view, create, edit, delete |
| Administration | `roles` | view, create, edit, delete |
| Administration | `settings` | view, edit |
| Administration | `audit` | view |
| Administration | `adapter-source` | view, edit, operate |
| Administration | `mirror` | view, operate |
| Partner portal | `portal-subscriptions` | view |
| Partner portal | `portal-exchanges` | view, operate |
| Partner portal | `portal-exchange-files` | view |
| Partner portal | `portal-exchange-errors` | view |
| Partner portal | `portal-mappings` | view, edit |
| Partner portal | `portal-properties` | view, edit |
| Partner portal | `portal-people` | view, edit |

- `exchanges.operate` covers retrying and resubmitting exchanges, including running a scheduled retry now.
- `monitoring.operate` covers deleting leftover queues nothing reads, with what they hold, and sending dead-lettered messages back to be tried again.
- `subscriptions.operate` covers pause, resume, receive now, roll up now and resetting a retry budget.
- `data-sources.operate` covers testing a connection. `data-source-statements` lets people write SQL for a database without the right to change its credentials.
- `documents` is the information types area.
- `partner-changes` is labelled "Partner changes". `view` covers the changes partners make in the portal, waiting or decided, and a partner's mapping history; `operate` covers approving, rejecting and putting an earlier version back. See [Partner portal](#partner-portal).
- The audit trail has only `view`, because nothing can change it.
- `mirror` is labelled "Prod mirror". `view` covers comparing a staging with the prod it mirrors; `operate` covers bringing prod's items onto it and testing them with prod's traffic. See [Prod mirror](prod-mirror.md).
- `adapter-source` is labelled "Adapter code". `view` covers reading the source a published adapter version carries and comparing versions. `edit` covers the adapter editor's drafts: starting, editing, deleting, building, checking and trying them, which runs their code on the Bitween server. `operate` covers publishing a version, from the editor or as a package through the API, making a version current and withdrawing one. Listing an adapter's versions needs only `subscriptions.view`.

### Built-in roles

| Role | Permissions |
|---|---|
| Administrator | Every permission, including ones added in later versions |
| Member | Every action in the Operate, Subscriptions and Configuration groups |
| Viewer | Only the view actions in those groups |
| Partner viewer | For a partner's people: every view action in the Partner portal group, including new ones as they are added, apart from their people |
| Partner editor | For a partner's people: every action in the Partner portal group, including changing their own mappings, apart from managing their people |
| Partner admin | For a partner's people: every action in the Partner portal group, including inviting and managing their company's people |

Built-in roles cannot be edited or deleted. Custom roles can hold any combination, and cannot be deleted while members hold them. Partner viewer, Partner editor and Partner admin are made on startup where they are missing, so their ids differ between installations; if a custom role already uses the name, it gets " (built-in)" after it.

Bitween refuses to remove, disable or demote the last enabled Administrator. Members cannot disable or remove themselves.

A signed-in request without the needed permission gets HTTP 403. A request that is not signed in, or whose token has expired, gets 401.

`GET /api/permissions` returns the full catalogue with labels and descriptions. `GET /api/accounts/profile` returns the signed-in member's permissions.

### Partner portal

A partner's own people can sign in and see their partner's data, and nothing else.

- **Partner accounts.** On the Members page, choose **A partner's person** when adding someone, and pick the partner. The partner is fixed once the account exists. The list shows who belongs to which partner under **Belongs to**.
- **Partner roles.** The built-in **Partner viewer** is picked for a new partner's person, ready to use. For anything else, create a role and choose **A partner's people** under **Who it's for**. A partner role holds only the Partner portal permissions, and any other role holds none of them. Partner accounts hold only partner roles. Roles you make are shared across partners: the role says what someone may do, and the account's partner says whose data. Only someone who holds the Partner portal permissions, which today means an Administrator, can create partner roles or give them out. A partner's admin can also make roles, for their own company's people only (see **Their own people**); the Roles page shows whose each one is.
- **What they see.** A partner's people use Bitween's own frame with their own sidebar: **Exchanges**, **Subscriptions**, **Your details**, **People** and **Roles**, each shown only to a role that opens it, and none of your pages. Exchanges, Your details, People and Roles are your own Exchanges, Partner, Members and Roles pages, limited to what they may see and do. **Subscriptions** lists what runs for them, with how they are connected and, with `portal-mappings.view`, whose mapping they get; opening one shows your subscription page's steps, read only. Each step says what kind of thing it is (for example "HttpHandler delivers it"), never its settings: no addresses, credentials or adapter properties, and no other subscription or partner they don't already see. After signing in they land on the first of those pages their role opens, usually `/portal`, their Exchanges: Bitween's own list, status counts, filters and exchange drawer, reading only their exchanges through `/api/portal`. They filter by subscription, information type, correlation id, exchange id, promoted property, retries and scheduled retries; not by partner, run or aggregation. The drawer shows the documents, the error and the retry chain, without links into your pages, bulk actions, the volume chart or the AI features. `portal-exchange-files` adds the exchange files and `portal-exchange-errors` adds why an exchange failed. Errors can name addresses and systems on your side, so give that permission with care. The server strips what is yours to know from every row (adapters, storage keys, aggregation and response wiring, retry policy reasons) and refuses filters and sorts on anything else.
- **What they can't reach.** Partner accounts get 403 from every endpoint outside `/api/portal`, apart from signing in and out, their profile, changing their password and opening file links. This is enforced in one place for every kind of token, including `/mcp`. Administrators get 403 from `/api/portal`, because they have no partner.
- **Which exchanges.** An exchange belongs to a partner when it carries that partner's id. Exchanges from before that column existed carry none and don't show in the portal.
- A partner with portal users can't be deleted until they are removed.
- **Retrying.** With `portal-exchanges.operate`, which Partner editor and Partner admin hold, a failed exchange has **Retry**. It runs again with the subscription's current settings and their own mapping and details as they are now, so a fix they just made is used. Only their own failed exchanges, only the latest attempt, and not while a retry policy has one scheduled. Each retry is in the audit trail as made from the partner portal. They can also tick rows, or everything a filter matches, and **Retry selected**: the same rules, up to 10,000 exchanges at a time, carried on in the background at the pipeline's pace, with progress in the header; an exchange that hasn't finished is skipped. Export files and the other bulk actions stay yours.
- **One person, several partners.** A partner's person can also work for other partners, such as one person mapping for DHL Saudi Arabia and DHL UAE. When adding them, **Also works for another partner** adds other partners in the same step, each with the role they hold there; later, **Also works for** on their page under Members adds or changes them. The role is a partner role of yours or that partner's own; only your team adds or removes them, with `users.edit`, and each change is in the audit trail. In the portal they pick which partner they work as under **Working for** in the sidebar; every page, permission and action is then that partner's, with the role they hold there. Each request names the partner it works as, and the server checks they work for it; a partner they don't work for is refused. Their own company's People page lists only the people whose own partner it is.
- **Their own people.** Someone with `portal-people.edit`, such as the built-in **Partner admin**, gets a **People** page in the portal listing their company's people. They invite someone by email, or with a link to pass on when there is no mail server, and can change a person's role, send the invite again, disable and remove them. They can give only partner roles that don't include `portal-people.edit`, and only what they hold themselves. On their **Roles** page they see the partner roles you made, which they can give and duplicate but not change, and they make, change and delete their own. A role they make holds only what they hold, never `portal-people.edit`, and only their company sees it or holds it; another partner's admin can make one of the same name. It goes when their partner is deleted. They can't change their own account, or another of their admins, which only your team can. Only your team makes someone a partner admin, on the Members page. An email already used anywhere in Bitween is refused without saying where.

- **Their own mappings.** A subscription's **Transformation** step holds its mapping wherever the partner is connected: subscriptions that belong to them, API gateways they are attached to, and bus gateway routes that name them. With `portal-mappings.view` they open the mapping in your mapping editor, read only, and can paste a document to preview it. In their preview a partner property they can't see reads as `(hidden)`, never its value. With `portal-mappings.edit` they make their own version of it there, starting from yours, and preview it against one of their recent exchanges. Their version is used for their exchanges only, from the next one on, including retries; everyone else on the same gateway keeps your mapping, and **Go back to ours** deletes theirs. It works for subscriptions that map with the native mapper or don't map at all. Their rules can read the document and the partner properties they can see, but no other partner property or global value that your mapping doesn't already send them, by rule or by `{{globals.…}}` placeholder; saving and previewing refuse it. If your mapping later stops reading a global value theirs reads, theirs is set aside and they get yours until they change it; the portal and the subscription page both say so. Only their rules are kept, never the editor's sample documents. Every change is in the audit trail as **Partner mapping**, in full. The subscription's **Transformation** panel lists the partners with their own mapping, who changed it last and when, with **See rules**, and **Remove** for someone with `subscriptions.edit`, which puts that partner back on your mapping. The partner's page lists the subscriptions they map their own way under **Their own mappings**, and an API gateway's partners and a bus gateway's routes mark each partner that does with **Own mapping**.
- **Their details.** On a partner's page, under **Partner portal**, each property is **Hidden**, **Visible** or **Can edit** for their people. A property you add there starts as Visible; one added any other way, or before this default, stays Hidden until you choose. With `portal-properties.view` they see the visible ones under **Your details** in the portal, which is your partner page with only those properties on it, a secret one without its value; with `portal-properties.edit` they change the values of the ones marked Can edit, and replace a secret one without reading it. They can't add, rename, remove or lock a property, and see nothing else of the page. A change follows the approval switch below, and shows on **Partner changes** like a mapping change. A property they can't see is also one their own mapping can't read, unless your mapping already reads it; making one hidden sets aside a mapping of theirs that reads it, as with global values.
- **Approval.** On a partner's page, **Their changes need our approval** (off by default, needs `partners.edit`) decides what happens when their people save a mapping or choose **Go back to ours**. Off, the change is used from their next exchange. On, it waits and they keep what they have; a newer change replaces the one waiting, and they can take it back. Waiting changes are listed on **Partner changes** in the sidebar, with a count beside it, and on the subscription's Transformation panel. Someone with `partner-changes.operate` opens one beside what the partner gets now and approves it, which uses it from their next exchange, or rejects it with a reason the partner sees. Approving checks the rules again against your mapping as it is then. Turning the switch off doesn't approve what is already waiting.
- **History.** Every change to a partner's mapping is kept, whether it was used at once, approved, rejected or taken back, including removals and versions your team put back. Changes made before this version of Bitween aren't in it. **History** on the subscription's Transformation panel lists them, and **Use this version again** puts an earlier version back at once, for someone with `partner-changes.operate`.

## Partners and API keys

Partners authenticate with an API key, sent in the key header (`partnerkey` unless renamed in Settings or on the gateway, and `partnerkey` is always accepted too), as `Authorization: Bearer <key>`, or as Basic auth with the key's name as username and the key as password. API gateways and the legacy exchange endpoints use it. An API gateway can take tokens from a login server instead. See [Entry points](entry-points.md#authentication).

- Generate a key on the partner page. It is shown once. Afterwards the API returns only its first five characters.
- Keys must be unique. Only a SHA-256 hash of each is stored, with its first five characters.
- Removing a key revokes it immediately.
- Basic auth's password is always the generated key, never one someone chose.

The seeded **SYSTEM** partner has a key named `default`, which can post documents of any information type to `POST /api/xchanges/{informationType}`, which feeds the filter. The value the database is seeded with is published in this repository, and Bitween replaces it at startup:

- A new installation, where `admin@Bitween.systems` is still the only account, gets a random key.
- `Bitween:SystemPartnerKey` (env: `Bitween__SystemPartnerKey`), at least 32 characters and no other partner's key, replaces the published one on any installation.
- An upgraded installation without that setting keeps the published key, so what posts with it doesn't break, and every start logs it. **Replace or remove it**, on the partner's page or with the setting.

Once the key is no longer the published one, the setting does nothing: change the key on the partner's page.

## Secrets

- Adapter properties marked secret are masked as `__private__` in every API response and redacted from the audit trail. Their defaults are withheld from the adapter descriptions the UI reads. A published adapter that doesn't mark its passwords and keys as private has them returned in plain text, so check custom adapters before uploading them. Names are matched ignoring case, as adapters read them, so `password` is masked like `Password`. Sending `__private__` back keeps the stored value only while the adapter and where it connects stay the same, and never when a request names one setting twice in different case.
- A [connection](adapters.md#connections)'s client secret, password, refresh token and access token are encrypted the same way, and are never returned by the API or written to the audit trail. An access token is put into an adapter's settings only as the adapter starts, so none is stored on an exchange.
- The secret settings are the Rebex license key, the OpenID Connect client secret and the mail server password. They are encrypted with AES-256-GCM, using a key derived from `Bitween:SettingsEncryptionKey`. Without that passphrase the value can only come from configuration, and changing the passphrase makes the stored value unreadable.
- Teams and Slack webhook addresses are secret, because anyone who has one can post to the channel.
- A bus gateway's endpoint settings are masked as its data source's settings are: those the data source names as secret, and any with a credential's name (password, token, key and so on). Sending `__private__` back keeps the stored value.
- Partner properties, global values, adapter properties, data source settings, notification channel, notifier and retry alert properties, including passwords, are encrypted in the database with AES-256-GCM when `Bitween:SettingsEncryptionKey` is set, and stored in plain text when it isn't. Values stored before the key was set are encrypted a few minutes after the next start. `Bitween:PreviousSettingsEncryptionKey` still decrypts values while the key is rotated.
- Bitween [won't start](deployment.md#when-bitween-wont-start) when it can't read these with the key it has: a key that isn't set, or isn't the one they were encrypted with. A Helm deployment still has the key in an earlier release: `helm history <release>` lists them and `helm get values <release> --revision <n>` shows one's values. A database backup doesn't help without it, as it is encrypted with the same key. When the key is lost for good, `Bitween:SettingsEncryptionKeyLost=true` lets Bitween start: every value the lost key encrypted shows as empty until it is entered again, and stays stored until then, so it can still be read if the key turns up. Remove the setting once everything is re-entered.

## Exchange files

Exchange files are always written as private objects, so a storage URL doesn't open them. Files written by earlier versions keep the public access they were written with until the bucket deletes them.

- `GET /api/bitweendocs?documentKey=...`, which the UI uses to show file content, needs `exchanges.view`, and only reads a key that is exactly one of an exchange's files.
- Readers without a login use links Bitween serves at `/api/files/{seal}/{storage key}`: aggregation roll-ups, a partner's exchange result, the URLs in the exchange list. Anyone holding a link can read that one file, as with the public URL it replaces, until the bucket deletes the file. The seal can't be forged or moved to another file without `Token:Key`, and changing that key invalidates every link.
- File links have their own rate limit per client address, `Bitween:RateLimits:FileLinksPerMinute`, 60,000 by default, because an aggregation's handler downloads every link in a roll-up.
- On Azure, where the container decides privacy for every file in it, Bitween switches its container to private at startup, keeping its stored access policies. Storage URLs handed out before that stop opening.
- The Settings page checks, every few minutes, whether a file Bitween writes opens straight from the bucket without credentials, and warns when it does, on every provider.
- A roll-up made before Bitween served its own links lists storage URLs. Retrying it swaps each URL of an exchange file for a Bitween link, so the handler still gets every file.

## Data sources

Data sources open connections to customers' brokers and databases, so they only run on nodes with `Bitween__BusProvidersEnabled` set.

- Their settings are masked in responses, and encrypted at rest as other credentials are (see [Secrets](#secrets)).
- Anyone with `data-sources.view` can browse a database's catalogue and see the login's privileges.
- Saving or testing an Oracle statement runs `DBMS_SQL.PARSE`, which executes DDL. Connect Oracle sources with a login that has no DDL rights.
- SQL only comes from named statements, and every value is bound as a parameter, unless a data source turns on `AllowAdHocSql`.

## HTTP hardening

Every response carries these headers.

| Header | Value |
|---|---|
| `X-Frame-Options` | `DENY` |
| `X-Content-Type-Options` | `nosniff` |
| `Referrer-Policy` | `strict-origin-when-cross-origin` |
| `X-Permitted-Cross-Domain-Policies` | `none` |
| `Cross-Origin-Opener-Policy` | `same-origin-allow-popups`, or `unsafe-none` on `/blank.html` so the Microsoft popup works |
| `Content-Security-Policy` | Scripts from the same origin only, inline styles allowed, Microsoft sign-in allowed for connections, frames and forms, and no framing by other sites. Not sent under `/swagger`. |

- JSON responses carry `Cache-Control: no-store`. Hashed UI assets are cached for a year, and `index.html` is always revalidated.
  A response its handler already marked `no-store` keeps it, such as the pages of the
  [connection-approval callback](connection-approval.md#security), which also send `Referrer-Policy: no-referrer`.
- CORS is closed unless `Bitween:CorsOrigins` lists origins, which are then allowed with credentials.
- Request bodies are limited to 50 MB.
- Requests are rate limited: 10 sign-in requests a minute from one address, 600 other requests a minute for an account (for an address, when not signed in), and 60,000 [file links](#exchange-files) a minute from one address. Past it the answer is 429. `Bitween:RateLimits` (`SignInPerMinute`, `RequestsPerMinute`, `FileLinksPerMinute`) changes the numbers. The address is read from `X-Forwarded-For` as the nearest proxy wrote it; when clients can also reach Bitween directly, name your proxies in `Bitween:TrustedProxies`.
- Responses are gzip-compressed, including over HTTPS.

## Audit trail

Bitween records every change to configuration: subscriptions, scheduled jobs and their schedules, categories, partners and API keys, partners' own mappings, information types, gateways, routes and their callers, connections, data sources and their statements, service account tokens, work groups, retry policies and alert overrides, notification channels, notifiers, global value sets, settings, accounts, roles and role assignments.

Each entry holds the time, the member, the entity and its key, whether it was added, modified or deleted, and the old and new value of each changed property. Entries from one save share a correlation id. Adapter properties, partner properties, global values, data source settings, API key values, passwords and secret settings are redacted. Exchanges and other runtime records are not audited. Reading an adapter's source is: each file read is an `AdapterSourceAccess` entry with the adapter, version and file. So are the adapter editor's drafts, each save recorded by a hash of its files rather than the code, and every version published, made current or withdrawn from Bitween (`AdapterRelease`). Operations that change what Bitween does without changing its configuration are recorded as `OperatorAction` entries naming what was done to what: retrying an exchange, a bulk retry, exporting exchange files, running a scheduled retry now, requeueing dead letters and deleting unattended queues. A sign-in with a password, Microsoft, OpenID Connect or the CLI sets the member's `LastSignInOn`, which is in the trail as a change to the account; a session renewing itself doesn't.

The trail is written in the same transaction as the change, and no API edits or deletes it. Browse it on the Audit trail page or with `GET /api/audit`.

## Production checklist

1. Set `Bitween__InitialAdminPassword` when installing; a new installation refuses to start
   without it ([details](configuration.md#bitweeninitialadminpassword-on-a-new-installation)). On an
   existing one still using the published default password, set it too, or change that password
   yourself: until then, whoever signs in with it first chooses the new one.
2. On an installation upgraded from an earlier version, replace or remove the SYSTEM partner's
   API key, or set `Bitween__SystemPartnerKey` ([details](#partners-and-api-keys)).
3. Set `Token__Key` to a long random secret, and choose your own `Token__Issuer` and `Token__Audience`.
4. Set `Bitween__SettingsEncryptionKey`, so credentials are encrypted at rest, and before saving a Rebex license key or an OpenID Connect client secret.
5. Give the chart's Ingress a TLS entry for its host, so file links are built on an https address, and treat roll-ups and exchange results as holding the files themselves: a link opens its file without a login. Over plain http a link and its file can be read on the way.
6. Serve Bitween over HTTPS. The refresh cookie is always marked `Secure`.
7. Connect data sources with least-privilege logins, and never with DDL rights on Oracle.
8. Keep the chart's read-only root file system (`securityContext.readOnlyRootFilesystem`, on by default), and connect to MySQL over TLS (required by default).
9. Keep **Return addresses for apps** (`Bitween.ConnectionReturnUrls`) to the https pages of apps you trust, as narrow as they allow; leave it empty if no app approves connections.
10. Review [Known limitations](caveats.md#security).
