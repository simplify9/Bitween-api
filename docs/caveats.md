# Known limitations

These behaviours were found while documenting Bitween from its source code, and re-checked against the code on 11 September 2026. Entries fixed since were removed on 12 October 2026. Some are deliberate trade-offs explained in code comments. Others look like gaps worth fixing. Each entry says where to look.

## Security

| Issue | Where |
|---|---|
| The seeded administrator's default password is published. New installations replace it from `Bitween__InitialAdminPassword`; on existing ones still using it, the account is disabled at startup when another administrator can sign in. When none can, it grants nothing until changed, but whoever signs in first can change it, and every start logs that at critical level. (The SYSTEM partner's published API key is replaced at startup.) | `Data/BitweenDbContext.cs`, `Services/SystemPartnerKey.cs` |
| Creating an exchange by hand and generating a partner key check no permission. Any signed-in member can call them. | `Resources/Xchanges/Create.cs`, `Resources/Partners/GenerateKey.cs` |
| On Azure the container decides privacy for every file in it, and the storage library creates it open to everyone. Bitween switches its container to private at startup; when its login isn't allowed to (a managed identity without the right role), the Settings page warns and the container has to be made private in Azure. | `Services/PrivateAzureContainer.cs` |
| Partner API keys are stored hashed. Partner, adapter and data source credentials are encrypted at rest only when `Bitween:SettingsEncryptionKey` is set; without it they stay in plain text, and startup logs a warning. | `Services/SecretColumnEncryptionPass.cs` |
| Saving or testing an Oracle statement runs `DBMS_SQL.PARSE`, which executes DDL. | `SW.Bitween.Adapters.Db.Oracle` |
| A subscription using a database or bus adapter without a bound data source returns its connection settings unmasked. | `Services/AdapterSecretProperties.cs` |
| An administrator setting another member's password is only held to an 8-character minimum. | `Resources/Accounts/SetPassword.cs` |
| The Helm chart's default token key is committed in `values.yaml`. | `charts/default/values.yaml` |
| A connection's approval an app starts through the API isn't tied to a browser: whoever opens the provider's page within its ten minutes can approve, and the connection then signs in as their account. The app must send the page only to its own user's browser and check its own value on return ([how](connection-approval.md#security)). | `Services/Connections/ConnectionTokens.cs` |

## Pipeline and retries

| Issue | Where |
|---|---|
| Pausing only holds messages routed by content, to internal subscriptions and bus gateway routes. Other entry points still create exchanges on a paused subscription. | `Services/XchangeService.cs` |
| Validators only run for API gateways and the legacy API call endpoint. | `Services/XchangeService.cs` |
| Exchanges created by fan-out do not carry the parent's references. | `XchangeService.CreateXchangesForHits` |
| A retry without reset keeps the response message type name of the exchange it retries. Its Then steps are the subscription's current ones. | `Domain/Xchange/Xchange.cs` |
| Mappers other than the rules-based mapper overwrite payload keys named `__partner__` or `__globals__`. | `XchangeService.RunMapper` |
| An API gateway route whose subscription is inactive is skipped; with no other route, the call gets the no-route answer. | `Controllers/GatewayController.cs` |
| Bulk retry includes exchanges that have no result yet, so work still in flight can run twice. Deliberate: after a broker outage those are the exchanges a bulk retry is for. | `Resources/Xchanges/BulkRetryPlanner.cs` |
| An exchange's delivered time is never recorded. | `Domain/XchangeDelivery.cs` |
| Exchanges, results and notifications are kept for ever by default (`ExchangeRetentionDays` 0), while their files expire from storage. The retention panel on the Settings page warns when exchanges outlive their files. | `Services/Retention/ExchangeRetentionJob.cs` |
| Cached configuration can stay stale on other instances for up to 10 minutes if the revoke broadcast fails. Adapter descriptions and catalog entries are cached per node; publishing, promoting or withdrawing through Bitween clears them everywhere over the bus, but a package published straight to storage is seen with its old properties for up to a minute, or five for one without a manifest, which is described by starting it. That answer is kept until the adapter's package changes, so it is started once a build rather than every five minutes. | `Services/Caching/InMemoryInfolinkCache.cs`, `Services/ServerlessAdapterDescriber.cs` |

## Adapters

| Issue | Where |
|---|---|
| The HTTP handler's property descriptions disagree with its behaviour. `Bearer` uses `LoginPassword`; `OAuth2` is the client credentials grant; `Headers` are `Name:Value` pairs separated by commas or new lines (`Name=Value` is read too, and spaces are trimmed); `CorrelationId` is sent as a header; `patch` sends a POST. | `NativeAdapters/HttpHandler` |
| The S3 receiver's folder prefix has no trailing slash. The S3 upload handler ignores the folder when a file name is set. | `NativeS3Receiver.cs`, `NativeS3UploadHandler.cs` |
| The S3 receiver lists its whole folder on every run (one request per 1,000 files) before taking `BatchSize` files, so a folder that isn't drained gets slower to poll. `DeleteMovesFileTo` copies through the S3 SDK directly. | `NativeS3Receiver.cs` |
| POP3 receivers read only the first attachment, and the Rebex one uses port 995 only. | `Pop3Receiver`, `RebexPop3Receiver` |
| Property values that fail to convert fall back to the default silently. | `NativeAdapters/ReflectionExtensions.cs` |
| Legacy notifier properties do not resolve partner or global tokens. | `XchangeService.NotifyResult` |
| A version the registry revokes is flagged on the Adapters page and its subscriptions, not stopped. The marketplace tab shows and filters the first 100 packages the registry returns. | `Services/Marketplace/RegistryUpdates.cs`, `MarketplaceTab.tsx` |

## Adapters in other languages, the editor and the CLI

| Issue | Where |
|---|---|
| Python and Node adapters connect to the host over a Unix domain socket, so they only run on Linux and macOS hosts. On Windows the host offers a named pipe, which their SDKs can't use, and they stop at start-up. | SW-Serverless `sdk/python`, `sdk/node` |
| The editor writes Python, JavaScript and TypeScript only. .NET versions can be read but not edited. | `Domain/AdapterDraft.cs` |
| A package published through `POST /api/adapters/packages` has its manifest checked but is not run against the adapter contract. Only the editor checks before it publishes. | `Services/Adapters/AdapterWorkshop.cs` |
| With `Bitween:AdapterEditorDependencies` on, the editor's builds fetch packages from the index while holding one of its two build slots; a slow or unreachable index holds the slot until pip or npm gives up. | `Services/Adapters/AdapterWorkshop.cs` |
| The editor's memory limit is a hard ceiling for Python on Linux. Elsewhere, and for Node beyond its own heap ceiling, the run is sampled every second and stopped once over it, so a fast allocation can briefly exceed it. | SW-Serverless `LocalAdapterLimits` |
| On Windows the CLI's profile file is not restricted to its owner; on Linux and macOS it is made readable by its owner only. | `SW.Bitween.Cli/Profiles.cs` |
| On a Windows server only .NET adapters built for .NET 10 are supported, and the adapter editor, which writes Python and JavaScript, isn't usable. A .NET adapter built for another version is only reported when it fails to start. | [Deployment](deployment.md#windows-server) |

## Data sources

| Issue | Where |
|---|---|
| Leases are checked every 30 seconds, not per message, so an old owner can overlap with a new one for up to that long. | `Services/DataSources/BusProviderSupervisor.cs` |
| The lease queue name ignores `Bitween:QueuePrefix`, so deployments sharing one RabbitMQ virtual host can compete for leases. | `Services/Cluster/RabbitMqLeaderElection.cs` |
| Test, Discover, Stats, the live panel and statement checks run on whichever node serves the request, and report *not running here* elsewhere. | `Resources/DataSources` |
| PostgreSQL has no unique index on data source names. | `SW.Bitween.PgSql/BitweenDbContext.cs` |
| Deleting a data source that subscriptions are bound to fails with a raw database error. | `Resources/DataSources/Delete.cs` |
| Bitween does not check that a subscription's data source matches its adapter. | `Resources/Subscriptions/SubscriptionConfigurationApplier.cs` |
| Health shown for a data source nobody runs is whatever was last recorded. | `BusProviderSupervisor.WriteBackHealthAsync` |
| The Helm chart has no values for the data source settings. | `charts/default/values.yaml` |

## Databases

| Issue | Where |
|---|---|
| The Oracle `Schema` setting does not change name resolution. | `SW.Bitween.Adapters.Db.Oracle` |
| `timestamp+incrementing` has no tie-break column and behaves like `timestamp`. | `Adapters.Db.Core/DbReceiver.cs` |
| A row is received again when Bitween stops between storing its exchange and marking it. A marking that fails is finished on the next poll instead. | `Adapters.Db.Core/DbReceiver.cs` |
| The cursor advances per accepted row, so a statement not ordered by the cursor column can skip rows. | `Adapters.Db.Core/DbReceiver.cs` |
| A delivery's `call` cannot declare output parameters, so Oracle REF CURSOR and PostgreSQL procedure rows are not returned. | `Adapters.Db.Core/DbResidentAdapterBase.cs` |
| Rows beyond `MaxRows` cannot be fetched by a delivery, and the open cursor holds a connection until it times out. | `Adapters.Db.Core/DbResidentAdapterBase.cs` |
| The database adapters do not declare the mapper role. | `SW.Bitween.Adapters.Db.*` |
| Every statement edit restarts the database's adapter. | `BusProviderSupervisor.cs` |

## External brokers

| Issue | Where |
|---|---|
| RabbitMQ messages without a `message-id` are never deduplicated. | `SW.Bitween.Adapters.Bus.RabbitMq/RabbitBusHandler.cs` |
| Per-endpoint settings on a bus gateway are stored but no adapter reads them. | `Domain/Gateway/BusGateway.cs` |
| A retried publish carries a different message id, so the customer's broker cannot deduplicate it. | `Domain/Xchange/Xchange.cs` |
| Messages on an endpoint no gateway claims are acknowledged and discarded. | `Services/DataSources/BusProviderEventSink.cs` |

## Scheduling

| Issue | Where |
|---|---|
| A killed run leaves the running flag set; later runs are skipped until it goes stale after `StaleRunAfterMinutes`, or someone clears it on the subscription's page. | `Services/RunFlagUpdater.cs` |
| A replica that stops leaves its scheduled jobs idle for up to 30 seconds, Quartz's idle wait, before another replica picks them up. | `SW.Bitween.Web/Startup.cs` |
| Consecutive failures pause a subscription only when its **Auto-pause** is set; it is off by default. | `Services/XchangeService.cs` |

## Background requests

| Issue | Where |
|---|---|
| Cancelling stops the database commands a background request runs. Anything else it waits on, such as a call to another system, runs to its end, and the answer is dropped. | `Services/Background/BackgroundRequestScope.cs` |
| The limits, 10 running and 3 of one person's, are per node, so three nodes run up to 30. A write over them - a bulk retry, an export, bringing - goes on regardless, since it can't be asked twice. | `Services/Background/BackgroundRequests.cs` |
| A read that waits for a place starts again from the beginning when it gets one, so its first seconds of work are done twice. | `Services/Background/BackgroundRequests.cs` |
| A bulk retry whose exchanges stop being processed - a paused subscription holds them - waits at its 1,000, and stops once 10 minutes pass without one finishing. It keeps what it did, and the audit trail has the run's start and how many it had saved when it stopped. | `Resources/Xchanges/BulkRetry.cs` |
| An export's download link opens without a sign-in for 10 minutes, to whoever has it: the owner is the only one handed it. | `Services/Background/BackgroundDownloads.cs` |
| A bulk retry stopped by a restart keeps what it saved, a hundred at a time, and the rest is not retried. The audit trail has the run's start, but no entry for how many it saved. Retrying the same selection again picks up the attempts it made too, since exchanges with no result yet are included. | `Resources/Xchanges/BulkRetry.cs` |
| The hub signs in with the token in its address, as a browser's WebSocket requires. A proxy that logs full addresses logs the token; Bitween's own logs don't. | `SW.Bitween.Web/Startup.cs` |

## Deployment and tooling

| Issue | Where |
|---|---|
| The Helm deployment declares container port 80 while the app listens on 8080, and probes use the declared port. | `charts/default/templates/deployment.yaml` |
| A startup migration failure is logged by parsing the connection string as PostgreSQL, which may throw for other providers and hide the original error. | `SW.Bitween.Web/Program.cs` |
| No pipeline in this repository publishes the resident adapter packages. | `.github/workflows` |
