import { useState } from "react";
import { Link, useSearchParams } from "react-router";
import { api, type BusGatewayDetail } from "../../api";
import { keys } from "../../api/queryKeys";
import { CodeBadge } from "../../components/ui/Panel";
import { ConnectionBadge } from "../data-sources/ConnectionBadge";
import { SourceDialog } from "./SourceDialog";
import { GatewayPanels } from "./studio/Inspector";
import { EntryVersionsPanel } from "./studio/EntryVersionsPanel";
import type { StudioKind, StudioPartProps } from "./studio/kind";
import { offeredText, type RouteDraft } from "./studio/model";
import { SectionTabs } from "./studio/SectionTabs";
import { HistoryCard } from "../../components/config/HistoryCard";
import { RouteStudio } from "./studio/RouteStudio";

/**
 * A bus gateway, in the route studio: messages of one information type, from Bitween's internal bus
 * or a queue on a customer's broker, offered to every route.
 */
export function BusGatewayPage() {
  return <RouteStudio kind={busKind} />;
}

/** The information type and where its messages come from: one thought, both the gateway's own. */
/**
 * Where the source dialog is open: one, owned by the toolbar, which stays on the page whatever its
 * width, and asked for from the panels too. Held in the address, so narrowing the window, which
 * takes the panels away, doesn't close it.
 */
function useSourceDialog() {
  const [params, setParams] = useSearchParams();
  const set = (open: boolean) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (open) next.set("source", "edit");
        else next.delete("source");
        return next;
      },
      { replace: true },
    );
  return [params.get("source") === "edit", set] as const;
}

function BusToolbar({ gateway: g, canEdit, informationTypes }: StudioPartProps<BusGatewayDetail>) {
  const [editing, setEditing] = useSourceDialog();
  const ownType = informationTypes?.find((t) => t.id === g.informationTypeId);
  return (
    <>
      {editing && <SourceDialog gateway={g} onClose={() => setEditing(false)} />}
          {/* The information type, its bus message name, and whether it is even on the
              bus. This was a canvas node, but it is a property of the gateway, not of
              any one route - repeating it on every route's diagram said otherwise. */}
          <Link
            to={`/information-types/${g.informationTypeId}`}
            className="flex shrink-0 items-center gap-1.5"
            title={
              g.dataSourceId == null
                ? `${g.informationTypeName} - listens on the bus${
                    ownType?.busMessageTypeName ? ` as ${ownType.busMessageTypeName}` : ""
                  }`
                : `${g.informationTypeName} - arrives from ${g.dataSourceName}`
            }
          >
            <CodeBadge code={g.informationTypeCode} name={g.informationTypeName} />
            {/* The bus message name, and the warning when there isn't one, apply only to a gateway
                on the INTERNAL bus. An external one is fed by its data source's adapter and never
                touches Bitween's own bus, so "not on the bus" would be a fault it does not have. */}
            {g.dataSourceId == null &&
              ownType &&
              (ownType.busMessageTypeName ? (
                <code className="font-mono text-[11px] text-ink-500">{ownType.busMessageTypeName}</code>
              ) : (
                <span className="rounded-md bg-danger-100 px-1.5 py-0.5 text-[11px] font-medium text-danger-800">
                  Not on the bus
                </span>
              ))}
          </Link>

          {/* Where the messages come from. Next to the information type because the two are one
              thought - what arrives, and from where - and both belong to the gateway rather than to
              any one route. */}
          <button
            type="button"
            onClick={() => canEdit && setEditing(true)}
            disabled={!canEdit}
            title={
              g.dataSourceId == null
                ? "Reads Bitween's own internal bus. Click to read a broker outside Bitween instead."
                : `Reads ${g.endpoint ?? "-"} on ${g.dataSourceName}. Click to change.`
            }
            className="flex shrink-0 items-center gap-1.5 rounded-lg px-2 py-1 text-[13px] text-ink-600 enabled:hover:bg-ink-100"
          >
            {g.dataSourceId == null ? (
              <span className="text-ink-500">Internal bus</span>
            ) : (
              <>
                <span className="font-medium text-ink-800">{g.dataSourceName}</span>
                <code className="font-mono text-[11px] text-ink-500">{g.endpoint}</code>
                <ConnectionBadge state={g.dataSourceState} />
              </>
            )}
          </button>
    </>
  );
}

const BUS_SECTIONS = [
  { id: "overview", label: "Overview", title: "What it carries, where it listens, its routes and state" },
  { id: "history", label: "History", title: "Every change to the gateway's own settings" },
  { id: "versions", label: "Versions", title: "Each save of the gateway, its checks and routes; put one back in one step" },
] as const;

/** The gateway's own panels: one section at a time, as an API gateway's and a job's are. */
function BusGatewayPanels({ gateway, canEdit, informationTypes, unsaved, onRestored }: StudioPartProps<BusGatewayDetail>) {
  const [, setEditing] = useSourceDialog();
  const [section, setSection] = useState<(typeof BUS_SECTIONS)[number]["id"]>("overview");
  const ownType = informationTypes?.find((t) => t.id === gateway.informationTypeId);
  return (
    <div className="space-y-4">
      <SectionTabs label="Gateway sections" sections={BUS_SECTIONS} value={section} onChange={setSection} />
      {section === "overview" && (
        <GatewayPanels
          gateway={gateway}
          informationTypeCode={gateway.informationTypeCode}
          busMessageTypeName={ownType?.busMessageTypeName ?? null}
          onEditSource={canEdit ? () => setEditing(true) : undefined}
        />
      )}
      {section === "history" && <HistoryCard entityName="BusGateway" entityKey={gateway.id} />}
      {section === "versions" && (
        <EntryVersionsPanel
          entryKind="busGateway"
          entryId={gateway.id}
          noun="gateway"
          editPermission="bus-gateways.edit"
          unsaved={unsaved}
          onRestored={onRestored}
        />
      )}
    </div>
  );
}

const routeBody = (draft: RouteDraft) => ({
  name: draft.name.trim() || null,
  partnerId: draft.partner === "none" ? null : draft.partner,
  matchExpression: draft.fallback ? null : draft.matchExpression,
  fallback: draft.fallback,
});

const busKind: StudioKind<BusGatewayDetail> = {
  noun: "bus gateway",
  arrivals: "messages",
  listPath: "/bus-gateways",
  listLabel: "Bus gateways",
  permissions: { edit: "bus-gateways.edit", delete: "bus-gateways.delete" },
  subscriptionType: "BusGateway",
  storagePrefix: "bitween-bus-studio",
  keys: { all: keys.busGateways.all, detail: (id) => keys.busGateways.detail(id) },

  load: (id) => api.getBusGateway(id),
  entryKind: "busGateway",
  // `inactive` is round-tripped, not edited here: Update replaces the record, so omitting it would
  // reactivate a deactivated gateway on a rename.
  saveName: async (g, name) => void (await api.updateBusGateway(g.id, { name, inactive: g.inactive })),
  setInactive: async (g, inactive) => void (await api.updateBusGateway(g.id, { name: g.name, inactive })),
  deleteGateway: (id) => api.deleteBusGateway(id),
  addRoute: (g, draft, newSubscription) =>
    api.addBusRoute(g.id, {
      ...routeBody(draft),
      ...(newSubscription ? { newSubscription } : { subscriptionId: draft.subscriptionId! }),
    }),
  updateRoute: (g, routeId, draft) =>
    api.updateBusRoute(g.id, routeId, {
      ...routeBody(draft),
      subscriptionId: draft.subscriptionId!,
    }),
  removeRoute: (g, routeId) => api.removeBusRoute(g.id, routeId),
  routeType: (g) => g.informationTypeId,
  routeTypeCode: (g) => g.informationTypeCode,

  // No Paused for a bus gateway: switched off, it is not listening, so there is nothing to hold.
  runStates: [
    { value: "running", label: "Running", caption: "Running: offers its messages to its routes." },
    {
      value: "off",
      label: "Off",
      caption: "Off: messages stop reaching its routes. Anything published meanwhile is gone.",
    },
  ],
  turnText: (g) =>
    g.inactive
      ? `${g.informationTypeName} messages reach its ${g.routes.length} route${g.routes.length === 1 ? "" : "s"} again. Anything published while it was off is gone - the message was offered and this gateway wasn't listening.`
      : `${g.informationTypeName} messages stop reaching its ${g.routes.length} route${g.routes.length === 1 ? "" : "s"}. Other gateways bound to the same message are unaffected, and the routes themselves are kept.`,
  removeRouteText: "Messages matching it stop reaching",
  deleteText: "stops listening and all its routes are removed. The subscriptions behind them are kept.",

  // Its subscription's validator runs in each delivery a route starts.
  stages: ["validation", "transformation", "delivery", "response"],
  noPartner: { field: "Partner", label: "No partner", hint: "Runs without {{partner.…}} values", card: "No partner" },
  filter: {
    label: "Runs as",
    none: "No partner",
    // The partners this gateway's routes run as.
    partners: (g) =>
      [...new Map(g.routes.filter((r) => r.partnerId !== null).map((r) => [r.partnerId!, r.partnerName ?? `#${r.partnerId}`])).entries()]
        .map(([id, name]) => ({ id, name }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    has: (_g, route, partnerId) => route.partnerId === partnerId,
  },
  source: (g, informationTypes) => ({
    title: g.dataSourceId == null ? "Internal bus" : (g.dataSourceName ?? "Data source"),
    detail:
      g.dataSourceId == null
        ? (informationTypes?.find((t) => t.id === g.informationTypeId)?.busMessageTypeName ?? g.informationTypeCode)
        : (g.endpoint ?? g.informationTypeCode),
    facts: [
      g.dataSourceId == null ? "Messages published on Bitween's bus" : `Connection: ${g.dataSourceState ?? "not known yet"}`,
      g.routes.length === 0
        ? "No routes: every message is ignored"
        : g.routes.some((r) => r.fallback)
          ? offeredText(g.routes)
          : `Every message offered to ${g.routes.length === 1 ? "its route" : `all ${g.routes.length} routes`}`,
    ],
  }),
  Toolbar: BusToolbar,
  GatewayPanels: BusGatewayPanels,
  gatewayDescription: "The gateway itself. Pick a route or a step on the canvas to see its panels.",
};
