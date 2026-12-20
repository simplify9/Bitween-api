import type { ApiClient } from "../client";
import { adapterMethods } from "./adapters";
import { adapterDraftMethods } from "./adapterDrafts";
import { marketplaceMethods } from "./marketplace";
import { auditMethods } from "./audit";
import { categoryMethods } from "./categories";
import { entryCheckMethods } from "./entryChecks";
import { entryVersionMethods } from "./entryVersions";
import { dashboardMethods } from "./dashboard";
import { metricsMethods } from "./metrics";
import { dataSourceMethods } from "./dataSources";
import { dataSourceStatementMethods } from "./dataSourceStatements";
import { documentMethods } from "./documents";
import { exchangeMethods } from "./exchanges";
import { gatewayMethods } from "./gateways";
import { globalValuesMethods } from "./globalValues";
import { subscriptionMethods } from "./subscriptions";
import { scheduledJobMethods } from "./scheduledJobs";
import { mapperMethods } from "./mappers";
import { notifierMethods } from "./notifiers";
import { connectionMethods } from "./connections";
import { notificationChannelMethods } from "./notificationChannels";
import { partnerMethods } from "./partners";
import { portalMethods } from "./portal";
import { queueHealthMethods } from "./queueHealth";
import { retryPolicyMethods } from "./retryPolicies";
import { sessionMethods } from "./session";
import { settingsMethods } from "./settings";
import { mirrorMethods } from "./mirror";
import { serviceAccountMethods } from "./serviceAccounts";
import { teamMethods } from "./team";
import { workGroupMethods } from "./workGroups";

/**
 * The client: every domain's methods merged. Typed as the whole ApiClient, so a method declared and
 * not implemented is a compile error rather than a call that fails at run time.
 */
export const httpClient: ApiClient = {
  ...sessionMethods,
  ...auditMethods,
  ...partnerMethods,
  ...documentMethods,
  ...globalValuesMethods,
  ...workGroupMethods,
  ...retryPolicyMethods,
  ...subscriptionMethods,
  ...scheduledJobMethods,
  ...categoryMethods,
  ...entryCheckMethods,
  ...entryVersionMethods,
  ...adapterMethods,
  ...adapterDraftMethods,
  ...marketplaceMethods,
  ...gatewayMethods,
  ...exchangeMethods,
  ...queueHealthMethods,
  ...dataSourceStatementMethods,
  ...dashboardMethods,
  ...metricsMethods,
  ...dataSourceMethods,
  ...mapperMethods,
  ...notifierMethods,
  ...connectionMethods,
  ...notificationChannelMethods,
  ...teamMethods,
  ...serviceAccountMethods,
  ...settingsMethods,
  ...mirrorMethods,
  ...portalMethods,
};
