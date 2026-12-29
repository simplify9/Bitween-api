import { useState } from "react";
import { api, type ApiGatewayDetail } from "../../api";
import { keys } from "../../api/queryKeys";
import { HistoryCard } from "../../components/config/HistoryCard";
import { EntryVersionsPanel } from "../bus-gateways/studio/EntryVersionsPanel";
import { SyncAnswerFields } from "../../components/config/SyncAnswerFields";
import { firstSet } from "../../components/config/syncAnswers";
import { CopyField } from "../../components/ui/CopyField";
import { finishUrlName } from "../../lib/identifiers";
import type { StudioKind, StudioPartProps } from "../bus-gateways/studio/kind";
import { RouteStudio } from "../bus-gateways/studio/RouteStudio";
import { ApiRouteFields } from "./ApiRouteFields";
import { CallersSection } from "./CallersSection";
import { GatewayAnswerFields } from "./GatewayAnswerFields";
import { GatewayRejections } from "./GatewayRejections";
import { andList, answerClashes, routeLabel } from "./answerClash";
import { HowPartnersCall } from "./HowPartnersCall";
import { SyncAnswers } from "./SyncAnswers";
import {
  DEFAULT_ANSWERS,
  settingsChanges,
  settingsMissing,
  settingsOf,
  trimmedAnswers,
  trimmedAuth,
  type ApiGatewaySettings,
} from "./gatewaySettings";

/**
 * An API gateway, in the route studio: partners call its address, and each call runs every route for
 * its caller whose condition it meets. The same canvas as a bus gateway's, so the two read alike.
 */
export function ApiGatewayPage() {
  return <RouteStudio kind={apiKind} />;
}

const METHOD_LABELS = { PartnerKey: "API keys", Jwt: "Tokens (JWT)", Signature: "Signed calls" } as const;

/** The two addresses partners call, always in view: what gets copied most. */
function ApiToolbar({ gateway: g, settings }: StudioPartProps<ApiGatewayDetail, ApiGatewaySettings>) {
  const urlName = finishUrlName(settings?.urlName ?? g.urlName) || g.urlName;
  return (
    <>
      <span
        className="shrink-0 rounded-md bg-ink-100 px-1.5 py-0.5 text-[12px] font-medium text-ink-700"
        title="How partners prove who they are. Change it under How partners call it."
      >
        {METHOD_LABELS[g.authentication.method]}
      </span>
      <div className="w-72 shrink-0" title="Synchronous: waits for the answering route's result and answers with it.">
        <CopyField value={`/api/gateway/${urlName}/sync`} />
      </div>
      <div className="hidden w-72 shrink-0 2xl:block" title="Asynchronous: answers 202 with the exchange id at once.">
        <CopyField value={`/api/gateway/${urlName}/async`} />
      </div>
    </>
  );
}

const SECTIONS = [
  { id: "callers", label: "Callers", title: "The partners allowed to call it, what each sends, and its own answers" },
  { id: "call", label: "How partners call it", title: "Its address, and how partners prove who they are" },
  { id: "answers", label: "What /sync answers", title: "How long /sync waits, what a failure says, and the answers when no route runs" },
  { id: "refused", label: "Turned away", title: "Calls refused since this node started, and why" },
  { id: "history", label: "History", title: "Every change to the gateway's own settings" },
  { id: "versions", label: "Versions", title: "Each save of the gateway, its callers and routes; put one back in one step" },
] as const;

/** The gateway's own panels: one section at a time, picked from a row of pills. */
function ApiGatewayPanels({
  gateway: g,
  canEdit,
  settings,
  onSettings,
  unsaved,
  onRestored,
}: StudioPartProps<ApiGatewayDetail, ApiGatewaySettings>) {
  const [section, setSection] = useState<(typeof SECTIONS)[number]["id"]>("callers");
  if (!settings) return null;
  return (
    <div className="space-y-4">
      <div role="tablist" aria-label="Gateway sections" className="flex flex-wrap gap-1.5">
        {SECTIONS.map((s) => (
          <button
            key={s.id}
            type="button"
            role="tab"
            aria-selected={section === s.id}
            title={s.title}
            onClick={() => setSection(s.id)}
            className={`rounded-lg px-2.5 py-1 text-[13px] font-medium transition-colors ${
              section === s.id ? "bg-ink-900 text-white" : "bg-ink-50 text-ink-600 hover:bg-ink-100 hover:text-ink-900"
            }`}
          >
            {s.label}
          </button>
        ))}
      </div>

      {section === "callers" && <CallersSection gateway={g} canEdit={canEdit} />}
      {section === "call" && <HowPartnersCall gateway={g} value={settings} onChange={onSettings} canEdit={canEdit} />}
      {section === "answers" && (
        <div className="grid items-start gap-6 xl:grid-cols-2">
          <div>
            <SyncAnswers
              mode={settings.failureAnswer}
              canEdit={canEdit}
              onSwitch={() => onSettings({ failureAnswer: "Accurate" })}
            >
              <SyncAnswerFields
                idPrefix="ag-sync"
                value={settings.syncAnswers}
                onChange={(syncAnswers) => onSettings({ syncAnswers })}
                canEdit={canEdit}
                showIncludeError={settings.failureAnswer === "Accurate"}
                inherited={{
                  errorDetail: firstSet([g.defaultSyncAnswers.errorDetail, "Settings"]),
                  longestWaitSeconds: firstSet([g.defaultSyncAnswers.longestWaitSeconds, "Settings"]),
                }}
              />
            </SyncAnswers>
            {canEdit && settings.failureAnswer === "Accurate" && (
              <button
                type="button"
                onClick={() => onSettings({ failureAnswer: "Legacy" })}
                title="Only for partners whose systems were written against the 400 every gateway used to answer."
                className="mt-3 text-[13px] font-medium link"
              >
                Answer failed deliveries with 400 instead
              </button>
            )}
          </div>
          <div>
            <p className="mb-2 text-[13px] font-medium text-ink-700">When no route runs, or none answers the caller</p>
            <GatewayAnswerFields
              idPrefix="ag-answers"
              value={settings.answers}
              onChange={(answers) => onSettings({ answers })}
              canEdit={canEdit}
              inherited={DEFAULT_ANSWERS}
            />
            <p className="mt-2 text-[12px] text-ink-500">For every caller. A caller can have its own, on its row under Callers.</p>
          </div>
        </div>
      )}
      {section === "refused" && <GatewayRejections gatewayId={g.id} />}
      {section === "history" && (
        <HistoryCard
          entityName="ApiGateway"
          entityKey={g.id}
          description="Its settings and its callers. A route's changes are on the route's own History."
          subjectOf={(e) =>
            e.entityName === "ApiGatewayCaller"
              ? `Caller ${g.callers.find((c) => String(c.partnerId) === e.entityKey.split("|")[1])?.partnerName ?? "since removed"}`
              : undefined
          }
        />
      )}
      {section === "versions" && (
        <EntryVersionsPanel
          entryKind="apiGateway"
          entryId={g.id}
          noun="gateway"
          editPermission="api-gateways.edit"
          unsaved={unsaved}
          onRestored={onRestored}
        />
      )}
    </div>
  );
}

/** Who a route is for, in words. */
const callersText = (g: ApiGatewayDetail, callers: number[], typeId: number | null) => {
  if (callers.length === 0) {
    const n = g.callers.filter((c) => c.informationTypeId === typeId).length;
    return `every caller${n ? ` (${n})` : ""}`;
  }
  const names = callers.map((id) => g.callers.find((c) => c.partnerId === id)?.partnerName ?? `#${id}`);
  return names.length > 2 ? `${names.slice(0, 2).join(", ")} and ${names.length - 2} more` : names.join(", ");
};

const routeTypeOf = (g: ApiGatewayDetail, informationTypeId: number | null) =>
  informationTypeId ?? g.callers[0]?.informationTypeId ?? null;

const apiKind: StudioKind<ApiGatewayDetail, ApiGatewaySettings> = {
  noun: "API gateway",
  arrivals: "calls",
  listPath: "/api-gateways",
  listLabel: "API gateways",
  permissions: { edit: "api-gateways.edit", delete: "api-gateways.delete" },
  subscriptionType: "GatewayApiCall",
  storagePrefix: "bitween-api-studio",
  keys: { all: keys.apiGateways.all, detail: (id) => keys.apiGateways.detail(id) },

  load: (id) => api.getApiGateway(id),
  entryKind: "apiGateway",
  checksCallers: (g) =>
    g.callers.map((c) => ({ partnerId: c.partnerId, partnerName: c.partnerName, informationTypeId: c.informationTypeId, checks: c.checks })),
  // Update replaces the record, so everything it takes is sent back: `inactive` above all, or a rename
  // would switch a gateway that is off back on.
  saveName: async (g, name) => void (await api.updateApiGateway(g.id, { name, urlName: g.urlName, inactive: g.inactive })),
  setInactive: async (g, inactive) => void (await api.updateApiGateway(g.id, { name: g.name, urlName: g.urlName, inactive })),
  deleteGateway: (id) => api.deleteApiGateway(id),
  addRoute: (g, draft, newSubscription) =>
    api.addApiGatewayRoute(g.id, {
      ...routeInput(draft),
      ...(newSubscription
        ? { newSubscription: { ...newSubscription, informationTypeId: routeTypeOf(g, draft.informationTypeId)! } }
        : { subscriptionId: draft.subscriptionId! }),
    }),
  updateRoute: (g, routeId, draft) =>
    api.updateApiGatewayRoute(g.id, routeId, { ...routeInput(draft), subscriptionId: draft.subscriptionId! }),
  removeRoute: (g, routeId) => api.removeApiGatewayRoute(g.id, routeId),
  routeType: (g, draft) => routeTypeOf(g, draft?.informationTypeId ?? null),

  stages: ["validation", "transformation", "delivery", "response"],
  noPartner: {
    field: "Runs as",
    label: "The caller",
    hint: "Runs with the calling partner's {{partner.…}} values",
    card: "Runs as the caller",
  },
  RouteFields: ApiRouteFields,
  routeFacts: (g, draft) => ({
    callers: callersText(g, draft.callers, routeTypeOf(g, draft.informationTypeId)),
    answers: draft.answersCaller,
    off: draft.inactive,
  }),
  routeMissing: (g, draft, defining, routeId) => [
    ...(defining && routeTypeOf(g, draft.informationTypeId) === null ? ["a caller, for what its subscription carries"] : []),
    ...(draft.takeAnswer
      ? []
      : answerClashes(g, routeId, draft, routeTypeOf(g, draft.informationTypeId)).map(
          (c) => `a choice for ${andList(c.shared)}: "${routeLabel(c.route)}" answers them now. Switch it under Answers the caller`,
        )),
  ],
  filter: {
    label: "Partner",
    // Callers first, then the partners routes run as: either way, "whose routes are these".
    partners: (g) => {
      const callers = g.callers
        .map((c) => ({ id: c.partnerId, name: c.partnerName, hint: "calls this gateway" }))
        .sort((a, b) => a.name.localeCompare(b.name));
      const runsAs = [
        ...new Map(
          g.routes
            .filter((r) => r.partnerId != null && !callers.some((c) => c.id === r.partnerId))
            .map((r) => [r.partnerId!, r.partnerName ?? `#${r.partnerId}`]),
        ).entries(),
      ]
        .map(([id, name]) => ({ id, name, hint: "a route runs as it" }))
        .sort((a, b) => a.name.localeCompare(b.name));
      return [...callers, ...runsAs];
    },
    has: (g, route, partnerId) =>
      route.partnerId === partnerId ||
      (route.callers?.length
        ? route.callers.includes(partnerId)
        : g.callers.some((c) => c.partnerId === partnerId && c.informationTypeId === route.informationTypeId)),
  },
  settings: {
    of: settingsOf,
    changes: settingsChanges,
    missing: (d) => settingsMissing(d),
    save: async (g, d, name) =>
      void (await api.updateApiGateway(g.id, {
        name,
        urlName: finishUrlName(d.urlName),
        inactive: g.inactive,
        authentication: trimmedAuth(d.auth),
        failureAnswer: d.failureAnswer,
        syncAnswers: d.syncAnswers,
        answers: trimmedAnswers(d.answers),
      })),
  },

  // No Paused for a gateway: switched off, it refuses calls rather than holding them.
  runStates: [
    { value: "running", label: "Running", caption: "Running: accepts partner calls and hands them on." },
    { value: "off", label: "Off", caption: "Off: partners get a 503. Nothing they send is kept." },
  ],
  turnText: (g) =>
    g.inactive
      ? `Its ${g.callers.length} caller${g.callers.length === 1 ? "" : "s"} can call it again. Calls made while it was off got a 503 and were not kept.`
      : `Its callers get a 503 until it is turned back on, and nothing they send meanwhile is kept. Callers and routes are kept.`,
  removeRouteText: "Calls stop reaching",
  deleteText: "stops answering, and its callers and routes are removed. The subscriptions behind them are kept.",

  source: (g) => ({
    title: "Partners call",
    detail: `/api/gateway/${g.urlName}`,
    facts: [
      g.authentication.method === "Jwt"
        ? "Signed in with tokens"
        : g.authentication.method === "Signature"
          ? "Signed requests"
          : `API key in ${g.authentication.keyHeader || g.defaultKeyHeader || "partnerkey"}`,
      g.callers.length === 0 ? "No callers yet" : g.callers.length === 1 ? "1 caller" : `${g.callers.length} callers`,
    ],
  }),
  Toolbar: ApiToolbar,
  GatewayPanels: ApiGatewayPanels,
  gatewayDescription: "The gateway itself: its callers, address, answers and history. Pick a route or a step on the canvas to see its panels.",
};

function routeInput(draft: Parameters<StudioKind<ApiGatewayDetail>["updateRoute"]>[2]) {
  return {
    // Empty clears a name; null would keep the one saved.
    name: draft.name.trim(),
    callers: draft.callers,
    answersCaller: draft.answersCaller,
    takeAnswer: draft.answersCaller && !draft.inactive && !!draft.takeAnswer,
    inactive: draft.inactive,
    partnerId: draft.partner === "none" ? null : draft.partner,
    matchExpression: draft.fallback ? null : draft.matchExpression,
    fallback: draft.fallback,
  };
}
