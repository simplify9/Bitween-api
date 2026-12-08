using System;
using System.Linq;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using SW.Bitween.Domain;
using SW.Bitween.Model;
using SW.PrimitiveTypes;

namespace SW.Bitween.Resources.Xchanges;

/// <summary>
/// <c>POST xchanges/removefiles</c>: deletes the named exchanges' files (input, output and response) from
/// storage now, rather than when the bucket's rule would. For a client that keeps what passed through
/// Bitween for less time than Bitween's storage does, such as one that removes what it read once its own
/// retention period is over.
/// </summary>
/// <remarks>
/// The exchanges themselves stay, with their status, timings and promoted properties: only the files go,
/// and read as deleted on request from then on, so such an exchange can no longer be retried. One still running, or
/// waiting for a scheduled retry, is left alone, since both read the input again. Asking twice is
/// harmless.
/// </remarks>
[HandlerName("removefiles")]
public class RemoveFiles(BitweenDbContext dbContext, RequestContext requestContext, XchangeService xchangeService,
    ICloudFilesService cloudFiles) : ICommandHandler<XchangeFilesRemoval, object>
{
    public async Task<object> Handle(XchangeFilesRemoval request)
    {
        await requestContext.EnsurePermission(dbContext, Model.Permissions.Exchanges.Operate);

        var ids = (request?.Ids ?? [])
            .Where(id => !string.IsNullOrWhiteSpace(id))
            .Select(id => id.Trim())
            .Distinct()
            .ToList();
        if (ids.Count == 0)
            throw new SWValidationException("NO_EXCHANGES", "Name the exchanges whose files to remove.");
        if (ids.Count > XchangeFilesRemoved.Limit)
            throw new SWValidationException("TOO_MANY",
                $"At most {XchangeFilesRemoved.Limit} exchanges at a time; {ids.Count} were named.");

        var found = await dbContext.Set<Xchange>().AsNoTracking()
            .Where(x => ids.Contains(x.Id))
            .Select(x => new
            {
                x.Id,
                x.FilesPrefix,
                Busy = !dbContext.Set<XchangeResult>().Any(r => r.Id == x.Id) ||
                       dbContext.Set<DelayedRetry>().Any(d => d.Id == x.Id),
            })
            .ToListAsync();

        var answer = new XchangeFilesRemoved
        {
            NotFound = ids.Except(found.Select(x => x.Id)).ToList(),
            Busy = found.Where(x => x.Busy).Select(x => x.Id).ToList(),
        };

        foreach (var xchange in found.Where(x => !x.Busy))
        {
            foreach (var type in Enum.GetValues<XchangeFileType>())
            {
                try
                {
                    await cloudFiles.DeleteAsync(xchangeService.FileKey(xchange.Id, xchange.FilesPrefix, type));
                }
                catch (Exception ex) when (StorageErrors.IsNotFound(ex))
                {
                    // Never written (an exchange with no output, say), or gone already.
                }
            }
            answer.Removed.Add(xchange.Id);
            // One entry each, naming the exchange: how a later read of its files tells "deleted on
            // request" from "missing" (XchangeService.OpenFile).
            dbContext.Record(requestContext, OperatorAction.RemoveFiles, xchange.Id, "Files deleted from storage on request");
        }

        if (answer.Removed.Count > 0) await dbContext.SaveChangesAsync();
        return answer;
    }
}
