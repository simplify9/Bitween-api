using SW.EfCoreExtensions;
using SW.Bitween.Model;
using SW.PrimitiveTypes;
using System;
using System.Collections.Generic;
using System.Text;
using SW.Bitween.Domain.Gateway;

namespace SW.Bitween.Domain
{
    public class Partner : BaseEntity, ISyncAnswerLevel
    {
        public const string TemplateVariableNamePrefix = "partner";
        public const int SystemId = 1;

        private Partner()
        {
        }

        public Partner(string name)
        {
            if (string.IsNullOrWhiteSpace(name))
            {
                throw new ArgumentException($"'{nameof(name)}' cannot be null or whitespace", nameof(name));
            }

            Name = name;
            _Subscriptions = new HashSet<Subscription>();
            _ApiCredentials = new HashSet<ApiCredential>();
            
        }

        public string Name { get; set; }
        public Dictionary<string,string> AdapterProperties { get; set; }

        /// <summary>
        /// Names within <see cref="AdapterProperties"/> whose values are never returned by the API
        /// in clear. Opt-in and freely reversible: a partner property is ordinary text until
        /// someone marks it, which is why the list lives here rather than being inferred from the
        /// key's name - inferring would have hidden values that were readable yesterday.
        /// </summary>
        public List<string> SecretProperties { get; set; } = new();

        /// <summary>
        /// The value a JWT gateway's tokens carry for this partner in the gateway's partner claim.
        /// Unique, so a token names exactly one partner.
        /// </summary>
        public string LoginIdentity { get; set; }

        /// <summary>
        /// Whether the changes this partner's people make in the portal wait for our team to approve
        /// them. Off: a change is used from their next exchange, and kept in its history.
        /// </summary>
        public bool ChangesNeedApproval { get; set; }

        /// <summary>
        /// What this partner's people see of each of <see cref="AdapterProperties"/> in the portal,
        /// by name: <see cref="PartnerPortalAccess.Visible"/> or <see cref="PartnerPortalAccess.Editable"/>.
        /// A property not named here is hidden from them. The partner page names a property added there
        /// as visible unless someone chooses otherwise; nothing else does.
        /// </summary>
        public Dictionary<string, string> PortalAccess { get; set; } = new();

        /// <summary>Null follows the level above; see <see cref="SyncAnswerLevels"/>.</summary>
        public SyncErrorDetail? ErrorDetail { get; set; }

        /// <summary>Null follows the level above; see <see cref="SyncAnswerLevels"/>.</summary>
        public int? LongestSyncWaitSeconds { get; set; }

        readonly HashSet<Subscription> _Subscriptions;
        public IReadOnlyCollection<Subscription> Subscriptions => _Subscriptions;

        readonly HashSet<ApiCredential> _ApiCredentials;

        public IReadOnlyCollection<ApiCredential> ApiCredentials => _ApiCredentials;
        public void SetApiCredentials(IEnumerable<ApiCredential> apiCredentials)
        {
            _ApiCredentials.Update(apiCredentials);
        }
        

    }
}
