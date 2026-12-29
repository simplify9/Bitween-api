using System.Collections.Generic;
using System.IO;
using System.Linq;
using Microsoft.EntityFrameworkCore.ChangeTracking;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using Newtonsoft.Json;
using SW.Bitween.JsonConverters;
using SW.Bitween.Model;

namespace SW.Bitween;

public static class MatchSpecValueConverter
{
    /// <summary>
    /// Applies the standard MatchExpression string&lt;-&gt;<see cref="IPropertyMatchSpecification"/>
    /// conversion. Shared so Route and Subscription can't drift from each other.
    /// </summary>
    public static PropertyBuilder<IPropertyMatchSpecification> HasMatchExpressionConversion(
        this PropertyBuilder<IPropertyMatchSpecification> builder)
    {
        return builder.HasConversion(
            domainObject => domainObject == null ? null : SerializeMatchSpec(domainObject),
            dbString => dbString == null ? null : DeserializeMatchSpec(dbString));
    }

    static readonly JsonSerializer Serializer = new JsonSerializer
    {
        Converters =
        {
            new PropertyMatchSpecificationJsonConverter()
        }
    };
    public static IPropertyMatchSpecification DeserializeMatchSpec(string data)
    {
        using StringReader sr = new StringReader(data);
        using JsonReader reader = new JsonTextReader(sr);
        return Serializer.Deserialize<IPropertyMatchSpecification>(reader);
    }

    public static string SerializeMatchSpec(IPropertyMatchSpecification spec)
    {
        using StringWriter sw = new StringWriter();
        using JsonWriter writer = new JsonTextWriter(sw);
        Serializer.Serialize(writer, spec);
        return sw.ToString();
    }

    /// <summary>
    /// An entry point's or caller's check rules, stored as one JSON text: null when there are none,
    /// so a row without rules costs nothing.
    /// </summary>
    public static PropertyBuilder<List<CheckRule>> HasCheckRulesConversion(this PropertyBuilder<List<CheckRule>> builder) =>
        builder.HasConversion(
            rules => SerializeRules(rules),
            text => DeserializeRules(text),
            new ValueComparer<List<CheckRule>>(
                (a, b) => SerializeRules(a) == SerializeRules(b),
                rules => (SerializeRules(rules) ?? "").GetHashCode(),
                rules => DeserializeRules(SerializeRules(rules))));

    /// <summary>How a job's route finds its partner, stored as one JSON text: null for a route that doesn't.</summary>
    public static PropertyBuilder<PartnerMatch> HasPartnerMatchConversion(this PropertyBuilder<PartnerMatch> builder) =>
        builder.HasConversion(
            match => SerializePartnerMatch(match),
            text => DeserializePartnerMatch(text),
            new ValueComparer<PartnerMatch>(
                (a, b) => SerializePartnerMatch(a) == SerializePartnerMatch(b),
                match => (SerializePartnerMatch(match) ?? "").GetHashCode(),
                match => DeserializePartnerMatch(SerializePartnerMatch(match))));

    static string SerializePartnerMatch(PartnerMatch match) => match == null ? null : JsonConvert.SerializeObject(match);

    static PartnerMatch DeserializePartnerMatch(string text) =>
        string.IsNullOrWhiteSpace(text) ? null : JsonConvert.DeserializeObject<PartnerMatch>(text);

    public static string SerializeRules(List<CheckRule> rules)
    {
        if (rules == null || rules.Count == 0) return null;
        using var sw = new StringWriter();
        using JsonWriter writer = new JsonTextWriter(sw);
        Serializer.Serialize(writer, rules);
        return sw.ToString();
    }

    public static List<CheckRule> DeserializeRules(string text)
    {
        if (string.IsNullOrWhiteSpace(text)) return new List<CheckRule>();
        using var sr = new StringReader(text);
        using JsonReader reader = new JsonTextReader(sr);
        return Serializer.Deserialize<List<CheckRule>>(reader)?.Where(r => r != null).ToList() ?? new List<CheckRule>();
    }
}