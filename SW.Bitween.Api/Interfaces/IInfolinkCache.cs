using System.Collections.Generic;
using System.Threading.Tasks;
using SW.Bitween.Domain;
using SW.Bitween.Domain.Gateway;

namespace SW.Bitween;

public interface IInfolinkCache
{
    public Task<Subscription[]> ListSubscriptionsByDocumentAsync(int documentId);
    public Task<Route[]> ListBusGatewayRoutesByDocumentAsync(int documentId);

    /// <summary>
    /// The routes, and those of the switched-off gateways in <paramref name="alsoSwitchedOff"/> too: a
    /// mirror's copy switches off gateways prod has on, so nothing runs on its own, and its rehearsal's
    /// traffic still goes where prod's would.
    /// </summary>
    public Task<Route[]> ListBusGatewayRoutesByDocumentAsync(int documentId, IReadOnlySet<int> alsoSwitchedOff) =>
        ListBusGatewayRoutesByDocumentAsync(documentId);
    /// <summary>What runs after the subscription delivers, oldest first. Shared: read it, never change it.</summary>
    public Task<Route[]> ListThenStepsAsync(int subscriptionId) => Task.FromResult(System.Array.Empty<Route>());
    /// <summary>
    /// The bus gateways a message reaches: the one gateway whose broker it came from, or - when
    /// <paramref name="brokerGatewayId"/> is null - every gateway of the type on the internal bus.
    /// Null means every gateway, for a cache that doesn't know them.
    /// </summary>
    public Task<IReadOnlySet<int>> BusGatewaysFedByAsync(int documentId, int? brokerGatewayId) =>
        Task.FromResult<IReadOnlySet<int>>(null);
    /// <summary>
    /// What a route's deliveries are checked against, from its entry point. Null for a route it doesn't
    /// know - deleted since, or a cache that doesn't keep them - whose deliveries get the schema only.
    /// </summary>
    public Task<Services.RouteEntry> RouteEntryAsync(int routeId) => Task.FromResult<Services.RouteEntry>(null);
    public Task<Notifier[]> ListNotifiersAsync();
    public Task<NotificationChannel> NotificationChannelByIdAsync(int channelId);

    public Task<Subscription> SubscriptionByIdAsync(int subscriptionId);
    public Task<Document> DocumentByIdAsync(int documentId);
    public Task<Document> DocumentByNameAsync(string documentName);


    void Revoke();
    Task BroadcastRevoke();

    Task<WorkGroup[]> ListWorkGroupsAsync();
    Task<WorkGroup> WorkGroupByIdAsync(int workGroupId);
    Task<WorkGroup> WorkGroupBySubscriptionIdAsync(int subscriptionId);
    
    Task<GlobalAdapterValuesSet>  GlobalAdapterValuesSetById (string globalAdapterValuesSetId);
    Task<GlobalAdapterValuesSet[]> ListGlobalAdapterValuesSetsAsync();

    Task<Document[]> ListDocumentsAsync();

    /// <summary>
    /// A partner with its API keys. Shared by every caller: read it, never change it or attach it to a
    /// context.
    /// </summary>
    Task<Partner> PartnerByIdAsync(int partnerId);

    Task<Partner[]> ListPartnersAsync();

    /// <summary>
    /// The partner's own mapping of the subscription, or null when they use the subscription's.
    /// Shared like a partner: read it, never change it.
    /// </summary>
    Task<PartnerMapping> PartnerMappingAsync(int subscriptionId, int partnerId) => Task.FromResult<PartnerMapping>(null);

    /// <summary>An API gateway with its attachments and their partners, shared like a partner.</summary>
    Task<ApiGateway> ApiGatewayByUrlNameAsync(string urlName);
}