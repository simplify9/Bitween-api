# Scheduling

Scheduled jobs and aggregations run on schedules. Bitween uses Quartz, with its job store in the Bitween database, through `SimplyWorks.Scheduler`.

## Schedules

A subscription can have several schedules. Each has a recurrence and a time, kept and run in UTC. The admin UI shows and takes them in the viewer's own time zone, with the UTC time beside it, so where clocks change a schedule moves by an hour on the viewer's clock.

| Recurrence | Time fields | Quartz cron |
|---|---|---|
| Hourly | minute | `0 {m} * * * ?` |
| Daily | hour, minute | `0 {m} {h} * * ?` |
| Weekly | day from 0 (Sunday) to 6, hour, minute | `0 {m} {h} ? * {day + 1}` |
| Monthly | day from 1 to 27, hour, minute | `0 {m} {h} {day} * ?` |

In the API a schedule looks like this.

```json
{ "recurrence": "Daily", "days": 0, "hours": 2, "minutes": 30, "backwards": false }
```

The `backwards` flag, shown as *count from the end*, is stored and is part of the job key, but the cron conversion ignores it.

Saving a scheduled job or an aggregation replaces its Quartz triggers, and switching it off removes them. Turning a scheduled job on also turns on the subscription of its first route, which stands for the job; a later route's subscription keeps its own switch. A scheduled job's triggers are keyed by its id, which for a job made before jobs were their own is the id its subscription had, so triggers registered before still run it. The UI gives new scheduled jobs a daily schedule at 00:00 UTC.

## Jobs

| Job | When | What it does |
|---|---|---|
| Receiving job | Each scheduled job's schedules | Runs the receiver. See [Scheduled jobs](entry-points.md#scheduled-jobs). |
| Aggregation job | Each aggregation's schedules | Rolls up finished exchanges. See [Aggregation](exchange-pipeline.md#aggregation). |
| Retry job | The **Retry poll schedule** setting, every minute by default | Runs due automatic retries, dropping any whose exchange was already retried |
| Receive attempt cleanup | `Bitween:ReceiveAttemptCleanupCron`, 03:00 UTC daily by default | Deletes receive attempts older than `Bitween:ReceiveAttemptRetentionDays`, 30 days by default, duplicate records older than 30 days, and audit entries older than `Bitween:AuditRetentionDays` when that is set |
| Inbound message prune | `Bitween:InboundMessagePruneCron`, 03:30 UTC daily by default | Deletes broker deduplication keys older than each data source's window |
| Exchange retention | The **Retention schedule** setting, 04:00 UTC daily by default | Archives and removes exchanges older than **Keep exchanges (days)**. Does nothing while that is 0. See [Data retention](operations.md#data-retention). |
| Quiet subscriptions | `Bitween:QuietSubscriptionsCron`, every 5 minutes by default | Marks subscriptions that expected traffic and got none. See [When traffic stops](entry-points.md#when-traffic-stops). |
| Exchange status fill | `Bitween:XchangeStateFillCron`, every minute by default | Fills in old exchanges once after an upgrade. See [Exchange status fill](operations.md#exchange-status-fill). |
| Metrics prune | `Bitween:MetricsPruneCron`, 03:15 UTC daily by default | Deletes dashboard metrics and queue snapshots past their keeping |
| Queue snapshot | `Bitween:QueueSnapshotCron`, every 5 minutes by default | Records queue totals for the backlog trend, when the RabbitMQ management API is set up |

A job never runs concurrently with itself on one scheduler, and missed fires are skipped rather than caught up.

At startup, a background service registers these system jobs, then the triggers of every scheduled job that is on and every active aggregation. Registration is idempotent.

### Running flag

Before a scheduled job or an aggregation runs, it sets a running flag with a conditional database update, and it clears the flag when it ends. If the flag is already set, the run is skipped. This stops two runs of the same job or aggregation working at once.

If a run is killed before it finishes, the flag stays set and later runs are skipped. Schedule health reports this as **Stuck**. The flag goes stale after `Bitween:StaleRunAfterMinutes`, 120 by default, and the next run then takes it over. To clear it sooner, use **Clear the running mark** on a scheduled job's page, or `POST /api/subscriptions/{id}/clearrunning`, which works for a job or an aggregation and needs `subscriptions.operate`. It is refused while the run is going on the node that serves the request.

## Manual runs

**Receive now** and **Roll up now** schedule a one-off run immediately. Both need `subscriptions.operate`.

## Health and history

| Information | Shown on | Source |
|---|---|---|
| Consecutive failures, last error | Subscription overview and lists | Updated after each run, reset by a successful run |
| Receive attempts | Overview of scheduled jobs and aggregations | Bitween's own record of each run |
| Recent runs | Overview of other scheduled subscriptions | The scheduler's execution history |
| Last run, reliability | Scheduled jobs and Aggregations lists | The newest run, and successes among the last 20 finished runs |
| Schedule health | Status column of those lists | The Quartz triggers themselves |

Receive attempts say what the receiver found: data, with the exchanges it created; nothing new; or a failure and its message. The scheduler's own history only knows whether the job threw, and the receiving job catches its own errors, so receive attempts are the more useful record.

Schedule health reports the worst state across a subscription's triggers.

| State | UI label | Meaning |
|---|---|---|
| Normal | | The triggers exist and will fire |
| Missing | Not scheduled | There are fewer triggers than schedules, so a schedule will never fire |
| Paused | Trigger paused | A Quartz trigger is paused |
| Blocked | Blocked | A Quartz trigger is blocked |
| Error | Trigger error | A Quartz trigger is in error |
| Complete | Schedule ended | Every trigger has finished and will not fire again |
| Stuck | Stuck | The running flag is set but nothing is executing |

Saving the subscription again recreates missing triggers.

Repeated failures pause a subscription only when its **Auto-pause** is set. It is off by default. See [Auto-pause alerts](retries-and-alerts.md#auto-pause-alerts). A scheduled job has no pause, and its failed runs never switch it off.

## Caveats

- Quartz runs clustered, so each fire runs on one replica. Two schedules of one subscription, or a schedule and **Receive now**, are separate jobs and can overlap; the running flag makes the second one skip.
- Scheduled runs ignore a [pause](exchange-pipeline.md#pausing). Only a staging set up as a [prod mirror](prod-mirror.md) holds them.
