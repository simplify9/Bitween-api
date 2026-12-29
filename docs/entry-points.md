# Entry points

Every exchange starts at one of these entry points, and all of them lead into the same [pipeline](exchange-pipeline.md).

| Entry point | Subscription type | Runs the validator | Honours pause |
|---|---|---|---|
| API gateway | `GatewayApiCall` | Yes | No |
| Bus gateway route | `BusGateway` | Yes, in its delivery | Yes |
| Bus message to an internal subscription | `Internal` | No | Yes |
| Scheduled job | `Receiving` | Yes, in its delivery | No |
| Aggregation | `Aggregation` | No | No |
| Legacy API call | `ApiCall` | Yes | No |
| Exchange created by hand | Any | No | No |

## API gateways

An API gateway gives partners one HTTP endpoint. It has **callers**, the partners allowed to call it, and **routes**, which say what a call runs.

- **A caller** is a partner and the information type its calls carry. The type decides how a call is read: its schema check, [duplicate](concepts.md#duplicates) detection, file extension and route conditions.
- **A route** runs one API gateway subscription of its callers' type. It has:
  - **callers**: the partners it is for, or none for every caller of its subscription's type;
  - a **condition** over the call's promoted properties, optional;
  - **answers the caller**: its result is what a `/sync` call from its callers gets back. At most one route answers each caller; a route can take the answer from another in one save;
  - **runs as**: whose `{{partner.…}}` values it runs with. Empty runs as the caller;
  - **off**: kept, but runs nothing.

One call runs every route for its caller whose condition it meets, side by side, under one [arrival](concepts.md). So one call can reach several systems, each with its own mapping.

### Setting one up

1. Create the gateway with a name and a URL name. The URL name must be lowercase letters and digits, optionally separated by single `-` or `_` characters.
2. On the gateway's page, under **Callers**, add each partner allowed to call it, with the information type it sends.
3. On the canvas, **Add route**: pick or create the API gateway subscription it runs, which callers it is for, whether it answers them, and an optional condition. Add more routes to run beside it.
4. Give the partner a way to prove who it is: an API key on its partner page, or its login server identity if the gateway takes tokens. See [Authentication](#authentication).
5. Activate the subscription.

The older attach-partner endpoints still work: attaching a partner adds it as a caller with a route of its own that answers it.

### Calling a gateway

```bash
curl -X POST "https://bitween.example.com/api/gateway/orders/async" \
  -H "partnerkey: <partner API key>" \
  -H "Content-Type: application/json" \
  -d '{"order": {"id": "SO-1001"}}'
```

The body is read as text and stored as the input file, named `{urlName}.json`. The exchange gets the reference `partnerkey: <key name>`, or `jwt: <identity>` on a gateway that takes tokens.

Bitween checks each call in this order.

| Check | Response when it fails |
|---|---|
| A gateway with this URL name exists | 404 |
| The caller proves who it is the way the gateway asks. See [Authentication](#authentication) | 401 |
| That partner is a caller of this gateway | 401 |
| The gateway is active | 503, saying the gateway is deactivated |
| The body matches its information type's schema, unless the gateway or the caller switched it off. See [Checks](#checks) | 400 `SCHEMA_MISMATCH` |
| The body meets the gateway's rules, as the caller has them | 400 `CHECKS_FAILED`, with each rule's message |
| Some route runs: active, for this caller, of its type, its condition met, or else the caller's fallback route | The gateway's no-route answer, 422 `{"error":"NO_ROUTE"}` by default |
| The validator of the route that answers the caller accepts the body | Validation error |

Every route's validator also runs in its own delivery, the answering route's included: one that refuses the body fails that delivery only, and the rest still deliver.

A **fallback route** takes only the calls no other route of their caller took. A caller has at most one, and it has no condition of its own; it can be the route that answers the caller. To make one, tick **Fallback** in the route's panel on the gateway's canvas.

A call no route takes is still kept as an arrival, with nothing under it, so it shows in Exchanges. It counts as turned away (`no-route`) only when the answer is an error code.

A `/sync` call whose routes ran but none answers its caller is answered at once with the gateway's unanswered answer, 202 with the exchange id by default; its routes still run. Both answers are a status and an optional body, set on the gateway and overridden per caller, for example 200 `{"accepted":false}`.

An inactive route's subscription is skipped, and pausing a subscription doesn't hold gateway calls.

A payload its information type drops as a [duplicate](concepts.md#duplicates) is answered with the
exchange it repeats, and the header `Bitween-Duplicate-Of`.

Deactivation is checked after authorization on purpose, so only callers learn that the gateway exists.

## Checks

What arrives is checked in layers, before any route runs:

| Level | What it checks | Set on |
|---|---|---|
| Information type | Its schema: JSON Schema or XSD | The information type |
| Entry point | Rules everything arriving at it must meet; the schema on or off | The API gateway, bus gateway or scheduled job |
| Caller | Its own rules over the gateway's: the gateway's (**Same**), the gateway's and its own (**Add**), its own instead (**Replace**), or none (**None**); the schema on or off for its calls | The caller, on an API gateway |
| Route | Its subscription's validator | The subscription |

A **rule** is a condition built like a route's filter, and the message the sender is told when a document doesn't meet it, for example "currency is one of USD", "Only USD is accepted". A rule a document can't be read for doesn't pass.

Where a refusal shows:

- **API gateway:** at the door, while the caller waits: 400 `SCHEMA_MISMATCH` or `CHECKS_FAILED`, counted under the gateway's turned-away calls (`schema`, `checks`). Nothing is delivered. The validator of the route that answers the caller also runs at the door, as before. A body that can't be read meets no rule.
- **Bus gateway and scheduled job:** nobody is on the line, so each delivery the message or item started fails, with `Refused by checks:` and every rule it didn't meet. It can be retried once the rule or the data is fixed.
- **Route:** its subscription's validator fails that delivery only.

The schema is on for every entry point unless switched off. Switching it off, for an entry point or a caller, lets in documents the schema refuses, so other partners on the same type are still checked; the change is kept in History. A routing exchange isn't checked itself: each gateway it reaches checks the deliveries it starts. What no route started - internal subscriptions run by type, exchanges made by hand, and any made before this version - is checked against the schema, as before.

`POST /api/entrychecks` tries a sample document against an entry point's checks, unsaved edits included, and says how each check went and where it comes from. See the [API reference](api-reference.md).

### Authentication

Each gateway decides how callers prove who they are, in its **How partners call it** card. A partner can't pick another way.

**API keys** are the default. The partner sends a key issued on its partner page, in any one of these.

| Where | What |
|---|---|
| The key header | The key |
| `partnerkey` header | The key. Always accepted, whatever the key header is called |
| `Authorization: Bearer` | The key |
| Basic auth | Username: the key's name. Password: the key |

The key header is `partnerkey` unless renamed. Set the name for every gateway in **Settings → API behavior**, or give one gateway its own in its **How partners call it** card. A gateway's own name replaces the system-wide one there. Renaming it cuts off partners sending the previous name, so the gateway page asks first.

A key whose name contains a colon can't be sent as Basic auth.

**Tokens from a login server (JWT).** The partner sends `Authorization: Bearer <token>`, signed by the login server the gateway trusts. Bitween checks that:

- the signature matches a public key published at `{login server}/.well-known/openid-configuration`
- `iss` is the gateway's login server and `aud` is its audience
- `exp` has not passed

The claim named in the gateway's partner claim, `sub` unless set, must equal a partner's **login server identity**, set on the partner page. Identities are unique.

- A gateway that takes tokens refuses API keys, and a gateway that takes keys refuses tokens.
- The login server must be an `https://` address. `http://localhost` is allowed for trying it out locally.
- If the login server can't be reached, calls get 401 and the log says why. Bitween waits at most 10 seconds for it.
- Keys are cached. A key the login server stops publishing is refused as soon as Bitween reads the new list.

**Signed calls (webhooks).** For senders that can't send a key or a token, only sign what they send, as most webhook senders do. The gateway names:

- the **signature header** the signature comes in
- the **format**:
  - `TimestampedHmacSha256`: the header is `t=<unix seconds>,v1=<hex>`, the hex being HMAC-SHA256 of `{t}.{body}`. A `t` further from now than the **tolerance** (300 seconds unless set) is refused. Several `v1` parts are allowed, for a sender rotating its secret; one matching is enough. A `t` in milliseconds is read as such.
  - `HmacSha256`: the header is HMAC-SHA256 of the body, in hex or base64, optionally after `sha256=`.
- the **secret property**: the partner property holding the secret the sender signs with. Mark it secret on the partner page.

The caller is the partner whose secret makes the signature, so each sender gets a partner of its own with its own secret. The signature is checked over the exact bytes received, and the exchange's input is that body.

- A signed gateway refuses keys and tokens, and key and token gateways ignore signatures.
- A missing, wrong or stale signature gets 401. Some senders switch their webhook off after a 401, so check a new setup with one test call before relying on it.
- Two callers holding the same secret can't be told apart, so their calls are refused and the log says so.

### Async and sync

`/async` returns `202 Accepted` as soon as the exchange is stored, with the exchange id in the `Location` header and no body.

`/sync` waits for the result and then responds as follows.

| Outcome | Response |
|---|---|
| Success with no response body | `200` with the exchange id |
| Success with a response | `200` with the response body and its content type |
| Bad response | `400` with the response body. A destination's `408` or `429` isn't one: it counts as a failure, below. |
| Failure | Depends on the gateway's failure answer, below |
| Wait ended before a result | `202` with the exchange id in the `Location` header |

Every answer that has an exchange, async or sync, also names it in the header `Bitween-Exchange-Id`: a sync answer's body is the destination's response, so the header is how a caller tells which exchange it was.

What a failure answers is set per gateway (`failureAnswer` in the API and in `bitween apply`). The gateway's page lists what `/sync` answers under its URLs. A gateway still on `Legacy` shows **Switch to clear answers** there, and **More actions** › **Answer failed deliveries with 400** goes back.

| Setting | Failure, a retry scheduled | Failure, the message couldn't be mapped | Failure, no retry |
|---|---|---|---|
| `Accurate` | `202` with `{ exchangeId, status: "retrying", nextAttemptOn }`, or `status: "held"` with an `error` when the destination is past its retry budget | `422` with `{ exchangeId, status: "failed", error }` | `502` with `{ exchangeId, status: "failed", error }` |
| `Legacy` | `400` with ASP.NET's default Bad Request body, no detail | the same | the same |

With `Accurate`, **Error in failed answers** decides what the `202`, `422` and `502` bodies say about the error, as `detail`:

| Choice | `errorDetail` | `detail` |
|---|---|---|
| Not included (the default) | `None` | None. The partner quotes the exchange id and asks. |
| What the destination answered | `DestinationAnswer` | Only what the destination said, as its status and its own error body, for example `500: InternalServerError: {"message":"Customer not found"}`, or that it couldn't be reached (`https://orders.example did not answer within 30 seconds.`). Any other failure, a mapping error among them, has no `detail`. This covers the built-in HTTP handler. |
| Full error message | `FullMessage` | The message of any error, inner exceptions' too, as staff read it on the exchange, without the stack trace or the exceptions' type names. A mapping error's message repeats the document it rendered, with partner and global values written in: values marked secret on the partner or in global values are replaced with `••••`, and other values are shown as they are. Choosing it on a page asks first. |

`detail` is cut at 4000 characters. The destination's answer can name its address and repeat what it was sent, which is why nothing is included by default. The full error stays on the exchange either way.

**Error in failed answers** and **Longest sync wait** can each be set at four levels. The most specific level that sets a value wins, and an empty value follows the level above:

| Level | Where | API |
|---|---|---|
| A partner on one gateway | The gateway's page, the pencil on the partner's row | `syncAnswers` on `addpartner` and `updatepartner` |
| A partner, on every gateway | The partner's page, **Sync gateway calls** | `syncAnswers` on `POST /api/partners/{id}` |
| A gateway | The gateway's page, under **What /sync answers** | `syncAnswers` on the gateway |
| Everything else | Settings, API behavior | `Bitween.SyncErrorDetail`, `Bitween.MaxResponseWaitSeconds` |

`syncAnswers` is `{ errorDetail, longestWaitSeconds }`, each `null` to follow the level above, and `bitween apply` carries it for gateways and partners. A level replaces the ones above it rather than being capped by them, so a partner can wait longer than Settings say, within 1 to 900 seconds. The error is only shared on a gateway answering `Accurate`.

Gateways created before the setting existed answer `Legacy`, as they always did; new ones answer `Accurate` unless created with `Legacy`. Legacy tells the caller its request was wrong even when the destination was down and Bitween will deliver the message by retry minutes later, so a caller that acts on the 400 (cancels the order, sends a corrected one) and then sees the message delivered anyway is working from a false answer. With `Accurate`, a `202` means Bitween has the message and will deliver it again: sending it again would make a second one.

The call is answered as soon as the exchange's result is saved: the worker that saved it tells the node holding the call, directly or by a broadcast over RabbitMQ, and the answer comes from that signal. As a backstop, for a signal lost to a restart or a worker on an earlier version that sends none, Bitween also checks the database 2 seconds after the call and every 5 seconds after that. A call that repeats an earlier one, by its `Idempotency-Key` or as a dropped duplicate, gets that exchange's result, checked at once and then polled after 1, 1, 2, 3 and 5 seconds, then every 8.

`Wait-Period` sets the longest wait in seconds: 120 when absent, and never more than the **Longest sync wait** that applies to the call, from the levels above (300 by default). When the wait ends before a result, the answer is `202` with the exchange id in the `Location` header. A proxy or load balancer in front of Bitween has to allow at least that long, or it ends the call first.

## Bus gateways

A bus gateway receives documents published to Bitween's internal RabbitMQ bus, or read from a queue on a customer's own RabbitMQ or Amazon SQS broker. This section covers the internal bus. For a customer's broker, see [External brokers](external-brokers.md); routes behave the same way.

### Setting one up

1. On the information type, turn on **Available on the message bus** and set the **bus message type name**. Every instance starts consuming that message type.
2. Create a bus gateway for the information type. Its information type cannot be changed later.
3. Add routes. Each route has:
   - an optional **match expression** over the payload, where none means every message matches;
   - an optional **partner**, whose properties fill `{{partner.KEY}}` tokens;
   - a **bus gateway subscription** of the same information type to run.

   To make a route the gateway's fallback, tick **Fallback** in its panel. Its match expression goes, and the canvas draws it last, as **Otherwise**.

Every matching route runs, so one message can start several pipelines. Deactivating a gateway stops its routes from matching without deleting them.

A message reaches only the routes set up on the source it came from:

- **From a customer's broker:** the routes of the gateway reading that endpoint, and nothing else.
- **On the internal bus:** the routes of every gateway of the type that reads the internal bus, and the internal (legacy) subscriptions of the type.

So two gateways for one information type, one on the internal bus and one on a broker, never run each other's routes.

### Publishing a message

Publish the raw document as the message body under the bus message type name through the SimplyWorks bus, for example with `IPublish.Publish("order-created", json)` from another SimplyWorks service. The bus request context's correlation id becomes the exchange's correlation id.

### What happens to the message

The message becomes an [arrival](concepts.md#arrivals) and a document-level exchange. The filter then creates one exchange per matching route and per matching internal subscription, all under the same arrival. A gateway's **fallback route** takes the message only when none of the gateway's other routes did; a gateway has at most one, with no filter of its own. When the information type has **Disregard unfiltered messages** on, the filter runs straight away instead, and only the matching exchanges are stored.

### Chaining

Setting a subscription's response message type name publishes its handler's response to the bus. When that name belongs to a bus-enabled information type, the response arrives as a new document that bus gateway routes can pick up. The Flow map page draws these chains and flags loops.

The route's subscription can read values from the original document, the input of the exchange that delivered, as `{{source.PATH}}`, the way a response subscription can. See [Response routing](exchange-pipeline.md#6-response-routing).

## Scheduled jobs

A scheduled job pulls data with a receiver adapter on a schedule, and sends each item it picks up to its **routes**. To poll a database, see [Databases](databases.md#receiving-rows). Each run does the following.

1. Skips the run if the job is off, or already running on any instance.
2. Moves the next run time forward, whatever happens next.
3. Starts the receiver with its properties, after resolving `{{globals...}}` tokens. Partner tokens are not resolved in the receiver's own properties.
4. Lists the available items. For each item, it finds the routes that take it, records one arrival, creates one exchange per route, and only then deletes or moves the item at the source.
5. Records a receive attempt: *Received*, *No new data* or *Failed*, with the ids of the exchanges created and the names of items no route took.
6. Resets or increments the job's consecutive failure count.

A job reads one information type. Each route runs a scheduled job's (`Receiving`) subscription of that type, and takes an item when it meets both of these:

| Condition | Reads | Example |
|---|---|---|
| **Name pattern** | The item's name: the file name for SFTP, FTP, S3 and Azure Blob, the subject for email. `*` is any run of characters, `?` one; case is ignored. HTTP and database items have no useful name. | `returns_*` |
| **Condition** | The item's promoted properties. CSV information types have none. | `status = DELIVERED` |

An item goes to every route it meets, side by side. A route can run as a partner (**Runs as**): its exchanges then belong to that partner, `{{partner.KEY}}` tokens in the mapper's and handler's properties are filled from its properties, and the partner's own mapping is used.

**The partner of each item.** Instead of one partner, **Runs as** can be **The partner that matches the item**: the one whose property, say `VesselId`, equals a promoted property of the item, say `vesselId`, ignoring case and spaces around it. One route then serves every partner, and a new partner needs nothing but its own properties. The match is a condition of the route: an item no partner matches isn't taken, so it goes to the fallback or to what the job does when no route matches. An item two partners match isn't taken either, and the run fails, naming both. A fallback route can't find its partner this way.

**Fallback route.** A route marked as the fallback takes only the items no other route took. A job has at most one, and it has no conditions of its own.

**When no route matches.** Without a fallback, the job's setting decides what happens to an item no route takes:

| Setting | Files | Database, HTTP, email |
|---|---|---|
| **Leave** (default) | Stays at the source; the run shows it | Skipped; the run shows it |
| **Drop** | Deleted at the source, recorded as an arrival with no route | Skipped, recorded the same |
| **Fail the run** | Stays at the source; the run fails | Skipped; the run fails |

Receivers that read forward, such as database cursors and email bookmarks, can't leave an item behind: they move past it either way.

If one item can't be read or submitted, it is left at the source and the run is recorded as failed, while the other items go through. An item is deleted only after its exchanges exist, so a failure never loses an item. An item can be received twice if deleting it at the source fails.

**On screen.** A job's page is a canvas, like a gateway's: the source on the left, every route branching off it, the fallback last as **Otherwise**. A route's panel has its name pattern, labelled **File name** or **Email subject** after the receiver, its filter, **Runs as**, **Fallback** and **Runs**. With nothing selected, the job's panels are **Source**, **Schedule**, **When no route matches**, **Runs**, where each item shows the route it went to and items no route took are listed, and **History**. The subscriptions its routes run open on the subscription page.

A job has no pause: it is on or off. **Receive now** runs it once, immediately, without changing its schedule. See [Scheduling](scheduling.md) for schedules, run history and schedule health.

**Jobs made before routes.** Each was a `Receiving` subscription. It became a job under the same id, with that subscription as its first route and its partner, if it had one, as that route's Runs as. The subscription endpoints still create, read, update and delete a job through its subscription: its receiver, data source and schedules go to and come from the job. Deleting the subscription deletes a job that runs only it. The jobs' own endpoints are under `/api/scheduledjobs`; see [API reference](api-reference.md).

## Aggregations

An aggregation rolls finished exchanges of one subscription into a single exchange on a schedule. See [Aggregation](exchange-pipeline.md#aggregation). **Roll up now** runs it immediately.

## Internal subscriptions (legacy)

An internal subscription runs for every document of its information type whose payload passes its match expression. Documents reach it from the internal bus (never from a customer's broker), from the SYSTEM partner posting to the legacy endpoint, or from an exchange created by hand for an information type. The UI marks this type as legacy. Bus gateways do the same job and add routes, partners and deactivation.

## API call subscriptions (legacy)

The original partner endpoint accepts a document for an information type and runs the calling partner's API call subscription for it.

```bash
curl -X POST "https://bitween.example.com/api/xchanges/purchase-order" \
  -H "partnerkey: <partner API key>" \
  -H "Content-Type: application/json" \
  -H "waitresponse: 30" \
  -d '{"order": {"id": "SO-1001"}}'
```

- The last path segment is the information type's id or name.
- The body must be a JSON object. Bitween adds the request's context values to it as a `_ExternalRequestContext` string field before storing it.
- The partner may have at most one subscription for the information type.
- When the key belongs to the SYSTEM partner and no subscription exists, the document goes to the filter as if it had arrived on the bus.

Without a `waitresponse` header, the call returns `200` with the exchange id at once. With one, it waits up to that many seconds, never more than the **Longest sync wait** setting under Settings, API behavior, checking the database after 1, 1, 2, 3 and 5 seconds, then every 8. It gets no signal from the worker.

| Outcome | Response |
|---|---|
| Success with no response body | `200` when the **Accepted response status code** setting is 200, otherwise `202` |
| Success with a response | `200` with the response body, its content type, and a `location` header holding the exchange id |
| Bad response | An error status with the response body |
| Failure | A validation error, *Internal processing error.* |
| Wait ended | `202` with the exchange id |

The partner can read the outcome later with `GET /api/xchanges/{exchangeId}`, which returns whether it succeeded and a URL to the response file.

## When traffic stops

A partner whose system breaks, a carrier that moves its folder, a table that stops filling: none of these fails an exchange, because no exchange is created. A subscription can say how often it expects one, and Bitween sends a notification when none arrives.

On the subscription's page, **Expect traffic** takes:

- **Every** so many minutes, at least 5.
- **Days**, Sun to Sat. None picked means every day.
- **From** and **To**, local times of day, both or neither. Without them the whole day counts. A window can't run past midnight.
- **Time zone**, an IANA name such as `Asia/Riyadh`. Empty means UTC.

Every five minutes (`Bitween:QuietSubscriptionsCron`), Bitween checks each active subscription that isn't paused and has an expectation:

- **Gone quiet.** Inside the window, when no exchange of the subscription started in the last *every* minutes, and the window has been open at least that long, the subscription is marked **Quiet since** that moment. Whole days in a row count as one open stretch, so Sunday's silence carries into Monday. A window with hours opens afresh each day, so the last order of yesterday evening doesn't make it quiet at 08:01.
- **Back.** When an exchange starts after it was marked, the mark is cleared, inside the window or not.
- Outside the window nothing is raised.

Each change is sent once, to the subscription's notifiers that have **Run on failed result** on and to its notification channels ticked **Goes quiet**, as the same JSON document a failed exchange sends (see [Subscription notifications](retries-and-alerts.md#subscription-notifications)), with `Event` set as below. Email, Teams and Slack channels send a message Bitween writes from it instead.

| `Event` | `Success` | `Exception` |
|---|---|---|
| `gone-quiet` | `false` | `No exchanges since 2026-10-12 08:14 UTC; Orders from marketplace expects at least one every 15 minutes, Sun-Thu 08:00-22:00 Asia/Riyadh.` |
| `back` | `true` | `Exchanges arriving again after 47 minutes.` |

There is no exchange, so `Id` and `CorrelationId` are an id made for the alert, such as `gone-quiet-42-20261012082900`, and the handler's properties get no `xchangeid`. The sends are logged, not listed in the notification history. The subscription's page shows the mark, and the dashboard's insights list quiet subscriptions.

Removing the expectation clears the mark. Pausing or switching off the subscription stops new marks; one already set stays until traffic returns.

## Exchanges created by hand

In the admin UI, members with `exchanges.operate` can create an exchange from the Exchanges page. The API equivalent is `POST /api/xchanges`.

```json
{ "option": "SubscriberId", "subscriberId": 42, "data": "{\"order\":{\"id\":\"SO-1001\"}}" }
```

With `"option": "DocumentId"` and a `documentId`, the payload becomes a document-level exchange and fans out through the filter. The input file is named `manual.json`. For a subscription whose job finds the partner of each item, the document runs as the partner it matches, and is refused with `PARTNER_NOT_FOUND` when there is none.
