using System.Collections.Generic;
using System;
using SW.Bitween.Model;
using SW.PrimitiveTypes;

namespace SW.Bitween.Domain.Gateway;

/// <summary>
/// Where something that came in goes next: a condition, a subscription to run and the partner to run
/// it as. Every route has exactly one starting point - a bus gateway, whose messages it picks from, an
/// API gateway, whose calls it picks from, a scheduled job, whose items it picks from, or a subscription
/// whose delivery it follows (a Then step). Kept in one table so every entry point reads and is edited
/// the same way.
/// </summary>
public class Route : BaseEntity, IAudited
{
    /// <summary>A bus gateway's route: offered every message that gateway receives.</summary>
    public BusGateway BusGateway { get; set; }
    public int? BusGatewayId { get; set; }

    /// <summary>An API gateway's route: offered every call from its <see cref="Callers"/>.</summary>
    public ApiGateway ApiGateway { get; set; }
    public int? ApiGatewayId { get; set; }

    /// <summary>A scheduled job's route: offered every item that job picks up.</summary>
    public ScheduledJobs.ScheduledJob ScheduledJob { get; set; }
    public int? ScheduledJobId { get; set; }

    /// <summary>
    /// Scheduled job only: the item names it takes, e.g. <c>returns_*</c> - the file name, or an
    /// email's subject. <c>*</c> is any run of characters and <c>?</c> one; case is ignored. Empty
    /// takes every name, and an item without one only meets an empty pattern.
    /// </summary>
    public string NamePattern { get; set; }

    /// <summary>
    /// Runs only when no other route of its starting point took what came in - for an API gateway,
    /// no other route of that caller. One per starting point (per caller on an API gateway). It has
    /// no condition of its own, and a route that is off takes nothing.
    /// </summary>
    public bool Fallback { get; set; }

    /// <summary>API gateway only: the partners it is for. None is every caller.</summary>
    public ICollection<RouteCaller> Callers { get; set; } = new List<RouteCaller>();

    /// <summary>
    /// API gateway only: its delivery's result is what a /sync call from its callers is answered with.
    /// One per caller; the others run on their own.
    /// </summary>
    public bool AnswersCaller { get; set; }

    /// <summary>Kept, but runs nothing. What a partner's extra attachments became, since only the first ever ran.</summary>
    public bool Inactive { get; set; }

    /// <summary>
    /// A Then step: runs after this subscription delivers. Set instead of <see cref="BusGatewayId"/>.
    /// </summary>
    public Subscription AfterSubscription { get; set; }
    public int? AfterSubscriptionId { get; set; }

    /// <summary>A Then step's input: the delivery's reply, or the file the delivery was given.</summary>
    public ThenPassOn PassOn { get; set; }

    public Subscription Subscription { get; set; }

    // Optional label shown on the canvas instead of the filter, e.g. "Item has no Nozzle ID yet".
    public string Name { get; set; }
    public int SubscriptionId { get; set; }

    // Optional: supplies partner values (__partner__ / {{partner.KEY}}) to the assigned subscription.
    // Left empty on a Then step, it runs as the partner of the delivery it follows; on an API
    // gateway's route, as the caller.
    public Partner Partner { get; set; }
    public int? PartnerId { get; set; }

    /// <summary>
    /// Scheduled job only: finds the partner for each item by a value in it, instead of
    /// <see cref="PartnerId"/>. An item whose value no partner has isn't taken.
    /// </summary>
    public PartnerMatch PartnerMatch { get; set; }

    // Filter over the document's promoted properties: the message's on a gateway route, the file
    // passed on on a Then step. Matching runs the assigned subscription; none matches everything.
    public IPropertyMatchSpecification MatchExpression { get; set; }

    /// <summary>A Then step that only passes on the reply, unconditionally, as its own partner: what a response link was.</summary>
    public bool IsPlainReply => AfterSubscriptionId != null && PassOn == ThenPassOn.Reply && MatchExpression == null && PartnerId == null && !Fallback;

    public DateTime CreatedOn { get; set; }
    public string CreatedBy { get; set; }
    public DateTime? ModifiedOn { get; set; }
    public string ModifiedBy { get; set; }
}
