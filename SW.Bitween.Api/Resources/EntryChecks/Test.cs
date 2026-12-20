using System.Linq;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using SW.Bitween.Domain;
using SW.Bitween.Domain.Gateway;
using SW.Bitween.Domain.ScheduledJobs;
using SW.Bitween.Model;
using SW.Bitween.Services;
using SW.PrimitiveTypes;

namespace SW.Bitween.Resources.EntryChecks;

/// <summary>
/// How a sample document fares against an entry point's checks - the schema and every rule, each
/// with where it comes from - edits not yet saved included. Nothing is saved or delivered.
/// </summary>
public class Test(RequestContext requestContext, BitweenDbContext dbContext, FilterService filter)
    : ICommandHandler<EntryChecksTest, EntryChecksTestResult>
{
    /// <summary>A sample to try checks on, not a batch.</summary>
    public const int MaxSampleLength = 1_000_000;

    public async Task<EntryChecksTestResult> Handle(EntryChecksTest request)
    {
        if (string.IsNullOrEmpty(request.Data))
            throw new SWValidationException("NO_SAMPLE", "Paste a sample document to check.");
        if (request.Data.Length > MaxSampleLength)
            throw new SWValidationException("SAMPLE_TOO_LONG", "The sample is too long to check here.");

        var (entry, documentId, caller, callerName) = await EntryOf(request);
        var checks = EntryCheck.For(Draft(entry, request.Checks), DraftCaller(caller, request.CallerChecks), callerName);
        var document = await dbContext.Set<Document>().AsNoTracking().FirstOrDefaultAsync(d => d.Id == documentId)
                       ?? throw new SWNotFoundException($"Information type {documentId} not found");

        var outcomes = await EntryCheck.Run(filter, document, new XchangeFile(request.Data, "sample"), checks);
        return new EntryChecksTestResult { Passed = outcomes.All(o => o.Passed), Outcomes = outcomes };
    }

    private async Task<(IEntryChecks Entry, int DocumentId, ApiGatewayCaller Caller, string CallerName)> EntryOf(EntryChecksTest request)
    {
        switch (request.EntryKind)
        {
            case "apiGateway":
            {
                await requestContext.EnsurePermission(dbContext, Model.Permissions.ApiGateways.View);
                var gateway = await dbContext.Set<ApiGateway>().AsNoTracking().Include(g => g.Callers).ThenInclude(c => c.Partner)
                                  .FirstOrDefaultAsync(g => g.Id == request.EntryId)
                              ?? throw new SWNotFoundException($"API gateway {request.EntryId} not found");
                var caller = request.PartnerId is { } partnerId
                    ? gateway.Callers.FirstOrDefault(c => c.PartnerId == partnerId)
                      ?? throw new SWValidationException("NOT_A_CALLER", "That partner doesn't call this gateway.")
                    : null;
                // Without a caller, the type its callers send - when they all send one.
                var documentId = caller?.DocumentId ?? gateway.Callers.Select(c => c.DocumentId).Distinct().ToList() switch
                {
                    [var only] => only,
                    [] => throw new SWValidationException("NO_CALLERS", "This gateway has no callers yet, so nothing tells what a call carries."),
                    _ => throw new SWValidationException("PICK_A_CALLER", "Its callers send different types. Pick the caller to test as."),
                };
                return (gateway, documentId, caller, caller?.Partner?.Name);
            }
            case "busGateway":
            {
                await requestContext.EnsurePermission(dbContext, Model.Permissions.BusGateways.View);
                var gateway = await dbContext.Set<BusGateway>().AsNoTracking().FirstOrDefaultAsync(g => g.Id == request.EntryId)
                              ?? throw new SWNotFoundException($"Bus gateway {request.EntryId} not found");
                return (gateway, gateway.DocumentId, null, null);
            }
            case "scheduledJob":
            {
                await requestContext.EnsurePermission(dbContext, Model.Permissions.Subscriptions.View);
                var job = await dbContext.Set<ScheduledJob>().AsNoTracking().FirstOrDefaultAsync(j => j.Id == request.EntryId)
                          ?? throw new SWNotFoundException($"Scheduled job {request.EntryId} not found");
                return (job, job.DocumentId, null, null);
            }
            default:
                throw new SWValidationException("INVALID_ENTRY_KIND", "Say which kind of entry point: apiGateway, busGateway or scheduledJob.");
        }
    }

    /// <summary>The entry point's checks with the edits not yet saved, without touching what is stored.</summary>
    private static IEntryChecks Draft(IEntryChecks entry, Model.EntryChecks edited) => edited == null
        ? entry
        : new StoredEntryChecks { Name = entry.Name, SchemaCheck = edited.SchemaCheck, CheckRules = EntryCheck.Valid(edited.Rules) };

    private static ApiGatewayCaller DraftCaller(ApiGatewayCaller caller, CallerChecks edited)
    {
        if (caller == null || edited == null) return caller;
        var draft = new ApiGatewayCaller { PartnerId = caller.PartnerId, DocumentId = caller.DocumentId };
        EntryCheck.Apply(draft, edited);
        return draft;
    }
}
