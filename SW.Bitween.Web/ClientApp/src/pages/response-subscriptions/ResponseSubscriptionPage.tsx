import { Link, Navigate, useParams } from "react-router";
import { api } from "../../api";
import { keys } from "../../api/queryKeys";
import { Checkbox, Field, TextInput } from "../../components/ui/forms";
import { InfoTypePicker } from "../../components/config/pickers";
import { EntryPointsTable } from "../subscriptions/studio/Overview";
import { feedersOf, type EntryPoint } from "../subscriptions/studio/model";
import type { StudioGateway, StudioKind, StudioPartProps } from "../bus-gateways/studio/kind";
import { RouteStudio } from "../bus-gateways/studio/RouteStudio";
import { PanelSection } from "../bus-gateways/studio/PanelSection";
import { BLANK_ONLY_ROUTE, NO_ROUTES, onlyRouteOf } from "../bus-gateways/studio/single";
import { subscriptionPath } from "../../lib/subscriptionPaths";
import { useSubscriptionsCache } from "../../components/config/lookups";

/** A response subscription as its canvas reads it: itself, as the one route of a stand-in gateway. */
interface ResponseStudio extends StudioGateway {
  /** null before Create. */
  informationTypeId: number | null;
  informationTypeName: string | null;
  /** The subscriptions whose Then steps hand it their response. */
  feeders: EntryPoint[];
}

/** What only a new one asks: what it carries is fixed once it exists. */
interface ResponseSettings {
  informationTypeId: number | null;
}

/**
 * A response subscription, on the canvas the gateways and jobs have: where its responses come from,
 * then its one pipeline and what happens after it. Opened new it is the same canvas, unsaved until
 * Create - started from a Then step on another page (`?return=`), Create goes back there with it picked.
 */
export function ResponseSubscriptionPage() {
  const id = Number(useParams().id);
  const type = useSubscriptionsCache().data?.find((s) => s.id === id)?.type;
  // A typed or stale address: another type's subscription has a page of its own.
  if (type && type !== "Response") return <Navigate to={subscriptionPath(id)} replace />;
  return <RouteStudio kind={responseKind} />;
}

export function NewResponseSubscriptionPage() {
  return <RouteStudio kind={responseKind} isNew />;
}

const load = async (id: number): Promise<ResponseStudio> => {
  const [s, all] = await Promise.all([api.getSubscription(id), api.listSubscriptions()]);
  return {
    id: s.id,
    name: s.name,
    inactive: !s.enabled,
    routes: [onlyRouteOf(s)],
    informationTypeId: s.informationTypeId,
    informationTypeName: s.informationTypeName,
    feeders: feedersOf(s.id, all),
  };
};

function ResponsePanels({ gateway, canEdit, settings, onSettings, pipeline }: StudioPartProps<ResponseStudio, ResponseSettings>) {
  const isNew = !!pipeline?.isNew;
  const draft = pipeline?.draft ?? null;
  return (
    <div className="space-y-4">
      <PanelSection
        step={isNew ? 1 : undefined}
        title="The response subscription"
        description={isNew ? "Then fill in its steps: click Delivery on the canvas." : undefined}
        needed={isNew && (!draft || draft.name.trim().length < 2 || settings?.informationTypeId == null)}
      >
        {draft && (
          <Field inline label="Name" htmlFor="rs-name" hint={isNew ? "At least two characters." : undefined}>
            <TextInput
              id="rs-name"
              maxLength={100}
              value={draft.name}
              disabled={!canEdit}
              autoFocus={isNew}
              placeholder="e.g. Store shipment labels"
              onChange={(e) => pipeline!.onChange({ name: e.target.value })}
            />
          </Field>
        )}
        <Field inline label="Carries" htmlFor="rs-type" hint={isNew ? "What the responses it runs on are. Fixed once made." : "Fixed once made."}>
          {isNew ? (
            <InfoTypePicker
              id="rs-type"
              value={settings?.informationTypeId ?? null}
              onChange={(informationTypeId) => onSettings({ informationTypeId })}
            />
          ) : (
            <Link to={`/information-types/${gateway.informationTypeId}`} className="inline-block pt-2 text-sm hover:link">
              {gateway.informationTypeName ?? `#${gateway.informationTypeId}`}
            </Link>
          )}
        </Field>
        {draft && (
          <Field inline label="Bad responses" hint="Whether it also runs when the delivery that fed it failed.">
            <div className="pt-1.5">
              <Checkbox
                label="Also run on a bad response"
                description="On, it also gets the error bodies, so its mapper has to be able to read them."
                checked={draft.runOnBadResponses}
                disabled={!canEdit}
                onChange={(e) => pipeline!.onChange({ runOnBadResponses: e.target.checked })}
              />
            </div>
          </Field>
        )}
        {isNew && draft && (
          <Field inline label="When made" hint="Off skips every response handed to it until it is turned on.">
            <div className="pt-1.5">
              <Checkbox
                label="On as soon as it is made"
                checked={draft.enabled}
                disabled={!canEdit}
                onChange={(e) => pipeline!.onChange({ enabled: e.target.checked })}
              />
            </div>
          </Field>
        )}
      </PanelSection>
      <PanelSection title="Fed by" description="The subscriptions whose Then steps hand it their response.">
        <div className="py-2">
          <EntryPointsTable
            rows={gateway.feeders}
            empty={
              isNew
                ? "Nothing yet. Once it is made, pick it in another subscription's Then step - or start it from that step, and it is picked there for you."
                : "Nothing feeds it yet. Pick it in another subscription's Then step."
            }
          />
        </div>
      </PanelSection>
    </div>
  );
}

const responseKind: StudioKind<ResponseStudio, ResponseSettings> = {
  noun: "response subscription",
  arrivals: "responses",
  listPath: "/response-subscriptions",
  listLabel: "Response subscriptions",
  permissions: { edit: "subscriptions.edit", delete: "subscriptions.delete" },
  subscriptionType: "Response",
  storagePrefix: "bitween-response-studio",
  // Under subscriptions: whatever changes a subscription - its run state, a save elsewhere - reloads it.
  keys: { all: keys.subscriptions.all, detail: (id) => [...keys.subscriptions.all, "studio", id] },
  load,
  saveName: async (g, name) => {
    await api.updateSubscription(g.id, { name });
  },
  setInactive: async (g, inactive) => {
    await api.updateSubscription(g.id, { enabled: !inactive });
  },
  deleteGateway: (id) => api.deleteSubscription(id),
  ...NO_ROUTES,
  routeType: (g) => g.informationTypeId,
  stages: ["validation", "transformation", "delivery", "response"],
  settings: {
    of: (g) => ({ informationTypeId: g.informationTypeId }),
    // Only a new one asks for it, and a new one's save is Create.
    changes: () => [],

    save: async () => {},
  },
  deleteText:
    "is deleted, with its history. While a subscription's Then step still hands it a response, this is refused: remove that step first.",
  source: (g, informationTypes, edited) => {
    const typeId = g.id === 0 ? (edited?.settings?.informationTypeId ?? null) : g.informationTypeId;
    const type = informationTypes?.find((t) => t.id === typeId);
    return {
      title: "Responses",
      detail:
        g.id === 0
          ? "From a Then step"
          : g.feeders.length === 0
            ? "Nothing feeds it yet"
            : g.feeders.length === 1
              ? `From ${g.feeders[0].name}`
              : `From ${g.feeders.length} subscriptions`,
      facts: [
        type ? `Carries ${type.name}` : g.id === 0 ? "Pick what it carries" : `Carries ${g.informationTypeName ?? "…"}`,
        edited?.draft?.runOnBadResponses ? "Good and bad responses" : "Good responses only",
      ],
    };
  },
  Toolbar: () => null,
  GatewayPanels: ResponsePanels,
  gatewayDescription: "Where its responses come from, and what they carry. Pick a step on the canvas to see its panels.",
  single: {
    blank: () => ({
      id: 0,
      name: "",
      inactive: false,
      routes: [BLANK_ONLY_ROUTE],
      informationTypeId: null,
      informationTypeName: null,
      feeders: [],
    }),
    missing: (_draft, settings) => (settings.informationTypeId === null ? ["the information type it carries"] : []),
    create: async (draft, settings) =>
      (
        await api.createSubscription({
          type: "Response",
          ...draft,
          name: draft.name.trim(),
          informationTypeId: settings.informationTypeId!,
          runOnBadResponses: draft.runOnBadResponses ?? false,
        })
      ).id,
    createPermission: "subscriptions.create",
  },
};
