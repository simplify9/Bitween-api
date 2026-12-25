/**
 * The audit trail records the code's names: the class a row belongs to, and its properties. Shown
 * as they are, a partner's history read "SecretProperties", an information type was a "Document",
 * and a new row's change listed "Id, CreatedBy, CreatedOn". These are the names the screens use.
 */

/** What each recorded kind is called on screen. */
export const ENTITY_LABEL: Record<string, string> = {
  SubscriptionCategory: "Subscription category",
  ApiCredential: "API key",
  Document: "Information type",
  ApiGateway: "API gateway",
  ApiGatewayPartner: "Gateway attachment",
  ApiGatewayCaller: "Gateway caller",
  RouteCaller: "Caller of a route",
  PartnerMapping: "Partner's mapping",
  AccountPartnerAccess: "Access to another partner",
  ServiceToken: "Service account token",
  BusGateway: "Bus gateway",
  Route: "Route or Then step",
  WorkGroup: "Work group",
  RetryPolicy: "Retry policy",
  RetryAlertOverride: "Retry alert override",
  GlobalAdapterValuesSet: "Global value set",
  Account: "Member",
  AccountRoleLink: "Member's role",
  OperatorAction: "Operation",
  DataSource: "Data source",
  DataSourceStatement: "Data source statement",
  AdapterDraft: "Adapter draft",
  AdapterRelease: "Adapter release",
  AdapterSourceAccess: "Adapter source read",
};

export const entityLabel = (recorded: string): string => {
  // A row kept inside another's is recorded under both: "Subscription.Schedules#Schedule".
  const entity = recorded.slice(recorded.lastIndexOf("#") + 1);
  return ENTITY_LABEL[entity] ?? humanize(entity);
};

/** Names that say something different on screen than the property does, by kind; "*" for any. */
const PROPERTY_LABEL: Record<string, Record<string, string>> = {
  "*": {
    Inactive: "Switched off",
    SecretProperties: "Which settings are secret",
    AdapterProperties: "Settings",
    DocumentId: "Information type",
    PartnerId: "Partner",
    SubscriptionId: "Subscription",
    WorkGroupId: "Work group",
    RetryPolicyId: "Retry policy",
    CategoryId: "Category",
    DataSourceId: "Data source",
    IsSystem: "Built-in",
    ApiGatewayId: "API gateway",
    BusGatewayId: "Bus gateway",
    ScheduledJobId: "Scheduled job",
    RouteId: "Route",
    AfterSubscriptionId: "Runs after",
    MatchExpression: "Condition",
    SchemaCheck: "Schema check",
    CheckRules: "Checks",
    RulesMode: "How its checks combine",
    ErrorDetail: "Error detail in answers",
    LongestSyncWaitSeconds: "Longest wait (seconds)",
    NoRouteStatus: "No-route answer: status",
    NoRouteBody: "No-route answer: body",
    UnansweredStatus: "Not answered: status",
    UnansweredBody: "Not answered: body",
  },
  ApiGateway: {
    UrlName: "URL name",
    AuthMethod: "Sign-in method",
    PartnerKeyHeader: "Key header",
    JwtIssuer: "Token issuer",
    JwtAudience: "Token audience",
    JwtPartnerClaim: "Token's partner claim",
    SignatureSecretProperty: "Signing secret property",
    SignatureToleranceSeconds: "Signature tolerance (seconds)",
    FailureAnswer: "Answer when a delivery fails",
  },
  Route: { AnswersCaller: "Answers the caller", Fallback: "Takes what no other route did", NamePattern: "File name" },
  Subscription: {
    HandlerId: "Delivery adapter",
    HandlerProperties: "Delivery settings",
    MapperId: "Mapping adapter",
    MapperProperties: "Mapping settings",
    ReceiverId: "Receiving adapter",
    ReceiverProperties: "Receiving settings",
    ValidatorId: "Validation adapter",
    ValidatorProperties: "Validation settings",
    DocumentFilter: "Filter",
    MatchExpression: "Match rules",
    AggregateOn: "Rolls up on",
    AggregationForId: "Rolls up",
    PausedOn: "Paused on",
    IsRunning: "Running mark",
    RunningSince: "Running since",
    ResponseSubscriptionId: "Response goes to",
    ResponseMessageTypeName: "Response bus message",
    CustomRetryPolicy: "Own retry rules",
    // As the subscription's own page and the scheduled-jobs table say them.
    ReceiveOn: "Next run",
    Schedules: "Schedule",
    AutoPauseAfterFailures: "Auto-pause",
    ExpectTraffic: "Expect traffic",
    PausedAutomatically: "Paused automatically",
    ConsecutiveFailures: "Failures in a row",
    LastException: "Last error",
    QuietSince: "Quiet since",
    ReceiverVersion: "Receiving adapter version",
    HandlerVersion: "Delivery adapter version",
    MapperVersion: "Mapping adapter version",
    ValidatorVersion: "Validation adapter version",
  },
  Role: { IsSystem: "Built-in role" },
  Document: {
    BusEnabled: "Published to the bus",
    BusMessageTypeName: "Bus message name",
    PromotedProperties: "Promoted properties",
    DocumentFormat: "Format",
    DuplicateInterval: "Duplicate check (minutes)",
  },
  Partner: { LoginIdentity: "Token identity" },
  Account: {
    DisplayName: "Name",
    Disabled: "Account disabled",
    LastSignInOn: "Signed in",
    FailedLoginCount: "Failed sign-ins",
    LockoutEnd: "Locked until",
    MustChangePassword: "Must change password",
    MicrosoftIdentity: "Microsoft account",
  },
  OperatorAction: { Target: "On", Detail: "Detail", AccountId: "By" },
  AdapterDraft: { FilesHash: "Files (hash)" },
};

/** Kept by the database for itself; not what anyone changed. */
const BOOKKEEPING = new Set(["Id", "CreatedOn", "CreatedBy", "ModifiedOn", "ModifiedBy", "OccurredOn"]);

export const isBookkeeping = (property: string): boolean => BOOKKEEPING.has(property);

/**
 * Fields the system keeps up to date by itself while running, by kind; "*" for any. Nobody sets
 * them, so they never lead a summary: a new subscription's line used to spend its three names on
 * "Running mark, Running since, Next run" instead of what someone actually chose.
 */
const MACHINE_KEPT: Record<string, string[]> = {
  "*": ["IsSystem", "Sequence"],
  Subscription: [
    "ReceiveOn",
    "IsRunning",
    "RunningSince",
    "ConsecutiveFailures",
    "LastException",
    "QuietSince",
    "PausedAutomatically",
  ],
  Account: ["LastSignInOn", "FailedLoginCount", "LockoutEnd"],
};

export const isMachineKept = (entity: string | undefined, property: string): boolean =>
  MACHINE_KEPT["*"].includes(property) || (entity !== undefined && (MACHINE_KEPT[entity]?.includes(property) ?? false));

export const propertyLabel = (entity: string | undefined, property: string): string =>
  (entity && PROPERTY_LABEL[entity]?.[property]) ?? PROPERTY_LABEL["*"][property] ?? humanize(property);

/** "SecretProperties" → "Secret properties", "UrlName" → "Url name". */
export function humanize(name: string): string {
  const words = name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}
