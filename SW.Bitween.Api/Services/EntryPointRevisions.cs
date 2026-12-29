using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using SW.Bitween.Domain.Gateway;
using SW.Bitween.Domain.ScheduledJobs;
using SW.Bitween.Model;
using SW.PrimitiveTypes;

namespace SW.Bitween;

/// <summary>
/// An entry point's history: a revision recorded after each save that changed its configuration - its
/// own settings, its checks, its callers or its routes - so a bad routing change can be undone in one step.
/// </summary>
/// <remarks>
/// Recorded by the handlers that save one, after their save, as a subscription's revisions are. A
/// restore saves through the same handlers, many times over; it pauses recording and records once at
/// the end, so it becomes one revision of its own.
/// </remarks>
public class EntryPointRevisions(BitweenDbContext dbContext, AdapterStartupValues startupValues,
    RequestContext requestContext, SubscriptionRevisions subscriptionRevisions, ILogger<EntryPointRevisions> logger)
{
    /// <summary>Revisions kept per entry point; older ones are removed as new ones are recorded.</summary>
    public const int Keep = 50;

    /// <summary>Set while a restore saves; it records once at the end.</summary>
    public bool Paused { get; set; }

    public static EntryPointKind KindOf(string entryKind) => entryKind switch
    {
        "apiGateway" => EntryPointKind.ApiGateway,
        "busGateway" => EntryPointKind.BusGateway,
        "scheduledJob" => EntryPointKind.ScheduledJob,
        _ => throw new SWValidationException("INVALID_ENTRY_KIND",
            "Say which kind of entry point: apiGateway, busGateway or scheduledJob."),
    };

    /// <summary>
    /// Records the entry point as it is now, unless it is what its last revision holds. Called after a
    /// save has committed, so a failure here is logged rather than failing it.
    /// </summary>
    /// <param name="made">The subscription made in the same save, whose own history starts with it.</param>
    public async Task RecordAsync(EntryPointKind kind, int entryId, Domain.Subscription made = null)
    {
        if (made != null) await subscriptionRevisions.RecordAsync(made.Id);
        if (Paused) return;
        try
        {
            await RecordOrThrowAsync(kind, entryId);
        }
        catch (Exception ex)
        {
            logger.LogWarning(ex, "{Kind} {EntryId} was saved, but its revision could not be recorded.", kind, entryId);
        }
    }

    /// <summary>
    /// Records the entry point as it is now, failing if it can't: for a restore, which records inside
    /// its own transaction, so it is never put back without the revision that says so.
    /// </summary>
    public async Task RecordOrThrowAsync(EntryPointKind kind, int entryId)
    {
        var snapshot = await SnapshotAsync(kind, entryId);
        if (snapshot == null) return;
        var last = await dbContext.Set<EntryPointRevision>().AsNoTracking()
            .Where(r => r.Kind == kind && r.EntryId == entryId)
            .OrderByDescending(r => r.Number)
            .Select(r => new { r.Number, r.Snapshot })
            .FirstOrDefaultAsync();
        if (last != null && JToken.DeepEquals(JToken.Parse(last.Snapshot), snapshot)) return;

        var number = (last?.Number ?? 0) + 1;
        dbContext.Add(new EntryPointRevision(kind, entryId, number, snapshot.ToString(Formatting.None),
            requestContext.GetNameIdentifier()));
        await dbContext.SaveChangesAsync();
        if (number - Keep > 0)
            await dbContext.Set<EntryPointRevision>()
                .Where(r => r.Kind == kind && r.EntryId == entryId && r.Number <= number - Keep)
                .ExecuteDeleteAsync();
    }

    /// <summary><c>{ settings, callers, routes }</c> as it is now; null when there is no such entry point.</summary>
    public Task<JObject> SnapshotAsync(EntryPointKind kind, int entryId) => kind switch
    {
        EntryPointKind.ApiGateway => ApiGatewayAsync(entryId),
        EntryPointKind.BusGateway => BusGatewayAsync(entryId),
        _ => ScheduledJobAsync(entryId),
    };

    static JObject Json(object value, params string[] without)
    {
        var json = JObject.FromObject(value, SubscriptionRevisions.Json);
        foreach (var name in without) json.Remove(name);
        return json;
    }

    static JObject Snapshot(JObject settings, IEnumerable<JObject> callers, IEnumerable<JObject> routes) => new()
    {
        ["settings"] = settings,
        ["callers"] = new JArray(callers),
        ["routes"] = new JArray(routes),
    };

    async Task<JObject> ApiGatewayAsync(int id)
    {
        var g = await dbContext.Set<ApiGateway>().AsNoTracking()
            .Include(x => x.Callers)
            .Include(x => x.Routes).ThenInclude(r => r.Callers)
            .AsSplitQuery()
            .FirstOrDefaultAsync(x => x.Id == id);
        if (g == null) return null;
        // Running or off isn't configuration: it applies at once, and restoring never touches it.
        var settings = Json(new ApiGatewayCreate
        {
            Name = g.Name,
            UrlName = g.UrlName,
            Authentication = Resources.ApiGateways.GatewayAuthentication.Read(g),
            FailureAnswer = g.FailureAnswer,
            SyncAnswers = SyncAnswerLevels.Read(g),
            Answers = GatewayAnswers.Read(g),
            Checks = Services.EntryCheck.Read(g),
        }, "inactive");
        var callers = g.Callers.OrderBy(c => c.PartnerId).Select(c => Json(new ApiGatewayCallerCreate
        {
            PartnerId = c.PartnerId,
            DocumentId = c.DocumentId,
            SyncAnswers = SyncAnswerLevels.Read(c),
            Answers = GatewayAnswers.Read(c),
            Checks = Services.EntryCheck.Read(c),
        }));
        var routes = g.Routes.OrderBy(r => r.Id).Select(r => Json(new ApiGatewayRouteUpdate
        {
            RouteId = r.Id,
            Name = r.Name,
            SubscriptionId = r.SubscriptionId,
            Callers = r.Callers.Select(c => c.PartnerId).Order().ToList(),
            AnswersCaller = r.AnswersCaller,
            Inactive = r.Inactive,
            PartnerId = r.PartnerId,
            MatchExpression = r.MatchExpression,
            Fallback = r.Fallback,
        }, "newIntegration", "takeAnswer"));
        return Snapshot(settings, callers, routes);
    }

    async Task<JObject> BusGatewayAsync(int id)
    {
        var g = await dbContext.Set<BusGateway>().AsNoTracking().Include(x => x.Routes)
            .FirstOrDefaultAsync(x => x.Id == id);
        if (g == null) return null;
        var dataSource = g.DataSourceId is { } dataSourceId
            ? await dbContext.Set<Domain.DataSources.DataSource>().AsNoTracking().FirstOrDefaultAsync(d => d.Id == dataSourceId)
            : null;
        var settings = Json(new BusGatewayUpdate
        {
            Name = g.Name,
            DocumentId = g.DocumentId,
            DataSourceId = g.DataSourceId,
            Endpoint = g.Endpoint,
            // As the API reads them: a secret as the sentinel, which a restore sends back to keep it.
            EndpointProperties = Resources.DataSources.Secrets.Mask(g.EndpointProperties, dataSource?.SecretProperties),
            Checks = Services.EntryCheck.Read(g),
        }, "inactive");
        var routes = (g.Routes ?? []).OrderBy(r => r.Id).Select(r => Json(new BusGatewayRouteUpdate
        {
            RouteId = r.Id,
            Name = r.Name,
            SubscriptionId = r.SubscriptionId,
            PartnerId = r.PartnerId,
            MatchExpression = r.MatchExpression,
            Fallback = r.Fallback,
        }, "newIntegration"));
        return Snapshot(settings, [], routes);
    }

    async Task<JObject> ScheduledJobAsync(int id)
    {
        var job = await dbContext.Set<ScheduledJob>().AsNoTracking().Include(j => j.Routes)
            .FirstOrDefaultAsync(j => j.Id == id);
        if (job == null) return null;
        var settings = Json(new ScheduledJobUpdate
        {
            Name = job.Name,
            DocumentId = job.DocumentId,
            ReceiverId = job.ReceiverId,
            ReceiverVersion = job.ReceiverVersion,
            // Stored, so as a subscription's revision is: only what the pinned receiver version says
            // isn't secret. The sentinel keeps the job's value on restore.
            ReceiverProperties = await SubscriptionRevisions.OnlyWhatIsNotSecret(startupValues, job.ReceiverRef,
                job.ReceiverProperties.ToKeyAndValueCollection()),
            DataSourceId = job.DataSourceId,
            Schedules = job.Schedules.Select(s => new ScheduleView
            {
                Backwards = s.Backwards,
                Recurrence = s.Recurrence,
                Days = s.On.Days,
                Hours = s.On.Hours,
                Minutes = s.On.Minutes,
            }).ToList(),
            WhenNoRoute = job.WhenNoRoute,
            Checks = Services.EntryCheck.Read(job),
        }, "inactive");
        var routes = (job.Routes ?? []).OrderBy(r => r.Id).Select(r => Json(new ScheduledJobRouteUpdate
        {
            RouteId = r.Id,
            Name = r.Name,
            SubscriptionId = r.SubscriptionId,
            NamePattern = r.NamePattern,
            MatchExpression = r.MatchExpression,
            PartnerId = r.PartnerId,
            Fallback = r.Fallback,
            Inactive = r.Inactive,
        }, "newIntegration"));
        return Snapshot(settings, [], routes);
    }
}
