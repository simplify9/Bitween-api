#nullable enable
using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using Newtonsoft.Json;
using SW.Bitween.Domain;
using SW.Bitween.NativeAdapters.Mapper;
using SW.Bitween.NativeAdapters.Mapper.Formats;
using SW.Bitween.Resources.MappingPreviews;
using SW.Bitween.Services.Ai;
using SW.PrimitiveTypes;

namespace SW.Bitween.Resources.MappingChecks;

public class MappingCheckRequest
{
    /// <summary>The rules as the editor holds them, serialised: unsaved, so they can be checked before they run.</summary>
    public string MappingRules { get; set; } = "";

    /// <summary>The subscription whose exchanges are checked; an exchange of another one is refused.</summary>
    public int SubscriptionId { get; set; }

    /// <summary>The exchanges to run the rules on, at most <see cref="Check.Limit"/>.</summary>
    public List<string> XchangeIds { get; set; } = new();
}

public class MappingCheckResponse
{
    /// <summary>Set when nothing could be checked: unreadable rules, or a format no reader answers to.</summary>
    public string? Error { get; set; }

    /// <summary>One per exchange, in the order they were asked for.</summary>
    public List<MappingCheckResult> Results { get; set; } = new();
}

public class MappingCheckResult
{
    public string XchangeId { get; set; } = "";
    public DateTime StartedOn { get; set; }

    /// <summary>
    /// <c>same</c>, <c>different</c>, <c>rulesFailed</c>, <c>nothingToCompare</c> (the rules ran, but
    /// the exchange sent nothing they can be compared with) or <c>unavailable</c> (its input can't be read).
    /// </summary>
    public string Outcome { get; set; } = "";

    /// <summary>Where the rules' document differs from what the exchange sent, as the AI check words them.</summary>
    public List<MappingPreviewError> Differences { get; set; } = new();

    /// <summary>The rules that failed on this exchange's input, as a preview reports them.</summary>
    public List<MappingPreviewError> RuleErrors { get; set; } = new();

    /// <summary>Why this exchange couldn't be checked, or what stopped the rules on it.</summary>
    public string? Error { get; set; }
}

/// <summary>
/// Runs unsaved rules on exchanges a subscription already processed, and compares what they write with
/// what each exchange actually sent.
/// </summary>
/// <remarks>
/// <para>
/// The question every mapping change asks - "does this still send what it sent?" - answered on real
/// messages rather than one sample. It is how a Scriban subscription is moved: its exchanges hold what the
/// template made, so rules that produce the same documents are the same mapping.
/// </para>
/// <para>
/// Each exchange is mapped with its own partner's values and its own original-document values, the way the
/// pipeline mapped it. Secret values are masked as the preview masks them, so a mapping that copies one
/// shows a difference there rather than the secret. Values edited since the exchange ran show up as
/// differences too, which is what they are.
/// </para>
/// <para>
/// Nothing is saved. Compared as documents, so key order, whitespace and <c>85.5</c> against
/// <c>85.50</c> don't count.
/// </para>
/// </remarks>
public class Check(RequestContext requestContext, BitweenDbContext dbContext, XchangeService xchangeService,
        MappingContextFactory contextFactory)
    : ICommandHandler<MappingCheckRequest, MappingCheckResponse>
{
    /// <summary>A handful of real messages proves a mapping; more is a bulk job, not an editor's button.</summary>
    public const int Limit = 20;

    public async Task<MappingCheckResponse> Handle(MappingCheckRequest request)
    {
        // The preview's right, since this is a preview on real documents, and the right to read those.
        await requestContext.EnsurePermission(dbContext,
            Model.Permissions.Subscriptions.Create, Model.Permissions.Subscriptions.Edit);
        await requestContext.EnsurePermission(dbContext, Model.Permissions.Exchanges.View);

        var ids = (request.XchangeIds ?? []).Where(id => !string.IsNullOrWhiteSpace(id)).Distinct().ToList();
        if (ids.Count == 0)
            throw new SWValidationException("NO_EXCHANGES", "Choose at least one exchange to check.");
        if (ids.Count > Limit)
            throw new SWValidationException("TOO_MANY_EXCHANGES", $"Check at most {Limit} exchanges at a time.");

        MappingRules rules;
        try
        {
            rules = JsonConvert.DeserializeObject<MappingRules>(request.MappingRules ?? "") ?? new MappingRules();
        }
        catch (JsonException ex)
        {
            return new MappingCheckResponse { Error = $"The mapping rules could not be read: {ex.Message}" };
        }

        if (rules.Version > MappingRules.CurrentVersion)
            return new MappingCheckResponse
            {
                Error = $"These mapping rules are version {rules.Version}, but this version of Bitween " +
                        $"understands up to version {MappingRules.CurrentVersion}.",
            };

        // The real formats, not the preview's: an Excel output is compared as the workbook it sent.
        if (!DocumentFormats.TryGet(rules.SourceFormat, out var source, rules.SourceOptions()))
            return new MappingCheckResponse { Error = DocumentFormats.Unsupported(rules.SourceFormat, "source") };
        if (!DocumentFormats.TryGet(rules.TargetFormat, out var target, rules.TargetOptions()))
            return new MappingCheckResponse { Error = DocumentFormats.Unsupported(rules.TargetFormat, "target") };

        var found = await (from xchange in dbContext.Set<Xchange>().AsNoTracking()
                           where ids.Contains(xchange.Id) && xchange.SubscriptionId == request.SubscriptionId
                           join result in dbContext.Set<XchangeResult>() on xchange.Id equals result.Id into xr
                           from result in xr.DefaultIfEmpty()
                           select new { Xchange = xchange, OutputSize = result == null ? 0 : result.OutputSize })
            .ToDictionaryAsync(x => x.Xchange.Id);

        // Said rather than skipped: a list shorter than the one asked for would read as all of them.
        if (ids.FirstOrDefault(id => !found.ContainsKey(id)) is { } missing)
            throw new SWValidationException("EXCHANGE_NOT_FOUND",
                $"Exchange {missing} isn't one of this subscription's.");

        var response = new MappingCheckResponse();
        foreach (var id in ids)
        {
            var row = found[id];
            response.Results.Add(await CheckOne(rules, source, target, row.Xchange, row.OutputSize));
        }
        return response;
    }

    private async Task<MappingCheckResult> CheckOne(MappingRules rules, IDocumentFormat source, IDocumentFormat target,
        Xchange xchange, int outputSize)
    {
        var result = new MappingCheckResult { XchangeId = xchange.Id, StartedOn = xchange.StartedOn };

        string input;
        try
        {
            input = await xchangeService.GetFile(xchange, Model.XchangeFileType.Input);
        }
        catch (Exception ex) when (ex is not OutOfMemoryException)
        {
            result.Outcome = "unavailable";
            result.Error = $"Its input can't be read: {ex.Message}";
            return result;
        }

        var sourceValues = await SourceValuesFor(rules, xchange);
        if (sourceValues is null)
        {
            result.Outcome = "unavailable";
            result.Error = $"The rules read values from the original document, the input of exchange " +
                           $"{xchange.SourceXchangeId}, that this exchange didn't keep, and that document can't be read.";
            return result;
        }

        var context = await contextFactory.Build(xchange.PartnerId, xchange.Id, sourceValues, maskSecrets: true);

        ValueNode written;
        try
        {
            // Written and read back, as what was sent is read: XML, CSV and the rest have no numbers,
            // so a number the rules produce is the same text that was sent.
            // The writer can refuse what the rules produced - XML has one root - and that is a failure
            // of this mapping on this message, as it would be in the pipeline.
            written = target.Read(target.Write(DocumentMapper.Map(rules, source.Read(input), context, source.SingleValueIsAList)));
        }
        catch (MappingFailedException ex)
        {
            result.Outcome = "rulesFailed";
            result.RuleErrors = ex.Errors.Select(e => new MappingPreviewError { Target = e.Target, Reason = e.Reason }).ToList();
            return result;
        }
        catch (DocumentFormatException ex)
        {
            result.Outcome = "rulesFailed";
            result.Error = ex.Message;
            return result;
        }

        if (outputSize == 0)
        {
            result.Outcome = "nothingToCompare";
            result.Error = "The rules ran, but this exchange sent nothing to compare with: it failed before it had an output.";
            return result;
        }

        ValueNode sent;
        try
        {
            sent = target.Read(await xchangeService.GetFile(xchange, Model.XchangeFileType.Output));
        }
        catch (DocumentFormatException ex)
        {
            result.Outcome = "nothingToCompare";
            result.Error = $"What it sent isn't {rules.TargetFormat.ToUpperInvariant()}, so it can't be compared: {ex.Message}";
            return result;
        }
        catch (Exception ex) when (ex is not OutOfMemoryException)
        {
            result.Outcome = "nothingToCompare";
            result.Error = $"What it sent can't be read: {ex.Message}";
            return result;
        }

        // The rules ran with secrets masked, and the differences are shown in the editor: what was sent
        // carries the same mask, so a copied secret compares as the same and is never quoted.
        // Both sides: the input can hold a secret too, which unchanged rules copy into what they write.
        var secrets = await contextFactory.SecretValues(xchange.PartnerId);
        sent = Masked(sent, secrets);
        written = Masked(written, secrets);

        var differences = DocumentDifferences.Between(sent, written, DocumentDifferences.Against.Sent);
        result.Outcome = differences.Count == 0 ? "same" : "different";
        result.Differences = differences.Select(d => new MappingPreviewError { Target = d.Target, Reason = d.Reason }).ToList();
        return result;
    }

    /// <summary>
    /// The source values the rules read: those the exchange kept, plus any path only these rules read,
    /// from the original document. Null when such a path can't be read because the document is gone.
    /// </summary>
    /// <remarks>
    /// An exchange keeps only the paths the saved rules read when it was created. A path the unsaved
    /// rules add would otherwise read as missing and could compare as the same as what was sent.
    /// </remarks>
    private async Task<IReadOnlyDictionary<string, string>?> SourceValuesFor(MappingRules rules, Xchange xchange)
    {
        var kept = xchange.SourceValues ?? new Dictionary<string, string>();
        // No original document means no source values in the pipeline either: they read as missing there too.
        if (xchange.SourceXchangeId is null) return kept;

        var added = rules.EveryField()
            .SelectMany(f => f.Sources())
            .Where(s => s.Kind == ValueSourceKind.Source && !string.IsNullOrWhiteSpace(s.Path) && !kept.ContainsKey(s.Path!))
            .Select(s => s.Path!)
            .Distinct()
            .ToList();
        if (added.Count == 0) return kept;

        string? original;
        try
        {
            original = await xchangeService.ReadSourceDocument(xchange.SourceXchangeId);
        }
        catch (Exception ex) when (ex is not OutOfMemoryException)
        {
            // Storage failing for one exchange's original leaves the others to check.
            return null;
        }
        if (original is null) return null;

        var values = new Dictionary<string, string>(kept);
        foreach (var (path, value) in SourceDocument.Read(original, added))
            values[path] = value;
        return values;
    }

    /// <summary>A copy with every secret value in its text replaced by the sentinel the masked rules write.</summary>
    private static ValueNode Masked(ValueNode node, IReadOnlyList<string> secrets)
    {
        if (secrets.Count == 0) return node;
        switch (node)
        {
            case ObjectNode obj:
                var copy = ValueNode.Object();
                foreach (var (key, child) in obj.Children())
                    copy.Set(key, Masked(child, secrets));
                return copy;
            case ListNode list:
                var items = ValueNode.List();
                foreach (var item in list.Items)
                    items.Add(Masked(item, secrets));
                return items;
            case ScalarNode { Value: string text }:
                foreach (var secret in secrets)
                    text = text.Replace(secret, AdapterSecretProperties.Sentinel, StringComparison.Ordinal);
                return ValueNode.Value(text);
            case ScalarNode { Value: decimal or bool } scalar
                when secrets.Contains(Convert.ToString(scalar.Value, System.Globalization.CultureInfo.InvariantCulture)!):
                return ValueNode.Value(AdapterSecretProperties.Sentinel);
            default:
                return node;
        }
    }
}
