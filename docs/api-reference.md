# API reference

## Conventions

- The base path is `/api`. Swagger UI is at `/swagger`, with the spec at `/api/swagger.json`.
- Admin endpoints need `Authorization: Bearer <jwt>` from [sign-in](security.md#sign-in), plus the permission listed.
- Partner endpoints need a partner key instead: the key header (`partnerkey` unless renamed, and `partnerkey` always works), `Authorization: Bearer <key>`, or Basic auth. An API gateway set to take tokens needs `Authorization: Bearer <token>` from its login server, and one set to take signed calls needs the body signed with the partner's secret.
- Responses use camelCase property names. Requests are accepted in any casing. Enums are strings, and numbers are accepted too.
- Adapter and partner property sets are lists of `{ "key": "...", "value": "..." }`.

### Errors

| Status | Meaning |
|---|---|
| 400 | Validation failed. The body usually maps an error code to messages, such as `{ "ALREADY_RETRIED": ["..."] }`. A text too long to store is `TOO_LONG`, naming the field and its limit. |
| 401 | Not signed in, or the token has expired |
| 403 | Signed in, but missing the permission |
| 404 | Not found |
| 504 | `DATABASE_TIMED_OUT`: a database query ran past its time limit: the connection's (30 seconds unless the connection string sets another), or a `statement_timeout` set on the database. Asking again takes as long again, so ask for less, such as a shorter time range. PostgreSQL only; SQL Server and MySQL still answer 500. |

### Search queries

Endpoints marked *searchy* accept these parameters.

| Parameter | Example | Meaning |
|---|---|---|
| `filter` | `filter=DocumentId:1:3` | `Field:Rule:Value`, repeatable. The UI uses rule 1 for equals and 4 for contains. |
| `sort` | `sort=StartedOn:2` | `Field:Order`, where 2 is descending |
| `page`, `size` | `page=0&size=25` | Paging. Always send `size`. |
| `lookup` | `lookup=true` | Return an id-to-name map instead of rows |

They return `{ "result": [...], "totalCount": 123 }`.

A `Name:4:` filter ignores case.

### Work that takes long

A `GET` or `POST` that sends `Prefer: respond-async` is answered as usual when it answers within the wait it asks for (`Prefer: respond-async, wait=3`: three seconds if it names none, thirty at most). Otherwise it answers `202 Accepted` with `{ "id": "...", "status": "Running" }` and a `Location` header, and carries on in the background. The admin UI asks this way for the work that can take long: prod's list to bring from and bringing it, bulk retry and its preview, and exporting exchange files. Every other call, the UI's own included, is answered as before.

- It runs as the caller, with ten minutes to get anywhere rather than the database's usual limit (30 seconds unless the connection string sets another). Work that says how far it has got, like a bulk retry, has its ten minutes start again each time it does.
- A node runs at most 10 of them at a time, and 3 of one person's. A read over either waits (`Waiting`) and is asked again from the start once there is a place; a write, which can't be asked twice, goes on.
- Its answer is kept for 30 minutes, for the person who asked only. A file, such as an export's zip, is kept in storage under `background-requests/`; a small answer in the database.

| Endpoint | What it does |
|---|---|
| `GET /api/background` | The caller's background requests, newest first: those running and those finished in the last 30 minutes, at most 20. `status` is `Waiting`, `Running`, `Done`, `Cancelled`, `TimedOut` or `Stopped` (the node running it stopped first). Work that counts its steps also has `done`, `total` and `summary`. `path` starts with the method for anything but a `GET`. |
| `GET /api/background/{id}/result` | The answer as the request would have given it: its status, content type, `Content-Disposition` and body - including what work cancelled part way did before it stopped. Otherwise `409` while it runs, `410` cancelled, `504` timed out, `503` stopped, and `404` once it is no longer kept. |
| `POST /api/background/{id}/link` | `{ url }`: a link that downloads the file it answered with, such as an export's zip, for 10 minutes. Only its owner gets one. |
| `GET /api/background/{id}/file?expires=&seal=` | The file, with no sign-in: the link's seal, made from `Token:Key`, is what opens it, so a browser downloads it the ordinary way, straight to disk. A changed or expired link answers `404`. |
| `DELETE /api/background/{id}` | Cancels it, on whichever node runs it. Work that counts its steps stops after the one it is on and answers with what it did; anything else stops at once, with the database command it is running. |
| `/api/background/hub` | SignalR hub. Sends `changed` with `{ id, status, done, total, summary }` to the owner's connections when one of theirs changes. A browser sends its token as `access_token` in the address, since it can't put a header on a WebSocket. |

## Partner endpoints

| Method and path | Description |
|---|---|
| `POST /api/gateway/{urlName}/async` | Submit to an API gateway. Returns 202 with the exchange id in the `Location` header. |
| `POST /api/gateway/{urlName}/sync` | Submit and wait for the result. Optional `Wait-Period` header. |
| `POST /api/xchanges/{informationTypeIdOrName}` | Legacy API call. Optional `waitresponse` header. |
| `GET /api/xchanges/{exchangeId}` | Legacy result lookup for the calling partner's own exchanges |

A gateway call whose body fails the gateway's or the caller's checks or the answering route's validator, or is broken JSON or XML, is answered `400 { "error": "CHECKS_FAILED", "errors": [...] }`; one its information type's schema refuses is `SCHEMA_MISMATCH`.

See [Entry points](entry-points.md) for status codes.

## Session and account

| Method and path | Permission | Description |
|---|---|---|
| `POST /api/accounts/login` | none | Sign in with a username and password, a Microsoft token, an OpenID Connect code (`{ oidcCode, oidcState }`), or a refresh token (the refresh cookie, or `refreshToken` in the body). Returns `{ jwt }`. |
| `POST /api/accounts/oidcstart` | none | Starts an [OpenID Connect sign-in](security.md#openid-connect): returns `{ url }`, the provider's sign-in address, and sets the cookie the sign-in is finished with. |
| `POST /api/accounts/logout` | none | Deletes the refresh token and clears site data. A client without cookies sends `{ refreshToken }`. |
| `POST /api/accounts/cligrant` | signed in | Signs the bitween CLI in as the caller: `{ codeChallenge }`, the CLI's S256 PKCE challenge. Returns `{ code }`, good for two minutes. The admin UI's `/cli-login` page calls it after the member confirms. |
| `POST /api/accounts/clitoken` | none | The CLI trades that code for a session: `{ code, codeVerifier }`. Returns `{ jwt, refreshToken, email }`. |
| `POST /api/accounts/servicetoken` | none | A service account signs in: `{ token }`, one of its `bwt_` tokens. Returns `{ jwt, expiresIn, id, name }`, with no refresh token: trade the token again when the session ends. Shares the sign-in rate limit; unknown tokens count toward the address's lockout. |
| `GET /api/accounts/connectedapps?accountId=` | signed in; another member's needs `users.view` | The AI apps an account signed in with OAuth: `[{ clientId, name, lastRenewedOn }]`. |
| `POST /api/accounts/disconnectapp` | signed in; another member's needs `users.edit` | `{ clientId, accountId }`: ends that app's sessions. |
| `POST /mcp` | a `bwt_` token or an OAuth access token for `/mcp` | The MCP server, while Settings, MCP is on. See [AI apps (MCP)](mcp.md). |
| `GET /.well-known/oauth-protected-resource/mcp`, `GET /.well-known/oauth-authorization-server` | none | How AI apps sign in to `/mcp` (RFC 9728, RFC 8414). 404 while MCP is off. |
| `POST /api/oauth/register` | none | An app registering itself (RFC 7591): `{ client_name, redirect_uris }`. Shares the sign-in rate limit. |
| `GET /api/oauth/client?client_id=&redirect_uri=`, `POST /api/oauth/grant` | signed in | The Connect page: who's asking, and the member's answer, `{ redirectTo }` with a one-time code or `access_denied`. |
| `POST /api/oauth/token` | none | Form-encoded `authorization_code` (with `code_verifier`) or `refresh_token` grants, for an access token good at `/mcp` and a refresh token. Shares the sign-in rate limit. |
| `GET /api/accounts/profile` | signed in | The current member, roles and permissions |
| `POST /api/accounts/changePassword` | signed in | Change your own password |
| `POST /api/accounts/forgotPassword` | none | `{ email }`. Emails a reset link when the address is a member's; answers the same either way. `400 PASSWORD_RESET_OFF` without a mail server or `Bitween:PublicUrl`. Shares the sign-in rate limit. |
| `POST /api/accounts/passwordLink` | none | `{ token }`, from an invite or reset link. Returns `{ purpose, name, email, expiresOn }`, and changes nothing. `400 LINK_INVALID` once used or expired. |
| `POST /api/accounts/usePasswordLink` | none | `{ token, password }`. Sets the password, spends the link and ends the member's sessions. Returns `{ email }`. |
| `GET /api/settings/config` | none | Sign-in options and theme |
| `GET /api/settings/myversion` | signed in | API version |
| `GET /api/permissions` | signed in | The permission catalogue |

## Connections

All need the global values permissions: `global-values.view` to read, `.create`, `.edit` and `.delete` to change. Secrets come back as `__private__`.

| Method and path | Permission | Description |
|---|---|---|
| `GET /api/connections` | view | Every connection, with its status, the reference settings write, and `usedByCount`: how many things refer to it |
| `GET /api/connections/{id}` | view | One connection, with `usedBy`: each thing that refers to it, as `{ kind, id, name }` |
| `GET /api/connections/redirecturi` | view | `{ redirectUri }`: the address to register at a provider as the redirect URI. `Bitween:PublicUrl` when set, otherwise the address the request came in on |
| `POST /api/connections` | create | `{ name, grant, authorizeUrl, tokenUrl, clientId, clientSecret, scopes, authorizeParameters, tokenAuth, username, password }`; `grant` is `ClientCredentials`, `AuthorizationCode` or `Password` |
| `POST /api/connections/{id}` | edit | The same; a secret sent as `__private__`, or left out, is kept |
| `DELETE /api/connections/{id}` | delete | Refused while settings refer to it |
| `POST /api/connections/{id}/authorize` | edit | Returns `{ url }`, the provider's approval page, and sets the cookie the approval is finished with |
| `POST /api/connections/complete` | edit | `{ code, state }` from the provider's redirect to `/oauth-callback`. Returns `{ id, name }` |
| `POST /api/connections/approve` | edit | For an app signed in as a service account, to have a person of its own approve: `{ name, returnUrl, onBehalfOf }`. Returns `{ url, expiresOn }`, the provider's page to send their browser to. No cookie. `returnUrl` must be on `Bitween.ConnectionReturnUrls`. See [Approving a connection from your own app](connection-approval.md) |
| `GET /oauth-callback` (no `/api`) | none | Where providers send the browser back. An approval an app started (its `state` begins `a.`) is finished here, and the browser is sent on to the app's return address with `result`, `error` and `connection`. Any other approval goes on to the admin UI's page, which calls `complete` |
| `POST /api/connections/{id}/test` | edit | Renews the token now and returns the connection, with `test`: `{ renewed, refreshTokenRotated }` |

## Exchanges

| Method and path | Permission | Description |
|---|---|---|
| `GET /api/xchanges` | `exchanges.view` or `dashboard.view`, or signed in with `lookup=true` | Searchy. See the filters below. `totalCount` stops at 10,001; `count=false` leaves it out, as 0, so the rows come back without waiting for it. A lookup returns at most 100 exchange ids, newest first, each with its information type's name. |
| `GET /api/xchanges/summary` | `exchanges.view` or `dashboard.view` | The search's filters, any status filter ignored, as `counts` per status (`processing`, `success`, `badResponse`, `failed`), each capped at 10,001 like the search's total. With a start date, also `buckets` of when they started and `bucketMinutes`. What isn't worked out within 5 seconds is finished in the background, at most 2 at a time per node and each with up to 10 minutes on the database, and kept 5 minutes: until then its count is `null` or the buckets are empty, and `counting` is `true`. Asking again brings it. One nobody has asked about for 2 minutes when its turn comes is dropped until asked again. |
| `POST /api/xchangequeries` | `exchanges.view` | Turn a question into an Exchanges page filter with AI: `{ question, timeZone }` returns `{ query, answer, notes, model, sent }`. See [Asking your exchanges](configuration.md#asking-your-exchanges). |
| `GET /api/xchanges/statuslist` | `exchanges.view` | Status values for filters |
| `GET /api/xchanges/curl?id=` | `exchanges.view` | The exchange's HTTP requests as curl commands, with a placeholder for every key and password: `sent`, the delivery (with a `reason` instead when it wasn't made by the built-in HTTP handler), and `received`, the API gateway call that brought it in, or null |
| `GET /api/xchanges/retrytree?id=` | `exchanges.view` | The retry chain any attempt belongs to |
| `POST /api/xchanges` | `exchanges.operate` | Send a document in by hand: `{ option: DocumentId or SubscriberId, documentId, subscriberId, data }`. Answers `{ arrivalId }`: its exchanges are the exchange search with `ArrivalId:1:{arrivalId}`. |
| `POST /api/xchanges/{id}/retry` | `exchanges.operate` | `{ reason, reset }` |
| `GET /api/arrivals` | `exchanges.view` | Searchy, with the exchange search's filters: the [arrivals](concepts.md#arrivals) any of whose exchanges match, newest first, each with `kind`, `entryId`, `entryName`, `documentId`, `partnerId`, `receivedOn`, `inputName`, `status` (`Failed`, `BadResponse`, `OnHold`, `Processing`, `Success`, `NoRoute`) and counts of `deliveries`, `failed`, `badResponse`, `processing` and `onHold`. `StatusFilter:1:1` lists arrivals whose every delivery succeeded. An exchange from before arrivals is a row of its own, in its place by date: `kind` `Exchange`, with `xchangeId` set to its id and its subscription as the entry. Refused with `ARRIVALS_NOT_READY` until its index is built, a few minutes after an upgrade. |
| `GET /api/arrivals/{id}` | `exchanges.view` | One arrival, the same way. Its exchanges are the exchange search with `ArrivalId:1:{id}`. |
| `POST /api/xchangeexplanations` | `exchanges.view` | Explain a failed exchange with AI: `{ xchangeId }`, replying with `summary`, `cause`, `fix`, `model`, and `sent` (exactly what went to the provider, masked). Recorded as an `explain-failure` operator action. See [Explaining a failure](configuration.md#explaining-a-failure). |
| `POST /api/xchanges/bulkretrypreview` | `exchanges.operate` | Plan a bulk retry without running it |
| `POST /api/xchanges/bulkretry` | `exchanges.operate` | Run a bulk retry |
| `POST /api/xchanges/export` | `exchanges.view` | The selected exchanges' files as one zip |
| `POST /api/xchanges/export/check` | `exchanges.view` | How many of the selected exchanges are older than storage keeps their files, asked before exporting |
| `POST /api/xchanges/removefiles` | `exchanges.operate` | `{ ids }`, at most 500: deletes their files (input, output, response) from storage now. The exchanges stay, and can't be retried. Returns `{ removed, notFound, busy }`; one still running or waiting for a scheduled retry is left and listed in `busy`. |
| `GET /api/bitweendocs?documentKey=` | `exchanges.view` | Read one of an exchange's files. Other keys are refused. |
| `GET /api/files/{seal}/{key}` | none, the seal | An exchange file for a reader without a login, served as `text/plain` |
| `GET /api/delayedretries` | `exchanges.view` or `dashboard.view` | Searchy. Waiting automatic retries. |
| `POST /api/delayedretries/{id}/runnow` | `exchanges.operate` | Run a waiting retry now |

Exchange search filters, besides ordinary fields such as `SubscriptionId`, `PartnerId` and `DocumentId`. Those take rule 1 (is), 2 (is not) and 9 (is any of, as `SubscriptionId:9:numeric|4|7`). "Is none of" is one rule-2 filter per value. "Is not" keeps the exchanges with no value at all, for example no subscription.

| Filter | Meaning |
|---|---|
| `StatusFilter:1:{n}` | 0 processing, 1 success, 2 bad response, 3 failed. Other values are refused. |
| `LatestOnly:1:true` | Only the newest attempt of each retry chain |
| `ArrivalId:1:{id}` | The exchanges of one arrival. Each exchange row carries its `arrivalId`. |
| `ErrorContains:4:{text}` | The error contains the text, ignoring case |
| `PromotedProperty:4:{key}:{text}` | That key's value contains the text, ignoring case. Without `:{text}` (rule 1), the exchange promoted the key. Send one per property; every one has to hold. |
| `PromotedPropertiesRaw:4:{text}` | A promoted value contains the text, ignoring case |
| `PromotedPropertyKey:1:{key}` | The older form for one property. With `PromotedPropertiesRaw`, the text is looked for in that key's value only. |
| `IsRetry:1:true`, `HasScheduledRetry:1:true`, `Aggregated:1:true` | A retry of another exchange; an automatic retry is booked; rolled up into an aggregation |

Rule 2 turns each of these round except `StatusFilter` and `LatestOnly`: `ErrorContains:2:timeout` is "the error does not contain timeout", and it keeps the exchanges with no error. Each `PromotedProperty` turns round on its own. In the older form, send the key and the text with the same rule, since they turn round together.

Bulk retry takes `{ ids, filters, excludeIds, reason, reset }`. `filters` lists the search's filters, such as `["StatusFilter:1:3", "LatestOnly:1:true"]`, and it replaces `ids` when it holds any. The older `filter` takes the same as one query-string fragment, `filter=StatusFilter:1:3&filter=LatestOnly:1:true`; prefer the list, since a web application firewall can mistake `filter=` in a request body for cross-site scripting and block it. The plan returned by both endpoints lists how many were selected and will be retried, attempts substituted with the end of their chain, and skipped exchanges with reasons, plus `targets`, the attempts that will run. Asked directly, the retry carries out at most `limit` (500) per request, so a larger selection is retried by sending `targets` back as `ids`, `limit` at a time. Asked to carry on in the background ([Work that takes long](#work-that-takes-long)), it takes up to `maxSelection` (500,000) at once, which is also as far as the preview plans, keeping at most 1,000 of its exchanges waiting in the pipeline at a time; `targets` is left empty then. Cancelled part way, its plan's `stoppedAfter` says how many it dealt with. `substitutedCount` and `skippedCount` count all of them; `substituted` and `skipped` name the first `listed` (1,000) of each.

Export takes `{ ids, filters, excludeIds }`, chosen the same way, and streams back a zip (`application/zip`) with a folder per exchange and a `missing.txt` listing files that storage no longer has. At most 500 exchanges go in one zip asked directly, and 50,000 carried on in the background ([Work that takes long](#work-that-takes-long)), as the admin UI asks; a larger selection is refused with `TOO_MANY`, and `export/check` counts against the 50,000. A zip stops taking exchanges once it passes 1 GB, and leaves out any file that would take it past that before reading it; `missing.txt` lists both. A server builds one background export at a time: the next waits its turn, saying so in its progress. The UI downloads it from a link rather than the result: see `/link` below. `export/check` takes the same body and returns `{ count, withoutFiles, keptDays }`: how many exchanges the zip would take, how many of them are older than the bucket's rule keeps files, and that rule's days when one covers them all.

The retry tree returns `{ rootId, nodes, truncated }`. Each node has its id, `retryFor`, promoted properties, times, status, exception, whether it was manual, and any scheduled retry or blocked reason. It stops at 100 levels or 500 attempts.

## Subscriptions

| Method and path | Permission |
|---|---|
| `GET /api/subscriptions` | `subscriptions.view`. Searchy. Adapter properties come back empty, since they hold credentials; read them from `GET /api/subscriptions/{id}`. Each row's `references` names what they referenced instead: `{ globals: [{ setId, keys }], partnerProperties }`, as written in the tokens. On a mirror, `filter=Mirror:1:<fromProd, untested, same, check, different or noTraffic>` keeps the rows prod has too, or those whose test says so; the API and bus gateway lists take it too (see `GET /api/mirror/listed`). |
| `GET /api/subscriptions/{id}` | `subscriptions.view` |
| `POST /api/subscriptions` | `subscriptions.create` |
| `POST /api/subscriptions/{id}` | `subscriptions.edit`. Replaces the whole configuration. See [Then steps](#then-steps). |
| `DELETE /api/subscriptions/{id}` | `subscriptions.delete`. Refused while a gateway, route, Then step or aggregation points at it. Its own Then steps go with it. |
| `POST /api/subscriptions/{id}/pause` | `subscriptions.operate`. Toggles pause, or sets it with `{ "paused": true }` or `false`. |
| `POST /api/subscriptions/{id}/receivenow` | `subscriptions.operate` |
| `POST /api/subscriptions/{id}/clearrunning` | `subscriptions.operate`. Clears a running flag a dead run left behind, so the next scheduled run starts. Refused with `STILL_RUNNING` while the job is running on the node that answers. Audited. Returns `{ id, cleared }`. |
| `POST /api/subscriptions/{id}/aggregatenow` | `subscriptions.operate` |
| `POST /api/subscriptions/{id}/savemapper` | `subscriptions.edit`. `{ mapperId, mapperProperties }` |
| `POST /api/subscriptions/{id}/retryusage` | `subscriptions.view` |
| `POST /api/subscriptions/{id}/resetretryusage` | `subscriptions.operate` |
| `GET /api/subscriptions/runs?subscriptionId=&limit=` | `subscriptions.view` |
| `GET /api/subscriptions/history?subscriptionId=` | `subscriptions.view`. Its versions, newest first: `[{ number, savedOn, savedBy, changed }]`, `changed` naming the settings that differ from the version before. |
| `GET /api/subscriptions/revision?subscriptionId=&number=` | `subscriptions.view`. `{ number, savedOn, configuration }`, the configuration in the shape `GET /api/subscriptions/{id}` answers, secrets as `__private__`. Restoring it is posting it to `POST /api/subscriptions/{id}`. |
| `GET /api/subscriptions/receiveattempts?subscriptionId=&outcome=&offset=&limit=` | `subscriptions.view` |
| `GET /api/subscriptions/bookmark?subscriptionId=` | `subscriptions.view`. `{ value, updatedOn }`: where a receiver that [keeps a bookmark](adapter-contract.md#receivers-that-keep-a-bookmark) last got to; `value` is null when there is none. |
| `POST /api/subscriptions/{id}/forgetbookmark` | `subscriptions.operate`. Forgets it, so the next run starts from the beginning. In the audit trail. |
| `GET /api/subscriptions/sourcepaths?subscriptionId=` | `exchanges.view`. The paths in the last document it received, with their values: what a response or bus gateway subscription it feeds can read. |
| `GET /api/subscriptions/lastruns` | `subscriptions.view`. A scheduled job's row also has its `scheduledJobId`. |
| `GET /api/subscriptions/schedulehealth` | `subscriptions.view`. A scheduled job's row also has its `scheduledJobId`. |
| `GET /api/subscriptioncategories` | `subscriptions.view` |
| `POST /api/subscriptioncategories` | `subscriptions.create` |
| `POST /api/subscriptioncategories/{id}` | `subscriptions.edit` |
| `POST /api/subscriptioncategories/{id}/delete` | `subscriptions.delete` |

### Then steps

A subscription's `then` is the list of what runs after it delivers: `[{ id, name, subscriptionId, subscriptionName, passOn, matchExpression, partnerId, fallback }]`, with `passOn` either `Reply` or `Original`. At most one step is the `fallback`, and it has no `matchExpression`. On a save:

- Left out or `null`, `then` changes nothing, and `responseSubscriptionId` is read the older way: it is the one plain step, so `null` removes it. A list, even empty, replaces the steps. A step whose `id` is one of the subscription's keeps that row and its history; two steps with the same `id` are still two steps.
- A step can define the response subscription it runs as `newSubscription`, created in the same save; that needs `subscriptions.create`.
- `responseSubscriptionId` still works, for clients made before Then steps. It reads as the target of the subscription's only step, when that step passes on the reply, every time, as the delivery's partner; otherwise as `null`. Saving a different one replaces that step. Saving one on a subscription with any other kind of step is refused: change `then` instead.
- Beside a `then` that changes the steps, `responseSubscriptionId` is ignored: a client that edits the steps posts back the link it read. Beside an unchanged `then`, a different `responseSubscriptionId` replaces the plain step: a client that reads a subscription, changes the link and posts it all back. Left out or `null` there, it changes nothing. So send one or the other: a `then` and a link that disagree are read by which of the two differs from what is saved.

A scheduled job that pulls files from S3, created the old way as its subscription; the receiver, data source and schedules go onto the job it becomes the first route of:

```json
{
  "name": "Orders from S3",
  "type": "Receiving",
  "documentId": 3,
  "partnerId": 5,
  "receiverId": "NativeS3Receiver",
  "receiverProperties": [
    { "key": "ServiceUrl", "value": "https://s3.example.com" },
    { "key": "BucketName", "value": "incoming" },
    { "key": "AccessKeyId", "value": "{{globals.s3.accessKeyId}}" },
    { "key": "SecretAccessKey", "value": "{{globals.s3.secretAccessKey}}" }
  ],
  "handlerId": "NativeHttpHandler",
  "handlerProperties": [ { "key": "Url", "value": "{{partner.erpUrl}}/orders" } ],
  "schedules": [ { "recurrence": "Hourly", "days": 0, "hours": 0, "minutes": 15 } ],
  "retryPolicyId": 1,
  "inactive": false
}
```

A subscription bound to a data source also carries `dataSourceId`.

`expectTraffic` asks to be told when the subscription stops receiving exchanges. See [Entry points](entry-points.md#when-traffic-stops). It is replaced like the rest of the configuration, so an update without it removes it.

```json
"expectTraffic": { "everyMinutes": 15, "days": ["Sun", "Mon", "Tue", "Wed", "Thu"], "from": "08:00", "to": "22:00", "timeZone": "Asia/Riyadh" }
```

| Field | Rule |
|---|---|
| `everyMinutes` | Required, 5 to 10080. When a window has hours, no longer than the window. |
| `days` | `Sun` to `Sat`, any case; stored in week order. Null or empty means every day. |
| `from`, `to` | `HH:mm`, both or neither. `to` later than `from`; a window can't run past midnight. |
| `timeZone` | An IANA name such as `Asia/Riyadh`. Null means UTC. |

A value that breaks a rule is refused with a validation error whose message says which. `GET /api/subscriptions/{id}` and the search also return `quietSince`: when the subscription was found quiet, or null. It can't be set through the API.

`notifications` sends through [notification channels](retries-and-alerts.md#subscription-notifications) when the subscription's exchanges finish or it goes quiet. Unlike the rest, leaving it out of an update keeps the stored rows; an empty list clears them.

```json
"notifications": [ { "channelId": 4, "onFailure": true, "onBadResult": false, "onSuccess": false, "onQuiet": true } ]
```

## Adapters and mapping

| Method and path | Permission | Description |
|---|---|---|
| `GET /api/adapters/Catalog?prefix=&startupValues=` | `subscriptions.view` | Every adapter of one kind with its properties. `prefix` is `receivers`, `handlers`, `mappers` or `validators`. Includes adapters published only to the catalog. Each entry of `versionHistory` has `hasSource`, `runtime` and `properties`; the adapter's own `properties` are the current version's. `properties` are the manifest's settings, typed (`name`, `displayName`, `description`, `type`, `required`, `secret`, `default` (never a secret's), `options`, `group`), and null without a manifest. `startupValues=false` leaves the properties out (`startupValues` is null): reading them starts each published adapter, which takes seconds each the first time. |
| `GET /api/adapters/manifest?adapterId=&version=` | `subscriptions.view` | One version's manifest, whole and as published (camel-cased), with sections Bitween does not read kept as written, for hosts that read their own extension sections. `version` left out reads the current one. 404 when the adapter has no manifest, or the version was never published or is withdrawn; the adapter is never started to describe it. |
| `GET /api/adapters?prefix=` | `subscriptions.view` | Adapter ids of one kind |
| `GET /api/adapters/Versioned?prefix=` | `subscriptions.view` | Adapter ids with versions |
| `GET /api/adapters/{id}/GetStartupValues` | `subscriptions.view` | One adapter's properties |
| `GET /api/adapters/{id}/properties` | `subscriptions.view` | |
| `GET /api/adapters/{id}/Metadata` | `subscriptions.view` | A custom adapter's package metadata |
| `GET /api/adapters/source?adapterId=&version=` | `adapter-source.view` | The source files a published version carries, each with its SHA-256 |
| `GET /api/adapters/sourcefile?adapterId=&version=&path=` | `adapter-source.view` | One source file, checked against its manifest hash. Recorded in the audit trail. |
| `GET /api/adapters/versions?adapterId=` | `subscriptions.view` | Every published version of one adapter, with which is current and which are withdrawn |
| `POST /api/adapters/packages?version=&current=&releaseNotes=` | `adapter-source.operate` | Publish a package built by `bitween adapter build`. The body is the zip itself (`application/zip`), up to 200 MB. `version` is `major`, `minor`, `patch` or an exact version, the package's own when empty; `current=true` makes it current; `releaseNotes` replaces the package's own. Returns `{ adapterId, version, current, sha256 }`. A refusal is 400 with `{ field: [message] }`. |
| `POST /api/adapters/promote` | `adapter-source.operate` | Make a published version current: `{ adapterId, version }` |
| `GET /api/marketplace/search?q=&tier=` | `subscriptions.view` | What the registry set under Settings lists: `{ configured, disabled, registry, result: [{ card, installed }], totalCount }`. `configured` is false, and nothing is fetched, when the marketplace is off or has no address. `installed` says what this Bitween has of each: `{ installed, fromRegistry, current, versions }`. |
| `GET /api/marketplace/package?id=` | `subscriptions.view` | One registry package with its versions, the newest version's manifest, and what this Bitween has of it. |
| `POST /api/marketplace/install` | `adapter-source.operate` | Install a version from the registry: `{ id, version, current }`. Every signature is checked first; see [Adapters](adapters.md#installing-from-the-marketplace). Returns `{ adapterId, version, current, sha256, publisher }`. Audited as an `AdapterRelease` with the action `installed`. |
| `GET /api/marketplace/updates` | `subscriptions.view` | What the last registry check found, read from the database: `{ configured, checkedOn, error, adapters: [{ adapterId, current, latest, updateAvailable, newer: [{ version, releaseNotes }], revoked: [{ version, reason, revokedOn }], listed, checkedOn }] }`. See [Updates and revocations](adapters.md#updates-and-revocations). |
| `POST /api/marketplace/check` | `adapter-source.operate` | Ask the registry now rather than waiting for the daily check. Answers as `updates`; a registry that can't be reached is in `error`, not a failure. |
| `GET /api/marketplace/kit?id=&version=` | `subscriptions.view` | A kit's connectors and the parameters it asks for |
| `POST /api/marketplace/kitplan` | `adapter-source.operate` | `{ id, version, name, parameters }`: what installing it would do, as `{ name, ready, applied, lines, problems, warnings, changes }`. Changes nothing. |
| `POST /api/marketplace/register` | `settings.edit` | `{ code }`, a registration code from Simplify9. Needed for private or paid connectors and usage reports; needs `Bitween:SettingsEncryptionKey`. |
| `GET /api/marketplace/licences`, `POST /api/marketplace/refreshlicences` | `subscriptions.view`, `adapter-source.operate` | The licences held, as last fetched; fetch them now |
| `POST /api/marketplace/usage` | `settings.edit` | `{ day, send }`: what the daily usage report says for that day (`yyyy-MM-dd`, yesterday by default), and sends it when `send` is true |
| `POST /api/marketplace/kitinstall` | `adapter-source.operate` | The same, installed: its connectors, then its configuration, as the caller |
| `POST /api/kits/plan?name=&examples=&set=NAME=value` | `adapter-source.operate` | Plan a kit sent as its zip, the request body, as `bitween kit build` writes it, changing nothing. Answers as `kitplan`. With `examples=true`, a required parameter not given takes the kit's example, or a placeholder. The registry calls it on a reference Bitween to check each kit published. |
| `POST /api/adapters/withdraw` | `adapter-source.operate` | Take a published version out of use: `{ adapterId, version }`. It stays listed but can't be pinned or made current. |
| `GET /api/adapterdrafts/languages` | `adapter-source.edit` | Whether each language the editor writes can run on this server |
| `GET /api/adapterdrafts?adapterId=` | `adapter-source.edit` | The editor's drafts, newest first, optionally for one adapter |
| `GET /api/adapterdrafts/{id}` | `adapter-source.edit` | A draft with its files |
| `POST /api/adapterdrafts` | `adapter-source.edit` | Start a draft: `{ name, language, kind, adapterId }`, where `language` is `python`, `node` or `typescript` and `adapterId` comes from the name when left out; or `{ fromAdapterId, fromVersion }`. Returns the draft's id. |
| `POST /api/adapterdrafts/{id}` | `adapter-source.edit` | Save its files: `{ files: { path: content }, baseHash }`. With `baseHash`, the draft's `filesHash` when it was opened, a save made after someone else's is refused with `DRAFT_CHANGED`; without it the save goes through. |
| `DELETE /api/adapterdrafts/{id}` | `adapter-source.edit` | Delete a draft |
| `POST /api/adapterdrafts/{id}/build` | `adapter-source.edit` | Build and check it: `{ settings, buildOnly }` |
| `POST /api/adapterdrafts/{id}/try` | `adapter-source.edit` | Call a command: `{ settings, command, input }` |
| `POST /api/adapterdrafts/{id}/publish` | `adapter-source.operate` | Publish a version, not made current: `{ version, releaseNotes, settings }`. `version` is `major`, `minor`, `patch` (the default) or an exact version. |
| `POST /api/mappingpreviews` | signed in, no permission checked | Preview rules-based mapping |
| `POST /api/mappingchecks` | (`subscriptions.create` or `subscriptions.edit`) and `exchanges.view` | Run unsaved rules on up to 20 of a subscription's exchanges and compare with what each sent: `{ mappingRules, subscriptionId, xchangeIds }`. See [Check against exchanges](mapping.md#check-against-exchanges). |
| `POST /api/entrychecks/save` | `api-gateways.edit`, `bus-gateways.edit` or `subscriptions.edit`, by kind | Save an entry point's checks on their own: `{ entryKind, entryId, checks }` |
| `POST /api/entrychecks` | `api-gateways.view`, `bus-gateways.view` or `subscriptions.view`, by kind | Try a sample against an entry point's checks: `{ entryKind: "apiGateway" \| "busGateway" \| "scheduledJob", entryId, partnerId?, data, checks?, callerChecks? }`. `checks` and `callerChecks` test edits not yet saved. Returns `{ passed, outcomes: [{ from, check, isSchema, passed, errors }] }`. Nothing is saved. See [Checks](entry-points.md#checks). |
| `GET /api/entrypointversions/history?entryKind=…&entryId=…` | `api-gateways.view`, `bus-gateways.view` or `subscriptions.view`, by kind | An entry point's versions, newest first: `[{ number, savedOn, savedBy, changed }]`. A version is recorded after each save that changes its settings, checks, callers or routes; 50 are kept. `changed` names the settings, `callers`, and how many routes were added, removed or changed. |
| `GET /api/entrypointversions/revision?entryKind=…&entryId=…&number=…` | The same | `{ number, savedOn, snapshot, current, restoring }`: the version and the entry point now, each `{ settings, callers, routes }`, and what restoring would change. Secrets are `__private__`. |
| `POST /api/entrypointversions/restore` | `api-gateways.edit`, `bus-gateways.edit` or `subscriptions.edit`, by kind | `{ entryKind, entryId, number }`. Puts the settings, checks, callers and routes back as the version had them, in one transaction, through the ordinary checks, and records it as a new version. Running or off and secrets are kept; a route gone since comes back with a new id. Refused, changing nothing, when something it needs is gone, such as a subscription a route ran. |
| `POST /api/mappingsuggestions` | `subscriptions.create` or `subscriptions.edit` | Generate rules-based mapping rules with AI: `{ mappingRules, sourceDocument, targetDocument, partnerId, refine, instructions }`. See [Generate with AI](mapping.md#generate-with-ai). |
| `POST /api/mappers` | `subscriptions.edit` | Preview a legacy Scriban template |

Adapter descriptions are cached per node. Publishing, promoting or withdrawing through the API clears them on every node; a package published straight to storage shows its old properties for up to a minute.

Publishing a package, promoting, withdrawing, and publishing from a draft are recorded in the audit trail as `AdapterRelease` rows. Drafts are recorded as `AdapterDraft` rows, with a hash of their files rather than the files.

## Gateways

| Method and path | Permission |
|---|---|
| `GET /api/apigateways`, `GET /api/apigateways/{id}` | `api-gateways.view` |
| `GET /api/apigateways/{id}/rejections` | `api-gateways.view`. Calls to the gateway turned away since the answering node started, counted by reason (`not-authenticated`, `not-attached`, `gateway-off`, `no-route`, `rate-limited`, `unknown-gateway`), with the most recent: when, status and caller address. Kept in memory per node. |
| `GET /api/apigateways/attachments?apiGatewayId=&search=&offset=&limit=` | `api-gateways.view`. One row per caller that has a route: the subscription of its answering route, else of its first route that runs, else of its first route. A caller with no route isn't listed. |
| `POST /api/apigateways` | `api-gateways.create`. `{ name, urlName, inactive, authentication?, failureAnswer?, syncAnswers? }`. `authentication` is `{ method: "PartnerKey" \| "Jwt" \| "Signature", keyHeader, issuer, audience, partnerClaim, signatureHeader, signatureScheme, signatureSecretProperty, signatureToleranceSeconds }`, and defaults to partner keys. A `Signature` gateway needs `signatureHeader`, `signatureScheme` (`"TimestampedHmacSha256"` or `"HmacSha256"`) and `signatureSecretProperty`; see [Entry points](entry-points.md#authentication). An empty `keyHeader` uses the one in Settings. `failureAnswer` is `"Accurate"` (the default for a new gateway) or `"Legacy"`. `syncAnswers` is `{ errorDetail, longestWaitSeconds }`, with `errorDetail` `"None"`, `"DestinationAnswer"` or `"FullMessage"`, each `null` to follow Settings; see [Entry points](entry-points.md#async-and-sync). `answers` is `{ noRoute, unanswered }`, each `{ status, body }` or `null` for the default; see [Entry points](entry-points.md#calling-a-gateway). |
| `POST /api/apigateways/{id}` | `api-gateways.edit`. Same body. Leaving `authentication`, `failureAnswer`, `syncAnswers`, `answers` or `checks` out keeps what the gateway has. `checks` is `{ schemaCheck, rules: [{ expression, message }] }`; see [Checks](entry-points.md#checks). The detail (`GET /api/apigateways/{id}`) also lists `callers` and `routes`, each route with its `deliveryTarget` as a job's has it. |
| `DELETE /api/apigateways/{id}` | `api-gateways.delete` |
| `POST /api/apigateways/{id}/addpartner` | `api-gateways.edit`. `{ partnerId, subscriptionId }` or `{ partnerId, newIntegration }`, with optional `syncAnswers` for this partner on this gateway. Makes the partner a caller sending the subscription's type, and adds a route for it alone; its first route answers it. |
| `POST /api/apigateways/{id}/updatepartner` | `api-gateways.edit`. `{ partnerId, subscriptionId, syncAnswers? }`. The route that answers the partner, for it alone, runs this subscription instead. Leaving `syncAnswers` out keeps what the caller has. |
| `POST /api/apigateways/{id}/removepartner` | `api-gateways.edit`. The same as `removecaller`. |
| `POST /api/apigateways/{id}/addcaller`, `/updatecaller` | `api-gateways.edit`. `{ partnerId, documentId, syncAnswers?, answers?, checks? }`. `checks` is `{ schemaCheck: true \| false \| null, rulesMode: "Same" \| "Add" \| "Replace" \| "None", rules }`; null `schemaCheck` does as the gateway does, and left out the caller keeps what it has. A caller's type can't change while a route names it. |
| `POST /api/apigateways/{id}/removecaller` | `api-gateways.edit`. `{ partnerId }`. Takes it off every route; a route left naming no one is removed. |
| `POST /api/apigateways/{id}/addroute` | `api-gateways.edit`. `{ name?, subscriptionId or newIntegration, callers: [partnerId…], answersCaller, inactive, partnerId, matchExpression, fallback }`. A `fallback` route has no `matchExpression`, and a caller has at most one. Empty `callers` is every caller of the subscription's type; `partnerId` is who it runs as, empty for the caller. Returns its id. Refused when a named partner isn't a caller, sends another type, or already has a route answering it, unless `takeAnswer: true`: the other routes answering any of its callers then stop answering, in the same save. |
| `POST /api/apigateways/{id}/updateroute` | `api-gateways.edit`. The same, with `routeId`, except that it needs an existing `subscriptionId`: a new one is made only by `addroute`. A `null` name keeps the current one. |
| `POST /api/apigateways/{id}/removeroute` | `api-gateways.edit`. `{ routeId }` |
| `GET /api/busgateways`, `GET /api/busgateways/{id}` | `bus-gateways.view` |
| `POST /api/busgateways` | `bus-gateways.create`. `{ name, documentId, dataSourceId, endpoint, checks? }`, with `checks` as on an API gateway. |
| `POST /api/busgateways/{id}` | `bus-gateways.edit`. Same body; leaving `checks` out keeps them. |
| `DELETE /api/busgateways/{id}` | `bus-gateways.delete` |
| `POST /api/busgateways/{id}/addroute` | `bus-gateways.edit`. `{ name?, subscriptionId or newIntegration, partnerId, matchExpression, fallback }`. A `fallback` route has no `matchExpression`, and a gateway has at most one. |
| `POST /api/busgateways/{id}/updateroute` | `bus-gateways.edit`. `{ routeId, name?, subscriptionId, partnerId, matchExpression, fallback }`. Leaving `name` out keeps it; `""` clears it. |
| `POST /api/busgateways/{id}/removeroute` | `bus-gateways.edit` |
| `GET /api/scheduledjobs`, `GET /api/scheduledjobs/{id}` | `subscriptions.view`. Every job with its routes, receiver settings left out; one job with its receiver settings, secrets as `__private__`, and each route with its subscription's `mapperId`, `handlerId`, `deliveryTarget`, `responseMessageTypeName`, `then` and `ownMapping`. `deliveryTarget` is where a built-in handler delivers, in a few words (an HTTP host and path, an upload's host and folder, a bucket, a mailbox), never a credential, query string or webhook address; null for a custom handler. |
| `POST /api/scheduledjobs` | `subscriptions.create`. `{ name, documentId, receiverId, receiverVersion?, receiverProperties, dataSourceId?, schedules, inactive, whenNoRoute }`, with `whenNoRoute` `Leave`, `Drop` or `Fail`. A job that is on needs a schedule. Returns its id. |
| `POST /api/scheduledjobs/{id}` | `subscriptions.edit`. Same body; `documentId` can't change. Both take `checks` as an API gateway does; left out, they are kept. |
| `DELETE /api/scheduledjobs/{id}` | `subscriptions.delete`. The job and its routes; their subscriptions stay. |
| `POST /api/scheduledjobs/{id}/receivenow`, `/clearrunning` | `subscriptions.operate` |
| `POST /api/scheduledjobs/{id}/addroute` | `subscriptions.edit`. `{ name?, subscriptionId or newIntegration, namePattern, matchExpression, partnerId, fallback, inactive }`. The subscription is a `Receiving` one of the job's information type. A `fallback` route has no conditions, and a job has at most one. Returns its id. |
| `POST /api/scheduledjobs/{id}/updateroute` | `subscriptions.edit`. The same, with `routeId`. A `null` name keeps the current one. |
| `POST /api/scheduledjobs/{id}/removeroute` | `subscriptions.edit`. `{ routeId }` |

## Data sources

| Method and path | Permission |
|---|---|
| `GET /api/datasources` | `data-sources.view`, or signed in with `lookup=true`. Searchy. |
| `GET /api/datasources/Providers` | `data-sources.view` |
| `GET /api/datasources/{id}` | `data-sources.view` |
| `GET /api/datasources/{id}/telemetry` | `data-sources.view` |
| `POST /api/datasources` | `data-sources.create` |
| `POST /api/datasources/{id}` | `data-sources.edit` |
| `DELETE /api/datasources/{id}` | `data-sources.delete` |
| `POST /api/datasources/{id}/test` | `data-sources.operate` |
| `POST /api/datasources/{id}/inspect` | `data-sources.view`. `{ command: "Discover" \| "GetStats" \| "Describe", arguments }` |
| `GET /api/datasourcestatements`, `GET /api/datasourcestatements/{id}` | `data-source-statements.view` |
| `POST /api/datasourcestatements` | `data-source-statements.create` |
| `POST /api/datasourcestatements/{id}` | `data-source-statements.edit` |
| `DELETE /api/datasourcestatements/{id}` | `data-source-statements.delete` |
| `POST /api/datasourcestatements/{id}/usage` | `data-source-statements.view` |

See [Data sources](data-sources.md) and [Databases](databases.md).

## Configuration

| Method and path | Permission |
|---|---|
| `GET /api/documents`, `GET /api/documents/{id}`, `GET /api/documents/{id}/properties` | `documents.view` |
| `POST /api/documents` | `documents.create` |
| `POST /api/documents/{id}` | `documents.edit` |
| `DELETE /api/documents/{id}` | `documents.delete`. Deletes the type's exchanges with it. Refused while subscriptions or a bus gateway use it. |
| `POST /api/documents/{id}/retire` | `documents.edit`. Takes the type out of use, or puts it back (it toggles), keeping its exchanges. Refused while subscriptions or a bus gateway use it. Returns `{ id, retiredOn }`. |
| `GET /api/partners`, `GET /api/partners/{id}` | `partners.view`. Keys are masked. `{id}` also returns `keysLastUsedOn`: when a gateway last let a call through with each key, by name, to within five minutes. |
| `POST /api/partners` | `partners.create` |
| `POST /api/partners/{id}` | `partners.edit`. Replaces name, properties, login identity and API keys. Leaving `portalAccess` or `syncAnswers` out keeps what the partner has. |
| `DELETE /api/partners/{id}` | `partners.delete` |
| `GET /api/partners/generatekey` | signed in, no permission checked. Returns a random key as text; nothing is stored. |
| `POST /api/partners/{id}/approval` | `partners.edit`. `{ changesNeedApproval }`: whether this partner's own changes wait for approval. |
| `GET /api/partners/{id}/ownmappings` | `partners.view`. The subscriptions the partner has a mapping of their own for, or one waiting. |
| `GET /api/subscriptions/{id}/partnermappings` | `subscriptions.view`. The partners using their own mapping of this subscription. |
| `POST /api/subscriptions/{id}/removepartnermapping` | `subscriptions.edit`. `{ partnerId }`: they get the subscription's mapping again from their next exchange. |
| `GET /api/partnerchanges`, `/count`, `/{id}` | `partner-changes.view`. Partners' mapping changes waiting for approval, oldest first; `?waiting=false` lists the latest decided. |
| `GET /api/partnerchanges/history?subscriptionId=&partnerId=` | `partner-changes.view`. A partner's mapping of one subscription over time, newest first. |
| `POST /api/partnerchanges/{id}/approve`, `/reject`, `/putback` | `partner-changes.operate`. `{ note }`. `putback` puts an earlier version back, at once. |
| `GET /api/partnerpropertychanges/{id}` | `partner-changes.view`. One change to a partner's own properties, secrets not shown. |
| `POST /api/partnerpropertychanges/{id}/approve`, `/reject` | `partner-changes.operate` |
| `GET /api/globaladaptervaluessets`, `GET /api/globaladaptervaluessets/{id}` | `global-values.view` |
| `POST /api/globaladaptervaluessets` | `global-values.create`. `{ id, name, values }` |
| `POST /api/globaladaptervaluessets/{id}` | `global-values.edit` |
| `POST /api/globaladaptervaluessets/{id}/delete` | `global-values.delete`. Refused with `GLOBAL_VALUES_IN_USE` while a subscription or notification channel references the set in a `{{globals.…}}` token. |
| `GET /api/workgroups?name=&offset=&limit=` | `workgroups.view`. Includes live queue metrics. |
| `POST /api/workgroups` | `workgroups.create`. `{ name, busMessageName, options: { rabbitMqOptions: { prefetch, priority } } }` |
| `POST /api/workgroups/{id}` | `workgroups.edit` |
| `POST /api/workgroups/{id}/delete` | `workgroups.delete`. Refused while subscriptions use it. |
| `GET /api/retrypolicies`, `GET /api/retrypolicies/{id}` | `retry-policies.view` |
| `POST /api/retrypolicies` | `retry-policies.create`. `{ name, groups, alertChannelId }`; see [Retry policies](retries-and-alerts.md#retry-policies). An alert names a notification channel; `alertHandlerId` is refused. |
| `POST /api/retrysuggestions` | `subscriptions.view` and `retry-policies.create`. Suggest a retry policy with AI from a subscription's failures: `{ subscriptionId, days }` (1-90, default 30), replying with `name`, `summary`, `groups` (ready for `POST /api/retrypolicies`), `coverage`, `model` and `sent`. Saves nothing. See [Suggesting a policy with AI](retries-and-alerts.md#suggesting-a-policy-with-ai). |
| `POST /api/retrypolicies/{id}` | `retry-policies.edit` |
| `DELETE /api/retrypolicies/{id}` | `retry-policies.delete` |
| `POST /api/retrypolicies/test` | `retry-policies.view` |
| `POST /api/retrypolicies/{id}/usage` | `retry-policies.view` |
| `POST /api/retrypolicies/{id}/attempts` | `retry-policies.view` |
| `POST /api/retrypolicies/{id}/resetusage` | `retry-policies.edit` |
| `POST /api/retrypolicies/{id}/savealertoverride` | `retry-policies.edit`. `{ subscriptionId, groupId, alertMode, alertChannelId }` |
| `GET /api/notificationchannels`, `GET /api/notificationchannels/{id}` | `notifiers.view`. Secret settings come back as `__private__`. |
| `GET /api/notificationchannels?lookup=true` | signed in. Ids and names only, for pickers. |
| `POST /api/notificationchannels` | `notifiers.create`. `{ name, handlerId, handlerProperties, quietMinutes? }`. `quietMinutes` is the channel's own quiet window in minutes (0 to 1440; `0` holds nothing back; empty follows `NotifierQuietMinutes`). |
| `POST /api/notificationchannels/{id}` | `notifiers.edit`. Takes the same body as create, `quietMinutes` included: left out it is cleared. A `__private__` value keeps the stored secret only while the adapter and where it connects stay the same. |
| `POST /api/notificationchannels/{id}/test` | `notifiers.edit`. Sends one made-up notification through the channel as saved. Returns `{ sent, error }`. |
| `DELETE /api/notificationchannels/{id}` | `notifiers.delete`. Refused while anything still uses it: a subscription, a retry policy, a group or an alert override. |
| `GET /api/notifiers`, `GET /api/notifiers/{id}` | `notifiers.view` |
| `POST /api/notifiers` | `notifiers.create` |
| `POST /api/notifiers/{id}` | `notifiers.edit` |
| `DELETE /api/notifiers/{id}` | `notifiers.delete` |
| `GET /api/notifications` | `notifiers.view`. Searchy. Each row has its `channelId` (null for a legacy notifier), whether it was `suppressed` by the quiet window, and the `subscriptionId` and `subscriptionName` it reported. `ChannelId:1:{id}` keeps one channel's sends. |

## Administration

| Method and path | Permission |
|---|---|
| `GET /api/accounts` | `users.view`. Each member carries `lastSignInOn`, `microsoftLinked`, `hasPassword`, and `invite` (`expiresOn`, `emailedOn`, `emailError`) while they are yet to choose a password. |
| `POST /api/accounts` | `users.create`. `{ name, email, password, roleIds }`, or `invite: true` instead of `password`. |
| `POST /api/accounts/{id}/invite` | `users.create`, and every permission the member holds. For a member with no password: returns `{ emailed, emailError, expiresOn, link }`, with `link` only when it wasn't emailed. |
| `POST /api/accounts/{id}` | `users.edit`, or yourself for the display name |
| `POST /api/accounts/{id}/setRoles` | `users.edit` |
| `POST /api/accounts/{id}/setDisabled` | `users.edit` |
| `POST /api/accounts/{id}/setPassword` | `users.edit` |
| `POST /api/accounts/{id}/unlock` | `users.edit` |
| `POST /api/accounts/{id}/remove` | `users.delete` |
| `GET /api/accounts/{id}/partneraccess` | `users.view`. The other partners a partner's person also works for, with their role there. |
| `POST /api/accounts/{id}/setpartneraccess`, `/removepartneraccess` | `users.edit`. Add one or change the role there; take one away. |
| `GET /api/serviceaccounts`, `GET /api/serviceaccounts/{id}` | `service-accounts.view`. Each with its roles and tokens (`shown` is the first 12 characters, never the token). Service accounts aren't in `GET /api/accounts`. |
| `POST /api/serviceaccounts` | `service-accounts.create`. `{ name, roleIds }`; only roles you hold. |
| `POST /api/serviceaccounts/{id}` | `service-accounts.edit`. `{ name, roleIds }` |
| `POST /api/serviceaccounts/{id}/setDisabled` | `service-accounts.edit`. Stops every token, and sessions already open. |
| `POST /api/serviceaccounts/{id}/issueToken` | `service-accounts.create`. `{ name, expiresInDays }` (1 to 365, 90 by default; two active at most). The answer's `token` is the only time it is shown. |
| `POST /api/serviceaccounts/{id}/revokeToken` | `service-accounts.edit`. `{ tokenId }` |
| `DELETE /api/serviceaccounts/{id}` | `service-accounts.delete`. Revokes its tokens. |
| `GET /api/roles`, `GET /api/roles/{id}` | `roles.view` |
| `POST /api/roles` | `roles.create` |
| `POST /api/roles/{id}` | `roles.edit` |
| `DELETE /api/roles/{id}` | `roles.delete` |
| `GET /api/settings` | `settings.view` |
| `GET /api/cluster/nodes` | `settings.view`. Every node as its heartbeat last described it: host, started, last seen, online (seen in the last 90 seconds), version, whether it runs data sources, its adapter runtimes, the leases it holds and the exclusive data sources it owns. |
| `GET /api/settings/about` | `settings.view`. This instance as the answering node sees it: version, node, database, storage, broker, the readiness checks run now, which adapter runtimes and pip/npm the node has, the adapter editor's limits, rate limits and other effective settings from configuration. Never a secret. |
| `POST /api/settings/{key}` | `settings.edit`. `{ value }` |
| `DELETE /api/settings/{key}` | `settings.edit`. Resets to the product default. |
| `POST /api/aichecks` | `settings.edit`. Sends the model in `{ provider, apiKey, model, baseUrl }` a small request, before they're saved; replies `{ model, milliseconds }`, or 400 with the reason. Without `apiKey` it uses the saved key, but only for the provider and address it was saved for. See [AI](configuration.md#ai). |
| `POST /api/aichecks/models` | `settings.edit`. The chat models that provider lists, sorted: `{ models }`, null for a provider that doesn't list them (Azure OpenAI, Amazon Bedrock). Same body and key rule. |
| `GET /api/aichecks/providers` | `settings.view`. The providers Settings, AI offers and how each address is made: `address`, `places`, or a `template` with the `part` to fill in. |
| `GET /api/retention?refresh=` | `settings.view`. What the retention settings do; `refresh=true` reads the bucket's rules again. |
| `GET /api/retention/run` | `settings.view`. Whether the retention job is running, on any server, with when it last started and runs next. Cheap enough to ask every few seconds. |
| `POST /api/retention/preview` | `settings.view`. The same for proposed values, without saving them. |
| `GET /api/audit?offset=&limit=&entityName=&entityKey=&userId=&correlationId=&from=&to=` | `audit.view`. Newest first, `{ result, totalCount }`; `limit` is 20 unless given, at most 200. Each row has `occurredOn`, `userId`, `userDisplayName`, `byServiceAccount`, `via`, `entityName`, `entityKey`, `state`, `changes`, and `correlationId` and `sequence`, which tie together what one save wrote. With `entityName` and `entityKey`, a record's history includes what was saved as part of it: a gateway's callers, a partner's API keys, a subscription's or job's schedules. |
| `GET /api/mirror` | `mirror.view`. Whether this Bitween is a mirror (`target`), prod's address and how it signs in, without calling prod. |
| `GET /api/mirror/prodkinds` | `mirror.view`. How many of prod's items there are of each kind a list page offers to bring, read from prod's lists alone: `subscriptions` by type, with `all`, `apiGateways` and `busGateways`. `error` says why prod couldn't be read. |
| `GET /api/mirror/prod?section=&type=` | `mirror.view`. Prod's items of one kind (`subscriptions`, `apiGateways` or `busGateways`, and of subscriptions only one `type` when it is given), busiest first: each with its `traffic` over the last `days` (`total`, `failed`, `lastOn`, `daily`), a `detail`, its `state` on the staging (`inSync`, `differs`, `missing` or `waiting`) and its id on both. A prod whose release doesn't count traffic answers `days: null` with a `trafficNote`. A prod that can't be reached or is older than r10.0 answers `{ error }`. |
| `POST /api/mirror/bring` | `mirror.operate`. `{ section, keys, apply }`. Brings prod's picked items with what they need to run, as [Prod mirror](prod-mirror.md#bringing-items-from-prod) describes: `pieces`, each with its `state` (`new`, `kept`, `adds`, `waits` or `install`), `why` and `reason`, `needsYou`, and with `apply`, what `failed`. Without `apply` it changes nothing. Refused with `MIRROR_NOT_TARGET` unless the deployment sets `Bitween:Mirror:Target`. |
| `GET /api/mirror/subscription?id=` | `mirror.view`. One of this staging's subscriptions beside prod's of the same name: `onProd`, `prodId`, `used` (the subscription and each item it needs, each with its `part`, `level` (`same`, `faked`, `info`, `check` or `different`), prod's and the staging's side, a `note` and `fields`, then its adapters), `toBring` (what bringing it would bring, as `POST /api/mirror/bring` says it), `needsYou` (each with its `group`: `needsYou`, `fill` for an address, secret or login still to fill in, with the item's `stagingId` and `prodId`, `action` `alerts` when it only sends alerts or `filledIn` for a secret saved as `set-me`, to tick with `POST /api/mirror/filledin` once filled in, or `faked`) and `customAdapters`, the adapters it runs that don't come with Bitween. A prod that can't be read answers `{ error }`. |
| `GET /api/mirror/test?id=` | `mirror.view`. A subscription's test: `state` (`idle`, `taking`, `running`, `queued` while it waits its turn, or `failed` with an `error`), `busy` (other work of the mirror under way), `done` of `total`, prod's arrivals (`families`, `takenOn`, and a `reason` when there are none), how they last ran (`runs`, `ranOn`, `setupError`), `exchanges`, how many exchanges its runs left on staging, and `last`, how the last run went (`verdict`: `same`, `check` or `different`, `ranOn`, and how many arrivals were `same`, `check`, `different` or `notRun`), which a clear keeps. |
| `POST /api/mirror/testtake` | `mirror.operate`. `{ id }`. Starts taking prod's latest arrivals of the subscription in the background, and answers as `GET /api/mirror/test` does. Refused with `MIRROR_NOT_TARGET` unless the deployment sets `Bitween:Mirror:Target`, and with `MIRROR_BUSY` while other work of the mirror runs. |
| `POST /api/mirror/testrun` | `mirror.operate`. `{ id }`. Starts the subscription's test in the background: each arrival sent in on staging the way it came in on prod and compared with prod's. Answers and is refused as `POST /api/mirror/testtake` is. The test stops with an `error` while an address, secret or login it needs is still to fill in. |
| `POST /api/mirror/testclear` | `mirror.operate`. `{ id }`. Removes every exchange the subscription's test made on staging, with its files, and each arrival's results; prod's arrivals stay, and so does `last`. Refused with `MIRROR_BUSY` while the test runs. |
| `GET /api/mirror/listed?section=` | `mirror.view`. This staging's items of one kind (`subscriptions`, `apiGateways` or `busGateways`) that prod has too, by name, read from prod's list: each with its `id`, `key`, a subscription's `type`, and its test's `verdict` (`same`, `check`, `different`, `noTraffic` when prod had none of it to take, or null when not tested) and `ranOn`; a gateway's are those of the subscriptions it leads to that prod has too, with how many were `tested` `of` them; and `custom` when it runs an adapter that doesn't come with Bitween. Also `testing`, the subscription whose test is under way, and `waiting`, those waiting their turn. `error` says why prod couldn't be read. |
| `POST /api/mirror/testmany` | `mirror.operate`. `{ section, ids }`. Starts testing the items one subscription after another in the background (a gateway through the subscriptions it leads to), taking prod's arrivals first where none are, or none were found last time; answers the `subscriptions` it tests. Only those prod has too. Refused with `MIRROR_NOT_TARGET` unless the deployment sets `Bitween:Mirror:Target`, with `MIRROR_NONE` when none of them is on prod, and with `MIRROR_BUSY` while other work of the mirror runs. |
| `POST /api/mirror/filledin` | `mirror.operate`. `{ section, key }`. Says staging's own secrets are in where a bring saved `set-me` on the item, because its adapter can't be saved without them; staging can't see a saved secret. Their to-dos (`action` `filledIn`) close and its tests can run. Answers how many it `closed`. |
| `POST /api/mirror/teststop` | `mirror.operate`. Drops the tests waiting their turn; the one under way finishes. Answers how many were `dropped`. |

## Metrics

Counts kept by the hour. `days` is 1 to 90, 7 when not given.

| Method and path | Permission |
|---|---|
| `GET /api/metrics/overview` | `dashboard.view` |
| `GET /api/metrics/insights` | `dashboard.view`. Configuration that is switched off, unused or out of date. |
| `GET /api/metrics/subscriptions?days=`, `GET /api/metrics/subscription?id=&days=` | `subscriptions.view` |
| `GET /api/metrics/adapters?days=`, `GET /api/metrics/adapter?id=&days=` | `subscriptions.view` |
| `GET /api/metrics/partners?days=` | `partners.view` |
| `GET /api/metrics/nodes` | `settings.view` or `monitoring.view`. What each node did in the last day, and the resident adapters it runs. |

## Partner portal

The `/api/portal/...` endpoints are what the [partner portal](security.md#partner-portal) calls, for a partner's people with the portal permissions. They answer only about that partner.

## Monitoring

| Method and path | Permission |
|---|---|
| `GET /api/ops/summary`, `consumers`, `queues`, `retries`, `deadletters`, `alerts`, `unattendedqueues` | `monitoring.view` or `dashboard.view` |
| `GET /api/ops/background` | `monitoring.view` or `dashboard.view`. The system jobs (automatic retries, exchange retention, receive attempt clean-up, broker deduplication clean-up, exchange status fill): cron, whether scheduled, state, last and next run, running now on any server, and for the [exchange status fill](operations.md#exchange-status-fill) its `progress`: `phase` (`NotStarted`, `Filling`, `BuildingIndex`, `WaitingForQuietHour`, `Rechecking` or `Done`), `percent` of the exchanges' date range filled (100 only when done), `estimatedFinishOn` while filling or waiting to re-check, and `quietHourUtc`. And the outbox: messages waiting for the broker, the oldest, how many after a failed attempt with the last error, and how many sent in the last hour. |
| `GET /api/dashboard/MainInfo` | `dashboard.view` |
| `GET /api/dashboard/ChartsDataPoints` | `dashboard.view` |
| `GET /api/dashboard/XChangesAndSubscriptionsInfo` | `dashboard.view` |
| `GET /api/dashboard/retrysummary` | `dashboard.view`. Retries finished in the last 7 days, and the five failing chains with the most attempts among those retried in the same 7 days. |
| `GET /api/dashboard/failurestoacton` | `dashboard.view`. `{ total }`: failed exchanges nothing has been retried from, the count the exchange search gives for `StatusFilter:1:3` with `LatestOnly:1:true`. Capped like the search: past 10,000 it reports 10,001. |
| `GET /api/ops/deadlettermessages?queue=&count=` | `monitoring.view` and `exchanges.view`. What sits in one dead-letter queue, named as `deadletters` names it. |
| `POST /api/ops/requeuedeadletters` | `monitoring.operate`. `{ queue, count }`: sends them back to be tried again, oldest first; all of them when `count` is left out. |
| `POST /api/ops/deleteunattendedqueues` | `monitoring.operate`. `{ queueNames }`: deletes queues nothing reads, with what they hold. Only names on the current unattended list. |
| `GET /health` | none |
