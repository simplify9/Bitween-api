using System.Collections.Generic;
using System;
using SW.Bitween.Model;
using SW.PrimitiveTypes;

namespace SW.Bitween.Domain.Gateway;

/// <summary>
/// Where something that came in goes next: a condition, a subscription to run and the partner to run
/// it as. Every route has exactly one starting point - a bus gateway, whose messages it picks from, an
/// API gateway, whose calls it picks from, or a subscription whose delivery it follows (a Then step). Kept in one table so every entry point
/// reads and is edited the same way.
/// </summary>
public class Route : BaseEntity, IAudited
{
    /// <summary>A bus gateway's route: offered every message that gateway receives.</summary>
    public BusGateway BusGateway { get; set; }
    public int? BusGatewayId { get; set; }

    /// <summary>An API gateway's route: offered every call from its <see cref="Callers"/>.</summary>
    public ApiGateway ApiGateway { get; set; }
    public int? ApiGatewayId { get; set; }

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

    // Filter over the document's promoted properties: the message's on a gateway route, the file
    // passed on on a Then step. Matching runs the assigned subscription; none matches everything.
    public IPropertyMatchSpecification MatchExpression { get; set; }

    /// <summary>A Then step that only passes on the reply, unconditionally, as its own partner: what a response link was.</summary>
    public bool IsPlainReply => AfterSubscriptionId != null && PassOn == ThenPassOn.Reply && MatchExpression == null && PartnerId == null;

    public DateTime CreatedOn { get; set; }
    public string CreatedBy { get; set; }
    public DateTime? ModifiedOn { get; set; }
    public string ModifiedBy { get; set; }
}
