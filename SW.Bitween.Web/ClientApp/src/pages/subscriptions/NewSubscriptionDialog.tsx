import { useState, type ReactNode } from "react";
import { useNavigate } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, CalendarClock, ChevronRight, CornerDownLeft, Layers, Plus, Webhook, Workflow } from "lucide-react";
import { api } from "../../api";
import { keys } from "../../api/queryKeys";
import { useSessionCan } from "../../auth/useSessionCan";
import { Dialog } from "../../components/ui/overlays";
import { TextInput } from "../../components/ui/forms";
import { LoadError } from "../../components/ui/basics";

type Permission = Parameters<typeof useSessionCan>[0];

/** An entry point a new route can go on: one that exists, or a new one. */
type EntryKind = "api" | "bus" | "job";

type Way = {
  icon: ReactNode;
  title: string;
  body: string;
  permission: Permission;
} & ({ to: string } | { entry: EntryKind });

/**
 * A subscription is created where whatever starts it lives, so it is wired in the moment it exists.
 * This asks what starts it and goes there, instead of leaving "where do I create one?" unanswered.
 */
const WAYS: Way[] = [
  {
    icon: <Webhook />,
    title: "A partner calls Bitween",
    body: "A route on an API gateway: one you have, or a new one.",
    entry: "api",
    permission: "api-gateways.view",
  },
  {
    icon: <CalendarClock />,
    title: "On a schedule",
    body: "A route on a scheduled job, which fetches documents from an HTTP API, storage, a mailbox or a database.",
    entry: "job",
    permission: "subscriptions.view",
  },
  {
    icon: <Workflow />,
    title: "A message arrives on the bus",
    body: "A route on a bus gateway: one you have, or a new one.",
    entry: "bus",
    permission: "bus-gateways.view",
  },
  {
    icon: <CornerDownLeft />,
    title: "Another subscription's response",
    body: "A response subscription takes what a delivery answered and carries it on.",
    to: "/response-subscriptions/new",
    permission: "subscriptions.create",
  },
  {
    icon: <Layers />,
    title: "Rolling exchanges up",
    body: "An aggregation collects finished exchanges on a schedule and delivers them together.",
    to: "/aggregations/new",
    permission: "subscriptions.create",
  },
];

const ENTRIES: Record<EntryKind, { noun: string; plural: string; path: string; create: Permission; edit: Permission }> = {
  api: { noun: "API gateway", plural: "API gateways", path: "/api-gateways", create: "api-gateways.create", edit: "api-gateways.edit" },
  bus: { noun: "bus gateway", plural: "bus gateways", path: "/bus-gateways", create: "bus-gateways.create", edit: "bus-gateways.edit" },
  job: { noun: "scheduled job", plural: "scheduled jobs", path: "/scheduled-jobs", create: "subscriptions.create", edit: "subscriptions.edit" },
};

export function NewSubscriptionDialog({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate();
  const [entry, setEntry] = useState<EntryKind | null>(null);
  const can = {
    "api-gateways.view": useSessionCan("api-gateways.view"),
    "api-gateways.create": useSessionCan("api-gateways.create"),
    "api-gateways.edit": useSessionCan("api-gateways.edit"),
    "bus-gateways.view": useSessionCan("bus-gateways.view"),
    "bus-gateways.create": useSessionCan("bus-gateways.create"),
    "bus-gateways.edit": useSessionCan("bus-gateways.edit"),
    "subscriptions.view": useSessionCan("subscriptions.view"),
    "subscriptions.create": useSessionCan("subscriptions.create"),
    "subscriptions.edit": useSessionCan("subscriptions.edit"),
  } as Record<string, boolean>;

  if (entry)
    return (
      <Dialog title={`Which ${ENTRIES[entry].noun}?`} onClose={onClose}>
        <PickEntry
          kind={entry}
          canCreate={can[ENTRIES[entry].create]}
          canEdit={can[ENTRIES[entry].edit]}
          onBack={() => setEntry(null)}
          onGo={(to) => navigate(to)}
        />
      </Dialog>
    );

  return (
    <Dialog title="What starts it?" onClose={onClose}>
      <p className="mb-3 text-[13px] text-ink-500">
        A subscription is created where whatever starts it lives, so it is wired in from the start.
      </p>
      <ul className="space-y-2">
        {WAYS.filter((w) => can[w.permission]).map((w) => (
          <li key={w.title}>
            <button
              type="button"
              onClick={() => ("entry" in w ? setEntry(w.entry) : navigate(w.to))}
              className="flex w-full items-center gap-3 rounded-lg border border-ink-200 px-3 py-2.5 text-left hover:border-ink-300 hover:bg-ink-50"
            >
              <span className="text-ink-500 [&>svg]:size-5">{w.icon}</span>
              <span className="min-w-0 flex-1">
                <span className="block text-[13.5px] font-medium text-ink-900">{w.title}</span>
                <span className="block text-[12.5px] text-ink-500">{w.body}</span>
              </span>
              <ChevronRight className="size-4 shrink-0 text-ink-500" aria-hidden />
            </button>
          </li>
        ))}
      </ul>
    </Dialog>
  );
}

/**
 * The second step, in the same dialog: the entry points of that kind to add the route to, or a new one.
 * Picking one opens its canvas with a new route already started; a new one opens its canvas unsaved.
 */
function PickEntry({
  kind,
  canCreate,
  canEdit,
  onBack,
  onGo,
}: {
  kind: EntryKind;
  canCreate: boolean;
  canEdit: boolean;
  onBack: () => void;
  onGo: (to: string) => void;
}) {
  const e = ENTRIES[kind];
  const [search, setSearch] = useState("");
  const list = useQuery({
    queryKey: kind === "api" ? keys.apiGateways.list : kind === "bus" ? keys.busGateways.list : keys.scheduledJobs.list,
    queryFn: async (): Promise<{ id: number; name: string; inactive: boolean }[]> =>
      kind === "api" ? api.listApiGateways() : kind === "bus" ? api.listBusGateways() : api.listScheduledJobs(),
  });
  const needle = search.trim().toLowerCase();
  const shown = (list.data ?? []).filter((x) => !needle || x.name.toLowerCase().includes(needle));

  return (
    <div className="space-y-3">
      <button
        type="button"
        onClick={onBack}
        className="flex items-center gap-1 text-[12.5px] font-medium text-ink-500 hover:text-ink-800"
      >
        <ArrowLeft className="size-3.5" /> What starts it
      </button>
      {canCreate && (
        <button
          type="button"
          onClick={() => onGo(`${e.path}/new`)}
          title={`Opens a new ${e.noun} on its canvas. Nothing is made until you press Create there.`}
          className="flex w-full items-center gap-3 rounded-lg border border-dashed border-ink-300 px-3 py-2.5 text-left hover:border-ink-400 hover:bg-ink-50"
        >
          <Plus className="size-5 text-ink-500" />
          <span className="text-[13.5px] font-medium text-ink-900">New {e.noun}</span>
        </button>
      )}
      {list.isError ? (
        <LoadError error={list.error} what={e.plural} onRetry={() => void list.refetch()} />
      ) : list.data && list.data.length === 0 ? (
        <p className="text-[13px] text-ink-500">No {e.plural} yet.</p>
      ) : (
        <>
          {(list.data?.length ?? 0) > 6 && (
            <TextInput
              aria-label={`Search ${e.plural}`}
              placeholder={`Search ${e.plural}`}
              value={search}
              onChange={(ev) => setSearch(ev.target.value)}
              autoFocus
            />
          )}
          {!canEdit && list.data && (
            <p className="text-[12.5px] text-ink-500">You can see these, but adding a route to one needs the right to edit it.</p>
          )}
          <ul className="max-h-72 space-y-1 overflow-y-auto" aria-label={e.plural}>
            {shown.map((x) => (
              <li key={x.id}>
                <button
                  type="button"
                  onClick={() => onGo(canEdit ? `${e.path}/${x.id}?route=new&node=route` : `${e.path}/${x.id}`)}
                  title={canEdit ? `Opens ${x.name} with a new route started` : `Opens ${x.name}`}
                  className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-[13.5px] text-ink-800 hover:bg-ink-50"
                >
                  <span className="min-w-0 flex-1 truncate">{x.name}</span>
                  {x.inactive && <span className="text-[12px] text-ink-500">Off</span>}
                  <ChevronRight className="size-4 shrink-0 text-ink-400" aria-hidden />
                </button>
              </li>
            ))}
            {needle && shown.length === 0 && <li className="px-3 py-2 text-[13px] text-ink-500">None match.</li>}
          </ul>
        </>
      )}
    </div>
  );
}
