using SW.PrimitiveTypes;
using System;
using System.Collections.Generic;

namespace SW.Bitween.Model
{
    /// <summary>
    /// What a scheduled job does with an item none of its routes takes, and no fallback route either.
    /// Only a file can really be left: a database, HTTP or email receiver reads forward, so there
    /// "left" means skipped, with the warning still shown.
    /// </summary>
    public enum NoRouteAction : byte
    {
        /// <summary>Not taken: the file stays at the source, and the run shows a warning.</summary>
        Leave = 0,

        /// <summary>Taken and dropped: deleted at the source, recorded as an arrival with no route.</summary>
        Drop = 1,

        /// <summary>Not taken, and the run counts as failed.</summary>
        Fail = 2,
    }

    /// <summary>A receiver run on a schedule, and the routes what it picks up goes to.</summary>
    public class ScheduledJobCreate : IName
    {
        public string Name { get; set; } = null!;

        /// <summary>The information type every item it picks up is read as.</summary>
        public int DocumentId { get; set; }

        public string? ReceiverId { get; set; }

        /// <summary>A published receiver version to pin to; null follows the current one.</summary>
        public string? ReceiverVersion { get; set; }

        public ICollection<KeyAndValue> ReceiverProperties { get; set; } = [];

        /// <summary>The connection the receiver reads through, when it reads a data source.</summary>
        public int? DataSourceId { get; set; }

        public ICollection<ScheduleView> Schedules { get; set; } = [];

        /// <summary>Off: never scheduled. A job has no pause.</summary>
        public bool Inactive { get; set; }

        public NoRouteAction WhenNoRoute { get; set; }

        /// <summary>What every item is checked against before its routes run. Left out on update, kept.</summary>
        public EntryChecks? Checks { get; set; }
    }

    public class ScheduledJobUpdate : ScheduledJobCreate
    {
    }

    public class ScheduledJobRow : ScheduledJobCreate
    {
        public int Id { get; set; }
        public DateTime? ReceiveOn { get; set; }
        public bool IsRunning { get; set; }
        public DateTime? RunningSince { get; set; }
        public int ConsecutiveFailures { get; set; }
        public string? LastException { get; set; }
        public ICollection<ScheduledJobRouteDto> Routes { get; set; } = [];
    }

    /// <summary>
    /// How a scheduled job's route finds the partner an item runs as: the one whose
    /// <see cref="PartnerProperty"/> equals the item's <see cref="DocumentProperty"/>, case ignored.
    /// </summary>
    public class PartnerMatch
    {
        public const int NameMaxLength = 200;

        /// <summary>The key of a partner's property, e.g. <c>VesselId</c>.</summary>
        public string? PartnerProperty { get; set; }

        /// <summary>The name of a promoted property of the job's information type, e.g. <c>vesselId</c>.</summary>
        public string? DocumentProperty { get; set; }
    }

    /// <summary>A scheduled job's route: which items it takes, and the subscription it runs them through.</summary>
    public class ScheduledJobRouteCreate
    {
        public const int NamePatternMaxLength = 200;

        /// <summary>Optional label. On an update, null keeps the current one and "" clears it.</summary>
        public string? Name { get; set; }

        /// <summary>An integration that already exists. Exactly one of this and <see cref="NewIntegration"/> is given.</summary>
        public int? SubscriptionId { get; set; }

        /// <summary>Define the integration here, created as a Receiving one in the same transaction as the route.</summary>
        public InlineIntegrationCreate? NewIntegration { get; set; }

        /// <summary>
        /// The item names it takes, e.g. <c>returns_*</c>: the file name, or an email's subject.
        /// <c>*</c> is any run of characters, <c>?</c> one; case is ignored. Null takes every name.
        /// </summary>
        public string? NamePattern { get; set; }

        /// <summary>Over the item's promoted properties; null takes every item.</summary>
        public IPropertyMatchSpecification? MatchExpression { get; set; }

        /// <summary>Whose {{partner.…}} values it runs with; null runs with none.</summary>
        public int? PartnerId { get; set; }

        /// <summary>
        /// Instead of <see cref="PartnerId"/>: the partner is found for each item, by a value in it.
        /// An item whose value no partner has isn't taken.
        /// </summary>
        public PartnerMatch? PartnerMatch { get; set; }

        /// <summary>Runs only when no other route took the item. One per job; no conditions of its own.</summary>
        public bool Fallback { get; set; }

        /// <summary>Kept but takes nothing.</summary>
        public bool Inactive { get; set; }
    }

    public class ScheduledJobRouteUpdate : ScheduledJobRouteCreate
    {
        public int RouteId { get; set; }
    }

    public class ScheduledJobRouteDto : ScheduledJobRouteCreate
    {
        public int Id { get; set; }
        public string SubscriptionName { get; set; } = null!;
        public string? PartnerName { get; set; }

        /// <summary>Its partner maps its subscription their own way, made in the partner portal. Filled by Get only.</summary>
        public bool OwnMapping { get; set; }

        /// <summary>The subscription's steps, so every route can be drawn without loading each subscription. Filled by Get only.</summary>
        public string? MapperId { get; set; }
        public string? HandlerId { get; set; }
        /// <summary>Where its subscription delivers, in a few words: a host and path, a folder, a bucket. Null when it can't be said.</summary>
        public string? DeliveryTarget { get; set; }
        public string? ResponseMessageTypeName { get; set; }
        public List<ThenStep> Then { get; set; } = new();
    }

    public class RemoveScheduledJobRoute
    {
        public int RouteId { get; set; }
    }
}
