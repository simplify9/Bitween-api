#nullable enable
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using SW.Bitween.Domain;
using SW.Bitween.NativeAdapters.Mapper;
using SW.PrimitiveTypes;

namespace SW.Bitween;

/// <summary>
/// Builds the partner and global values a <c>NativeMapper</c> maps against.
/// </summary>
/// <remarks>
/// Shared by the exchange pipeline and the preview endpoint on purpose. The old mapper's preview
/// assembled this itself and drifted: it injected partner values into a root-array payload where the
/// pipeline did not, so a mapping previewed with a partner value and then failed in production. One
/// factory means that cannot happen twice.
/// </remarks>
public class MappingContextFactory(IInfolinkCache cache)
{
    /// <param name="maskSecrets">
    /// Replace the partner and global values their owners declared secret with
    /// <see cref="AdapterSecretProperties.Sentinel"/>. The preview sets it: a mapping the caller
    /// writes can copy any value into its output, so an unmasked context would hand every partner's
    /// credentials to whoever can open the editor. The pipeline leaves it off, since it has to send
    /// the real values.
    /// </param>
    public async Task<MappingContext> Build(int? partnerId, string? xchangeId = null,
        IReadOnlyDictionary<string, string>? sourceValues = null, bool maskSecrets = false)
    {
        // From the cache, which a save to a partner revokes: this was a query per mapped exchange.
        var partner = partnerId.HasValue
            ? await cache.PartnerByIdAsync(partnerId.Value)
            : null;

        var globals = new Dictionary<string, IReadOnlyDictionary<string, string>>();
        foreach (var set in await cache.ListGlobalAdapterValuesSetsAsync())
            if (set.Values?.Count > 0)
                globals[set.Id] = maskSecrets
                    ? AdapterSecretProperties.Mask(set.Values, set.SecretProperties)
                    : set.Values;

        var partnerValues = partner?.AdapterProperties ?? new Dictionary<string, string>();
        if (maskSecrets)
            partnerValues = AdapterSecretProperties.Mask(partnerValues, partner?.SecretProperties);

        return new MappingContext
        {
            Partner = partnerValues,
            Globals = globals,
            Source = sourceValues ?? new Dictionary<string, string>(),
            XchangeId = xchangeId,
        };
    }

    /// <summary>
    /// The real values <c>maskSecrets</c> hides, longest first: what a document the pipeline already
    /// sent may hold where a masked mapping writes the sentinel.
    /// </summary>
    public async Task<IReadOnlyList<string>> SecretValues(int? partnerId)
    {
        var values = new List<string>();
        var partner = partnerId.HasValue ? await cache.PartnerByIdAsync(partnerId.Value) : null;
        if (partner?.AdapterProperties is { } properties)
            values.AddRange(SecretsIn(properties, partner.SecretProperties));
        foreach (var set in await cache.ListGlobalAdapterValuesSetsAsync())
            if (set.Values is { } setValues)
                values.AddRange(SecretsIn(setValues, set.SecretProperties));
        return values.Distinct().OrderByDescending(v => v.Length).ToList();
    }

    private static IEnumerable<string> SecretsIn(IReadOnlyDictionary<string, string> values, IEnumerable<string>? declared) =>
        AdapterSecretProperties.Mask(values, declared)
            .Where(kv => kv.Value == AdapterSecretProperties.Sentinel && values[kv.Key] != AdapterSecretProperties.Sentinel)
            .Select(kv => values[kv.Key]);
}
