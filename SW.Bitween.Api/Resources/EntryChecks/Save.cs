using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using SW.Bitween.Domain.Gateway;
using SW.Bitween.Domain.ScheduledJobs;
using SW.Bitween.Model;
using SW.Bitween.Services;
using SW.PrimitiveTypes;

namespace SW.Bitween.Resources.EntryChecks;

/// <summary>
/// Saves an entry point's checks on their own, so a screen saving them beside the entry point's other
/// settings can't write back an older copy of those.
/// </summary>
[HandlerName("save")]
public class Save(RequestContext requestContext, BitweenDbContext dbContext, IInfolinkCache cache,
    EntryPointRevisions revisions = null)
    : ICommandHandler<EntryChecksSave, object>
{
    public async Task<object> Handle(EntryChecksSave request)
    {
        IEntryChecks entry = request.EntryKind switch
        {
            "apiGateway" => await Load<ApiGateway>(Model.Permissions.ApiGateways.Edit, request.EntryId),
            "busGateway" => await Load<BusGateway>(Model.Permissions.BusGateways.Edit, request.EntryId),
            "scheduledJob" => await Load<ScheduledJob>(Model.Permissions.Subscriptions.Edit, request.EntryId),
            _ => throw new SWValidationException("INVALID_ENTRY_KIND",
                "Say which kind of entry point: apiGateway, busGateway or scheduledJob."),
        };
        EntryCheck.Apply(entry, request.Checks ?? throw new SWValidationException("NO_CHECKS", "Send the checks to save."));
        await dbContext.SaveChangesAsync();
        // A bus gateway's or a job's deliveries read their checks from the cache: this node's now, even
        // if the broadcast to the others fails.
        cache.Revoke();
        await cache.BroadcastRevoke();
        await (revisions?.RecordAsync(EntryPointRevisions.KindOf(request.EntryKind), request.EntryId) ?? Task.CompletedTask);
        return null;
    }

    private async Task<T> Load<T>(string permission, int id) where T : class, IEntryChecks
    {
        await requestContext.EnsurePermission(dbContext, permission);
        return await dbContext.Set<T>().FirstOrDefaultAsync(e => EF.Property<int>(e, "Id") == id)
               ?? throw new SWNotFoundException($"Entry point {id} not found");
    }
}
