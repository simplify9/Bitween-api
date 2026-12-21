import {
  Activity,
  Building2,
  ArrowLeftRight,
  Cable,
  CalendarClock,
  CornerDownLeft,
  Database,
  FileStack,
  FileText,
  KeyRound,
  LayoutDashboard,
  Handshake,
  ClipboardCheck,
  Layers,
  Network,
  Bot,
  Puzzle,
  RefreshCw,
  RotateCcw,
  ScrollText,
  Server,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Users,
  Webhook,
  Workflow,
  type LucideIcon,
} from "lucide-react";
import type { PermissionKey } from "./api";

/**
 * Every page of the app, declared once.
 *
 * The router, the sidebar, the breadcrumbs, the tab title, the role editor's access preview and
 * the command palette all read this. A page used to be described in three places - its route and
 * guard in the router, its sidebar entry in nav.ts with the same permission again, and its
 * full-bleed layout in a list in the shell - and nothing kept them in step.
 *
 * No components here, so anything can import it without pulling in a page: the router pairs each
 * id with its component (src/router.tsx), and a page without one doesn't compile.
 *
 * Adding a page:
 * 1. Declare it below - `nav` for a sidebar entry, `parent` for where its breadcrumb leads.
 * 2. Give it its component in `PAGE_ELEMENTS` (src/router.tsx); lazy-load it in routePages.tsx.
 * 3. A page about one thing names it: `usePageTitle(thing.name)`.
 * 4. A list page builds on useListParams (lib/listParams), SearchBox and ListBody - see
 *    RetryPoliciesPage for the whole of one.
 */

export type NavGroupId = "operate" | "subscriptions" | "configuration" | "administration" | "portal";

export interface PageDef<Id extends string = string> {
  /** "subscriptions/:id" - relative to the app root, as the router takes it. */
  path: string;
  /** What the page is called: its tab title, its breadcrumb, its sidebar label. */
  title: string;
  /** Needed to open it. None: any signed-in session. */
  permission?: PermissionKey;
  /** Opens it too, for a page that then shows only what each of these allows. */
  alsoFor?: PermissionKey[];
  /** The page this one sits under, for breadcrumbs. */
  parent?: Id;
  /** In the sidebar, under this group. Order within the group is the order here. */
  nav?: { group: NavGroupId; icon: LucideIcon };
  /** Fills the viewport instead of sitting in the shell's page frame (own scrolling regions). */
  layout?: "full";
  /** Found by the command palette under these words too. */
  keywords?: string[];
  /**
   * A partner's people's page, in the partner portal: shown and opened only by them, and none of
   * the others by them. Our administrators hold the portal's permissions too, so permissions alone
   * can't keep the two apart.
   */
  audience?: "partner";
}

const definePages = <Id extends string>(pages: Record<Id, PageDef<NoInfer<Id>>>) => pages;

export const PAGES = definePages({
  // First in the sidebar: where you land, and the way back to "how is everything doing".
  dashboard: {
    path: "dashboard",
    title: "Dashboard",
    permission: "dashboard.view",
    nav: { group: "operate", icon: LayoutDashboard },
    keywords: ["home", "overview"],
  },

  // ── Operate ──
  exchanges: {
    path: "exchanges",
    title: "Exchanges",
    permission: "exchanges.view",
    nav: { group: "operate", icon: ArrowLeftRight },
    keywords: ["documents", "messages", "traffic"],
  },
  exchangeNew: { path: "exchanges/new", title: "Send in", permission: "exchanges.operate", parent: "exchanges" },
  scheduledRetries: {
    path: "scheduled-retries",
    title: "Scheduled retries",
    permission: "exchanges.view",
    nav: { group: "operate", icon: RefreshCw },
  },
  queueHealth: {
    path: "queue-health",
    title: "Queue health",
    permission: "monitoring.view",
    nav: { group: "operate", icon: Activity },
    keywords: ["rabbitmq", "dead letters", "consumers"],
  },
  // Read-only like the two above: the picture of how gateways join up, not a kind of gateway.
  // Gated on the bus alone: bus messages are what carry work *between* gateways, so without that
  // permission there is no flow to map.
  flow: {
    path: "flow",
    title: "Flow map",
    permission: "bus-gateways.view",
    nav: { group: "operate", icon: Network },
    layout: "full",
    keywords: ["diagram", "topology"],
  },

  // ── Subscriptions ──
  // Entry points - how a document gets in - then the pipelines it runs through, then the whole
  // list, then who it's with. The heading names the area, not the entity: a gateway is not itself
  // a subscription.
  apiGateways: {
    path: "api-gateways",
    title: "API gateways",
    permission: "api-gateways.view",
    nav: { group: "subscriptions", icon: Webhook },
    keywords: ["http", "endpoint", "inbound"],
  },
  apiGatewayNew: {
    path: "api-gateways/new",
    title: "New API gateway",
    permission: "api-gateways.create",
    parent: "apiGateways",
    // Its canvas before it exists: the same full-width page it becomes once made.
    layout: "full",
  },
  apiGateway: {
    path: "api-gateways/:id",
    title: "API gateway",
    permission: "api-gateways.view",
    parent: "apiGateways",
    layout: "full",
  },
  attachPartner: {
    path: "api-gateways/:id/attach",
    // Retired: lands on the gateway's canvas, where callers and routes are edited now.
    title: "Attach a partner",
    permission: "api-gateways.edit",
    parent: "apiGateway",
  },
  gatewaySubscriptionNew: {
    path: "api-gateways/:id/attach/new-subscription",
    title: "New subscription",
    permission: "subscriptions.create",
    parent: "attachPartner",
  },
  gatewayAttachment: {
    path: "api-gateways/:id/attachments/:partnerId",
    title: "Attachment",
    permission: "api-gateways.edit",
    parent: "apiGateway",
  },
  busGateways: {
    path: "bus-gateways",
    title: "Bus gateways",
    permission: "bus-gateways.view",
    nav: { group: "subscriptions", icon: Cable },
    keywords: ["routes", "messages"],
  },
  busGatewayNew: {
    path: "bus-gateways/new",
    title: "New bus gateway",
    permission: "bus-gateways.create",
    parent: "busGateways",
    // Its canvas before it exists: the same full-width page it becomes once made.
    layout: "full",
  },
  busGateway: {
    path: "bus-gateways/:id",
    title: "Bus gateway",
    permission: "bus-gateways.view",
    parent: "busGateways",
    layout: "full",
  },
  scheduledJobs: {
    path: "scheduled-jobs",
    title: "Scheduled jobs",
    permission: "subscriptions.view",
    nav: { group: "subscriptions", icon: CalendarClock },
    keywords: ["receiver", "cron", "schedule"],
  },
  scheduledJobNew: {
    path: "scheduled-jobs/new",
    title: "New scheduled job",
    permission: "subscriptions.create",
    parent: "scheduledJobs",
    // Its canvas before it exists: the same full-width page it becomes once made.
    layout: "full",
  },
  scheduledJob: {
    path: "scheduled-jobs/:id",
    title: "Scheduled job",
    permission: "subscriptions.view",
    parent: "scheduledJobs",
    // The route studio, as a gateway's page is: the canvas and its panels scroll on their own.
    layout: "full",
  },
  // Directly under scheduled jobs: it is the other thing that runs on a schedule, and it collects
  // what one of these produced.
  aggregations: {
    path: "aggregations",
    title: "Aggregations",
    permission: "subscriptions.view",
    nav: { group: "subscriptions", icon: FileStack },
  },
  aggregationNew: {
    path: "aggregations/new",
    title: "New aggregation",
    permission: "subscriptions.create",
    parent: "aggregations",
    // On the canvas the gateways and jobs have: one pipeline, from what it rolls up.
    layout: "full",
  },
  aggregation: {
    path: "aggregations/:id",
    title: "Aggregation",
    permission: "subscriptions.view",
    parent: "aggregations",
    // On the canvas the gateways and jobs have: one pipeline, from what it rolls up.
    layout: "full",
  },
  // Last of the pipelines, because it runs on what one of the others delivered.
  responseSubscriptions: {
    path: "response-subscriptions",
    title: "Response subscriptions",
    permission: "subscriptions.view",
    nav: { group: "subscriptions", icon: CornerDownLeft },
  },
  responseSubscriptionNew: {
    path: "response-subscriptions/new",
    title: "New response subscription",
    permission: "subscriptions.create",
    parent: "responseSubscriptions",
    // On the canvas the gateways and jobs have: one pipeline, from where its responses come from.
    layout: "full",
  },
  responseSubscription: {
    path: "response-subscriptions/:id",
    title: "Response subscription",
    permission: "subscriptions.view",
    parent: "responseSubscriptions",
    // On the canvas the gateways and jobs have: one pipeline, from where its responses come from.
    layout: "full",
  },
  subscriptions: {
    path: "subscriptions",
    title: "All subscriptions",
    permission: "subscriptions.view",
    nav: { group: "subscriptions", icon: Workflow },
    keywords: ["pipelines"],
  },
  subscription: {
    path: "subscriptions/:id",
    title: "Subscription",
    permission: "subscriptions.view",
    parent: "subscriptions",
  },
  subscriptionMapper: {
    path: "subscriptions/:id/mapper",
    title: "Mapping editor",
    // Read only without subscriptions.edit, which saving needs.
    permission: "subscriptions.view",
    parent: "subscription",
  },
  partners: {
    path: "partners",
    title: "Partners",
    permission: "partners.view",
    nav: { group: "subscriptions", icon: Handshake },
    keywords: ["customers", "suppliers", "api keys"],
  },
  partner: { path: "partners/:id", title: "Partner", permission: "partners.view", parent: "partners" },
  // Beside partners: what their people change in the portal, waiting for approval.
  partnerChanges: {
    path: "partner-changes",
    title: "Partner changes",
    permission: "partner-changes.view",
    nav: { group: "subscriptions", icon: ClipboardCheck },
    keywords: ["approval", "approve", "portal", "partner mapping"],
  },

  // ── Configuration ──
  // First in Configuration: a data source is a connection to something outside Bitween - a broker
  // feeding a gateway, or a database a subscription runs statements against.
  dataSources: {
    path: "data-sources",
    title: "Data sources",
    permission: "data-sources.view",
    nav: { group: "configuration", icon: Database },
    keywords: ["database", "broker", "connection"],
  },
  dataSourceNew: {
    path: "data-sources/new",
    title: "New data source",
    permission: "data-sources.create",
    parent: "dataSources",
  },
  dataSource: {
    path: "data-sources/:id",
    title: "Data source",
    permission: "data-sources.view",
    parent: "dataSources",
  },
  informationTypes: {
    path: "information-types",
    title: "Information types",
    permission: "documents.view",
    nav: { group: "configuration", icon: FileText },
    keywords: ["document types", "schema"],
  },
  informationType: {
    path: "information-types/:id",
    title: "Information type",
    permission: "documents.view",
    parent: "informationTypes",
  },
  // What subscriptions are built from - receivers, validators, mappers and handlers, built in or
  // published - with their versions and who uses them.
  adapters: {
    path: "adapters",
    title: "Adapters",
    permission: "subscriptions.view",
    nav: { group: "configuration", icon: Puzzle },
    keywords: ["handlers", "mappers", "receivers", "plugins", "marketplace", "installed"],
  },
  adapterDraft: {
    path: "adapters/drafts/:id",
    title: "Adapter draft",
    permission: "adapter-source.edit",
    parent: "adapters",
    // An editor workspace: explorer, editor and panels each scroll on their own.
    layout: "full",
  },
  globalValues: {
    path: "global-values",
    title: "Global values",
    permission: "global-values.view",
    nav: { group: "configuration", icon: SlidersHorizontal },
    keywords: ["value sets", "variables"],
  },
  globalValueSet: {
    path: "global-values/:id",
    title: "Value set",
    permission: "global-values.view",
    parent: "globalValues",
  },
  connections: {
    path: "connections",
    title: "Connections",
    permission: "global-values.view",
    nav: { group: "configuration", icon: KeyRound },
    keywords: ["oauth", "oauth2", "tokens", "sign in", "authorize", "salesforce", "credentials"],
  },
  connection: {
    path: "connections/:id",
    title: "Connection",
    permission: "global-values.view",
    parent: "connections",
  },
  workGroups: {
    path: "work-groups",
    title: "Work groups",
    permission: "workgroups.view",
    nav: { group: "configuration", icon: Layers },
    keywords: ["queues", "lanes"],
  },
  workGroup: { path: "work-groups/:id", title: "Work group", permission: "workgroups.view", parent: "workGroups" },
  retryPolicies: {
    path: "retry-policies",
    title: "Retry policies",
    permission: "retry-policies.view",
    nav: { group: "configuration", icon: RotateCcw },
  },
  retryPolicy: {
    path: "retry-policies/:id",
    title: "Retry policy",
    permission: "retry-policies.view",
    parent: "retryPolicies",
  },
  retryGroupNew: {
    path: "retry-policies/:id/groups/new",
    title: "New group",
    permission: "retry-policies.edit",
    parent: "retryPolicy",
  },
  retryGroup: {
    path: "retry-policies/:id/groups/:groupId",
    title: "Retry group",
    permission: "retry-policies.view",
    parent: "retryPolicy",
  },
  // Not in the sidebar: notifications are set on each subscription through a notification channel
  // from Settings, and these older notifiers are reached from that Settings section.
  notifiers: {
    path: "notifiers",
    title: "Legacy notifiers",
    permission: "notifiers.view",
    keywords: ["alerts", "email", "notifiers"],
  },
  notifier: { path: "notifiers/:id", title: "Notifier", permission: "notifiers.view", parent: "notifiers" },

  // ── Administration ──
  // Who can sign in, then what signing in lets them do. Two entries rather than one "Team" with
  // tabs: they are gated on different permissions.
  members: {
    path: "team/members",
    title: "Members",
    permission: "users.view",
    nav: { group: "administration", icon: Users },
    keywords: ["users", "people", "accounts"],
  },
  member: { path: "team/members/:id", title: "Member", permission: "users.view", parent: "members" },
  // Third, not a tab under Members: programs aren't people, and managing them is its own grant.
  serviceAccounts: {
    path: "team/service-accounts",
    title: "Service accounts",
    permission: "service-accounts.view",
    nav: { group: "administration", icon: Bot },
    keywords: ["tokens", "api", "automation", "cli", "ci"],
  },
  serviceAccount: {
    path: "team/service-accounts/:id",
    title: "Service account",
    permission: "service-accounts.view",
    parent: "serviceAccounts",
  },
  roles: {
    path: "team/roles",
    title: "Roles",
    permission: "roles.view",
    nav: { group: "administration", icon: ShieldCheck },
    keywords: ["permissions", "access"],
  },
  roleNew: { path: "team/roles/new", title: "New role", permission: "roles.create", parent: "roles" },
  role: { path: "team/roles/:id", title: "Role", permission: "roles.view", parent: "roles" },
  settings: {
    path: "settings",
    title: "Settings",
    permission: "settings.view",
    // Notification channels live here, and the built-in Member and Viewer roles hold the
    // notification permissions without Settings: for them it shows the channels alone.
    alsoFor: ["notifiers.view"],
    nav: { group: "administration", icon: Settings },
    keywords: ["configuration", "branding", "sso", "mail server"],
  },
  // Under Settings, where channels are listed: set up once there, and picked wherever something
  // notifies.
  notificationChannelNew: {
    path: "settings/notification-channels/new",
    title: "New notification channel",
    permission: "notifiers.create",
    parent: "settings",
  },
  notificationChannel: {
    path: "settings/notification-channels/:id",
    title: "Notification channel",
    permission: "notifiers.view",
    parent: "settings",
    keywords: ["email", "teams", "slack", "alerts"],
  },
  nodes: {
    path: "nodes",
    title: "Nodes",
    permission: "settings.view",
    nav: { group: "administration", icon: Server },
    keywords: ["cluster", "servers"],
  },
  // Last: it reports on everything above it rather than configuring anything, and it is the one
  // page whose value is that nobody can quietly change it.
  audit: {
    path: "audit",
    title: "Audit trail",
    permission: "audit.view",
    nav: { group: "administration", icon: ScrollText },
    keywords: ["history", "changes", "log"],
  },

  profile: { path: "profile", title: "Your profile", keywords: ["password", "account"] },
  // ── Partner portal: a partner's people's pages, and nothing else for them ──
  portalExchanges: {
    path: "portal",
    title: "Exchanges",
    permission: "portal-exchanges.view",
    nav: { group: "portal", icon: ArrowLeftRight },
    audience: "partner",
  },
  // Our subscription page's steps, read only; Transformation holds their mapping.
  portalSubscriptions: {
    path: "portal/subscriptions",
    title: "Subscriptions",
    permission: "portal-subscriptions.view",
    nav: { group: "portal", icon: Layers },
    audience: "partner",
  },
  portalSubscription: {
    path: "portal/subscriptions/:id",
    title: "Subscription",
    permission: "portal-subscriptions.view",
    parent: "portalSubscriptions",
    audience: "partner",
  },
  portalDetails: {
    path: "portal/details",
    title: "Your details",
    permission: "portal-properties.view",
    nav: { group: "portal", icon: Building2 },
    audience: "partner",
  },
  // Our own Members and Roles pages, limited to their company: see pages/team/teamSource.tsx.
  portalPeople: {
    path: "portal/people",
    title: "People",
    permission: "portal-people.view",
    alsoFor: ["portal-people.edit"],
    nav: { group: "portal", icon: Users },
    audience: "partner",
  },
  portalPerson: {
    path: "portal/people/:id",
    title: "Person",
    permission: "portal-people.view",
    alsoFor: ["portal-people.edit"],
    parent: "portalPeople",
    audience: "partner",
  },
  portalRoles: {
    path: "portal/roles",
    title: "Roles",
    permission: "portal-people.view",
    alsoFor: ["portal-people.edit"],
    nav: { group: "portal", icon: ShieldCheck },
    audience: "partner",
  },
  portalRoleNew: {
    path: "portal/roles/new",
    title: "New role",
    permission: "portal-people.edit",
    parent: "portalRoles",
    audience: "partner",
  },
  portalRole: {
    path: "portal/roles/:id",
    title: "Role",
    permission: "portal-people.view",
    alsoFor: ["portal-people.edit"],
    parent: "portalRoles",
    audience: "partner",
  },
});

export type PageId = keyof typeof PAGES;

export const pageById = (id: PageId): PageDef<PageId> => PAGES[id];

/** The pages above `id`, outermost first, ending with `id` itself. */
export function pageTrail(id: PageId): PageId[] {
  const trail: PageId[] = [];
  for (let at: PageId | undefined = id; at; at = PAGES[at].parent) trail.unshift(at);
  return trail;
}

/** "/subscriptions/:id" with `{ id: "5" }` → "/subscriptions/5". Null while a parameter is missing. */
export function pathOf(id: PageId, params: Record<string, string | undefined> = {}): string | null {
  let missing = false;
  const filled = PAGES[id].path.replace(/:(\w+)/g, (_, name: string) => {
    const value = params[name];
    if (value === undefined) missing = true;
    return encodeURIComponent(value ?? "");
  });
  return missing ? null : `/${filled}`;
}
