using System.Collections.Generic;
using SW.Bitween.Model;

namespace SW.Bitween.Domain.Gateway;

/// <summary>
/// An entry point's own checks: an API gateway's, a bus gateway's or a scheduled job's. Everything
/// arriving is checked against them before any route runs. See <see cref="Services.EntryCheck"/>.
/// </summary>
public interface IEntryChecks
{
    string Name { get; }

    /// <summary>Whether the information type's schema is checked. On unless switched off here.</summary>
    bool SchemaCheck { get; set; }

    /// <summary>Rules every document must meet, besides the schema. Never null.</summary>
    List<CheckRule> CheckRules { get; set; }
}
