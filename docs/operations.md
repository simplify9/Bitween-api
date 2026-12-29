# Operations

## Health endpoint

`GET /health` and `GET /health/live` return 200 while the process is up. They check nothing else. `GET /health/ready` also asks the database and RabbitMQ, and answers 503 when one of them doesn't respond. None of the three checks storage.

## Finding an exchange

The Exchanges page filters by status, subscription, partner, information type, exchange ids, correlation id, a promoted property value and a date range. Pick a promoted property to search inside its value only; any part of the value matches, ignoring case. Filters live in the URL, so a filtered view can be shared as a link. The list reloads itself every 15 seconds by default (adjustable, or paused); **Refresh**, beside the pause button, reloads the list and its counts right away.

Each status above the list shows how many exchanges it holds under the other filters, up to 10,000+. The list doesn't wait for them: its rows show at once, and how many match ("Showing 1-25 of ...") comes with the counts. A count that takes more than a few seconds, such as Processing across millions of exchanges, is finished on the server and shows up once it's ready; until then that status shows no number, and the page asks again every 15 seconds. The server runs 2 such counts at a time, each for up to 10 minutes, so one can wait its turn first; one whose page was closed before its turn is dropped. A finished count is kept for 5 minutes, then counted again, and a number stays on screen while it is. The chart works the same way. If the database takes too long to find the rows themselves, the list says so and offers **Try again**, rather than showing an empty list.

- Search by **promoted property** to find a business document, such as an order number.
- Search by **correlation id** to see every exchange in one flow, including exchanges created from responses.
- Searching by **id** also finds retries of that exchange and the aggregation that collected it.
- Turn on **Latest attempt only** to hide attempts that were already retried, leaving only the failures that still need action.

Expanding an exchange shows each stage's file, the exception, its retry chain, the aggregation family, and buttons to retry or to run a waiting retry now. An exchange that was already retried links to its later attempt instead of offering Retry.

## Exporting exchange files

Tick exchanges on the Exchanges page, or select everything a filter matches, and choose **Export files** to download their files as one zip. It needs only `exchanges.view`.

- Each exchange gets a folder named like its archive: the main promoted value, then the id (`Amman_3f2a…`). It holds `input`, `mapped` and `handled`, whichever the exchange has, with the extension of the file's name or content type.
- When some selected exchanges are older than storage keeps files, Export says how many first and asks before downloading the rest. When none have files left, it says so and downloads nothing.
- A file missing for another reason, such as one deleted by hand, is listed in `missing.txt` with the reason. The rest of the zip still comes.
- From the Exchanges page one export takes up to 50,000 exchanges and builds a zip of at most 1 GB; what doesn't fit is listed in `missing.txt`. The API asked directly takes 500. Narrow the filter for a larger set.

## Reading an exchange's state

| What you see | What it means | What to do |
|---|---|---|
| Processing for a long time | There is no result yet | Check Queue health for a backlog on the subscription's work group |
| Failed, with *Auto-retry in …* | A retry is scheduled | Wait, or use **Run now** |
| Failed, with a blocked reason | The retry policy declined | Read the reason, fix the cause, then retry by hand or reset the budget |
| Bad response | The handler flagged its response, such as an HTTP 4xx | Open the response file |
| Success, with *File not stored* | Delivered: the partner has the document, but Bitween could not store the output or response file. The warning in the drawer says which and why | Nothing to retry, and retrying would deliver the document again. Check object storage, using the reason in the warning and the Warning log line with the exchange id and storage key. The file is not in the export or the archive; `missing.txt` lists it with the reason |
| Failed, with a link to a later attempt | This attempt was already retried | Follow the chain to its newest attempt |
| No exchange for a bus message | Nothing matched, or the information type disregards unfiltered messages | Check routes and match expressions on the Flow map |

## Exchange status fill

Each exchange carries its status (processing, bad response or failed; success is left empty) and whether it was retried, so the Exchanges page and the dashboard find failures and exchanges still running without reading every exchange. Exchanges from before the version that added this have neither, so after the upgrade a system job fills them in once, in the background:

1. **Fill.** Every minute it works for up to 45 seconds, newest exchanges first, 5,000 at a time, and writes only the exchanges that aren't a plain success. It remembers where it stopped, so a restart carries on from there.
2. **Index.** It builds the index the pages read without blocking writes: on PostgreSQL a partial index of the exchanges that aren't a success, on MySQL and on SQL Server Enterprise or Azure a normal one, online. SQL Server Standard and Express can't build it online, so there it builds it at 00:00 UTC, and saving exchanges pauses while it does, a few minutes on a big table.
3. **Re-check.** It checks once more the exchanges that started since the fill began, any still marked processing, and every exchange retried since, in case a server of the earlier version handled them meanwhile. So that those servers have stopped first, it starts no sooner than 30 minutes after the fill began; a new install, with no exchanges from before, doesn't wait.

Until it's done the pages keep counting the old way, which can be slow on a big database, and nothing is wrong meanwhile. **Queue health** shows how far it has got under **Bitween's own work**. On 11.7 million exchanges (PostgreSQL) the fill took about 85 minutes and the index 70 seconds; a smaller database is done 30 minutes after the upgrade, and a new install within a minute.

During the deploy, a server still on the earlier version can remove the job's schedule, not knowing the job. Each server puts it back within 5 minutes while the fill isn't done, and only one server builds the index at a time.

A retried exchange stays marked retried even when retention later removes its retry.

Once the fill is done, the same job also builds the index the [partner portal](security.md#partner-portal) lists a partner's exchanges through: partner, then start time. It is built the same way, one server at a time and without blocking writes, except on SQL Server Standard and Express: there it waits for the quiet hour (`MaintenanceQuietHourUtc`, 00:00 UTC unless configured), and saving exchanges pauses while it builds. That includes installations whose fill finished before this index existed. Until it's built, a partner with few exchanges waits longer for their list. On 2 million exchanges it took that list from 0.27 s to 3 ms.

## Queue health

The Queue health page reads the RabbitMQ management API every 5 seconds. It needs `monitoring.view` and the three RabbitMQ management keys.

- **Tiles** show lanes, queue depth, retry backlog, dead letters, and incoming and acknowledged rates.
- **Lanes** list each consumer with its nodes, in-flight, queued, retrying and dead messages, prefetch, rates and health. They are grouped as front doors, work, notifications, legacy and control.
- **Alerts** come from the bus library, such as backpressure and dead letters.
- **Nobody is reading these** lists queues with Bitween's prefix that no consumer reads. They are usually left behind by a deleted or renamed work group or information type, and RabbitMQ does not remove them.

The bus library retries a message whose consumer throws through the `.retry` queue, and parks it in the `.bad` queue when those retries run out. This is transport-level failure, separate from retry policies. An exchange that fails in its adapters still gets a result and does not go to `.bad`.

The same data is available from `GET /api/ops/summary`, `/api/ops/consumers`, `/api/ops/queues`, `/api/ops/retries`, `/api/ops/deadletters`, `/api/ops/alerts` and `/api/ops/unattendedqueues`.

## Data sources

- The **Data sources** page lists each connection with its state, last error and the node that holds it.
- **Test connection** runs the adapter's own checks and shows each stage. For databases it also checks every statement.
- The live panel refreshes every 3 seconds, but only when the page is served by the node running the adapter.
- A data source nobody runs keeps showing its last recorded state.

See [Data sources](data-sources.md).

## Scheduled work

- The **Scheduled jobs** and **Aggregations** pages show each subscription's last run, reliability, next run and schedule health.
- The **Runs** panel of a scheduled job or aggregation lists its receive attempts and the exchanges each created.
- **Stuck** means a run was killed and left its running flag set, so later runs are skipped. A scheduled job's page says so and offers **Clear the running mark**, for anyone with `subscriptions.operate`; an aggregation's is cleared with `POST /api/subscriptions/{id}/clearrunning`. Otherwise the next run takes it over after `Bitween:StaleRunAfterMinutes`, 120 by default.
- **Not scheduled** means a trigger is missing. Saving the subscription again recreates it.

See [Scheduling](scheduling.md).

## Dashboard

The dashboard, opened from the logo, shows the last 24 hours of exchanges, failures and end-to-end time, the 7-day success rate, waiting retries, queue alerts and subscriptions that have gone quiet. Below come traffic for the last 48 hours against the same hours a week before, volume for the last 30 days, unhealthy subscriptions, the latest failures, the busiest subscriptions and partners, the slowest adapters, and configuration worth tidying up. The traffic figures come from hourly metrics the server keeps, so they count every exchange however busy the instance is.

Some parts are read from the exchanges themselves, so on a busy instance they are the slowest: the latest failures, the count in flight, and the two below. **Failures to act on** counts failed exchanges that are the newest attempt of their chain, of any age, and links to that search. **Chains that keep failing** lists the five retry chains with the most attempts among those retried in the last 7 days, with the success rate of retries over the same 7 days.

The page opens at once, and each tile and panel fills in when its own numbers arrive, so a slow one doesn't hold up the rest. One that can't be read in time shows as unavailable, and the dashboard asks again every minute.

## Audit trail

The Audit trail page shows who changed which configuration entity, when, and the values before and after. Data sources and their statements are recorded too, without their connection settings. Filter by entity type, member, entity id, date range, or everything changed in one save. See [Security](security.md#audit-trail).

## Metrics and traces

Bitween exports metrics and traces over OpenTelemetry (OTLP) when a collector is set, so it shows up in
Grafana, Datadog, Azure Monitor, Honeycomb or anything else that takes OTLP. Nothing is exported, and
nothing changes, while neither address is set.

| Variable | Default | |
|---|---|---|
| `OTEL_EXPORTER_OTLP_ENDPOINT` | | The collector, as `http://otel-collector:4317`. `OpenTelemetry__Endpoint` is read when this isn't set. |
| `OTEL_EXPORTER_OTLP_PROTOCOL` | `grpc` | `http/protobuf` for a collector on port 4318, or one that takes HTTP only. |
| `OTEL_SERVICE_NAME` | `bitween` | The service name every metric and span carries. Give each deployment its own. |

What is exported:

| Name | Kind | |
|---|---|---|
| `bitween.exchanges.created` | counter | Exchanges created, tagged `kind`: `routing` for a document to be fanned out to subscriptions, `subscription` for one subscription's |
| `bitween.exchanges.processed` | counter | Exchanges processed, tagged `outcome`: `success`, `bad_response` or `error` |
| `bitween.exchanges.processing.duration` | histogram, seconds | From taking an exchange off its queue to saving its result, tagged `outcome` |
| `bitween.subscriptions.auto_paused` | counter | Subscriptions paused for failing too many deliveries in a row |
| `bitween.circuits.opened` | counter | A destination's circuit opening, tagged `destination` ([Adapters](adapters.md#when-a-destination-keeps-failing)) |
| ASP.NET Core, HttpClient and .NET runtime metrics | | Requests, outgoing calls, memory, GC and thread pool |
| Traces | spans | Each incoming request (health checks left out), each outgoing HTTP call, and `exchange.process` for each exchange, tagged `bitween.exchange.id`, `bitween.subscription.id`, `bitween.document.id` and `bitween.outcome` |

An outgoing call made while an exchange is processed is a child of its `exchange.process` span, so a
trace shows which partner call took the time. The dashboard in the admin UI reads Bitween's own
database and needs none of this.

With the Helm chart, set the variables under `environmentVariables`:

```yaml
environmentVariables:
  OTEL_EXPORTER_OTLP_ENDPOINT: "http://otel-collector.monitoring:4317"
  OTEL_SERVICE_NAME: "bitween-acme-prod"
```

## Logs

Bitween logs to the console. SQL statements are logged without their parameter values, which hold passwords, partner keys and payloads, unless `Bitween:LogSqlParameterValues` is on; a developer's `launchSettings.json` turns it on locally, and no environment does by itself. When `SwLogger:ElasticsearchUrl` is set and the environment is listed in `SwLogger:ElasticsearchEnvironments`, logs also go to Elasticsearch, enriched with request context.

Messages worth watching for:

- `Bitween can't start until these are fixed:`, followed by what to change. See [When Bitween won't start](deployment.md#when-bitween-wont-start)
- `Database migration failed on startup against {Host}:{Port}/{Database}`
- A startup warning that the Microsoft sign-in redirect URI is not the sign-in landing page
- `Auto-retry evaluation failed for xchange …`
- `Retry budget of subscription … could not be cleared after a success`
- `Bus gateway route references subscription …, which is not active; skipping.`

## Data retention

| Data | Retention |
|---|---|
| Exchange files | The bucket's rule for the prefix they were written under: 30 days under `temp30/`. On Azure only once the account's lifecycle policy is configured, see [Deployment](deployment.md#object-storage). |
| Exchanges, results, promoted properties, notifications | **Keep exchanges (days)** on the Settings page. 0, the default, keeps them for ever. |
| Arrivals | With their exchanges: once older than **Keep exchanges (days)** and none of their exchanges or held deliveries is left |
| Archived exchanges | Kept for ever, unless a bucket rule covers the archive prefix |
| Receive attempts | `Bitween:ReceiveAttemptRetentionDays`, 30 days by default |
| Broker deduplication keys | Each data source's window, 30 days by default |
| Scheduler execution history | Managed by the scheduler library |
| Audit entries | `Bitween:AuditRetentionDays`, deleted by the daily receive attempt clean-up. 0, the default, keeps them indefinitely. |

The retention job runs on the **Retention schedule** setting, 04:00 UTC daily by default. It removes exchanges that started more than **Keep exchanges (days)** ago, oldest first and in small batches. An exchange waiting for a scheduled retry is kept, and so is one a newer retry still points at, until that retry is removed too.

With **Archive before deleting** on, the default, each exchange is first written to `archive/{prefix}/{subscription id}/yyyy/MM/dd/{main value}_{exchange id}.json`. `{prefix}` is the document prefix without its `tempN/` part, and the main value is the exchange's value for the first promoted property of its information type; without one the file is named by the id alone. The file holds the exchange's details, its promoted properties, result and notifications, and the contents of its files while storage still has them. Handler and mapper properties are left out, because they can hold resolved secrets. If an exchange can't be archived, the run stops and keeps it for the next run.

**Queue health** ends with **Bitween's own work**: each system job (automatic retries, exchange retention, receive attempt clean-up, broker deduplication clean-up, the [exchange status fill](#exchange-status-fill) with its progress) with when it last ran and runs next, **Running now** while any server runs it, flagged when it isn't scheduled, and the outbox - messages saved to be sent to the broker, how many are waiting and since when, and the last error of one that failed.

When a partner says a gateway refuses them, the gateway's page lists **Calls turned away**: how many calls were refused for each reason (key not recognised, not a caller, gateway switched off, didn't match the schema, refused by the checks, no route, too many calls), over the last 7 days across every node, and since it started on the node that answers, with that node's most recent calls and their caller addresses. A partner's page shows when each API key was last used, so a key nobody uses any more can be found and revoked.

**Administration › Nodes** lists every node of the cluster. Each node writes itself into `ClusterNodes` every 30 seconds, with its host, version, whether it runs data sources (`Bitween:BusProvidersEnabled`) and which adapter runtimes it has; a node not seen for 90 seconds is shown as gone, and one not seen for a week is removed. The page shows the leases and exclusive data sources each node holds, and warns when the online nodes run different versions or none of them runs data sources.

**Settings › About this instance** shows what this Bitween is and how it is set up, as the node that answered sees it: its version, the node's name and whether it runs data sources, the database and RabbitMQ checks `/health/ready` runs (run when the page opens), storage and queue prefix, which adapter runtimes (.NET, Python, Node.js) and pip/npm are on the node, the adapter editor's limits, rate limits, and the network and housekeeping settings that live in configuration. In a cluster, open it on each node to compare.

The **Documents & storage** section of the Settings page shows the bucket's rules and what the settings do: how long files and exchanges are kept, when the job next runs or that it is **Running now**, when the oldest exchange started, and warnings such as exchanges that outlive their files, archives that come too late to hold them, aggregations that run less often than exchanges are kept, or a bucket that lets anyone read Bitween's files without credentials. Saving a change to these settings shows the same list and asks first.

Exchange rows can outlive their files. Opening such a file says it was deleted by the retention policy, and so does retrying an exchange whose input has gone. A waiting retry for one is dropped with a reason.

## Common problems

| Symptom | Likely cause |
|---|---|
| The Microsoft sign-in popup fails with `user_cancelled` | The redirect URI does not point at `/blank.html` |
| Changing appsettings or Helm values does not change a setting | The setting is already stored in the database, which wins |
| Every subscription slows down while one partner is slow | Subscriptions without a work group share one lane. A slow partner's calls each hold one of the lane's parallel exchanges for up to `Bitween:NativeAdapterTimeout`, and once they hold them all the lane waits. Give that partner's subscriptions a [work group](concepts.md#work-group) of their own, so it only slows itself: a small **Parallel exchanges** caps how many calls it gets at once, and 1 sends it one call at a time per node. The **Work groups** page says how many subscriptions share the default lane; **Queue health** shows each lane's parallel exchanges and how many are in flight. |
| Queue health says RabbitMQ management isn't configured | One of the three management keys is missing |
| Rebex adapters are missing from the pickers | No Rebex license key is saved, or nothing uses that one any more: it [moved to the marketplace](adapters.md#moved-to-the-marketplace) |
| An API gateway returns 404 | No gateway has that URL name, or the address doesn't end in `/sync` or `/async` |
| An API gateway returns 422 `NO_ROUTE` | No route runs for this call: the subscription is inactive, the route is off or for other callers, or its condition isn't met |
| An API gateway returns 503 | The gateway is deactivated |
| A scheduled job never runs | Check that the job is on, and its schedule health for Stuck or Not scheduled |
| A mapper fails parsing JSON on XML input | The subscription uses a mapper other than the rules-based mapper |
| `{{partner.KEY}}` appears literally in a request | The partner has no such property, or the adapter is a receiver or legacy notifier, which get no partner values. A notification channel gets the reported exchange's partner, so its test message, which has none, leaves the token as written |
| A response exchange fails with *the handler can't be filled in* | The original document had no value at that `{{source.PATH}}`. Open the exchange it is a response to, from the drawer's *Response to* link, and check the path against its input |
| A bus gateway exchange fails with *its message wasn't published as a Bitween delivery's response* | Its handler uses `{{source.PATH}}`, and the message came from somewhere else |
| A bus gateway exchange fails with *the original document … couldn't be read* | Its message came from a delivery in another Bitween on the same bus, or that exchange's input file is gone |
| Sync gateway calls take about 2 seconds more than their exchanges | The calls are answered by the backstop check, not the worker's signal. On a node of an earlier version during an upgrade this is expected. Otherwise the nodes aren't receiving each other's broadcasts on RabbitMQ: check that every node is connected to the same broker and that cache changes reach the other nodes, which travel the same way |
| Sync gateway calls answer `202` | The exchange had no result within `Wait-Period` (120 seconds when absent, at most the **Longest sync wait** that applies: the partner's on that gateway, the partner's, the gateway's, or Settings'). Look for it under **Exchanges**: still queued means its lane is behind, see **Queue health** |
| Retry is refused with `ALREADY_RETRIED` | That exchange was already retried. Retry its newest attempt. |
| A data source shows no live data, or statements save as *not checked* | The request reached a node that does not run the adapter, or `Bitween__BusProvidersEnabled` is off |
| A delivery fails with *not running on this node* | Data sources are not enabled on the node processing the exchange |
| A new adapter version still shows its old properties | Adapter descriptions are cached on each node |
| The adapter editor refuses a draft that names packages in `requirements.txt` or `package.json` | The editor builds only adapters that need nothing beyond the SDKs. Build it with `bitween adapter build` and publish the package |
| A `bitween` command says *Your Bitween account doesn't have the permission this needs* | The account lacks the permission: `adapter-source.operate` to publish, promote or withdraw, `subscriptions.view` to list versions |
| A database receives the same row twice | Marking the row or saving the cursor failed after its exchange was stored |
