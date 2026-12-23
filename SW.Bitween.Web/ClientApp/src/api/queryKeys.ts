import type { QueryClient } from "@tanstack/react-query";

/**
 * Every cache label in the app, in one place.
 *
 * Keys are hierarchical and grouped by *entity*, not by endpoint: a subscription's detail, its
 * paged rows and the whole-list cache all start with `["subscriptions"]`. React Query matches
 * invalidation by prefix, so `invalidateQueries({ queryKey: keys.subscriptions.all })` clears the
 * lot - one line where the old hand-written string keys needed one line per variant, and where
 * missing one was silent.
 *
 * It was not hypothetical: nothing in the app ever invalidated `partners-search`,
 * `information-types-search`, `retry-policies-search` or `api-gateways-search` - the four paged
 * tables people actually look at. They only appeared correct because the global 10s staleTime
 * expired almost immediately and a remount refetched. Two more pairs (`information-types` /
 * `information-types-all`, `partners` / `partners-all`) were the same fetch cached twice under
 * different names, and `appConfig` / `app-config` were one endpoint under two labels, only one of
 * which the settings page invalidated.
 *
 * Adding a query? Add its key here. A new key under an existing entity is covered by that
 * entity's existing invalidations automatically, which is the whole point.
 */
export const keys = {
  subscriptions: {
    all: ["subscriptions"] as const,
    /** The whole list, held once and shared by every "who uses this?" panel. */
    cache: ["subscriptions", "cache"] as const,
    /** Live status for every subscription, keyed by id - shared by the gateway pages. */
    rows: ["subscriptions", "rows"] as const,
    rowsSearch: (params: Record<string, unknown>) => ["subscriptions", "rows", params] as const,
    detail: (id: number | string | null | undefined) => ["subscriptions", "detail", id] as const,
    runs: (id: number) => ["subscriptions", "runs", id] as const,
    revisions: (id: number) => ["subscriptions", "revisions", id] as const,
    receiveAttempts: (id: number, params: Record<string, unknown>) =>
      ["subscriptions", "receive-attempts", id, params] as const,
    sourcePaths: (id: number) => ["subscriptions", "source-paths", id] as const,
    bookmark: (id: number) => ["subscriptions", "bookmark", id] as const,
    lastRuns: ["subscriptions", "last-runs"] as const,
    scheduleHealth: ["subscriptions", "schedule-health"] as const,
  },

  informationTypes: {
    all: ["information-types"] as const,
    list: ["information-types", "list"] as const,
    search: (params: Record<string, unknown>) => ["information-types", "search", params] as const,
    detail: (id: number | null | undefined) => ["information-types", "detail", id] as const,
  },

  partners: {
    all: ["partners"] as const,
    list: ["partners", "list"] as const,
    search: (params: Record<string, unknown>) => ["partners", "search", params] as const,
    detail: (id: number | null | undefined) => ["partners", "detail", id] as const,
    /** Adapter properties a partner overrides, per partner. */
    adapterProperties: (id: number | null | undefined) =>
      ["partners", "adapter-properties", id] as const,
    /** The subscriptions a partner maps their own way. */
    ownMappings: (id: number) => ["partners", "own-mappings", id] as const,
  },

  apiGateways: {
    all: ["api-gateways"] as const,
    list: ["api-gateways", "list"] as const,
    search: (params: Record<string, unknown>) => ["api-gateways", "search", params] as const,
    detail: (id: number | string) => ["api-gateways", "detail", id] as const,
    rejections: (id: number | string) => ["api-gateways", "rejections", id] as const,
    attachments: (id: number | string, params: Record<string, unknown>) =>
      ["api-gateways", "attachments", id, params] as const,
  },

  scheduledJobs: {
    all: ["scheduled-jobs"] as const,
    list: ["scheduled-jobs", "list"] as const,
    detail: (id: number | string) => ["scheduled-jobs", "detail", id] as const,
  },

  busGateways: {
    all: ["bus-gateways"] as const,
    list: ["bus-gateways", "list"] as const,
    search: (params: Record<string, unknown>) => ["bus-gateways", "search", params] as const,
    detail: (id: number | string) => ["bus-gateways", "detail", id] as const,
  },

  /** Statements are their own resource, keyed by the data source they belong to. */
  dataSourceStatements: {
    all: ["data-source-statements"] as const,
    forDataSource: (dataSourceId: number | string) =>
      ["data-source-statements", "for", dataSourceId] as const,
    usage: (id: number | string) => ["data-source-statements", "usage", id] as const,
  },

  dataSources: {
    all: ["data-sources"] as const,
    /** The provider catalog, described by the adapters themselves. Rarely changes; cached hard. */
    providers: ["data-sources", "providers"] as const,
    list: ["data-sources", "list"] as const,
    search: (params: Record<string, unknown>) => ["data-sources", "search", params] as const,
    detail: (id: number | string) => ["data-sources", "detail", id] as const,
    /** Live heartbeat, polled - deliberately its own key so refreshing it never refetches the form. */
    telemetry: (id: number | string) => ["data-sources", "telemetry", id] as const,
    /** What the engine says it can do. Fixed for the life of a connection, so cached hard. */
    capabilities: (id: number | string) => ["data-sources", "capabilities", id] as const,
    /** One page of the catalog. The filters are part of the key - each is a different question. */
    schema: (id: number | string, params: Record<string, unknown>) =>
      ["data-sources", "schema", id, params] as const,
    /** One object's columns or parameters, fetched only when its row is opened. */
    schemaObject: (id: number | string, type: string, schema: string, name: string) =>
      ["data-sources", "schema-object", id, type, schema, name] as const,
  },

  workGroups: {
    all: ["work-groups"] as const,
    list: ["work-groups", "list"] as const,
    search: (params: Record<string, unknown>) => ["work-groups", "search", params] as const,
    detail: (id: number | null | undefined) => ["work-groups", "detail", id] as const,
  },

  retryPolicies: {
    all: ["retry-policies"] as const,
    list: ["retry-policies", "list"] as const,
    search: (params: Record<string, unknown>) => ["retry-policies", "search", params] as const,
    detail: (id: number | string) => ["retry-policies", "detail", id] as const,
  },

  /**
   * Budget consumption, kept apart from the policies themselves: it moves on its own as exchanges
   * fail and gets reset by operators, so it is never worth refetching a policy list for.
   */
  retryUsage: {
    all: ["retry-usage"] as const,
    forPolicy: (policyId: number | string) => ["retry-usage", "policy", policyId] as const,
    forSubscription: (id: number) => ["retry-usage", "subscription", id] as const,
    attempts: (policyId: number | string, subscriptionId: number, groupId: number | string) =>
      ["retry-usage", "attempts", policyId, subscriptionId, groupId] as const,
  },

  connections: {
    all: ["connections"] as const,
    list: ["connections", "list"] as const,
    detail: (id: number) => ["connections", "detail", id] as const,
    redirectUri: ["connections", "redirect-uri"] as const,
  },

  valueSets: {
    all: ["value-sets"] as const,
    list: ["value-sets", "list"] as const,
    detail: (id: string) => ["value-sets", "detail", id] as const,
  },

  notificationChannels: {
    all: ["notification-channels"] as const,
    list: ["notification-channels", "list"] as const,
    lookup: ["notification-channels", "lookup"] as const,
    detail: (id: number | string) => ["notification-channels", "detail", id] as const,
    sends: (id: number, failedOnly: boolean, page: number) =>
      ["notification-channels", "sends", id, failedOnly, page] as const,
  },

  notifiers: {
    all: ["notifiers"] as const,
    list: ["notifiers", "list"] as const,
    search: (params: Record<string, unknown>) => ["notifiers", "search", params] as const,
    detail: (id: number | string) => ["notifiers", "detail", id] as const,
  },

  roles: {
    all: ["roles"] as const,
    list: ["roles", "list"] as const,
    detail: (id: number | string | null | undefined) => ["roles", "detail", id] as const,
  },

  serviceAccounts: {
    all: ["service-accounts"] as const,
  },

  portal: {
    all: ["portal"] as const,
    summary: ["portal", "summary"] as const,
    subscriptions: ["portal", "subscriptions"] as const,
    subscription: (id: number) => ["portal", "subscriptions", id] as const,
    exchanges: (query: Record<string, unknown>) => ["portal", "exchanges", query] as const,
    mappings: ["portal", "mappings"] as const,
    /** Our team's view: who maps a subscription their own way. */
    ofSubscription: (subscriptionId: string) => ["portal", "ofSubscription", subscriptionId] as const,
    mapping: (subscriptionId: number) => ["portal", "mapping", subscriptionId] as const,
    samples: (subscriptionId: number) => ["portal", "samples", subscriptionId] as const,
    /** Our team's: changes partners made, waiting for approval or decided. */
    changes: (waiting: boolean) => ["portal", "changes", waiting] as const,
    changeCount: ["portal", "changes", "count"] as const,
    /** A partner's admin's: their company's people, and the roles they may give. */
    people: ["portal", "people"] as const,
    properties: ["portal", "properties"] as const,
    informationTypes: ["portal", "informationTypes"] as const,
    peopleRoles: ["portal", "peopleRoles"] as const,
    /** A partner's admin's roles: ours for partners and their own. */
    roles: ["portal", "roles"] as const,
    role: (id: string | null | undefined) => ["portal", "roles", id] as const,
    permissionCatalog: ["portal", "permissionCatalog"] as const,
    change: (id: number) => ["portal", "change", id] as const,
    propertyChange: (id: number) => ["portal", "propertyChange", id] as const,
    history: (subscriptionId: string, partnerId: number) => ["portal", "history", subscriptionId, partnerId] as const,
  },

  users: {
    all: ["users"] as const,
    list: ["users", "list"] as const,
    detail: (id: number | string) => ["users", "detail", id] as const,
    /** The other partners a partner's person also works for. */
    partnerAccess: (id: string) => ["users", "partnerAccess", id] as const,
  },

  exchanges: {
    all: ["exchanges"] as const,
    search: (params: string) => ["exchanges", "search", params] as const,
    breakdown: (params: string) => ["exchanges", "breakdown", params] as const,
    /** Under exchanges, so whatever refreshes the list refreshes the grouped one too. */
    arrivals: (params: string) => ["exchanges", "arrivals", params] as const,
    arrival: (id: string) => ["exchanges", "arrival", id] as const,
    newSince: (params: string) => ["exchanges", "newSince", params] as const,
    document: (key: string | null) => ["exchanges", "document", key] as const,
    /**
     * A chain never changes above the exchange asked about, and only grows below it, so this is
     * safe to keep and to prefetch on hover.
     */
    retryTree: (id: string) => ["exchanges", "retryTree", id] as const,
    curl: (id: string) => ["exchanges", "curl", id] as const,
    /** Keyed by the serialized selection, since that is the whole of what the plan depends on. */
    bulkRetryPreview: (selection: string) => ["exchanges", "bulkRetryPreview", selection] as const,
  },

  scheduledRetries: {
    all: ["scheduled-retries"] as const,
    search: (params: string) => ["scheduled-retries", "search", params] as const,
  },

  audit: {
    all: ["audit"] as const,
    search: (params: string) => ["audit", "search", params] as const,
    entity: (entityName: string, entityKey: string | null) =>
      ["audit", "entity", entityName, entityKey] as const,
  },

  queueHealth: ["queue-health"] as const,
  categories: ["subscription-categories"] as const,
  background: ["queue-health", "background"] as const,
  dashboard: ["dashboard"] as const,
  // Under the dashboard's own key, so whatever refreshes the dashboard refreshes these too.
  dashboardLatestFailures: ["dashboard", "latest-failures"] as const,
  dashboardPendingRetries: ["dashboard", "pending-retries"] as const,
  dashboardQueueAlerts: ["dashboard", "queue-alerts"] as const,
  dashboardFailuresToActOn: ["dashboard", "failures-to-act-on"] as const,
  dashboardInFlight: ["dashboard", "in-flight"] as const,
  dashboardRetrySummary: ["dashboard", "retry-summary"] as const,
  metrics: {
    all: ["metrics"] as const,
    overview: ["metrics", "overview"] as const,
    adapters: (days: number) => ["metrics", "adapters", days] as const,
    adapter: (id: string, days: number) => ["metrics", "adapter", id, days] as const,
    subscriptions: (days: number) => ["metrics", "subscriptions", days] as const,
    subscription: (id: number, days: number) => ["metrics", "subscription", id, days] as const,
    partners: (days: number) => ["metrics", "partners", days] as const,
    nodes: ["metrics", "nodes"] as const,
    insights: ["metrics", "insights"] as const,
  },

  mirror: {
    all: ["mirror"] as const,
    status: ["mirror", "status"] as const,
    prodKinds: ["mirror", "prodKinds"] as const,
    prod: (section: string, type?: string) => ["mirror", "prod", section, type ?? "all"] as const,
    subscription: (id: number) => ["mirror", "subscription", id] as const,
    test: (id: number) => ["mirror", "test", id] as const,
    listed: (section: string) => ["mirror", "listed", section] as const,
    brought: (id: string) => ["mirror", "brought", id] as const,
  },

  settings: {
    all: ["settings"] as const,
    list: ["settings", "list"] as const,
    about: ["settings", "about"] as const,
    nodes: ["settings", "nodes"] as const,
    /** Under settings, so saving a setting refreshes what retention it implies. */
    retention: ["settings", "retention"] as const,
    retentionPreview: (proposal: string) => ["settings", "retention", "preview", proposal] as const,
    retentionRun: ["settings", "retentionRun"] as const,
    aggregationRetention: (schedules: string) => ["settings", "retention", "aggregation", schedules] as const,
    aiProviders: ["settings", "aiProviders"] as const,
    /** By provider, address and typed key: the list depends on all three. */
    aiModels: (candidate: string) => ["settings", "aiModels", candidate] as const,
  },

  /** The anonymous branding/config endpoint, read by the sign-in page and the app shell alike. */
  appConfig: ["app-config"] as const,

  /** Fixed for the lifetime of a deployment. */
  permissionCatalog: ["permission-catalog"] as const,
  adapters: (kind: string) => ["adapters", kind] as const,
  /** A published version's source never changes, so these are fixed too. */
  adapterSource: (adapterId: string, version: string) => ["adapter-source", adapterId, version] as const,
  adapterSourceFile: (adapterId: string, version: string, path: string) =>
    ["adapter-source", adapterId, version, path] as const,
  adapterDrafts: ["adapter-drafts"] as const,
  adapterLanguages: ["adapter-drafts", "languages"] as const,
  marketplace: (q: string, tier: string) => ["marketplace", q, tier] as const,
  marketplaceUpdates: ["marketplace", "updates"] as const,
  marketplaceLicences: ["marketplace", "licences"] as const,
  marketplacePackage: (id: string) => ["marketplace", "package", id] as const,
  adapterDraft: (id: number) => ["adapter-drafts", id] as const,
} as const;

const MINUTE = 60_000;

/**
 * How long each kind of data is trusted before a remount refetches it.
 *
 * Declared centrally rather than at 97 call sites, so the policy for an entity is one number in
 * one place. Mutations invalidate explicitly, so these windows only govern *background*
 * refetching - an edit still shows up immediately.
 *
 * Three tiers:
 *  - **Fixed per deployment** - never refetched.
 *  - **Reference/config data** - changes only when someone edits it here, and that path
 *    invalidates. Minutes are safe.
 *  - **Operational data** - moves on its own as messages flow. Always refetched on mount; most of
 *    these screens also declare their own `refetchInterval`.
 */
export function applyQueryDefaults(queryClient: QueryClient): void {
  const fixed = [keys.permissionCatalog, ["adapters"], ["adapter-source"]];
  const reference = [
    keys.informationTypes.all,
    keys.partners.all,
    keys.workGroups.all,
    keys.retryPolicies.all,
    keys.valueSets.all,
    keys.notifiers.all,
    keys.notificationChannels.all,
    keys.roles.all,
    keys.users.all,
    keys.serviceAccounts.all,
    keys.apiGateways.all,
    keys.busGateways.all,
    keys.subscriptions.all,
    keys.settings.all,
    keys.appConfig,
  ];
  const operational = [
    keys.exchanges.all,
    keys.scheduledRetries.all,
    keys.queueHealth,
    keys.dashboard,
    keys.retryUsage.all,
    keys.subscriptions.lastRuns,
    keys.subscriptions.scheduleHealth,
    ["subscriptions", "receive-attempts"],
    ["subscriptions", "runs"],
    // The row shape carries live state - is it running, how many consecutive failures, when it
    // fires next - so the tables built on it have to refetch on mount like any other live view.
    // (The whole-list `cache` below is a different query and stays held for the session.)
    keys.subscriptions.rows,
    // A history card sits on the same page as the form that writes to it, so it is never
    // allowed to be a few minutes behind what the person just did.
    keys.audit.all,
    // A channel's "used by" changes whenever a subscription or retry policy is saved, and it decides
    // whether Delete is offered; its sends arrive all the time. Only the names for pickers stay
    // reference data.
    keys.notificationChannels.list,
    ["notification-channels", "detail"],
    ["notification-channels", "sends"],
  ];

  for (const key of fixed) queryClient.setQueryDefaults(key, { staleTime: Infinity });
  for (const key of reference) queryClient.setQueryDefaults(key, { staleTime: 5 * MINUTE });
  // Registered after `reference` on purpose: these are nested under `subscriptions`, and defaults
  // merge in registration order, so the more specific prefix has to come second to win.
  for (const key of operational) queryClient.setQueryDefaults(key, { staleTime: 0 });

  // The heaviest response in the app, and the one every "who uses this?" panel reads. Held for the
  // session rather than re-fetched every five minutes; edits still invalidate it explicitly.
  queryClient.setQueryDefaults(keys.subscriptions.cache, { staleTime: Infinity });
}
