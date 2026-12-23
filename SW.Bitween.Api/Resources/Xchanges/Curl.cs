using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Threading.Tasks;
using DotLiquid.Exceptions;
using Microsoft.EntityFrameworkCore;
using Newtonsoft.Json;
using SW.Bitween.Domain;
using SW.Bitween.Domain.Gateway;
using SW.Bitween.Model;
using SW.Bitween.Services;
using SW.PrimitiveTypes;

namespace SW.Bitween.Resources.Xchanges;

/// <summary>
/// An exchange's HTTP requests as curl commands: the one that delivered it, and the one that brought it
/// in. For anyone who may read its documents, which is all a command holds: see <see cref="ExchangeCurl"/>.
/// </summary>
[HandlerName("curl")]
public class Curl(BitweenDbContext dbContext, RequestContext requestContext, XchangeService xchangeService,
    BitweenOptions options, FileLinks links) : IQueryHandler<XchangeCurlRequest, object>
{
    public async Task<object> Handle(XchangeCurlRequest request)
    {
        await requestContext.EnsurePermission(dbContext, Model.Permissions.Exchanges.View);

        var xchange = await dbContext.Set<Xchange>().AsNoTracking().FirstOrDefaultAsync(x => x.Id == request.Id)
                      ?? throw new SWNotFoundException(request.Id);
        return new XchangeCurl { Sent = await Sent(xchange), Received = await Received(xchange) };
    }

    async Task<CurlCommand> Sent(Xchange xchange)
    {
        if (string.IsNullOrEmpty(xchange.HandlerId)) return None("This exchange isn't delivered anywhere.");
        if (!xchange.HandlerId.Equals("NativeHttpHandler", StringComparison.OrdinalIgnoreCase))
            return None($"It is delivered by {xchange.HandlerId}, and only the built-in HTTP handler's requests can be shown as cURL.");

        // What the handler is given: the mapped document, or the input when nothing maps it.
        var mapped = xchange.MapperId != null;
        var result = await dbContext.Set<XchangeResult>().AsNoTracking().FirstOrDefaultAsync(r => r.Id == xchange.Id);
        if (mapped && result == null) return None("It is still running, so there is no mapped document to send yet.");
        if (mapped && result.OutputSize == 0 && !result.Success) return None("It failed before its delivery, so no request was made.");

        return await Make(async () => ExchangeCurl.Sent(xchange.HandlerProperties,
            await xchangeService.GetFile(xchange, mapped ? XchangeFileType.Output : XchangeFileType.Input),
            FileName(mapped ? result.OutputName : xchange.InputName), await Secrets(xchange.PartnerId)));
    }

    async Task<CurlCommand> Received(Xchange xchange)
    {
        // A response exchange runs on the reply to another delivery, not on what came in.
        if (xchange.ArrivalId == null || xchange.SourceXchangeId != null) return null;
        var gateway = await (
            from arrival in dbContext.Set<Arrival>()
            join g in dbContext.Set<ApiGateway>() on arrival.EntryId equals g.Id
            where arrival.Id == xchange.ArrivalId && arrival.Kind == ArrivalKind.ApiGateway
            select g).AsNoTracking().FirstOrDefaultAsync();
        if (gateway == null) return null;

        return await Make(async () =>
        {
            var document = await xchangeService.GetFile(xchange, XchangeFileType.Input);
            var contentType = !string.IsNullOrEmpty(xchange.InputContentType) ? xchange.InputContentType
                : document.TrimStart().StartsWith('<') ? "application/xml" : "application/json";
            return ExchangeCurl.Received(gateway, links.BaseUrl, options.PartnerKeyHeader, document, contentType,
                FileName(xchange.InputName));
        });
    }

    /// <summary>The partner's and the global values marked secret: an exchange keeps its settings with them filled in.</summary>
    async Task<List<KeyValuePair<string, string>>> Secrets(int? partnerId)
    {
        var partner = await dbContext.Set<Partner>().AsNoTracking().Where(p => p.Id == partnerId)
            .Select(p => new { p.AdapterProperties, p.SecretProperties }).FirstOrDefaultAsync();
        var globals = await dbContext.Set<GlobalAdapterValuesSet>().AsNoTracking().ToListAsync();

        static IEnumerable<KeyValuePair<string, string>> Marked(IReadOnlyDictionary<string, string> values, List<string> secret) =>
            (values ?? new Dictionary<string, string>()).Where(v => secret?.Contains(v.Key, StringComparer.OrdinalIgnoreCase) == true);
        return Marked(partner?.AdapterProperties, partner?.SecretProperties)
            .Concat(globals.SelectMany(g => Marked(g.Values, g.SecretProperties))).ToList();
    }

    /// <summary>Makes a command, or says why there is none: its document is gone, or the settings can't make a request.</summary>
    static async Task<CurlCommand> Make(Func<Task<CurlCommand>> make)
    {
        try
        {
            return await make();
        }
        catch (SWValidationException e)
        {
            return None(string.Join(" ", e.Validations.Select(v => v.Value)));
        }
        // Not the message itself: it can quote the setting, and a header there holds a key.
        catch (Exception e) when (e is SWException or UriFormatException or JsonException or LiquidException)
        {
            return None("The delivery's settings don't make a request for this document. Check its Url, Headers and sign-in.");
        }
    }

    static CurlCommand None(string reason) => new() { Reason = reason };

    static string FileName(string name) =>
        Path.GetFileName(name) is { Length: > 0 } plain ? plain : "document";
}
