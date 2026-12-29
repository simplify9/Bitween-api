# Concepts

This page defines the words Bitween uses. The admin UI and the code sometimes name the same thing differently, so both names are given.

## Information type

An information type describes one kind of business document, such as a purchase order or a shipment update. The code calls it a **Document**.

| Field | Meaning |
|---|---|
| Name, code | A display name and an optional unique short code. |
| Format | `Json`, `Xml`, `Csv` or `Other`. Decides how promoted properties and match expressions read the payload. `Csv` and `Other` payloads are carried, not read: they have no promoted properties, and only subscriptions and routes without a filter pick them up. |
| Promoted properties | Named paths into the payload, such as `orderId` pointing at `order.id` in JSON or an XPath in XML. Their values are extracted from every exchange, shown in lists in the type's order and searchable. The first one names archived exchanges. Point them at short values, such as an order number: a value longer than 500 characters is stored cut. |
| Available on the bus, bus message type name | When enabled, Bitween consumes RabbitMQ messages published under this name and treats each one as a document of this type. The name cannot contain spaces and must be unique ignoring case. |
| Disregard unfiltered messages | When on, documents arriving on the bus are filtered straight away. Only matching subscriptions get exchanges, and no document-level exchange is recorded. |
| Duplicate window, drop duplicates | Minutes within which the same payload from the same partner again is a duplicate; 0 checks nothing. See [Duplicates](#duplicates). |

The information type with id `10001` is reserved for aggregation output.

### Duplicates

With a duplicate window, a payload is compared, by its hash, with the exchanges of its type started
within the window, where it first arrives: an API gateway, the older partner endpoint, a scheduled job,
the bus or a customer's broker. Retries, aggregations and exchanges made from a response are never
checked; they repeat a payload on purpose. The comparison is per partner, so the same document from two
partners is two documents. A payload arriving with no partner, from the bus or a broker, matches its
earlier copy whichever partner that was routed to.

- **Drop duplicates off**, the default and how every type that had a window before this behaves: a
  duplicate goes through like any message, with the reference `duplicate-of: <exchange id>`, and is
  counted. The type's page says how many arrived in the last 7 days, which is what to look at before
  turning dropping on.
- **Drop duplicates on**: no exchange is made. An API gateway answers with the exchange the payload
  repeats and the header `Bitween-Duplicate-Of`, as it answers a replayed `Idempotency-Key`; the older
  endpoint answers the same way; a scheduled job's item is taken from the source as if received.

Duplicates are kept for 30 days for the count, and pruned with receive attempts.

## Partner

A partner is an external party you exchange data with.

- **Properties** are key/value pairs that adapters reference with `{{partner.KEY}}`, such as a partner's API base URL or account number.
- **API keys** are named credentials. A caller sends one in the key header (`partnerkey` unless renamed), as a bearer token or as Basic auth, to call an API gateway or the legacy exchange endpoint.
- **Login server identity** is the value a login server's tokens carry for this partner. API gateways that take tokens instead of keys use it to know who is calling.
- The built-in **SYSTEM** partner, id 1, cannot be deleted and cannot own subscriptions. Its key can post documents of any type straight into the filter. See [Security](security.md#partners-and-api-keys).

## Subscription

A subscription is a configured pipeline. It says what starts it, which adapters run and what happens to the response. The UI groups subscriptions by how they start.

| UI name | Type in code | Started by | Partner on the subscription |
|---|---|---|---|
| API gateway subscription | `GatewayApiCall` | A route on an API gateway, when one of its callers calls | Must be empty. The caller supplies the partner. |
| Bus gateway subscription | `BusGateway` | A bus gateway route whose filter matches a message | Must be empty. The route can supply a partner. |
| Scheduled job subscription | `Receiving` | A route on a scheduled job, which runs a receiver adapter on its schedule. See [Scheduled jobs](entry-points.md#scheduled-jobs). | Optional; the route can supply one |
| Aggregation | `Aggregation` | Its schedule, which collects finished exchanges of another subscription | Required |
| Response subscription | `Response` | Another subscription's Then step, with the reply or the original file of its delivery | The step's, else the partner of the delivery before it |
| Internal (legacy) | `Internal` | Any document of its information type whose payload passes its match expression | Required |
| API call (legacy) | `ApiCall` | Its own partner posting to `POST /api/xchanges/{informationType}` | Required |

A subscription holds:

- **Adapters.** A validator, mapper and handler, each optional depending on the type, each with its own properties. A scheduled job's receiver is the job's own. See [Adapters](adapters.md).
- **Data source.** A broker or database connection that the subscription's adapters run through. See [Data sources](data-sources.md).
- **Match expression.** A filter over the payload, used by internal subscriptions. Bus gateway routes carry their own.
- **Schedules** for aggregations; a scheduled job's are its own. See [Scheduling](scheduling.md).
- **Then steps.** What runs after a delivery: response subscriptions, each passed the reply or the original file, with an optional condition and partner. Every step whose condition matches runs, unless the delivery got a bad response and the step's response subscription doesn't also run on a bad response. See [Response routing](exchange-pipeline.md#6-response-routing).
- **Response message type name.** A bus message type name to publish the handler's response under.
- **Retry policy.** Either a shared policy or an inline one. See [Retries and alerts](retries-and-alerts.md).
- **Work group** and **category.**
- **State.** Inactive, [paused](exchange-pipeline.md#pausing), the running flag, consecutive failures and the last exception.

New subscriptions are created inactive unless the request explicitly asks otherwise.

## Exchange

An exchange is one message travelling through one pipeline. The code calls it an **Xchange**. Every exchange has:

- An id, a 32-character GUID.
- Its information type, plus its subscription and partner when known.
- Up to three stored files: **input** is what arrived, **output** is what the mapper produced, and **response** is what the handler returned.
- **References**, free-text tags such as `partnerkey: acme-prod`.
- A **correlation id** shared by exchanges of one flow, such as a request and the exchange created from its response.
- An **arrival**, shared by every exchange one call, message or picked-up item led to. See [Arrivals](#arrivals).
- **Retry for**, the id of the exchange it retries. Each exchange can be retried once, so retries form a chain, and later retries continue from its newest attempt.
- A snapshot of the mapper and handler ids and properties, taken when it was created.

An exchange without a subscription is a *document-level* exchange. Processing it fans the document out to matching subscriptions.

## Arrivals

An **arrival** is one thing that came in: an API gateway call, a message from the internal bus or a customer's broker, an item a scheduled job picked up, a call to the partner endpoint, or an exchange created by hand. Every exchange it leads to carries its id: its deliveries, the document-level exchange that routed it, their retries, and the response exchanges after them. Aggregations, which roll up many arrivals, carry none.

An arrival has no status of its own. Its status is the worst of its exchanges' latest attempts: *Failed* if any delivery failed, then *Bad response*, *On hold* (waiting for a paused subscription), *Processing*, and *Success* when every delivery succeeded. An arrival nothing matched is *No route*. A failed delivery that a retry then delivered counts as delivered.

Exchanges from before arrivals were recorded have none. The grouped Exchanges list shows each of them as a row of its own.

## Result

When processing ends, Bitween writes an **exchange result** with the same id.

| Status in the UI | Condition |
|---|---|
| Processing | No result yet |
| Success | No exception, and the response was not flagged bad |
| Bad response | No exception, but the handler flagged its response as bad data, as the HTTP handler does for a 4xx reply |
| Failed | An exception was thrown |

A result also records which retry group matched, the attempt number and, when no retry was scheduled, the reason.

## Work group

A work group is a processing lane. Each work group gets one RabbitMQ queue for exchanges and another for results, with its own prefetch, priority and parallel exchanges. Subscriptions without a work group share the *Ungrouped* lane. Use work groups to stop a slow or busy integration from delaying the others.

**Parallel exchanges** is how many of the lane's exchanges run at once on each node. Empty, it is the prefetch, which caps it in any case: a node never holds more than prefetch messages of a lane. At 1 the lane runs one exchange at a time, in the order they arrive, so a partner gets one call at a time per node; above 1 the order within the lane is not kept. Prefetch is the buffer, parallel exchanges the concurrency. The results lane always runs one at a time. The Ungrouped lane takes `Bitween:BusDefaultConcurrency`.

The queue name is built from the work group's id and its bus message name. Changing the bus message name moves the lane to a new queue.

## Global value set

A global value set is a named dictionary shared by all adapters. Adapters reference a value with `{{globals.SETID.KEY}}`. The set id is chosen at creation and cannot change.

## Gateways

- An **API gateway** is an HTTP endpoint at `/api/gateway/{urlName}/sync` or `/async`. Its callers are the partners allowed to call it, each sending one information type. Its routes say what a call runs: every route for the caller whose condition the call meets, with one marked to answer a `/sync` call. See [Entry points](entry-points.md#api-gateways).
- A **bus gateway** listens for one information type, either on Bitween's internal bus or on a queue of a customer's broker. Each of its **routes** has an optional name, an optional match expression, an optional partner and a bus gateway subscription to run.

## Other terms

| Term | Meaning |
|---|---|
| On-hold exchange | A message routed by content, or handed on by a Then step, to a paused subscription. It becomes a real exchange when the subscription is resumed. See [Pausing](exchange-pipeline.md#pausing). |
| Delayed retry | An automatic retry waiting for its time. Its id is the failed exchange's id. |
| Receive attempt | One run of a scheduled job or aggregation and its outcome: received data, nothing new, or failed. |
| Notification channel | Where notifications and alerts are sent: Email, Microsoft Teams, Slack, or any other handler adapter with its properties. |
| Notification | A subscription's rule to send through a channel when its exchanges fail, return a bad response or succeed, or when it goes quiet. |
| Legacy notifier | A notifier made before channels. It still runs for the subscriptions it watches, but new ones are not offered in the UI. |
| Retry policy | Rules that decide whether and when a failed exchange is retried. |
| Category | A code and description used to group subscriptions. Picked on the subscription's page, beside its work group; **All subscriptions** filters by it and its **Categories** button adds, renames and deletes them (one in use can't be deleted). |
| Data source | A connection to a customer's broker or database, held open by a resident adapter. See [Data sources](data-sources.md). |
| Statement | A named piece of SQL a database data source is allowed to run. See [Databases](databases.md). |
| Resident adapter | An adapter that runs as a long-lived process instead of one process per call. |
| Retry chain | An exchange and the retries that followed it, one after another. |
