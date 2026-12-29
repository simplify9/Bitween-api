using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using SW.Bitween.Domain;
using SW.Bitween.Domain.Gateway;
using SW.Bitween.Domain.ScheduledJobs;
using SW.Bitween.Model;
using SW.Bitween.Services.Adapters;
using SW.PrimitiveTypes;

namespace SW.Bitween.Resources.ScheduledJobs;

/// <summary>Every scheduled job, with its routes. Receiver settings are left out: the job's own read masks them.</summary>
public class Search(BitweenDbContext dbContext, RequestContext requestContext) : IQueryHandler<object>
{
    public async Task<object> Handle()
    {
        await requestContext.EnsurePermission(dbContext, Model.Permissions.Subscriptions.View);
        var jobs = await JobReads.Query(dbContext).OrderBy(j => j.Name).ToListAsync();
        var rows = new List<ScheduledJobRow>();
        foreach (var job in jobs) rows.Add(await JobReads.Row(dbContext, job));
        foreach (var row in rows) row.ReceiverProperties = [];
        return rows;
    }
}

public class Get(BitweenDbContext dbContext, RequestContext requestContext, AdapterStartupValues startupValues)
    : IGetHandler<int, object>
{
    public async Task<object> Handle(int key)
    {
        await requestContext.EnsurePermission(dbContext, Model.Permissions.Subscriptions.View);
        var job = await JobReads.Query(dbContext).SingleOrDefaultAsync(j => j.Id == key)
                  ?? throw new SWNotFoundException(key.ToString());
        var row = await JobReads.Row(dbContext, job);
        await JobReads.AddSteps(dbContext, row);
        // By the pinned version's settings: a secret the current version dropped is still a secret.
        row.ReceiverProperties = await Subscriptions.Get.Mask(startupValues, job.ReceiverRef, row.ReceiverProperties);
        return row;
    }
}

public class Create(BitweenDbContext dbContext, RequestContext requestContext, AdapterRequirements adapterRequirements,
    SubscriptionSchedulerService scheduler, IInfolinkCache cache, EntryPointRevisions revisions = null) : ICommandHandler<ScheduledJobCreate, object>
{
    public async Task<object> Handle(ScheduledJobCreate model)
    {
        await requestContext.EnsurePermission(dbContext, Model.Permissions.Subscriptions.Create);
        await JobWrites.EnsureDocument(dbContext, model.DocumentId);

        var job = new ScheduledJob(JobWrites.Name(model.Name), model.DocumentId);
        await JobWrites.Apply(dbContext, adapterRequirements, job, model);
        dbContext.Add(job);
        await dbContext.SaveChangesAsync();
        // Its deliveries read its checks from the cache: this node's now, even if the broadcast fails.
        cache.Revoke();
        await cache.BroadcastRevoke();
        await scheduler.Sync(job, Array.Empty<Schedule>());
        await (revisions?.RecordAsync(EntryPointKind.ScheduledJob, job.Id) ?? System.Threading.Tasks.Task.CompletedTask);
        return job.Id;
    }
}

public class Update(BitweenDbContext dbContext, RequestContext requestContext, AdapterRequirements adapterRequirements,
    SubscriptionSchedulerService scheduler, IInfolinkCache cache, EntryPointRevisions revisions = null) : ICommandHandler<int, ScheduledJobUpdate, object>
{
    public async Task<object> Handle(int key, ScheduledJobUpdate model)
    {
        await requestContext.EnsurePermission(dbContext, Model.Permissions.Subscriptions.Edit);
        var job = await dbContext.Set<ScheduledJob>().Include(j => j.Routes).SingleOrDefaultAsync(j => j.Id == key)
                  ?? throw new SWNotFoundException(key.ToString());
        if (job.DocumentId != model.DocumentId)
            throw new SWValidationException("DOCUMENT_FIXED",
                "A job's information type is fixed: its routes' subscriptions read it. Make a new job for another one.");

        var oldSchedules = job.Schedules.ToList();
        var wasOff = job.Inactive;
        job.Name = JobWrites.Name(model.Name);
        await JobWrites.Apply(dbContext, adapterRequirements, job, model);
        // The first route's subscription is on and off with its job, as Subscriptions' Update has it.
        // Left off, the job would read its source, and move past what it read, with nothing to take it.
        if (wasOff && !job.Inactive && job.Routes.MinBy(r => r.Id) is { } lead)
        {
            var subscription = await dbContext.FindAsync<Subscription>(lead.SubscriptionId);
            if (subscription != null) subscription.Inactive = false;
        }
        await dbContext.SaveChangesAsync();
        cache.Revoke();
        await cache.BroadcastRevoke();
        if (SyncSchedules) await scheduler.Sync(job, oldSchedules);
        await (revisions?.RecordAsync(EntryPointKind.ScheduledJob, key) ?? System.Threading.Tasks.Task.CompletedTask);
        return null;
    }

    /// <summary>
    /// Off while a restore saves: the scheduler's store isn't in the restore's transaction, so the
    /// restore syncs it once that has committed.
    /// </summary>
    internal bool SyncSchedules { get; set; } = true;
}

/// <summary>The job and its routes. The subscriptions the routes ran stay: others may run them too.</summary>
public class Delete(BitweenDbContext dbContext, RequestContext requestContext, SubscriptionSchedulerService scheduler)
    : IDeleteHandler<int, object>
{
    public async Task<object> Handle(int key)
    {
        await requestContext.EnsurePermission(dbContext, Model.Permissions.Subscriptions.Delete);
        var job = await dbContext.Set<ScheduledJob>().Include(j => j.Routes).SingleOrDefaultAsync(j => j.Id == key)
                  ?? throw new SWNotFoundException(key.ToString());
        dbContext.RemoveRange(job.Routes);
        dbContext.Remove(job);
        await dbContext.SaveChangesAsync();
        await scheduler.UnscheduleAll(job);
        return null;
    }
}

[HandlerName("receivenow")]
public class ReceiveNow(BitweenDbContext dbContext, RequestContext requestContext, SubscriptionSchedulerService scheduler)
    : ICommandHandler<int, SubscriptionReceiveNow, object>
{
    public async Task<object> Handle(int key, SubscriptionReceiveNow request)
    {
        await requestContext.EnsurePermission(dbContext, Model.Permissions.Subscriptions.Operate);
        var job = await dbContext.FindAsync<ScheduledJob>(key) ?? throw new SWNotFoundException(key.ToString());
        job.SetReceiveNow();
        await dbContext.SaveChangesAsync();
        await scheduler.RunNow(job);
        return null;
    }
}

/// <summary>Clears the running flag a run that died with its process left behind. See Subscriptions' ClearRunning.</summary>
[HandlerName("clearrunning")]
public class ClearRunning(BitweenDbContext dbContext, RequestContext requestContext,
    SW.Scheduler.IScheduleRepository scheduleRepo, Quartz.ISchedulerFactory schedulerFactory)
    : ICommandHandler<int, Subscriptions.SubscriptionClearRunning, object>
{
    public async Task<object> Handle(int key, Subscriptions.SubscriptionClearRunning request)
    {
        await requestContext.EnsurePermission(dbContext, Model.Permissions.Subscriptions.Operate);
        var job = await dbContext.FindAsync<ScheduledJob>(key) ?? throw new SWNotFoundException(key.ToString());
        if (!job.IsRunning) return new { job.Id, Cleared = false };
        await Subscriptions.ClearRunning.EnsureNotRunningHere(scheduleRepo, schedulerFactory, key);
        job.ClearRunning();
        await dbContext.SaveChangesAsync();
        return new { job.Id, Cleared = true };
    }
}

[HandlerName(nameof(AddRoute))]
public class AddRoute(BitweenDbContext dbContext, RequestContext requestContext, AdapterRequirements adapterRequirements, EntryPointRevisions revisions = null)
    : ICommandHandler<int, ScheduledJobRouteCreate, object>
{
    public async Task<object> Handle(int jobId, ScheduledJobRouteCreate model)
    {
        await requestContext.EnsurePermission(dbContext, Model.Permissions.Subscriptions.Edit);
        if (model.NewIntegration != null)
            await requestContext.EnsurePermission(dbContext, Model.Permissions.Subscriptions.Create);

        var job = await JobWrites.Load(dbContext, jobId);
        Subscriptions.InlineIntegration.EnsureExactlyOne(model.SubscriptionId, model.NewIntegration);

        var route = new Route { ScheduledJobId = jobId };
        await JobWrites.SetRoute(dbContext, job, route, model);
        if (model.NewIntegration != null)
            // Staged, not saved: both go in on the one save below.
            route.Subscription = await Subscriptions.InlineIntegration.Stage(dbContext, adapterRequirements,
                model.NewIntegration, job.DocumentId, SubscriptionType.Receiving);
        else
            route.SubscriptionId = (await JobWrites.RunnableSubscription(dbContext, job, model.SubscriptionId!.Value)).Id;

        RouteFallbacks.Check(route, job.Routes, "This job");
        job.Routes.Add(route);
        await dbContext.SaveChangesAsync();
        await (revisions?.RecordAsync(EntryPointKind.ScheduledJob, jobId) ?? System.Threading.Tasks.Task.CompletedTask);
        return route.Id;
    }
}

[HandlerName(nameof(UpdateRoute))]
public class UpdateRoute(BitweenDbContext dbContext, RequestContext requestContext, EntryPointRevisions revisions = null)
    : ICommandHandler<int, ScheduledJobRouteUpdate, object>
{
    public async Task<object> Handle(int jobId, ScheduledJobRouteUpdate model)
    {
        await requestContext.EnsurePermission(dbContext, Model.Permissions.Subscriptions.Edit);
        var job = await JobWrites.Load(dbContext, jobId);
        var route = job.Routes.FirstOrDefault(r => r.Id == model.RouteId)
                    ?? throw new SWNotFoundException($"Route with Id {model.RouteId} not found in scheduled job {jobId}");
        if (!model.SubscriptionId.HasValue)
            throw new SWValidationException(GatewayLinkTarget.NeitherGiven, "Pick the integration this route runs.");

        route.SubscriptionId = (await JobWrites.RunnableSubscription(dbContext, job, model.SubscriptionId.Value)).Id;
        await JobWrites.SetRoute(dbContext, job, route, model);
        RouteFallbacks.Check(route, job.Routes, "This job");
        await dbContext.SaveChangesAsync();
        await (revisions?.RecordAsync(EntryPointKind.ScheduledJob, jobId) ?? System.Threading.Tasks.Task.CompletedTask);
        return null;
    }
}

[HandlerName(nameof(RemoveRoute))]
public class RemoveRoute(BitweenDbContext dbContext, RequestContext requestContext, EntryPointRevisions revisions = null)
    : ICommandHandler<int, RemoveScheduledJobRoute, object>
{
    public async Task<object> Handle(int jobId, RemoveScheduledJobRoute request)
    {
        await requestContext.EnsurePermission(dbContext, Model.Permissions.Subscriptions.Edit);
        var job = await JobWrites.Load(dbContext, jobId);
        var route = job.Routes.FirstOrDefault(r => r.Id == request.RouteId)
                    ?? throw new SWNotFoundException($"Route with Id {request.RouteId} not found in scheduled job {jobId}");
        dbContext.Remove(route);
        await dbContext.SaveChangesAsync();
        await (revisions?.RecordAsync(EntryPointKind.ScheduledJob, jobId) ?? System.Threading.Tasks.Task.CompletedTask);
        return null;
    }
}

internal static class JobReads
{
    /// <summary>What the canvas draws of each route's subscription, and whether its partner maps it their own way.</summary>
    public static async Task AddSteps(BitweenDbContext dbContext, ScheduledJobRow row)
    {
        var subscriptionIds = row.Routes.Select(r => r.SubscriptionId!.Value).Distinct().ToList();
        var subscriptions = await dbContext.Set<Subscription>().AsNoTracking()
            .Where(s => subscriptionIds.Contains(s.Id))
            .Select(s => new { s.Id, s.MapperId, s.HandlerId, s.HandlerProperties, s.ResponseMessageTypeName, s.PartnerId })
            .ToDictionaryAsync(s => s.Id);
        var own = (await dbContext.Set<PartnerMapping>().AsNoTracking()
                .Where(m => subscriptionIds.Contains(m.SubscriptionId))
                .Select(m => new { m.SubscriptionId, m.PartnerId }).ToListAsync())
            .Select(m => (m.SubscriptionId, m.PartnerId)).ToHashSet();
        var then = await Subscriptions.ThenSteps.OfAsync(dbContext, subscriptionIds);
        foreach (var route in row.Routes)
        {
            var id = route.SubscriptionId!.Value;
            if (subscriptions.TryGetValue(id, out var s))
            {
                route.MapperId = s.MapperId;
                route.HandlerId = s.HandlerId;
                route.DeliveryTarget = Services.DeliveryTarget.Of(s.HandlerId, s.HandlerProperties);
                route.ResponseMessageTypeName = s.ResponseMessageTypeName;
            }
            // A route with no partner of its own runs as its subscription's, mapping included.
            var runsAs = route.PartnerId ?? (route.PartnerMatch == null && subscriptions.TryGetValue(id, out var sub) ? sub.PartnerId : null);
            route.OwnMapping = runsAs is { } partnerId && own.Contains((id, partnerId));
            route.Then = (then.GetValueOrDefault(id) ?? []).Select(Subscriptions.ThenSteps.ToModel).ToList();
        }
    }

    public static IQueryable<ScheduledJob> Query(BitweenDbContext dbContext) =>
        dbContext.Set<ScheduledJob>().AsNoTracking()
            .Include(j => j.Routes).ThenInclude(r => r.Subscription)
            .Include(j => j.Routes).ThenInclude(r => r.Partner);

    public static Task<ScheduledJobRow> Row(BitweenDbContext dbContext, ScheduledJob job) => Task.FromResult(new ScheduledJobRow
    {
        Id = job.Id,
        Name = job.Name,
        DocumentId = job.DocumentId,
        ReceiverId = job.ReceiverId,
        ReceiverVersion = job.ReceiverVersion,
        ReceiverProperties = job.ReceiverProperties.ToKeyAndValueCollection(),
        DataSourceId = job.DataSourceId,
        Inactive = job.Inactive,
        WhenNoRoute = job.WhenNoRoute,
        Checks = Services.EntryCheck.Read(job),
        ReceiveOn = job.ReceiveOn,
        IsRunning = job.IsRunning,
        RunningSince = job.RunningSince,
        ConsecutiveFailures = job.ConsecutiveFailures,
        LastException = job.LastException,
        Schedules = job.Schedules.Select(s => new ScheduleView
        {
            Backwards = s.Backwards,
            Recurrence = s.Recurrence,
            Days = s.On.Days,
            Hours = s.On.Hours,
            Minutes = s.On.Minutes
        }).ToList(),
        Routes = job.Routes.OrderBy(r => r.Id).Select(r => new ScheduledJobRouteDto
        {
            Id = r.Id,
            Name = r.Name,
            SubscriptionId = r.SubscriptionId,
            SubscriptionName = r.Subscription?.Name,
            NamePattern = r.NamePattern,
            MatchExpression = r.MatchExpression,
            PartnerId = r.PartnerId,
            PartnerName = r.Partner?.Name,
            PartnerMatch = r.PartnerMatch,
            Fallback = r.Fallback,
            Inactive = r.Inactive,
        }).ToList(),
    });
}

internal static class JobWrites
{
    private const string PrivateSentinel = "__private__";

    public static string Name(string name) =>
        string.IsNullOrWhiteSpace(name) || name.Trim().Length > 100
            ? throw new SWValidationException("INVALID_NAME", "Name the job, in at most 100 characters.")
            : name.Trim();

    public static async Task EnsureDocument(BitweenDbContext dbContext, int documentId)
    {
        if (!await dbContext.Set<Document>().AnyAsync(d => d.Id == documentId))
            throw new SWValidationException("INVALID_DOCUMENT", "Choose the information type this job reads.");
    }

    public static async Task<ScheduledJob> Load(BitweenDbContext dbContext, int jobId) =>
        await dbContext.Set<ScheduledJob>().Include(j => j.Routes).SingleOrDefaultAsync(j => j.Id == jobId)
        ?? throw new SWNotFoundException($"Scheduled job {jobId} not found");

    /// <summary>Settings shared by create and update, so a field can't work on one and not the other.</summary>
    public static async Task Apply(BitweenDbContext dbContext, AdapterRequirements adapterRequirements,
        ScheduledJob job, ScheduledJobCreate model)
    {
        var receiverId = string.IsNullOrWhiteSpace(model.ReceiverId) ? null : model.ReceiverId.Trim();
        var pin = receiverId == null || string.IsNullOrWhiteSpace(model.ReceiverVersion) ? null : model.ReceiverVersion.Trim();
        var changed = !string.Equals(job.ReceiverRef,
            SW.Serverless.Contract.Catalog.AdapterCatalogPaths.Ref(receiverId, pin), StringComparison.OrdinalIgnoreCase);
        await adapterRequirements.EnsureRunnable("receiver", receiverId, pin, changed);

        if (model.DataSourceId is { } dataSourceId && !await dbContext.Set<Domain.DataSources.DataSource>().AnyAsync(d => d.Id == dataSourceId))
            throw new SWValidationException("INVALID_DATA_SOURCE", $"Data source {dataSourceId} was not found.");
        if (!Enum.IsDefined(model.WhenNoRoute))
            throw new SWValidationException("INVALID_NO_ROUTE", "Say whether an item no route takes is left, dropped or fails the run.");

        // A private value sent back as the sentinel keeps what is stored - for the same receiver only.
        var stored = job.ReceiverProperties;
        var keep = AdapterSecretProperties.MayKeepStoredSecrets(job.ReceiverId, receiverId, stored,
            (model.ReceiverProperties ?? []).Select(kv => new KeyValuePair<string, string>(kv.Key, kv.Value)));
        var properties = new Dictionary<string, string>();
        foreach (var kv in model.ReceiverProperties ?? [])
        {
            if (kv.Value != PrivateSentinel) properties[kv.Key] = kv.Value;
            else if (keep && stored.TryGetValue(kv.Key, out var value)) properties[kv.Key] = value;
        }

        job.ReceiverId = receiverId;
        job.ReceiverVersion = pin;
        job.SetReceiverProperties(properties);
        await Services.Connections.ConnectionReferences.EnsureExist(dbContext, job.ReceiverProperties);
        job.DataSourceId = model.DataSourceId;
        job.WhenNoRoute = model.WhenNoRoute;
        Services.EntryCheck.Apply(job, model.Checks);
        job.Inactive = model.Inactive;

        var schedules = (model.Schedules ?? []).Select(dto => new Schedule(dto.Recurrence,
            TimeSpan.Parse($"{dto.Days}.{dto.Hours}:{dto.Minutes}:0"), dto.Backwards)).ToList();
        if (schedules.Count > 0) job.SetSchedules(schedules);
        else if (!job.Inactive)
            throw new SWValidationException("NO_SCHEDULE", "A job that is on needs a schedule to run on.");
    }

    public static async Task SetRoute(BitweenDbContext dbContext, ScheduledJob job, Route route, ScheduledJobRouteCreate model)
    {
        if (model.PartnerId is { } partnerId && !await dbContext.Set<Partner>().AnyAsync(p => p.Id == partnerId))
            throw new SWValidationException("INVALID_PARTNER", $"Partner {partnerId} was not found.");
        var pattern = string.IsNullOrWhiteSpace(model.NamePattern) ? null : model.NamePattern.Trim();
        if (pattern?.Length > ScheduledJobRouteCreate.NamePatternMaxLength)
            throw new SWValidationException("INVALID_NAME_PATTERN",
                $"A name pattern can be at most {ScheduledJobRouteCreate.NamePatternMaxLength} characters.");

        var partnerMatch = await Services.PartnerMatching.Check(dbContext, model.PartnerMatch, model.PartnerId, job.DocumentId);

        // Null keeps the name: callers that never send one don't wipe it.
        if (model.Name != null || route.Id == 0) route.Name = BusGateways.AddRoute.RouteName(model.Name);
        route.NamePattern = pattern;
        route.MatchExpression = model.MatchExpression;
        route.PartnerId = model.PartnerId;
        route.PartnerMatch = partnerMatch;
        route.Fallback = model.Fallback;
        route.Inactive = model.Inactive;
    }

    /// <summary>A job's route runs a scheduled job's subscription that reads what the job picks up.</summary>
    public static async Task<Subscription> RunnableSubscription(BitweenDbContext dbContext, ScheduledJob job, int subscriptionId)
    {
        var subscription = await dbContext.Set<Subscription>().SingleOrDefaultAsync(s => s.Id == subscriptionId)
                           ?? throw new SWValidationException(GatewayLinkTarget.NeitherGiven, $"Subscription {subscriptionId} was not found.");
        if (subscription.Type != SubscriptionType.Receiving)
            throw new SWValidationException("WRONG_SUBSCRIPTION_TYPE",
                "A scheduled job's route runs a scheduled job's subscription.");
        if (subscription.DocumentId != job.DocumentId)
            throw new SWValidationException("WRONG_DOCUMENT",
                "That subscription reads another information type than this job picks up.");
        return subscription;
    }
}
