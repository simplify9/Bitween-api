using System.Collections.Generic;

namespace SW.Bitween.Model
{
    /// <summary>
    /// One rule a document must meet to get in: a condition built like a route's filter, and what
    /// the sender is told when the document doesn't meet it.
    /// </summary>
    public class CheckRule
    {
        /// <summary>What must hold. Read from the document like a route's filter.</summary>
        public IPropertyMatchSpecification? Expression { get; set; }

        /// <summary>What the sender is told when it doesn't hold. Empty says which rule it was.</summary>
        public string? Message { get; set; }

        public const int MessageMaxLength = 500;
        public const int MaxRules = 50;
    }

    /// <summary>
    /// What an entry point - an API gateway, a bus gateway, a scheduled job - checks everything
    /// arriving at it against, before any route runs.
    /// </summary>
    public class EntryChecks
    {
        /// <summary>Whether the information type's schema is checked. On unless switched off here.</summary>
        public bool SchemaCheck { get; set; } = true;

        /// <summary>Rules every document must meet, besides the schema.</summary>
        public List<CheckRule> Rules { get; set; } = new();
    }

    /// <summary>How a caller's own rules sit with its gateway's.</summary>
    public enum CheckRulesMode : byte
    {
        /// <summary>The gateway's rules, and nothing of its own.</summary>
        Same = 0,

        /// <summary>The gateway's rules and its own.</summary>
        Add = 1,

        /// <summary>Its own rules instead of the gateway's.</summary>
        Replace = 2,

        /// <summary>No rules at all: neither the gateway's nor its own.</summary>
        None = 3,
    }

    /// <summary>What one caller of an API gateway is checked against, over its gateway's checks.</summary>
    public class CallerChecks
    {
        /// <summary>Whether the schema is checked for this caller; null does as the gateway does.</summary>
        public bool? SchemaCheck { get; set; }

        public CheckRulesMode RulesMode { get; set; }

        /// <summary>Its own rules, for <see cref="CheckRulesMode.Add"/> and <see cref="CheckRulesMode.Replace"/>.</summary>
        public List<CheckRule> Rules { get; set; } = new();
    }

    /// <summary>Asks how a sample document fares against an entry point's checks, unsaved edits included.</summary>
    public class EntryChecksTest
    {
        /// <summary>apiGateway, busGateway or scheduledJob.</summary>
        public string EntryKind { get; set; } = null!;

        public int EntryId { get; set; }

        /// <summary>On an API gateway: the caller it is tested as. Its information type is then the one read.</summary>
        public int? PartnerId { get; set; }

        public string Data { get; set; } = null!;

        /// <summary>The entry point's checks as edited, not yet saved; null tests the saved ones.</summary>
        public EntryChecks? Checks { get; set; }

        /// <summary>The caller's checks as edited, not yet saved; null tests the saved ones.</summary>
        public CallerChecks? CallerChecks { get; set; }
    }

    /// <summary>An entry point's checks, saved on their own.</summary>
    public class EntryChecksSave
    {
        /// <summary>apiGateway, busGateway or scheduledJob.</summary>
        public string EntryKind { get; set; } = null!;

        public int EntryId { get; set; }

        public EntryChecks Checks { get; set; } = null!;
    }

    /// <summary>How one check went.</summary>
    public class EntryCheckOutcome
    {
        /// <summary>Where the check comes from: "Information type", the gateway's or job's name, or the caller's.</summary>
        public string From { get; set; } = null!;

        /// <summary>"Schema", or the rule's message.</summary>
        public string Check { get; set; } = null!;

        /// <summary>The information type's schema, rather than a rule.</summary>
        public bool IsSchema { get; set; }

        public bool Passed { get; set; }

        /// <summary>What is wrong, when it didn't pass.</summary>
        public List<string> Errors { get; set; } = new();
    }

    public class EntryChecksTestResult
    {
        public bool Passed { get; set; }
        public List<EntryCheckOutcome> Outcomes { get; set; } = new();
    }
}
