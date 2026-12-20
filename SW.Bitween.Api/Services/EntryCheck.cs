using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using SW.Bitween.Domain;
using SW.Bitween.Domain.Gateway;
using SW.Bitween.Model;
using SW.PrimitiveTypes;

namespace SW.Bitween.Services;

/// <summary>A delivery its entry point's rules, or its route's validator, refused.</summary>
public class CheckFailedException(IReadOnlyList<string> errors)
    : Exception(Prefix + "\n- " + string.Join("\n- ", errors))
{
    /// <summary>How every such failure starts, so a screen can tell it from a mapping failure.</summary>
    public const string Prefix = "Refused by checks:";

    public IReadOnlyList<string> Errors { get; } = errors;
}

/// <summary>What applies to one arrival: the schema or not, and the rules, each with where it comes from.</summary>
public record EffectiveChecks(bool Schema, string SchemaFrom, IReadOnlyList<(CheckRule Rule, string From)> Rules)
{
    /// <summary>The schema only, as everything was checked before entry points had checks of their own.</summary>
    public static readonly EffectiveChecks SchemaOnly = new(true, null, []);
}

/// <summary>
/// The checks an entry point puts on what arrives, in layers: the information type's schema, the
/// entry point's own rules, and - on an API gateway - the caller's, which can add to them, replace
/// them, or switch them off. A route's own check is its subscription's validator, run in its delivery.
/// </summary>
public static class EntryCheck
{
    public const string InformationType = "Information type";

    /// <summary>What applies to what arrives at <paramref name="entry"/>, from <paramref name="caller"/> if it is an API call.</summary>
    public static EffectiveChecks For(IEntryChecks entry, ApiGatewayCaller caller = null, string callerName = null)
    {
        var schema = caller?.SchemaCheck ?? entry.SchemaCheck;
        var schemaFrom = caller?.SchemaCheck != null ? callerName : entry.Name;
        var own = (entry.CheckRules ?? []).Select(r => (r, entry.Name));
        var theirs = (caller?.CheckRules ?? []).Select(r => (r, callerName));
        var rules = (caller?.RulesMode ?? CheckRulesMode.Same) switch
        {
            CheckRulesMode.Add => own.Concat(theirs),
            CheckRulesMode.Replace => theirs,
            CheckRulesMode.None => [],
            _ => own,
        };
        return new EffectiveChecks(schema, schemaFrom, rules.ToList());
    }

    /// <summary>How the document fares against every check, in order: the schema first, then each rule.</summary>
    public static async Task<List<EntryCheckOutcome>> Run(FilterService filter, Document document, XchangeFile file,
        EffectiveChecks checks)
    {
        var outcomes = new List<EntryCheckOutcome>();
        if (document == null) return outcomes;

        if (!string.IsNullOrWhiteSpace(document.ValidationSchema))
        {
            var errors = checks.Schema ? await DocumentSchema.Check(document.DocumentFormat, document.ValidationSchema, file) : [];
            outcomes.Add(new EntryCheckOutcome
            {
                From = checks.Schema ? InformationType : checks.SchemaFrom,
                Check = checks.Schema ? "Schema" : "Schema (switched off)",
                IsSchema = true,
                Passed = errors.Count == 0,
                Errors = errors.ToList(),
            });
        }

        for (var i = 0; i < checks.Rules.Count; i++)
        {
            var (rule, from) = checks.Rules[i];
            var message = string.IsNullOrWhiteSpace(rule.Message) ? $"Rule {i + 1} isn't met" : rule.Message.Trim();
            string unreadable = null;
            bool passed;
            try
            {
                passed = rule.Expression == null || await filter.Matches(document.Id, file, rule.Expression);
            }
            catch (Exception ex) when (ex is Newtonsoft.Json.JsonException or System.Text.Json.JsonException
                                           or System.Xml.XmlException or System.Xml.XPath.XPathException)
            {
                // A document that can't be read meets no rule; the schema has usually said why already.
                passed = false;
                unreadable = $"{message} (the document can't be read: {ex.Message})";
            }
            outcomes.Add(new EntryCheckOutcome
            {
                From = from,
                Check = message,
                Passed = passed,
                Errors = passed ? [] : [unreadable ?? message],
            });
        }

        return outcomes;
    }

    /// <summary>
    /// Throws when the document fails a check: <see cref="DocumentSchemaException"/> for the schema,
    /// as it always has, else <see cref="CheckFailedException"/> naming every rule it doesn't meet.
    /// </summary>
    public static async Task Enforce(FilterService filter, Document document, XchangeFile file, EffectiveChecks checks)
    {
        var outcomes = await Run(filter, document, file, checks);
        var schema = outcomes.FirstOrDefault(o => o.IsSchema && !o.Passed);
        if (schema != null) throw new DocumentSchemaException(document.Name, schema.Errors);
        var failed = outcomes.Where(o => !o.Passed).SelectMany(o => o.Errors).ToList();
        if (failed.Count > 0) throw new CheckFailedException(failed);
    }

    /// <summary>Saves an entry point's checks as sent; none sent keeps them, for older clients.</summary>
    public static void Apply(IEntryChecks entity, Model.EntryChecks model)
    {
        if (model == null) return;
        entity.SchemaCheck = model.SchemaCheck;
        entity.CheckRules = Valid(model.Rules);
    }

    public static Model.EntryChecks Read(IEntryChecks entity) =>
        new() { SchemaCheck = entity.SchemaCheck, Rules = entity.CheckRules?.ToList() ?? [] };

    /// <summary>Saves a caller's checks as sent; none sent keeps them. Rules are kept only where they count.</summary>
    public static void Apply(ApiGatewayCaller caller, CallerChecks model)
    {
        if (model == null) return;
        if (!Enum.IsDefined(model.RulesMode))
            throw new SWValidationException("INVALID_RULES_MODE", "Choose how the caller's rules sit with the gateway's.");
        caller.SchemaCheck = model.SchemaCheck;
        caller.RulesMode = model.RulesMode;
        caller.CheckRules = model.RulesMode is CheckRulesMode.Add or CheckRulesMode.Replace ? Valid(model.Rules) : [];
    }

    public static CallerChecks Read(ApiGatewayCaller caller) =>
        new() { SchemaCheck = caller.SchemaCheck, RulesMode = caller.RulesMode, Rules = caller.CheckRules?.ToList() ?? [] };

    /// <summary>Refuses rules that can't be saved: too many, a message too long.</summary>
    public static List<CheckRule> Valid(List<CheckRule> rules)
    {
        rules ??= [];
        if (rules.Count > CheckRule.MaxRules)
            throw new SWValidationException("TOO_MANY_RULES", $"At most {CheckRule.MaxRules} rules.");
        foreach (var rule in rules)
        {
            if (rule == null)
                throw new SWValidationException("RULE_WITHOUT_CONDITION", "Every rule needs a condition.");
            if (rule.Expression == null)
                throw new SWValidationException("RULE_WITHOUT_CONDITION", "Every rule needs a condition.");
            if (rule.Message?.Length > CheckRule.MessageMaxLength)
                throw new SWValidationException("RULE_MESSAGE_TOO_LONG",
                    $"A rule's message is at most {CheckRule.MessageMaxLength} characters.");
        }

        return rules.Select(r => new CheckRule { Expression = r.Expression, Message = r.Message?.Trim() }).ToList();
    }
}

/// <summary>Where a route starts from, as far as checking its deliveries goes.</summary>
public enum RouteEntryKind { ApiGateway, BusGateway, ScheduledJob, ThenStep }

/// <summary>
/// The checks a route's deliveries are held to. An API gateway's are run at the door, while the caller
/// waits, so its deliveries aren't checked again; a Then step's are the schema only, as before.
/// </summary>
public record RouteEntry(RouteEntryKind Kind, EffectiveChecks Checks);

/// <summary>An entry point's checks as read for the cache, without the rest of it.</summary>
public class StoredEntryChecks : IEntryChecks
{
    public string Name { get; set; }
    public bool SchemaCheck { get; set; } = true;
    public List<CheckRule> CheckRules { get; set; } = [];
}
