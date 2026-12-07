using SW.PrimitiveTypes;
using System.Collections.Generic;

namespace SW.Bitween.Model
{

    public class PartnerCreate  : IName
    {
        /// <summary>Required; the server rejects a create without it.</summary>
        public string Name { get; set; } = null!;

        /// <summary>
        /// Referenced from adapter fields as {{partner.KEY}}. Accepted at creation so a
        /// partner can be made complete in one call - the UI creates partners from
        /// inside other flows, where a follow-up update that fails would leave a
        /// partner whose adapters resolve nothing.
        /// </summary>
        public Dictionary<string, string>? AdapterProperties { get; set; }

        /// <summary>
        /// Which of <see cref="AdapterProperties"/> are secrets. Their values come back from the
        /// API as the <c>__private__</c> sentinel; sending the sentinel back means "keep what is
        /// stored", so a form that changed only the partner's name never blanks a password.
        /// </summary>
        public ICollection<string> SecretProperties { get; set; } = [];

        /// <summary>
        /// Who this partner is to the login servers JWT gateways trust: the value their tokens
        /// carry in the gateway's partner claim (usually <c>sub</c>). Unique; null for a partner
        /// that only calls with keys.
        /// </summary>
        public string? LoginIdentity { get; set; }
    }
    public class PartnerRow : PartnerUpdate
    {
        public int Id { get; set; }
        public int? SubscriptionsCount { get; set; }
        public int? Keys { get; set; }
        /// <summary>
        /// The names of the partner's adapter properties - never their values, which
        /// can be secrets. Names alone are enough to count them in a list and to offer
        /// them as {{partner.x}} reference tokens when configuring an adapter.
        /// </summary>
        public ICollection<string> PropertyKeys { get; set; } = [];
    }

    public class PartnerUpdate : PartnerCreate
    {
        public ICollection<KeyAndValue> ApiCredentials { get; set; } = [];

        /// <summary>
        /// What the partner's people see of each property in the portal, by name: <c>visible</c> or
        /// <c>editable</c>; one not named is hidden. Null keeps what is stored, so a client that
        /// doesn't know about it never changes it.
        /// </summary>
        public Dictionary<string, string>? PortalAccess { get; set; }

        /// <summary>
        /// How this partner's sync calls are answered on every gateway; empty values follow each
        /// gateway's. A partner's attachment to one gateway can set its own. Null keeps what is stored.
        /// </summary>
        public SyncAnswerSettings? SyncAnswers { get; set; }
        public ICollection<SubscriptionSearch> Subscriptions { get; set; } = [];
    }
}
