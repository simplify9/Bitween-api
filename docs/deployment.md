# Deployment

## Container image

The `Dockerfile` builds the admin UI in a Node 22 stage, publishes `SW.Bitween.Web` with the .NET 10 SDK, and runs it on the ASP.NET 10 runtime image. The final image also carries:

- the .NET 6 and .NET 8 shared runtimes, copied from the ASP.NET 6 and 8 images, for .NET adapters built for those versions. Each .NET adapter runs on the runtime it was built for, so an adapter built for any other version (.NET 5, .NET Core 3.1) doesn't start and has to be rebuilt
- `python3`, Ubuntu 24.04's Python 3.12, with pip, installed with apt, for Python adapters and the adapter editor
- `node` and npm from `node:22-bookworm-slim`, for JavaScript and TypeScript adapters and the adapter editor

Published adapters bring their own dependencies inside their packages. pip and npm are used only by the
adapter editor, when `Bitween:AdapterEditorDependencies` lets it fetch a draft's packages. The container runs as the image's non-root user, which owns only `/app/adapters`, the cache of downloaded adapter packages.

```bash
docker build -t bitween:local .

docker run -p 8080:8080 \
  -e Bitween__DatabaseType=PgSql \
  -e ConnectionStrings__BitweenDb="Host=db;Database=bitween;Username=bitween;Password=..." \
  -e ConnectionStrings__RabbitMQ="amqp://user:password@rabbitmq:5672/" \
  -e Token__Key="..." -e Token__Issuer=bitween -e Token__Audience=bitween \
  -e Bitween__InitialAdminPassword="..." \
  -e Bitween__StorageProvider=S3 \
  -e CloudFiles__AccessKeyId=... -e CloudFiles__SecretAccessKey=... \
  -e CloudFiles__ServiceUrl=https://s3.example.com -e CloudFiles__BucketName=bitween \
  bitween:local
```

The container listens on port 8080. Released images are published to `docker.io/simplify9/bitween`.

## Kubernetes with Helm

The chart in `charts/default` creates a Deployment, a Service, a Secret, and either an ingress-nginx Ingress or a Gateway API HTTPRoute.

```bash
helm install bitween ./charts/default \
  --set db="Host=db;Database=bitween;Username=bitween;Password=..." \
  --set dbType=pgsql \
  --set global.bus.rabbitUrl="amqp://user:password@rabbitmq:5672/" \
  --set global.token.key="..." \
  --set global.token.issuer=bitween \
  --set global.token.audience=bitween \
  --set storageProvider=S3 \
  --set global.cloudFiles.accessKeyId=... \
  --set global.cloudFiles.secretAccessKey=... \
  --set global.cloudFiles.serviceUrl=https://s3.example.com \
  --set global.cloudFiles.bucketName=bitween \
  --set secrets.Bitween__SettingsEncryptionKey="..." \
  --set secrets.Bitween__InitialAdminPassword="..." \
  --set ingress.hosts[0]=bitween.example.com
```

Things to know about the chart:

- The image tag is the chart version, so a chart must be packaged with the version of an image that exists. The chart in the repository says `0.0.1`, which has no image: from a clone, package it with a released version (`helm package charts/default --version 10.0.x`), or install the released `bitween` chart from `oci://ghcr.io/simplify9/charts/bitween` or `charts.sf9.io`.
- The Service forwards port 80 to container port 8080.
- The Ingress exposes `/api`, `/swagger` and `/` by default, so the admin UI and `/blank.html` are served from the same host as the API. A deployment that overrides `ingress.paths` replaces the whole list, so it has to include `/` itself.
- Probes are on by default: a startup probe and a liveness probe on `/health/live`, which only checks that the process answers, and a readiness probe on `/health/ready`, which also checks the database and that the bus is connected to RabbitMQ. A pod whose broker is down starts and stays not ready until the bus connects; it does not restart. The exception is an installation's first start on a version that records the environment name its queues are made under: it [won't start](#when-bitween-wont-start) until RabbitMQ answers which name that was. The startup probe allows 40 minutes for migrations (`probes.startupFailureThreshold`).
- A stopping pod lets the exchanges it is running finish for up to 30 seconds before it closes its queues, so they are acknowledged instead of run again elsewhere. The app waits up to 45 seconds to stop, and the chart gives the pod 60 (`terminationGracePeriodSeconds`); keep that value above 45.
- While work carries on in the background, the admin UI holds a WebSocket open to `/api/background/hub`, which ingress-nginx and Gateway API routes pass through as they are. Where a proxy blocks WebSockets the UI asks every three seconds instead, and where one cuts long connections it reconnects. No sticky sessions are needed: nodes pass the news to each other over RabbitMQ.
- The `rabbitmq` values are not used by any template.
- `charts/default/README.md` explains the two routing modes.

See [Configuration](configuration.md#helm-values) for how each value becomes an environment variable.

The chart runs Bitween with a read-only root file system (`securityContext.readOnlyRootFilesystem`, on by
default), so nothing in the image can be changed from inside the container. Bitween writes only to `/tmp` and
to its cache of downloaded adapter packages, `/app/adapters`, which the chart mounts as `emptyDir` scratch
space: created empty with the pod and gone with it, as the container's own layer was, and not persistent
volumes. `scratch.tmpSizeLimit` and `scratch.adapterCacheSizeLimit` cap them, as `2Gi`.

## Windows Server

For a site with modest traffic and no container platform, Bitween runs as a Windows service, with
RabbitMQ as another service and files in a folder on the server instead of an object store.

**What runs on Windows, and what doesn't.**

- **Custom .NET adapters must be built for .NET 10.** The container image carries the .NET 6 and 8
  runtimes for older adapters; a Windows server is set up with .NET 10 alone. A .NET adapter runs only
  on the runtime it was built for, so rebuild older ones for .NET 10 before moving them over.
- **Python and Node.js adapters don't run on Windows.** Their SDKs connect to Bitween over a Unix domain
  socket, and on Windows Bitween offers a named pipe. **Settings, About** shows them as *Not supported
  here*, and the node doesn't offer them to the cluster. The adapter editor writes only those
  languages, so **New adapter** is turned off here.
- Built-in adapters, the admin UI and everything else run as on Linux.

**Install with Bitween Setup.** Download `Bitween-Setup-<version>.exe` from the `windows-v<version>`
GitHub release and run it on the server: it checks what the server has, asks where the data goes and
a few settings, and does everything below. Run a newer one to upgrade; remove Bitween in Settings ›
Apps. See [installer/windows](../installer/windows/README.md), also for silent installs. For a step-by-step guide, from preparing the server to installing an integration, see
[Install Bitween on a Windows server](install-windows.md).

**Install with the script.** [`installer/windows/Install-Bitween.ps1`](../installer/windows/README.md),
which Bitween Setup runs, does every step below by itself: it installs what's missing (the .NET runtime, RabbitMQ, and
PostgreSQL when the server has no database), sets up the database, folders, service and
configuration, and starts Bitween. Run it again with a newer build to upgrade.

**Install by hand.** Run every command in PowerShell as administrator.

1. Install the [ASP.NET Core 10 Hosting Bundle](https://dotnet.microsoft.com/download/dotnet/10.0),
   [RabbitMQ](https://www.rabbitmq.com/docs/install-windows) (which installs Erlang and runs as a
   service), and one of the [databases](#databases), or point Bitween at one elsewhere. The Erlang
   installer asks to open the Windows firewall for `epmd` and `erl`: cancel both when Bitween and
   RabbitMQ are on the same server.
2. Give Bitween its own RabbitMQ user. The RabbitMQ service keeps its Erlang cookie in SYSTEM's profile,
   and `rabbitmqctl` can't reach it without a copy. Open a new window after installing, so that
   `ERLANG_HOME` is set:

   ```powershell
   Copy-Item "$env:windir\System32\config\systemprofile\.erlang.cookie" "$env:USERPROFILE\.erlang.cookie" -Force
   cd "C:\Program Files\RabbitMQ Server\rabbitmq_server-*\sbin"
   .\rabbitmq-plugins.bat enable rabbitmq_management
   Restart-Service RabbitMQ
   .\rabbitmqctl.bat add_user bitween "<password>"
   .\rabbitmqctl.bat set_permissions -p / bitween ".*" ".*" ".*"
   .\rabbitmqctl.bat set_user_tags bitween management
   ```

3. Create the database and a login that owns it. On SQL Server, with SQL logins enabled:

   ```sql
   CREATE DATABASE bitween;
   CREATE LOGIN bitween WITH PASSWORD = '<password>';
   USE bitween;
   CREATE USER bitween FOR LOGIN bitween;
   ALTER ROLE db_owner ADD MEMBER bitween;
   ```

   Bitween creates its tables on first start.
4. Build Bitween on a machine with the .NET 10 SDK, Node 22 and Yarn 1; the UI is built into the output:

   ```powershell
   dotnet publish SW.Bitween.Web/SW.Bitween.Web.csproj -c Release -r win-x64 --self-contained false -o C:\Bitween\publish
   ```

   Copy the output to the server, for example to `C:\Program Files\Bitween`.
5. Create the service, without starting it, as the virtual account `NT SERVICE\Bitween`. The account
   exists from here on, which the next steps need. Register the event log source Bitween writes under:

   ```powershell
   sc.exe create Bitween binPath= "C:\Program Files\Bitween\SW.Bitween.Web.exe" start= delayed-auto obj= "NT SERVICE\Bitween"
   Set-ItemProperty HKLM:\SYSTEM\CurrentControlSet\Services\Bitween ImagePath '"C:\Program Files\Bitween\SW.Bitween.Web.exe"'
   sc.exe failure Bitween reset= 86400 actions= restart/60000/restart/60000/restart/60000
   sc.exe failureflag Bitween 1
   New-EventLog -LogName Application -Source Bitween
   ```

   The `ImagePath` line puts the program's path in quotes, which `sc.exe` leaves out: unquoted, Windows
   could run a program at a shorter path up to a space. Delayed start lets RabbitMQ and the database
   start first. `failureflag` restarts Bitween also when it
   stops itself with an error, not only when it crashes.
6. Create the storage folder and allow only the service and administrators to use it. Bitween runs the
   adapter packages kept there, so anyone who can write the folder can run code as Bitween. Use a
   permanent disk: on an Azure VM `D:` is a temporary disk, emptied when the VM is resized or moved.

   ```powershell
   New-Item -ItemType Directory C:\BitweenData
   icacls C:\BitweenData /inheritance:r /grant:r "SYSTEM:(OI)(CI)F" "Administrators:(OI)(CI)F" "NT SERVICE\Bitween:(OI)(CI)M"
   icacls C:\BitweenData /remove:g "Authenticated Users" "Users"
   icacls C:\BitweenData
   ```

   The last command should list exactly those three accounts.
7. Put the configuration in `appsettings.Production.json` beside `SW.Bitween.Web.exe`. Restrict that
   file the same way, as it holds the database password and token key. At least:

   ```json
   {
     "Urls": "http://localhost:8080",
     "ConnectionStrings": {
       "BitweenDb": "Server=localhost;Database=bitween;User Id=bitween;Password=...;TrustServerCertificate=True",
       "RabbitMQ": "amqp://bitween:...@localhost:5672/"
     },
     "Token": { "Key": "...", "Issuer": "bitween", "Audience": "bitween" },
     "Bitween": { "DatabaseType": "MsSql", "StorageProvider": "FileSystem", "InitialAdminPassword": "..." },
     "CloudFiles": { "RootPath": "C:\\BitweenData", "BucketName": "bitween" }
   }
   ```

   That is SQL Server's connection string; for PostgreSQL use `Host=...;Username=...` and `PgSql`. Pick
   a port nothing else on the server uses: other software, such as Tomcat, often has 8080.

   ```powershell
   icacls "C:\Program Files\Bitween\appsettings.Production.json" /inheritance:r /grant:r "SYSTEM:F" "Administrators:F" "NT SERVICE\Bitween:R"
   ```

8. Start it:

   ```powershell
   sc.exe start Bitween
   ```

   Put IIS or another reverse proxy with a certificate in front of `Urls` for HTTPS. If it doesn't stay
   running, `sc.exe` only says error 1053; the reason is in the Application event log, under the source
   `Bitween`.

**Where things are.**

- The service starts in `C:\Windows\System32`, so every path in the configuration must be absolute.
  `CloudFiles:RootPath` refuses a relative one, and configuration is read from the install folder.
- Custom adapters are unpacked into `%ProgramData%\Bitween\adapters` (`Bitween:AdapterCachePath`). At
  each start Bitween creates the folder and lets only its own account, SYSTEM and administrators into
  it, since it runs what it finds there. If it can't write the folder, can't restrict it, or finds it
  made by another account, it [won't start](#when-bitween-wont-start) and says which folder it is.
- Startup problems and other warnings and errors go to the Application event log under the source
  `Bitween`. Without that source registered they go under `.NET Runtime`, prefixed `Bitween:`.
- Bitween tells Windows it has started before it brings the database up to date and checks its
  configuration, so a long upgrade migration isn't stopped by the service manager's 30-second start
  limit. Until those finish, the service shows *Running* but the port doesn't answer.
- Exchange files under `temp30/` and the other temp prefixes are deleted by age by the storage provider
  itself, every hour. Nothing else holds the files, so back up the storage folder with the database,
  while the service is stopped so the two match:

  ```powershell
  Stop-Service Bitween
  Invoke-Sqlcmd -ServerInstance localhost -Query "BACKUP DATABASE bitween TO DISK = N'bitween.bak' WITH COPY_ONLY, INIT"
  Copy-Item C:\BitweenData "<backup folder>\BitweenData" -Recurse
  Start-Service Bitween
  ```

  SQL Server writes `bitween.bak` to its own backup folder (`SERVERPROPERTY('InstanceDefaultBackupPath')`);
  copy it from there to where the storage copy went.

## Databases

Set `Bitween:DatabaseType` and `ConnectionStrings:BitweenDb`.

| Provider | Value | Notes |
|---|---|---|
| PostgreSQL | `PgSql` | Used by the Helm chart and the integration tests. Tables live in the `infolink` schema with snake_case columns. The connection string must contain `Host=` or `Server=`. |
| SQL Server | `MsSql` | |
| MySQL | `MySql` | The default when unset. Targets MySQL 8. The connection is encrypted: `SslMode=Required` unless the connection string sets `SslMode` itself, so for a server without TLS set `SslMode=Preferred` or `None` there. |

Migrations run automatically when the service starts. A failed migration stops startup and is logged with the targeted host and database. The scheduler's tables are created in the same database.

### Azure managed identity

Set `Bitween__UseAzureManagedIdentity=true` and leave the password out of the connection string.

- **Azure SQL.** Bitween appends `Authentication=Active Directory Default` to the connection string.
- **Azure Database for PostgreSQL.** Bitween requests an Entra ID token and refreshes it every 50 minutes, for both the application and the scheduler.

For a user-assigned identity, set `Bitween__AzureManagedIdentityClientId` or `AZURE_CLIENT_ID`. MySQL has no managed identity support.

## Object storage

Set `Bitween:StorageProvider` and the matching `CloudFiles` keys. See [Configuration](configuration.md#storage).

- At each start Bitween writes `.access-check` under the document prefix and reads it back, and [won't start](#when-bitween-wont-start) when it can't. The same file tells the Settings page whether the bucket is open to everyone.
- With the default `temp30/` document prefix, the storage libraries expire exchange files after 30 days. Choose `temp1/`, `temp7/` or `temp365/` for other retention, or a prefix outside those to keep files. The prefix can be changed later on the Settings page.
- For Azure Blob, set `CloudFiles__SubscriptionId` and `CloudFiles__ResourceGroupName`, and give the identity a role that can manage the account's lifecycle policy. The rules are then created at startup. Without them the rules aren't created, and the Settings page can't show any set up by hand. See [Configuration](configuration.md#storage).
- Keep the bucket private: Bitween reads and writes with its own credentials and serves file links itself. On Azure it switches its container to private at startup; with a managed identity, give it a role that can change the container's access level, or set it to Private yourself.
- The chart sets Bitween's public address from its first host name (`ingress.hosts`, or `gateway.hostnames`), `https` unless the Ingress has no TLS for it. Exchange file links are built on it, so a partner handed a roll-up's links can open them. Without a host, roll-ups link through the instance's own address, which only adapters running in Bitween can open.
- `Local` writes files to disk and only starts in Development.
- `FileSystem` keeps files in a folder on a local disk or a network share, for a server with no object store, such as a [Windows server](#windows-server). It deletes files under the temp prefixes by age itself, at startup and every hour.

## RabbitMQ

- Bitween declares its queues at startup, and again whenever work groups or bus-enabled information types change.
- Enable the management plugin and set the three `Bitween:RabbitMqManagement*` keys to get queue health.
- Give each deployment that shares a broker its own `Bitween:QueuePrefix`.

## Data sources

Broker and database connections run only on nodes with `Bitween__BusProvidersEnabled=true`, and they need `ConnectionStrings__RabbitMQ` for leases.

- Install the adapter packages, `bitween.bus.*` and `bitween.db.*`, under `{Bitween:AdapterPath}` like custom adapters. The pipelines in this repository do not publish them.
- The chart has no dedicated values, so pass the settings through `environmentVariables`.
- Database pools are held on every enabled node, so size `MaxPoolSize` against the number of replicas.

See [Data sources](data-sources.md).

## Scaling

Run several replicas behind a load balancer for throughput and availability, and tune prefetch, parallel exchanges and priority per work group. Read the [replica notes](architecture.md#running-more-than-one-replica) about the scheduler first.

## When Bitween won't start

Bitween checks its configuration and its database before it serves anything. When something is wrong it logs one entry, `Bitween can't start until these are fixed:`, with a numbered list of what to change, and exits. Fix everything on the list and redeploy.

- Without `ConnectionStrings:BitweenDb` or `ConnectionStrings:RabbitMQ`, the list is written to the console and holds only the configuration problems; the database is checked on the next start.
- A failed migration is logged on its own, as `Database migration failed on startup against {Host}:{Port}/{Database}`.

## Upgrading

- Migrations apply at startup, so back up the database before deploying a new version.
- Values already in the `Settings` table are not replaced by new configuration. Change them on the Settings page. A startup warning names each one configuration sets differently.
- Upgrading from a version without work groups needs nothing set: at each start Bitween reads the queues that version left behind until they are empty, then removes them.

### Upgrading to exchange status columns

The migration only adds two empty columns to the exchanges table and a small progress table, so it is instant on every database. The [exchange status fill](operations.md#exchange-status-fill) then runs in the background; follow it on **Queue health**. Nothing waits for it, and the pages answer as before until it's done.

- **SQL Server Standard or Express:** the index is built at 00:00 UTC, and saving exchanges pauses for the few minutes it takes. For another hour, set `Bitween__MaintenanceQuietHourUtc` (0 to 23) before deploying.
- **Rolling back past this version** is safe: the earlier version ignores the new columns.

### Upgrading to parallel exchanges

Before this version every lane ran one exchange at a time per node, whatever its prefetch. Now a lane runs up to its **Parallel exchanges** at once, and a lane that leaves it empty takes its prefetch: 12 by default. That is what the documentation always described, but not what deployments saw, so on upgrade:

- **Partners receive concurrent calls.** A partner that got one call at a time from each node can get up to the lane's parallel exchanges at once. One that limits its callers answers 429 and the circuit breaker opens, which is handled, but it is new for that partner.
- **Order within a lane is not kept above 1.** Two exchanges for the same order sent close together, a create and an update, can now run in either order on one node. Order was never kept across nodes.
- **More of everything at once.** Each running exchange can hold a database connection and its payload in memory; five lanes at 12 is 60 at once per node, against Npgsql's default pool of 100. Lanes that use classic (non-resident) adapters start that many processes.

To keep a lane as it was, set it to 1 **before** upgrading: on the Work groups page, set the group's **Parallel exchanges** to 1 and save (the field is stored with the group and ignored by older versions), or for the Ungrouped lane set `Bitween__BusDefaultConcurrency=1` (`busDefaultConcurrency: '1'` in the chart). The results lane of every group runs one at a time either way.

Also in this version: a publish waits for the broker to confirm it (`Bitween__BusPublisherConfirms=false` publishes as before), a pod whose broker is down at boot starts and becomes ready when the bus connects, and a stopping pod drains its running exchanges.

## CI/CD

| Pipeline | Trigger | What it does |
|---|---|---|
| `.github/workflows/bitween-api-cicd-gateway.yml` | Push to `releases/r10.0-develop`, or manual on it | Runs unit and integration tests, pushes the `simplify9/bitween-develop` image to Docker Hub, publishes the production chart (`charts/default`) as `bitween-develop` to `charts.sf9.io` and GHCR, tags the repository, and deploys to the `bitween-dev` namespace on the dev cluster (`app-dev.bitween.io`, on the gateway's `*.bitween.io` wildcard listener). Publishes no NuGet packages. |
| `.github/workflows/bitween-api-cicd-gateway.yml` | Push to `releases/r10.0`, or manual on it | Runs unit and integration tests, pushes the `simplify9/bitween` image to Docker Hub, publishes the `bitween` chart clients install to `charts.sf9.io` and GHCR (`oci://ghcr.io/simplify9/charts/bitween`), pushes `SimplyWorks.Bitween.Sdk`, `SimplyWorks.Bitween.Adapters` and `SimplyWorks.Bitween.Client` to NuGet, tags the repository, and deploys to the `bitween` namespace on the production cluster (`app.bitween.io`, on the gateway's `*.bitween.io` wildcard listener). The deploy runs only while the `BITWEEN_PROD_DEPLOY` repository variable is `true`. |
| `.github/workflows/cli-release.yml` | Called by the CI/CD workflow, never run by hand or by a tag: after the release from `releases/r10.0`, and after each develop build | Publishes the [bitween CLI](cli.md) at the version that run computed, as self-contained single-file binaries for `linux-x64`, `linux-arm64`, `linux-musl-x64`, `linux-musl-arm64`, `osx-x64`, `osx-arm64` and `win-x64`, with a `SHA256SUMS` file. From the release it is `cli-v<version>`, the latest release; from develop, the pre-release `cli-v<version>-dev.<run>`. `scripts/install-cli.sh` installs the latest release, a pre-release only when named. |
| `.github/workflows/windows-installer.yml` | Called by the CI/CD workflow, like the CLI's; also pull requests that change `installer/**` | Builds Bitween Setup, and releases it as `windows-v<version>`, or `windows-v<version>-dev.<run>` from develop. A pull request only gets it as a build artifact. |
| `.github/workflows/sdk-release.yml` | Called by the CI/CD workflow after the release from `releases/r10.0` | Publishes the SDK packages at Bitween's version: the adapter contract as `simplyworks-bitween` to PyPI and `@simplify9/bitween` to GitHub Packages, each tested first against SW-Serverless's SDK, and the client as `@simplify9/bitween-client` to GitHub Packages. Uses the `PYPI_API_TOKEN` secret, and the run's own `GITHUB_TOKEN` for GitHub Packages; a version already published is left alone. |
| `.github/workflows/dotnet-pr-checks.yml` | Pull requests to `releases/**` | Builds the solution and runs the .NET unit and HTTP tests, and the Windows hosting tests on a Windows runner. Changes to only the UI or the docs don't run it |
| `.github/workflows/frontend-tests.yml` | Pull requests to `releases/**` that touch the UI | Runs the UI unit and component tests |
| `.github/workflows/critical-vuln-check.yml` | Pull requests to release and develop branches | Fails while critical Dependabot alerts are open |
| `.github/workflows/dependabot-auto-merge.yml` | Dependabot pull requests | Auto-merges patch updates |
| `azure-pipelines.yml` | `releases/*` | The earlier Azure DevOps pipeline, still in the repository |

Releases are versioned `10.0.x`.
