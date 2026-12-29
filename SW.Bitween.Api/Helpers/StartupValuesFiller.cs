using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.RegularExpressions;
using SW.Bitween.Domain;
using SW.Bitween.Services.Connections;

namespace SW.Bitween;

public static class StartupValuesFiller
{
    /// <summary>
    /// How the pipeline tells a runtime that this subscription runs through a data source, without
    /// every call site along the way having to grow a parameter for it.
    ///
    /// Reserved, and stripped before the adapter ever sees it - the adapter's own settings come
    /// from the data source itself. The double-underscore convention matches the
    /// <c>__partner__</c> and <c>__globals__</c> injections the mapper already relies on.
    /// </summary>
    public const string DataSourceIdKey = "__dataSourceId__";

    /// <summary>
    /// Which subscription this invocation is for.
    ///
    /// Unlike <see cref="DataSourceIdKey"/> this is NOT stripped: the adapter reads it. A resident
    /// data source is one instance shared by every subscription pointed at it, so anything the
    /// adapter remembers between calls - a receive cursor above all - has to be namespaced by the
    /// reader, or two subscriptions polling one connection share one cursor and each sees half the
    /// rows. The adapter side of this contract is DbReceiver's CursorStateName.
    /// </summary>
    public const string SubscriptionIdKey = "__subscriptionId__";

    /// <summary>
    /// Stamps the data source id onto a set of adapter properties. A null id leaves them alone, so
    /// every subscription that does not use one is byte-for-byte what it was.
    /// </summary>
    public static Dictionary<string, string> WithDataSource(this Dictionary<string, string> properties,
        int? dataSourceId)
    {
        if (dataSourceId != null) properties[DataSourceIdKey] = dataSourceId.Value.ToString();
        return properties;
    }

    /// <summary>
    /// Stamps the subscription id, so an adapter holding state for several subscriptions can tell
    /// them apart. Unconditional: a receiver that cannot say who it is reading for is exactly the
    /// case that produced a shared cursor.
    /// </summary>
    public static Dictionary<string, string> WithSubscription(this Dictionary<string, string> properties,
        int subscriptionId)
    {
        properties[SubscriptionIdKey] = subscriptionId.ToString();
        return properties;
    }


    /// <summary>The token prefix for a source value: <c>{{source.PATH}}</c>.</summary>
    public const string SourceVariableNamePrefix = "source";

    /// <summary>
    /// The bus value a published response carries the id of the exchange that delivered under, so a
    /// bus gateway route picking it up can read that exchange's input itself.
    /// </summary>
    public const string SourceXchangeBusValue = "bitween-source-xchange";

    private static readonly Regex SourceToken = new(@"\{\{source\.([^}]+)\}\}", RegexOptions.IgnoreCase);

    /// <summary>
    /// Fills <c>{{source.PATH}}</c> from the values read out of the original document: the input of
    /// the exchange whose delivery got the response this one runs on. Null values leave the tokens as they are - every exchange but
    /// a response or bus gateway subscription's - and so does a path with no value, for
    /// <see cref="SourcePathsIn"/> to find.
    /// </summary>
    public static Dictionary<string, string> FillSource(this Dictionary<string, string> properties,
        IReadOnlyDictionary<string, string> sourceValues) =>
        sourceValues == null
            ? properties
            // A document's own values: whoever wrote the document wrote them, so a connection
            // reference in one is text, never a token.
            : properties.Fill(sourceValues.ToDictionary(v => v.Key, v => ConnectionTokens.Literal(v.Value)),
                SourceVariableNamePrefix);

    /// <summary>The paths of every <c>{{source.PATH}}</c> token in <paramref name="values"/>.</summary>
    public static IEnumerable<string> SourcePathsIn(IEnumerable<string> values) =>
        (values ?? [])
        .Where(v => v != null)
        .SelectMany(v => SourceToken.Matches(v).Select(m => m.Groups[1].Value))
        .Distinct();

    // As permissive as the resolver below: it splits a globals token on the first dot only and
    // restricts neither half.
    private static readonly Regex GlobalToken = new(@"\{\{globals\.([^.}]+)\.([^}]+)\}\}", RegexOptions.IgnoreCase);
    private static readonly Regex PartnerToken = new(@"\{\{partners?\.([^}]+)\}\}", RegexOptions.IgnoreCase);

    /// <summary>
    /// The global values and partner properties <paramref name="values"/> name, by
    /// <c>{{globals.SET.KEY}}</c>, <c>{{partner.KEY}}</c> and <c>{{partners.KEY}}</c>. Names only, never what they resolve
    /// to, so this can go where the values themselves can't.
    /// </summary>
    /// <remarks>
    /// Set ids and keys are told apart ignoring case, the way the resolver looks them up, and kept
    /// as first written.
    /// </remarks>
    public static Model.SubscriptionReferences ReferencesIn(IEnumerable<string> values)
    {
        var present = (values ?? []).Where(v => v != null).ToList();

        var globals = present
            .SelectMany(v => GlobalToken.Matches(v))
            .GroupBy(m => m.Groups[1].Value, StringComparer.OrdinalIgnoreCase)
            .Select(set => new Model.GlobalValuesReference
            {
                SetId = set.Key,
                Keys = set.Select(m => m.Groups[2].Value).Distinct(StringComparer.OrdinalIgnoreCase).ToList()
            })
            .ToList();

        var partnerProperties = present
            .SelectMany(v => PartnerToken.Matches(v).Select(m => m.Groups[1].Value))
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .ToList();

        return new Model.SubscriptionReferences { Globals = globals, PartnerProperties = partnerProperties };
    }

    /// <summary>The token prefix for a value of every partner: <c>{{partners.KEY}}</c>.</summary>
    public const string PartnersVariableNamePrefix = "partners";

    private static readonly Regex EveryPartnerToken = new(@"\{\{partners\.([^}]+)\}\}", RegexOptions.IgnoreCase);

    /// <summary>The keys named in the <c>{{partners.KEY}}</c> tokens of <paramref name="values"/>.</summary>
    public static List<string> EveryPartnerKeysIn(IEnumerable<string> values) => values.Where(v => v != null)
        .SelectMany(v => EveryPartnerToken.Matches(v).Select(m => m.Groups[1].Value)).Distinct(StringComparer.OrdinalIgnoreCase).ToList();

    /// <summary>Whether any of these properties names a value of every partner, so that the partners are needed.</summary>
    public static bool NamesEveryPartner(IDictionary<string, string> properties) =>
        properties?.Values.Any(v => v?.Contains($"{{{{{PartnersVariableNamePrefix}.", StringComparison.OrdinalIgnoreCase) == true) == true;

    /// <param name="everyPartner">
    /// Fills <c>{{partners.KEY}}</c> with what each of them has under KEY, as a JSON list. Left out, the
    /// tokens stay as they are. A mapper's and a validator's properties never get it: a partner's own
    /// mapping is written by its people, who would read the other partners' values.
    /// </param>
    public static Dictionary<string, string> Fill(this IDictionary<string, string> inputTemplated,
        Partner partner, GlobalAdapterValuesSet[] globals, IReadOnlyCollection<Partner> everyPartner = null)
    {
        if (inputTemplated == null) return new Dictionary<string, string>();

        // Before the others, so that this token is one only in the property itself: written in a
        // partner's value, by its people in the portal, it stays text.
        if (everyPartner != null)
            inputTemplated = FillTemplates(inputTemplated, $"{{{{{PartnersVariableNamePrefix}.", key => ValuesOf(everyPartner, key));

        // Then fill globals templates
        var afterGlobals = inputTemplated?.Fill(globals ?? []) ?? new Dictionary<string, string>();
        
        // Then fill partner templates using AdapterProperties
        var adapterProperties = partner?.AdapterProperties ?? new Dictionary<string, string>();

        // A property the partner's people may change from the portal is theirs to write: a
        // connection reference in one is text, never a token. One only our team sets may still
        // name a connection, as a partner with a connection of its own does.
        if (partner != null && PartnerPortalAccess.EditableKeys(partner) is { Count: > 0 } editable)
            adapterProperties = adapterProperties.ToDictionary(p => p.Key,
                p => editable.Contains(p.Key) ? ConnectionTokens.Literal(p.Value) : p.Value);

        var result = afterGlobals.Fill(adapterProperties, Partner.TemplateVariableNamePrefix);

        return result;
    }

    /// <summary>
    /// What the partners have under a key, one each and in their order: <c>["A","B"]</c>, or
    /// <c>[]</c> when none has it. A secret one is left out: the list reaches exchanges of others.
    /// </summary>
    private static string ValuesOf(IReadOnlyCollection<Partner> partners, string key)
    {
        var values = partners.OrderBy(p => p.Id).Select(p => SharedValue(p, key)).Where(v => v != null);
        // A partner's person can write one of these in the portal. Without its braces it is never a
        // token, for the fills still to come, and reads the same to whoever parses the list.
        return Newtonsoft.Json.JsonConvert.SerializeObject(values).Replace("{", "\\u007b");
    }

    /// <summary>What a partner gives to a <c>{{partners.KEY}}</c> list, or null when it has nothing there or it is secret.</summary>
    public static string SharedValue(Partner partner, string key) =>
        partner.SecretProperties?.Contains(key, StringComparer.OrdinalIgnoreCase) != true
        && Services.PartnerMatching.Value(partner, key)?.Trim() is { Length: > 0 } value ? value : null;

    //{{partner.XY}} => input["XY"]
    private static Dictionary<string, string> Fill(this IDictionary<string, string> inputTemplated,
        Dictionary<string, string> input, string variableNamePrefix)
    {
        var prefix = $"{{{{{variableNamePrefix}."; // {{partner.
        
        return FillTemplates(inputTemplated, prefix, (content) =>
        {
            // Simple case: extract variable name and look up in input dictionary
            if (input == null) return null;
            // Look up in input dictionary (case-insensitive)
            return input.FirstOrDefault(i => 
                content.Equals(i.Key, StringComparison.OrdinalIgnoreCase)).Value;
        });
    }

    private static Dictionary<string, string> Fill(this IDictionary<string, string> inputTemplated,
        GlobalAdapterValuesSet[] globals)
    {
        var prefix = "{{globals."; // {{globals.
        
        return FillTemplates(inputTemplated, prefix, (content) =>
        {
            // Complex case: split into global ID and key name
            var parts = content.Split('.', 2);
            if (parts.Length != 2)
            {
                return null; // Keep original if format is invalid
            }
            
            var globalId = parts[0];
            var keyName = parts[1];
            
            // Find the matching global adapter values set
            var globalSet = globals.FirstOrDefault(g => 
                globalId.Equals(g?.Id, StringComparison.OrdinalIgnoreCase));

            if (globalSet == null)
            {
                return null; // Keep original if global set not found
            }
            
            // Look up the key in the Values dictionary (case-insensitive)
            return globalSet.Values?.FirstOrDefault(v =>
                keyName.Equals(v.Key, StringComparison.OrdinalIgnoreCase)).Value;
        });
    }
     
    /// <summary>
    /// <paramref name="value"/> as it reads inside a JSON string: quotes, backslashes and control
    /// characters escaped, without the quotes around it.
    /// </summary>
    internal static string JsonEscaped(string value) => Newtonsoft.Json.JsonConvert.ToString(value)[1..^1];

    /// <remarks>
    /// A native mapper's rules are JSON, read after they are filled. A value put in as it is could
    /// close the string it sits in and add rules of its own - and a partner's person can change some
    /// partner properties from the portal, so they could have read global values and properties
    /// hidden from them that way. Into the rules a value goes escaped, and stays the text it is.
    /// </remarks>
    private static Dictionary<string, string> FillTemplates(
        IDictionary<string, string> inputTemplated,
        string prefix,
        Func<string, string> resolver)
    {
        var result = new Dictionary<string, string>();
        
        foreach (var kvp in inputTemplated)
        {
            var value = kvp.Value;
            var intoJson = string.Equals(kvp.Key, PartnerMappingRules.RulesKey, StringComparison.OrdinalIgnoreCase);
            
            if (value != null && value.Contains(prefix, StringComparison.OrdinalIgnoreCase))
            {
                var sb = new System.Text.StringBuilder(value);
                var searchFrom = 0;
                
                while (true)
                {
                    var current = sb.ToString();
                    var start = current.IndexOf(prefix, searchFrom, StringComparison.OrdinalIgnoreCase);
                    if (start == -1) break;
                    
                    var end = current.IndexOf("}}", start + prefix.Length, StringComparison.Ordinal);
                    if (end == -1) break;
                    
                    var content = current.Substring(start + prefix.Length, end - start - prefix.Length);
                    var resolvedValue = resolver(content);
                    
                    if (resolvedValue != null)
                    {
                        if (intoJson) resolvedValue = JsonEscaped(resolvedValue);
                        var fullToken = current.Substring(start, end - start + 2);
                        sb.Replace(fullToken, resolvedValue, start, fullToken.Length);
                        searchFrom = start + resolvedValue.Length;
                    }
                    else
                    {
                        // Skip past this token to avoid infinite loop
                        searchFrom = end + 2;
                    }
                }
                
                result[kvp.Key] = sb.ToString();
            }
            else
            {
                result[kvp.Key] = value;
            }
        }
        
        return result;
    }
}