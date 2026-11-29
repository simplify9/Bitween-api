import { useParams, useSearchParams } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { X } from "lucide-react";
import { api, type PortalMappingPlace, type PortalSubscriptionSteps } from "../../api";
import { keys } from "../../api/queryKeys";
import { useSessionCan } from "../../auth/useSessionCan";
import { Button, EmptyState, LoadError, LoadingBlock } from "../../components/ui/basics";
import { BackLink } from "../../components/ui/BackLink";
import { Panel } from "../../components/ui/Panel";
import { isNotFound } from "../../components/ui/isNotFound";
import { usePageTitle } from "../../lib/pageTitle";
import { schedulesSummary } from "../../lib/schedules";
import { StageRail, type StageFace } from "../subscriptions/studio/StageRail";
import { STAGES, stagesFor, type StageId } from "../subscriptions/studio/stages";
import { PortalTransformation } from "./PortalTransformation";
import { stateBadge } from "./stateBadge";

/** Ours, theirs, or theirs waiting: what the Transformation node says under its title. */
const mappingNote = (place: PortalMappingPlace | undefined) =>
  !place ? undefined : place.waiting ? "your change waits for approval" : place.setAside ? "yours is set aside" : place.customized ? "your own mapping" : "our mapping";

/**
 * Whose mapping they get here: their place, none (they can't have their own here, or can't see
 * mappings), or not known yet because the list is loading or failed to load.
 */
type Place = PortalMappingPlace | undefined | "loading" | "failed";

/** What each node says about itself: the kind of thing each step is, from the server, never its settings. */
function faceOf(id: StageId, s: PortalSubscriptionSteps, place: Place): StageFace {
  const face = (title: string, state: StageFace["state"], detail?: string): StageFace => ({ id, title, state, detail, dirty: false });
  switch (id) {
    case "trigger":
      if (s.type === "Response")
        return s.respondsTo.length ? face(`Fed by ${s.respondsTo.length}`, "set", s.respondsTo[0]) : face("Nothing feeds it", "none");
      if (s.type === "Internal") return face("Documents as they arrive", "set");
      if (s.type === "ApiCall") return face("Called directly", "set");
      return s.via ? face(s.via, "set") : face("Not wired up", "none");
    case "source":
      return s.source ? face(s.source, "set") : face("Not set up", "none");
    case "schedule":
      return s.schedules.length ? face(schedulesSummary(s.schedules), "set") : face("No schedule", "none");
    case "aggregation":
      return face(s.aggregationOf ?? "Another subscription", "set");
    case "validation":
      return s.validation ? face(s.validation, "set") : face("Accepts everything", "none");
    case "transformation":
      // Not saying "passes through" before knowing whether their own mapping runs here.
      if (place === "loading") return face(s.transformation ?? "Mapping", "set", "loading…");
      if (place === "failed") return face(s.transformation ?? "Mapping", "set", "couldn't load whose");
      // Their own mapping runs even where ours doesn't map at all.
      if (ownInUse(place)) return face("Your own mapping", "set", place!.waiting ? "your change waits for approval" : undefined);
      return s.transformation ? face(s.transformation, "set", mappingNote(place)) : face("Passes through", "none", mappingNote(place));
    case "delivery":
      return s.delivery ? face(s.delivery, "set") : face("Stops here", "none");
    case "response":
      if (!s.delivery) return face("Nothing delivered", "none");
      if (s.responseTo) return face(s.responseTo, "set", "chained to another subscription");
      if (s.responsePublished) return face("Published on the bus", "set");
      return face("Recorded only", "none");
  }
}

/** Their own mapping is what their exchanges are mapped with. */
const ownInUse = (place: PortalMappingPlace | undefined): place is PortalMappingPlace => !!place?.customized && !place.setAside;

/** What a step does, in a sentence, for a partner's person who sees none of its settings. */
function says(id: StageId, s: PortalSubscriptionSteps, place: Place): string {
  switch (id) {
    case "trigger":
      if (s.type === "Response")
        return s.respondsTo.length ? `Runs on the response of ${s.respondsTo.join(", ")}.` : "Nothing hands it a response yet.";
      if (s.type === "Internal") return `Picks up ${s.documentName} documents as they arrive.`;
      if (s.type === "ApiCall") return "Called directly, by its id.";
      return s.via ? `Reached through ${s.via}.` : "Nothing reaches it yet.";
    case "source":
      return s.source ? `Documents are pulled by ${s.source}.` : "No source is set up.";
    case "schedule":
      return s.schedules.length ? `Runs ${schedulesSummary(s.schedules)}.` : "It has no schedule.";
    case "aggregation":
      return s.aggregationOf ? `Rolls up the exchanges of ${s.aggregationOf}.` : "Rolls up the exchanges of another subscription.";
    case "validation":
      return s.validation ? `${s.validation} checks each document.` : "Every document is accepted.";
    case "transformation":
      if (place === "loading") return "Loading whose mapping you get…";
      if (place === "failed") return "We couldn't load whose mapping you get.";
      if (ownInUse(place)) return "Your own mapping shapes what you receive.";
      return s.transformation ? `${s.transformation} shapes the document.` : "The document passes through unchanged.";
    case "delivery":
      return s.delivery ? `${s.delivery} delivers it.` : "Nothing is delivered; the document is recorded.";
    case "response":
      if (!s.delivery) return "Nothing is delivered, so there is no response.";
      if (s.responseTo) return `What the delivery hands back goes on to ${s.responseTo}.`;
      if (s.responsePublished) return "What the delivery hands back is published on the bus.";
      return "What the delivery hands back is recorded on the exchange.";
  }
}

/**
 * One of their subscriptions, drawn as our subscription page draws it: the same steps, read only,
 * with what each step is and none of how it is set up. Transformation is where they see the
 * mapping, and make their own version when their role may.
 */
export function PortalSubscriptionPage() {
  const id = Number(useParams().id);
  const [params, setParams] = useSearchParams();
  const canMappings = useSessionCan("portal-mappings.view");
  const canEditMappings = useSessionCan("portal-mappings.edit");

  const subscription = useQuery({
    queryKey: keys.portal.subscription(id),
    queryFn: () => api.getPortalSubscription(id),
    retry: false,
  });
  const places = useQuery({ queryKey: keys.portal.mappings, queryFn: () => api.listPortalMappings(), enabled: canMappings });
  usePageTitle(subscription.data?.name);

  if (subscription.isPending) return <LoadingBlock label="Loading subscription…" />;
  if (subscription.isError)
    return isNotFound(subscription.error) ? (
      <EmptyState title="This subscription isn't one of yours">It may have been removed.</EmptyState>
    ) : (
      <LoadError error={subscription.error} what="this subscription" onRetry={() => void subscription.refetch()} />
    );

  const s = subscription.data;
  const place: Place =
    !s.mappingHere || !canMappings
      ? undefined
      : places.isError
        ? "failed"
        : places.isPending
          ? "loading"
          : places.data.find((p) => p.subscriptionId === s.id);
  const stages = stagesFor(s.type);
  const asked = params.get("stage") as StageId | null;
  const stage = asked && stages.includes(asked) ? asked : null;
  const select = (next: StageId | null) =>
    setParams(
      (prev) => {
        const p = new URLSearchParams(prev);
        if (next) p.set("stage", next);
        else p.delete("stage");
        return p;
      },
      { replace: true },
    );

  return (
    <div>
      <BackLink to="/portal/subscriptions" label="Subscriptions" />
      <div className="mb-5">
        <h1 className="flex flex-wrap items-center gap-2.5 text-[22px] font-semibold tracking-tight text-ink-900">
          {s.name} {stateBadge(s.state)}
        </h1>
        <p className="mt-1 text-sm text-ink-500">
          Carries {s.documentName}.{s.via && ` Reached through ${s.via}.`}
        </p>
      </div>

      <StageRail faces={stages.map((x) => faceOf(x, s, place))} selected={stage} onSelect={select} />

      {stage === null ? (
        <p className="rounded-lg border border-dashed border-ink-200 px-4 py-3 text-sm text-ink-500">
          Open a step to see what it does.
          {s.mappingHere &&
            canMappings &&
            (canEditMappings
              ? " Transformation is where you see the mapping, and make your own version of it."
              : " Transformation is where you see the mapping.")}
        </p>
      ) : (
        <div className="relative">
          <Panel title={STAGES[stage].label} description={STAGES[stage].description}>
            <p className="text-sm text-ink-700">{says(stage, s, place)}</p>
            {stage === "transformation" && place === "failed" && (
              <Button size="sm" className="mt-2" onClick={() => void places.refetch()}>
                Try again
              </Button>
            )}
            {stage === "transformation" && s.mappingHere && canMappings ? (
              <div className="mt-4">
                <PortalTransformation subscriptionId={s.id} />
              </div>
            ) : (
              <p className="mt-2 text-[13px] text-ink-500">How it's set up is ours to keep. Ask us if it should change.</p>
            )}
          </Panel>
          <button
            type="button"
            onClick={() => select(null)}
            aria-label="Close the step"
            title="Close"
            className="absolute top-2.5 right-3 rounded-md p-1.5 text-ink-500 hover:bg-ink-100 hover:text-ink-700"
          >
            <X className="size-4" />
          </button>
        </div>
      )}
    </div>
  );
}
