using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using SW.Bitween.Domain;
using SW.Bitween.Domain.Gateway;
using SW.Bitween.Model;
using SW.PrimitiveTypes;

namespace SW.Bitween.Services;

/// <summary>
/// A scheduled job's route that finds the partner of each item by a value in it, so one route serves
/// every partner instead of one route each.
/// </summary>
public static class PartnerMatching
{
    public const string Incomplete = "PARTNER_MATCH_INCOMPLETE";
    public const string TwoWays = "PARTNER_AND_MATCH";
    public const string UnknownProperty = "PARTNER_MATCH_UNKNOWN_PROPERTY";
    public const string SeveralPartners = "SEVERAL_PARTNERS_MATCH";

    /// <summary>The match as a route keeps it: names trimmed, and null for one with nothing in it.</summary>
    /// <param name="partnerId">The partner the route names as well, which it can't.</param>
    /// <param name="documentId">The information type the job reads, whose promoted property is compared.</param>
    public static async Task<PartnerMatch> Check(BitweenDbContext dbContext, PartnerMatch match, int? partnerId, int documentId)
    {
        var (partnerProperty, documentProperty) = (match?.PartnerProperty?.Trim() ?? "", match?.DocumentProperty?.Trim() ?? "");
        if (partnerProperty.Length == 0 && documentProperty.Length == 0) return null;
        if (partnerProperty.Length == 0 || documentProperty.Length == 0)
            throw new SWValidationException(Incomplete,
                "To find the partner by a value, name both the partner's property and the document's.");
        if (Math.Max(partnerProperty.Length, documentProperty.Length) > PartnerMatch.NameMaxLength)
            throw new SWValidationException(Incomplete, $"A property's name can be at most {PartnerMatch.NameMaxLength} characters.");
        if (partnerId != null)
            throw new SWValidationException(TwoWays,
                "A route runs as one partner, or finds the partner by a value in the document, not both.");

        var document = await dbContext.Set<Document>().AsNoTracking().SingleAsync(d => d.Id == documentId);
        if (!(document.PromotedProperties ?? new Dictionary<string, string>()).Keys.Contains(documentProperty, StringComparer.OrdinalIgnoreCase))
            throw new SWValidationException(UnknownProperty,
                $"The information type {document.Name} has no promoted property named {documentProperty}, so no partner could be found by it.");
        return new PartnerMatch { PartnerProperty = partnerProperty, DocumentProperty = documentProperty };
    }

    /// <summary>
    /// The partner that has <paramref name="value"/>, or null when there is none or the item has no
    /// value. Two partners with it throw: running as either could send one's items with the other's settings.
    /// </summary>
    public static Partner Find(IEnumerable<Partner> partners, PartnerMatch match, string value)
    {
        value = value?.Trim();
        if (string.IsNullOrEmpty(value)) return null;
        var found = partners.Where(p => string.Equals(Value(p, match.PartnerProperty)?.Trim(), value, StringComparison.OrdinalIgnoreCase))
            .OrderBy(p => p.Id).ToList();
        if (found.Count > 1)
            throw new SWValidationException(SeveralPartners,
                $"{found.Count} partners have {value} as their {match.PartnerProperty}: {string.Join(", ", found.Select(p => p.Name))}. Only one can.");
        return found.SingleOrDefault();
    }

    /// <summary>A partner's property, its name's case ignored as <c>{{partner.KEY}}</c> has it.</summary>
    public static string Value(Partner partner, string property) =>
        partner.AdapterProperties?.FirstOrDefault(p => p.Key.Equals(property, StringComparison.OrdinalIgnoreCase)).Value;
}
