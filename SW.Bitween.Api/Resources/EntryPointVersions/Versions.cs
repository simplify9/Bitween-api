using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Newtonsoft.Json.Linq;
using SW.Bitween.Domain.Gateway;
using SW.Bitween.Domain.ScheduledJobs;
using SW.Bitween.Model;
using SW.PrimitiveTypes;

namespace SW.Bitween.Resources.EntryPointVersions;

public class EntryPointHistoryRequest
{
    /// <summary>apiGateway, busGateway or scheduledJob.</summary>
    public string EntryKind { get; set; }
    public int EntryId { get; set; }
}

public class EntryPointRevisionRequest : EntryPointHistoryRequest
{
    public int Number { get; set; }
}

/// <summary>One save in an entry point's history, and which parts of it the save changed.</summary>
public record EntryPointRevisionRow(int Number, DateTime SavedOn, string SavedBy, IReadOnlyList<string> Changed);

internal static class Access
{
    /// <summary>Who may read an entry point's versions, and who may restore one.</summary>
    public static string Permission(EntryPointKind kind, bool edit) => kind switch
    {
        EntryPointKind.ApiGateway => edit ? Model.Permissions.ApiGateways.Edit : Model.Permissions.ApiGateways.View,
        EntryPointKind.BusGateway => edit ? Model.Permissions.BusGateways.Edit : Model.Permissions.BusGateways.View,
        _ => edit ? Model.Permissions.Subscriptions.Edit : Model.Permissions.Subscriptions.View,
    };

    /// <summary>
    /// What differs between two snapshots: each setting by its name, then "callers" and "routes" as
    /// wholes - and, for routes, how many were added, removed or changed.
    /// </summary>
    public static List<string> Changes(JObject before, JObject after)
    {
        var changed = new List<string>();
        var a = before["settings"] as JObject ?? new JObject();
        var b = after["settings"] as JObject ?? new JObject();
        changed.AddRange(a.Properties().Select(p => p.Name).Union(b.Properties().Select(p => p.Name))
            .Where(name => !JToken.DeepEquals(a[name], b[name])).OrderBy(n => n));
        if (!JToken.DeepEquals(before["callers"], after["callers"])) changed.Add("callers");
        var was = Routes(before);
        var now = Routes(after);
        var added = now.Keys.Count(id => !was.ContainsKey(id));
        var removed = was.Keys.Count(id => !now.ContainsKey(id));
        var edited = now.Keys.Count(id => was.TryGetValue(id, out var old) && !JToken.DeepEquals(old, now[id]));
        if (added > 0) changed.Add(added == 1 ? "a route added" : $"{added} routes added");
        if (removed > 0) changed.Add(removed == 1 ? "a route removed" : $"{removed} routes removed");
        if (edited > 0) changed.Add(edited == 1 ? "a route changed" : $"{edited} routes changed");
        return changed;
    }

    static Dictionary<int, JToken> Routes(JObject snapshot) =>
        (snapshot["routes"] as JArray ?? []).OfType<JObject>()
        .Where(r => r["routeId"] != null)
        .ToDictionary(r => r.Value<int>("routeId"), r => (JToken)r);

    /// <summary>Accounts by their id, as revisions record them, to the name they're shown by.</summary>
    public static async Task<Dictionary<string, string>> AccountNames(BitweenDbContext dbContext, IEnumerable<string> ids)
    {
        var numeric = ids.Distinct().Select(id => int.TryParse(id, out var n) ? n : (int?)null)
            .Where(n => n != null).Select(n => n.Value).ToList();
        return await dbContext.Set<Domain.Accounts.Account>().AsNoTracking()
            .Where(a => numeric.Contains(a.Id))
            .ToDictionaryAsync(a => a.Id.ToString(), a => a.DisplayName);
    }
}

/// <summary>An entry point's revisions, newest first: who saved it, when, and what each save changed.</summary>
[HandlerName("history")]
public class History(BitweenDbContext dbContext, RequestContext requestContext) : IQueryHandler<EntryPointHistoryRequest, object>
{
    public async Task<object> Handle(EntryPointHistoryRequest request)
    {
        var kind = EntryPointRevisions.KindOf(request.EntryKind);
        await requestContext.EnsurePermission(dbContext, Access.Permission(kind, edit: false));
        var revisions = await dbContext.Set<EntryPointRevision>().AsNoTracking()
            .Where(r => r.Kind == kind && r.EntryId == request.EntryId)
            .OrderBy(r => r.Number)
            .ToListAsync();
        var names = await Access.AccountNames(dbContext, revisions.Select(r => r.SavedBy ?? ""));
        var rows = new List<EntryPointRevisionRow>();
        JObject previous = null;
        foreach (var revision in revisions)
        {
            var snapshot = JObject.Parse(revision.Snapshot);
            rows.Add(new EntryPointRevisionRow(revision.Number, revision.SavedOn,
                names.GetValueOrDefault(revision.SavedBy ?? "", revision.SavedBy),
                previous == null ? [] : Access.Changes(previous, snapshot)));
            previous = snapshot;
        }

        rows.Reverse();
        return rows;
    }
}

/// <summary>One revision, beside the entry point as it is now, and what restoring it would change.</summary>
[HandlerName("revision")]
public class Revision(BitweenDbContext dbContext, RequestContext requestContext, EntryPointRevisions revisions)
    : IQueryHandler<EntryPointRevisionRequest, object>
{
    public async Task<object> Handle(EntryPointRevisionRequest request)
    {
        var kind = EntryPointRevisions.KindOf(request.EntryKind);
        await requestContext.EnsurePermission(dbContext, Access.Permission(kind, edit: false));
        var revision = await dbContext.Set<EntryPointRevision>().AsNoTracking()
                           .FirstOrDefaultAsync(r => r.Kind == kind && r.EntryId == request.EntryId && r.Number == request.Number)
                       ?? throw new SWNotFoundException($"{request.EntryKind}/{request.EntryId}/{request.Number}");
        var then = JObject.Parse(revision.Snapshot);
        var now = await revisions.SnapshotAsync(kind, request.EntryId) ?? new JObject();
        return new { revision.Number, revision.SavedOn, Snapshot = then, Current = now, Restoring = Access.Changes(now, then) };
    }
}

/// <summary>
/// Puts an entry point back as a revision had it: its settings, checks, callers and routes, in one go.
/// Saved through the ordinary save handlers, in one transaction, so it is checked as any save is and
/// becomes one revision of its own.
/// </summary>
/// <remarks>
/// Running or off isn't touched, nor are secrets: a revision holds them as the sentinel, which keeps
/// what the entry point has now. A route the revision had that is gone since is made again, with a
/// new id. Answers and fallbacks are cleared first and set again last, so two routes never both hold
/// one while the others are being put back.
/// </remarks>
[HandlerName("restore")]
public class Restore(BitweenDbContext dbContext, RequestContext requestContext, EntryPointRevisions revisions,
    IInfolinkCache cache, IServiceProvider services) : ICommandHandler<EntryPointRevisionRequest, object>
{
    public async Task<object> Handle(EntryPointRevisionRequest request)
    {
        var kind = EntryPointRevisions.KindOf(request.EntryKind);
        await requestContext.EnsurePermission(dbContext, Access.Permission(kind, edit: true));
        var revision = await dbContext.Set<EntryPointRevision>().AsNoTracking()
                           .FirstOrDefaultAsync(r => r.Kind == kind && r.EntryId == request.EntryId && r.Number == request.Number)
                       ?? throw new SWNotFoundException($"{request.EntryKind}/{request.EntryId}/{request.Number}");
        var target = JObject.Parse(revision.Snapshot);
        var id = request.EntryId;
        // A job's schedules as they are, for its triggers to be moved from once the restore has committed.
        var oldSchedules = kind == EntryPointKind.ScheduledJob
            ? (await dbContext.Set<ScheduledJob>().AsNoTracking().FirstOrDefaultAsync(j => j.Id == id))?.Schedules.ToList()
            : null;

        revisions.Paused = true;
        try
        {
            await using var transaction = await dbContext.Database.BeginTransactionAsync();
            switch (kind)
            {
                case EntryPointKind.ApiGateway: await RestoreApiGateway(id, target); break;
                case EntryPointKind.BusGateway: await RestoreBusGateway(id, target); break;
                default: await RestoreScheduledJob(id, target); break;
            }
            // In the transaction: put back with the revision that says so, or not at all.
            await revisions.RecordOrThrowAsync(kind, id);
            await transaction.CommitAsync();
        }
        finally
        {
            revisions.Paused = false;
            dbContext.ChangeTracker.Clear();
        }

        cache.Revoke();
        await cache.BroadcastRevoke();
        if (oldSchedules != null)
        {
            var job = await dbContext.Set<ScheduledJob>().AsNoTracking().FirstAsync(j => j.Id == id);
            await services.GetRequiredService<SubscriptionSchedulerService>().Sync(job, oldSchedules);
        }
        return null;
    }

    T Handler<T>() => ActivatorUtilities.CreateInstance<T>(services);
    static T Model<T>(JToken token) => token.ToObject<T>(Newtonsoft.Json.JsonSerializer.Create(new Newtonsoft.Json.JsonSerializerSettings
    {
        Converters = { new JsonConverters.PropertyMatchSpecificationJsonConverter(), new Newtonsoft.Json.Converters.StringEnumConverter() },
    }));
    static List<JObject> Items(JObject target, string name) => (target[name] as JArray ?? []).OfType<JObject>().ToList();

    /// <summary>
    /// A revision's routes, a missing name as an empty one: the save handlers keep the name they have
    /// when given none, and a route unnamed then has to lose the name it was given since.
    /// </summary>
    static List<T> Routes<T>(JObject target, Func<T, string> name, Action<T> clearName) where T : class
    {
        var routes = Items(target, "routes").Select(Model<T>).ToList();
        foreach (var route in routes.Where(r => name(r) == null)) clearName(route);
        return routes;
    }

    async Task RestoreApiGateway(int id, JObject target)
    {
        var gateway = await dbContext.Set<ApiGateway>().AsNoTracking().Include(g => g.Callers).Include(g => g.Routes)
                          .AsSplitQuery().FirstOrDefaultAsync(g => g.Id == id)
                      ?? throw new SWNotFoundException($"API gateway {id} not found");
        var settings = Model<ApiGatewayUpdate>(target["settings"]);
        settings.Inactive = gateway.Inactive;
        await Handler<ApiGateways.Update>().Handle(id, settings);

        var callers = Items(target, "callers").Select(Model<ApiGatewayCallerCreate>).ToList();
        var routes = Routes<ApiGatewayRouteUpdate>(target, r => r.Name, r => r.Name = "");
        var existing = gateway.Routes.Select(r => r.Id).ToHashSet();
        foreach (var gone in existing.Where(r => routes.All(t => t.RouteId != r)))
            await Handler<ApiGateways.RemoveRoute>().Handle(id, new RemoveRouteRequest { RouteId = gone });
        // The routes kept, with no answer, fallback or callers for now: none clashes with one not yet
        // put back, and a caller can go back to the type it sent then without a route naming it.
        foreach (var route in routes.Where(r => existing.Contains(r.RouteId)))
            await Handler<ApiGateways.UpdateRoute>().Handle(id, With(route, answers: false, fallback: false, callers: []));

        foreach (var caller in callers)
            if (gateway.Callers.Any(c => c.PartnerId == caller.PartnerId))
                await Handler<ApiGateways.UpdateCaller>().Handle(id, caller);
            else
                await Handler<ApiGateways.AddCaller>().Handle(id, caller);

        foreach (var route in routes)
        {
            route.TakeAnswer = true;
            if (existing.Contains(route.RouteId)) await Handler<ApiGateways.UpdateRoute>().Handle(id, route);
            else await Handler<ApiGateways.AddRoute>().Handle(id, route);
        }

        foreach (var gone in gateway.Callers.Where(c => callers.All(t => t.PartnerId != c.PartnerId)))
            await Handler<ApiGateways.RemoveCaller>().Handle(id, new RemoveApiGatewayCallerRequest { PartnerId = gone.PartnerId });
    }

    static ApiGatewayRouteUpdate With(ApiGatewayRouteUpdate route, bool answers, bool fallback, List<int> callers) => new()
    {
        RouteId = route.RouteId,
        Name = route.Name,
        SubscriptionId = route.SubscriptionId,
        Callers = callers,
        AnswersCaller = answers && route.AnswersCaller,
        Inactive = route.Inactive,
        PartnerId = route.PartnerId,
        MatchExpression = route.MatchExpression,
        Fallback = fallback && route.Fallback,
    };

    async Task RestoreBusGateway(int id, JObject target)
    {
        var gateway = await dbContext.Set<BusGateway>().AsNoTracking().Include(g => g.Routes)
                          .FirstOrDefaultAsync(g => g.Id == id)
                      ?? throw new SWNotFoundException($"Bus gateway {id} not found");
        var settings = Model<BusGatewayUpdate>(target["settings"]);
        settings.Inactive = gateway.Inactive;
        await Handler<BusGateways.Update>().Handle(id, settings);

        var routes = Routes<BusGatewayRouteUpdate>(target, r => r.Name, r => r.Name = "");
        var existing = (gateway.Routes ?? []).Select(r => r.Id).ToHashSet();
        foreach (var gone in existing.Where(r => routes.All(t => t.RouteId != r)))
            await Handler<BusGateways.RemoveRoute>().Handle(id, new RemoveRouteRequest { RouteId = gone });
        foreach (var route in routes.Where(r => existing.Contains(r.RouteId) && r.Fallback))
            await Handler<BusGateways.UpdateRoute>().Handle(id, new BusGatewayRouteUpdate
            {
                RouteId = route.RouteId, Name = route.Name, SubscriptionId = route.SubscriptionId,
                PartnerId = route.PartnerId, MatchExpression = route.MatchExpression, Fallback = false,
            });
        // Those that stop being the fallback first, then the one that becomes it.
        foreach (var route in routes.OrderBy(r => r.Fallback))
            if (existing.Contains(route.RouteId)) await Handler<BusGateways.UpdateRoute>().Handle(id, route);
            else await Handler<BusGateways.AddRoute>().Handle(id, route);
    }

    async Task RestoreScheduledJob(int id, JObject target)
    {
        var job = await dbContext.Set<ScheduledJob>().AsNoTracking().Include(j => j.Routes)
                      .FirstOrDefaultAsync(j => j.Id == id)
                  ?? throw new SWNotFoundException($"Scheduled job {id} not found");
        var settings = Model<ScheduledJobUpdate>(target["settings"]);
        settings.Inactive = job.Inactive;
        var update = Handler<ScheduledJobs.Update>();
        update.SyncSchedules = false;
        await update.Handle(id, settings);
        // An empty list keeps a job's schedules when it's off; the revision had none, so it has none.
        if ((settings.Schedules ?? []).Count == 0 && job.Schedules.Count > 0)
        {
            var tracked = await dbContext.Set<ScheduledJob>().FirstAsync(j => j.Id == id);
            tracked.ClearSchedules();
            await dbContext.SaveChangesAsync();
        }

        var routes = Routes<ScheduledJobRouteUpdate>(target, r => r.Name, r => r.Name = "");
        var existing = (job.Routes ?? []).Select(r => r.Id).ToHashSet();
        foreach (var gone in existing.Where(r => routes.All(t => t.RouteId != r)))
            await Handler<ScheduledJobs.RemoveRoute>().Handle(id, new RemoveScheduledJobRoute { RouteId = gone });
        foreach (var route in routes.Where(r => existing.Contains(r.RouteId) && r.Fallback))
            await Handler<ScheduledJobs.UpdateRoute>().Handle(id, new ScheduledJobRouteUpdate
            {
                RouteId = route.RouteId, Name = route.Name, SubscriptionId = route.SubscriptionId, NamePattern = route.NamePattern,
                MatchExpression = route.MatchExpression, PartnerId = route.PartnerId, PartnerMatch = route.PartnerMatch,
                Fallback = false, Inactive = route.Inactive,
            });
        foreach (var route in routes.OrderBy(r => r.Fallback))
            if (existing.Contains(route.RouteId)) await Handler<ScheduledJobs.UpdateRoute>().Handle(id, route);
            else await Handler<ScheduledJobs.AddRoute>().Handle(id, route);
    }
}
