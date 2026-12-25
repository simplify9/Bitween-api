# Admin UI

The admin UI is a React single-page app in `SW.Bitween.Web/ClientApp`. It is built into `SW.Bitween.Web/wwwroot` and served by the same process as the API, from the site root.

Every page and action is gated by permissions. Pages and most actions a member cannot use are hidden. On a page they may only view, some controls are shown greyed out.

Lists keep their search, filters and page in the URL, and Exchanges its filters, so a filtered view can be shared as a link. A few views don't: the tab and open change on **Partner changes**, the search and type buttons on the Flow map (**Focus on** is kept), and the search and kind filter on Adapters (its tab is kept).

Press Ctrl+K (⌘K on a Mac) to go to any page, open a configured item by name or start making one.

## Signing in

The sign-in page offers email and password, Microsoft, an [OpenID Connect provider](security.md#openid-connect), or any of them together, depending on settings. With a mail server and a public address (`Bitween:PublicUrl`) set, and password sign-in on, it also offers **Forgot password?**. Invite and reset emails lead to a page where the member chooses their password. After sign-in, members land on the first page their permissions allow, and a partner's people land on the [partner portal](security.md#partner-portal). Sessions end after 30 minutes with no activity.

## Times

Every time is shown in the viewer's own time zone, the browser's, and names it: `Dec 23, 12:40 PM GMT+3`. Schedules and date filters are entered in it too. Bitween keeps times in UTC, which the API, emails and notifications still give them in. A chart with a column per day counts each day in UTC.

## Work that takes long

Four things can take long, and carry on in the background once they take more than three seconds: Bring from prod's list and bringing what was picked, a bulk retry and working out what it will run, and exporting exchange files. You can go on to other pages meanwhile. The top bar shows what is running, for how long and, for a bulk retry or an export, how far it has got, with **Cancel**. A bulk retry takes up to 500,000 exchanges and goes at the pipeline's pace; an export takes up to 50,000, and downloads straight to disk when it's ready. When one finishes while you're elsewhere, or after you closed its window, a notice says so with **Open**, which goes back to where it was asked from - Bring from prod's window reopens, and for bringing it shows what was brought - or, for an export, **Download**. Every other page loads as it always has. See [Work that takes long](api-reference.md#work-that-takes-long).

## Operate

| Page | What it does |
|---|---|
| **Exchanges** | Search and filter every exchange with live refresh, optionally showing only the latest attempt of each retry chain. The list is grouped by arrival by default: one row per [arrival](concepts.md#arrivals), with its promoted values, the error that failed it, where each delivery went (its route, with a dot for how it went, worst first, each opening its exchange) and the worst of their statuses, and opens to its exchanges. An arrival with a single delivery is that exchange's row: its values, route, status and pipeline, opened in one click. The Success tab then lists arrivals whose every delivery succeeded. An arrival whose deliveries are all on hold is listed too, unless a filter only exchanges have (status, error, promoted values) is set. Exchanges from before arrivals were recorded are listed on their own, in their place by date, and open straight to the exchange. Ticking an arrival selects its deliveries that match the filter, latest attempts only, and the box at the top does so for the whole page, then offers everything that matches. Turn **Group by arrival** off for one row per exchange. A link to particular exchanges (an exchange id, or all of one arrival's exchanges) opens the flat list. For a few minutes after an upgrade, while its index is built, the flat list shows instead, with a note saying so. An exchange's panel shows its arrival, with a link to all of the arrival's exchanges. A filter's operator is picked on its chip: *is* or *is not*, *contains* or *does not contain*; subscription, partner and information type can pick several (*is any of*, *is none of*), and any number of promoted properties can be filtered on at once. Expand a row to see each stage's file, formatted or raw, plus the exception, promoted properties and the retry chain. On a failed exchange, **Explain this failure** asks the AI provider for what went wrong and what to change ([Explaining a failure](configuration.md#explaining-a-failure)). Retry one exchange, a selection, or every match of the current filters after previewing the plan. **Send in** sends a document into Bitween by hand, as if it had arrived, then opens the arrival it made with every exchange it led to. **Ask** turns a plain-English question into these filters with AI ([Asking your exchanges](configuration.md#asking-your-exchanges)). |
| **Scheduled retries** | Automatic retries waiting to run, with the policy that scheduled each one. Run one now. |
| **Queue health** | Live RabbitMQ lanes, backlogs, dead letters, alerts and orphaned queues. |
| **Flow map** | A read-only map of every entry point (API gateways, bus gateways and scheduled jobs), bus message types and subscriptions, with warnings for loops, entry points without callers or routes, and messages nobody listens to. A bus gateway on a customer's broker is drawn as fed by it, not by the internal bus. What is switched off is marked, and doesn't count as listening. Each gateway, job and subscription shows its last 24 hours (how many it ran, how many failed), and a path into one that failed is drawn red; it refreshes every minute. **Search the map** and the type buttons fade what they leave out; **Focus on** keeps one node and everything after it (kept in the address as `?focus=`). |

In an exchange's panel, **Copy cURL** gives the exchange's HTTP request as a command for a terminal or Postman, with a placeholder for every key and password: the request Bitween made to the partner, when the built-in HTTP handler delivers it, and the call that came in, when it came through an API gateway.

## Subscriptions

| Page | What it does |
|---|---|
| **API gateways** | The same canvas as a bus gateway: where partners call on the left, and every route branching off it. Each route card says who it is for (every caller, or named ones), whether it **Answers** a `/sync` call, and **Off** when it runs nothing; its subscription shows Validation, Transformation, Delivery and Then. Copy the sync and async URLs from the toolbar. With nothing selected, the panels have the gateway's own sections: **Callers** (who may call, what each sends, the route that answers it, and its own answers, edited in a dialog), **How partners call it** (URL name and sign-in), **What /sync answers** (wait, error detail, failed-delivery answers, and the answers when no route runs or none answers), **Turned away** and **History**. A route's panel sets its callers, Answers the caller, Runs, Runs as, filter and subscription. Ticking Answers the caller when another route already answers one of its callers warns at once and offers **Make this route answer … instead**: the other route stops answering them in the same save. The canvas's **Partner** filter lists the gateway's callers and the partners its routes run as, and shows the routes either way tied to the one picked. Route and gateway settings save from the one save bar, a route's **Runs** box included. Callers save from their own dialog, and Running/Off, the gateway's or a subscription's, takes effect as soon as it is confirmed. Subscriptions here are Running or Off; there is no Paused. Its **Checks** card works as on a bus gateway; with a caller picked in the **Partner** filter it shows that caller's checks. A caller's dialog sets its own: the schema as the gateway has it, checked or off, and its rules as the gateway's, added to them, instead of them, or none. **Versions** lists each save of the gateway, its callers and its routes; one can be compared with now and restored, all of it in one step, as a new version. |
| **Bus gateways** | A canvas per gateway: its source on the left and every route branching off it, each with its subscription's Transformation, Delivery and Then. Each route card is titled by the route's name, or its subscription's when it has none, and has a **When** block underneath: each clause of its filter on its own line (with "all of" or "any of" when there are several, up to three lines and then "and N more"), "Every message" when it has no filter, or "Otherwise" for the fallback. Then step cards have the same block. The step that is open keeps its card, marked **Open**, in front of its subscription; click it to change its condition, what it hands on or who it runs as. Every Then step of a subscription is drawn beside the others; open one to see its subscription in place, or click another to open that one instead. Pan by scrolling or dragging, zoom by pinching or Ctrl + scroll, and search or filter routes by partner and state. The panels under the canvas edit the selected route (name, filter, partner, subscription, history) or step, and show the subscription's full panels: running state, health, versions, history and notifications. Running, Paused and Off apply at once; everything else saves together from the save bar. Drag the divider to resize the panels, or hide them. Choose whether the gateway reads the internal bus or a queue on a customer's broker. A **Checks** card sits between the source and the routes: what every message is checked against before any route runs (the information type's schema, unless switched off, and the gateway's rules), each with where it comes from. Its panel switches the schema off or on, adds rules (a filter-style condition and the message a refused message fails with), and tries a pasted sample against them, edits included. Checks save from the same save bar. Its **Versions** do the same for the gateway, its checks and its routes. For many routes, **Table** in the filter bar lists them as rows instead: route, filter, who it is for or runs as, the subscription it runs and its health, sortable by name, subscription or health (worst first); the same search and filters hide the rows they leave out, and a row opens its route. The view is kept in the address (`?view=table`), so it can be shared. API gateways and scheduled jobs have the same table. Without a click, the canvas shows each route's last 7 days (delivered, failed, how long ago the latest was) and the source's facts: how partners sign in and how many callers on an API gateway, the next and last run of a job, the connection of a broker. Zoomed out below 60%, cards show only their names and health, so a big gateway stays legible. A route's panel lists its 5 latest exchanges, each opening on Exchanges. |
| **Scheduled jobs** | Each job with what it reads, its routes and their worst health, last run, reliability, next run and schedule health; receive now from the row. A job's page is the same canvas as a gateway's: its source on the left and every route branching off it, each showing the file names or email subjects it takes, **Off**, or **Fallback**. With nothing selected, the panels are Source, Schedule, When no route matches, Runs (the route each item went to, and items no route took) and History. The job's canvas has the same **Checks** card, for every item it picks up. Its **Versions** do the same for the job and its routes. |
| **Response subscriptions** | The same canvas, with one pipeline instead of routes: **Responses** on the left (what feeds it, what it carries, whether it also runs on a bad response), then its Validation, Transformation, Delivery and Then. With nothing selected, the panels list the subscriptions whose Then steps feed it. |
| **Aggregations** | Aggregation subscriptions and their sources; roll up now from the row. An aggregation's page is the same canvas, with one pipeline: **Rolls up** on the left (its source, schedule and next run), then its Transformation, Delivery and Then. With nothing selected, the panels have what it rolls up, what it collects, its partner, its schedule and its runs. **Roll up now** is on the toolbar. |
| **All subscriptions** | Every subscription, filtered by type, information type, partner and status. |
| **Partners** | Partner properties and API keys, and everything that uses each partner. Whether the partner's portal changes need approval, and which properties their people see or may change in the portal. |
| **Partner changes** | Changes partners make in the [partner portal](security.md#partner-portal), to their mappings or their details, that wait for approval, beside what the partner has now, with Approve and Reject; and the latest decided. The sidebar shows how many wait. |

### Making a new one

**+ New** on any of these pages, or **New subscription** on All subscriptions, opens the new one's canvas straight away, before anything exists. Its first card asks for what it can't be made without: a name and a URL name for an API gateway; a name and an information type for a bus gateway; a name, an information type, a source and a schedule for a scheduled job; what it carries for a response subscription; what it rolls up and its partner for an aggregation. A response subscription and an aggregation also need their delivery, set on the pipeline beside it. The bar at the bottom says what is still needed. Nothing is saved until **Create**; its page then takes over in place. On a gateway or a job, **Add route** creates it first and opens its first route. Leaving a new gateway or job with something filled in asks first. A scheduled job is made off, and so is an aggregation unless **On as soon as it is made** is ticked, because its first run collects everything its source has ever produced. **New subscription** asks first what starts it; for an API gateway, a bus gateway or a scheduled job it then lists the ones you have, which open with a new route started, beside **New**.

### Subscription studio

Opening a subscription that is not on a canvas shows its pipeline as a row of stages, which depend on its type. Response subscriptions and aggregations open on their canvas instead.

| Type | Stages |
|---|---|
| Scheduled job | Source, Schedule, Transformation, Delivery, Response |
| Aggregation | Rolls up, Schedule, Transformation, Delivery, Response |
| API gateway and API call | Trigger, Validation, Transformation, Delivery, Response |
| Bus gateway | Trigger, Transformation, Delivery, Response (Then on the gateway's canvas) |
| Internal | Trigger, Transformation, Delivery, Response |

Selecting a stage opens its editor. Adapter stages pick an adapter and fill in its properties, with a menu for inserting partner and global tokens and a hint showing what each token resolves to. The Transformation stage opens the visual mapping editor.

The **Response** stage lists the subscription's [Then steps](exchange-pipeline.md#6-response-routing). Each step runs a response subscription on the delivery's reply or on the original file, and can have a condition, a partner it runs as, and a name. Everything that runs after the delivery is one list, added from one **Add** menu: *Run a response subscription* (an existing one), *Run a new response subscription* (defined there and then), and *Publish the reply on the bus*, which has no condition. A saved step is folded to one line saying what it runs, what it hands on, when, and as whom; click it to change it. On the canvas, the Then card lists each step with when it runs, and each step's own card shows its condition, its partner and a Fallback badge.

When a stage uses a database or broker adapter, it also binds the subscription to a data source and picks the statement and operation, the receive mode and batch size, or where to publish. See [Databases](databases.md) and [External brokers](external-brokers.md).

With no stage selected, the overview shows health, next and last run, work group, retry policy, a retry budget banner once a budget is spent, receive attempts or recent runs, recent exchanges, notifications and change history. The **Notifications** card picks channels and when each sends; a new channel can be made from there without losing the page's edits. **Suggest with AI**, beside the retry policy, proposes one from the subscription's own failures ([Suggesting a policy with AI](retries-and-alerts.md#suggesting-a-policy-with-ai)). Header buttons pause or resume, receive or roll up now, create an aggregation of this subscription, and delete it.

Edits stay a draft until saved from the bar at the bottom of the page.

#### Versions

Each save that changes a subscription's configuration, from creating it on, is recorded as a version:
who saved it, when, and which settings it changed. The **Versions** panel on the overview lists the last
50. **Compare** shows each setting that differs from now, side by side. **Restore** saves the version's
configuration as the subscription: checked like any save, recorded as a new version, and leaving whether
it is active as it is.

A version never holds a secret. A setting its adapter marks as secret, or one the adapter doesn't
describe, is kept as `__private__`, so restoring keeps the value the subscription has now, unless the
version points at another destination (a host, a URL): a save that changes a destination drops the
secrets the sentinel stood for, so they are entered again. Running state, such as failure counts and
pauses, is not part of a version. Subscriptions saved before versions existed start their history at
their next save.

## Configuration

| Page | What it does |
|---|---|
| **Data sources** | Broker and database connections. Settings forms are built from the adapter. Test a connection, watch live health, and for databases manage SQL statements with save-time checks and browse the schema. |
| **Information types** | Name, code, format, promoted properties, bus availability and message type name, and what uses each type. Promoted properties are dragged into order, which is the order lists show them in; the first names archived exchanges. With a duplicate window, the type's page counts the week's [duplicates](concepts.md#duplicates) and offers **Drop duplicates**. |
| **Global values** | Value sets, and the subscriptions that reference each key. |
| **Adapters** | Built-in and custom adapters with their settings, versions and the subscriptions that use them. With `adapter-source.view`, read the source a version was published with and compare two versions. With `adapter-source.edit`, write Python, JavaScript and TypeScript adapters in the editor; with `adapter-source.operate`, publish them and make a version current. The **Marketplace** tab lists the connectors of the registry set under Settings, marks those already installed or with an update, and installs one ([Installing from the marketplace](adapters.md#installing-from-the-marketplace)). |
| **Connections** | OAuth clients whose tokens Bitween keeps, with their status, when each token runs out and what uses each ([Connections](adapters.md#connections)). **Authorize** opens the provider's approval page for an approve-once connection, and **Test** renews the token now. A connection an app had its own user approve shows them, with the app's service account, beside **Authorized**: `by jane@example.com (via Example app)` ([Approving a connection from your own app](connection-approval.md)). |
| **Work groups** | Queue settings and live throughput per lane. |
| **Retry policies** | Groups, conditions, budgets and which notification channel each alert goes through. Each group opens on a page of its own and saves the policy from there. The usage panel shows spent budgets per subscription, and the test panel runs the groups as saved against sample errors. |

## Administration

| Page | What it does |
|---|---|
| **Team** | Members: add with an invite (emailed when a mail server is set, otherwise a link to send) or a password, resend an expired invite, choose their role (one per member), set a password, unlock, disable and remove. Invited members show as *Invited* until they choose a password. Roles: a permission matrix with a live preview of the navigation the role would see. A partner's people are added here too, as **A partner's person**, and hold partner roles; they sign in to the [partner portal](security.md#partner-portal) and see nothing else. |
| **Settings** | Runtime settings by section, including branding with an instant preview. Values owned by the environment are shown read-only. Documents & storage shows the bucket's deletion rules and what the retention settings do, and asks before saving a change to them. **Mail server** is the server Email channels send through. **AI** is the provider and API key AI features use ([AI](configuration.md#ai)). **Notification channels** lists channels and who uses each, and links to any legacy notifiers. Each channel opens on a page of its own: Email, Microsoft Teams and Slack first, any other adapter one click away, a test message, and its recent sends. A role with the notification permissions but not Settings, such as the built-in Member and Viewer, finds only the Notification channels section here. |
| **Service accounts** | Accounts for programs, such as a job applying configuration or a pipeline publishing adapters. They sign in with tokens, never with a password ([Service accounts](security.md#service-accounts)). |
| **Nodes** | Every node of the cluster, its version and what it runs ([Data retention](operations.md#data-retention)). |
| **Audit trail** | Every configuration change with its old and new values. |

On a staging that mirrors prod, the subscription and gateway lists can bring prod's items in and say how each one's test against prod went, and each subscription's page compares it with prod's and tests it with prod's traffic. See [Prod mirror](prod-mirror.md).

The **Dashboard** opens from the logo, and includes failures still to act on and the retry chains that keep failing. **Profile** lets members change their display name and password, shows their access, whether a Microsoft account is linked, and the apps connected to their account, which they can disconnect.

## Mapping editors

`/subscriptions/{id}/mapper` opens the rules-based editor, unless the subscription uses the legacy JSON mapper, which keeps its own editor. See [Mapping](mapping.md).

## Building and testing

```bash
cd SW.Bitween.Web/ClientApp
yarn install
yarn build        # type-checks and writes into ../wwwroot
yarn test         # Vitest
yarn lint         # oxlint
yarn test:e2e     # Playwright, against a running API and database
```

The Vite dev server has no proxy to the API, and the app calls `/api` on its own origin. The working loop is to build, then let the .NET host serve the result. See [Development](development.md).

The UI is built with React 19, TypeScript, Vite, Tailwind CSS 4, React Router, TanStack Query, CodeMirror and MSAL.
