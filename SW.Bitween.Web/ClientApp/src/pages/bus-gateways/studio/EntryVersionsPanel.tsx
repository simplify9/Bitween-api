import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, type EntryKind, type EntryPointRevision, type PermissionKey } from "../../../api";
import { Can } from "../../../auth/guards";
import { keys } from "../../../api/queryKeys";
import { Button, LoadError, LoadingBlock } from "../../../components/ui/basics";
import { ConfirmDialog, Dialog } from "../../../components/ui/overlays";
import { Panel } from "../../../components/ui/Panel";
import { MiniTable } from "../../../components/ui/Table";
import { formatDateTime } from "../../../lib/dates";

/** What the API calls an entry point's setting, as a person reads it. Route counts read as they come. */
const PART_NAMES: Record<string, string> = {
  name: "Name",
  urlName: "URL name",
  authentication: "How partners prove who they are",
  failureAnswer: "Failure answers",
  syncAnswers: "/sync answers",
  answers: "No-route answers",
  checks: "Checks",
  dataSourceId: "Source",
  endpoint: "Endpoint",
  endpointProperties: "Endpoint settings",
  receiverId: "Receiver",
  receiverVersion: "Receiver version",
  receiverProperties: "Receiver settings",
  schedules: "Schedule",
  whenNoRoute: "When no route matches",
  callers: "Callers",
};
const partName = (key: string) => PART_NAMES[key] ?? key;

/**
 * Under the entry point's own keys, so every save that refreshes it (settings, callers, routes,
 * checks, its source) refreshes its versions too, and the newest one is marked Current.
 */
const KIND_KEYS = { apiGateway: keys.apiGateways.all, busGateway: keys.busGateways.all, scheduledJob: keys.scheduledJobs.all };
const ENTRY_KEYS = (kind: EntryKind, id: number) => [...KIND_KEYS[kind], "revisions", id] as const;

/**
 * Every save that changed this entry point - its settings, checks, callers or routes - newest first.
 * A version can be compared with now and restored: all of it put back in one go, checked like any
 * save, and recorded as a new version. Running or off and secrets are kept as they are now.
 */
export function EntryVersionsPanel({
  entryKind,
  entryId,
  noun,
  editPermission,
  unsaved,
  onRestored,
}: {
  entryKind: EntryKind;
  entryId: number;
  /** "gateway", "job". */
  noun: string;
  editPermission: PermissionKey;
  /** The page holds unsaved changes, which a restore drops. */
  unsaved: boolean;
  /** Called once restored, so the page can reload it and drop its own copy. */
  onRestored: () => Promise<void>;
}) {
  const revisions = useQuery({
    queryKey: ENTRY_KEYS(entryKind, entryId),
    queryFn: () => api.listEntryPointRevisions(entryKind, entryId),
  });
  const [comparing, setComparing] = useState<number | null>(null);
  const [restoring, setRestoring] = useState<EntryPointRevision | null>(null);
  // Only an API gateway has callers.
  const parts = entryKind === "apiGateway" ? ["settings", "checks", "callers"] : ["settings", "checks"];
  const newest = revisions.data?.[0]?.number;
  const oldest = revisions.data?.[revisions.data.length - 1]?.number;

  return (
    <Panel
      title="Versions"
      description={`Each save that changed this ${noun}: its ${parts.join(", ")} or routes. Kept from the first save after versions existed, 50 at most.`}
    >
      {revisions.isLoading ? (
        <LoadingBlock />
      ) : revisions.isError ? (
        <LoadError error={revisions.error} what="its versions" onRetry={() => void revisions.refetch()} />
      ) : (
        <MiniTable
          rows={revisions.data ?? []}
          rowKey={(r) => r.number}
          empty="No versions yet: the next save records one."
          columns={[
            { header: "Version", cell: (r) => <span className="font-medium text-ink-800">#{r.number}</span> },
            {
              header: "Saved",
              wrap: true,
              cell: (r) => (
                <span className="text-[13px] text-ink-600">
                  {formatDateTime(r.savedOn)}
                  {r.savedBy && <span className="text-ink-500"> by {r.savedBy}</span>}
                </span>
              ),
            },
            {
              header: "Changed",
              wrap: true,
              cell: (r) => (
                <span className="text-[13px] text-ink-600">
                  {r.number === oldest && r.changed.length === 0
                    ? "First version recorded"
                    : r.changed.map(partName).join(", ") || "-"}
                </span>
              ),
            },
            {
              header: "",
              align: "right",
              cell: (r) =>
                r.number === newest ? (
                  <span className="text-xs text-ink-500">Current</span>
                ) : (
                  <div className="flex justify-end gap-1.5">
                    <Button size="sm" variant="ghost" title="What this version had, beside now" onClick={() => setComparing(r.number)}>
                      Compare
                    </Button>
                    <Can permission={editPermission}>
                      <Button size="sm" title={`Put the ${noun} back as this version had it`} onClick={() => setRestoring(r)}>
                        Restore
                      </Button>
                    </Can>
                  </div>
                ),
            },
          ]}
        />
      )}

      {comparing !== null && (
        <CompareDialog entryKind={entryKind} entryId={entryId} number={comparing} onClose={() => setComparing(null)} />
      )}

      {restoring && (
        <ConfirmDialog
          title={`Restore version #${restoring.number}?`}
          confirmVariant="primary"
          confirmLabel="Restore"
          body={
            <p className="text-sm text-ink-600">
              The {noun}'s {parts.join(", ")} and routes are put back as version #{restoring.number} had them, in
              one go, and recorded as a new version. A route it had that is gone since comes back with a new id. Whether it
              is running doesn't change, and secrets are kept.
              {unsaved && ` Your unsaved changes on this page are dropped.`}
            </p>
          }
          onConfirm={async () => {
            await api.restoreEntryPointRevision(entryKind, entryId, restoring.number);
            await onRestored();
            await revisions.refetch();
          }}
          onClose={() => setRestoring(null)}
        />
      )}
    </Panel>
  );
}

function CompareDialog({
  entryKind,
  entryId,
  number,
  onClose,
}: {
  entryKind: EntryKind;
  entryId: number;
  number: number;
  onClose: () => void;
}) {
  const data = useQuery({
    queryKey: [...ENTRY_KEYS(entryKind, entryId), "compare", number],
    queryFn: () => api.getEntryPointRevision(entryKind, entryId, number),
  });
  const d = data.data;
  const settings = d
    ? Object.keys({ ...d.snapshot.settings, ...d.current.settings })
        .filter((k) => JSON.stringify(d.snapshot.settings[k] ?? null) !== JSON.stringify(d.current.settings[k] ?? null))
        .map((k) => ({ key: k, then: d.snapshot.settings[k], now: d.current.settings[k] }))
    : [];
  const parts = d
    ? [
        ...settings,
        ...(JSON.stringify(d.snapshot.callers) !== JSON.stringify(d.current.callers)
          ? [{ key: "callers", then: d.snapshot.callers, now: d.current.callers }]
          : []),
        ...(JSON.stringify(d.snapshot.routes) !== JSON.stringify(d.current.routes)
          ? [{ key: "Routes", then: d.snapshot.routes, now: d.current.routes }]
          : []),
      ]
    : [];

  return (
    <Dialog title={`Version #${number} compared with now`} onClose={onClose} wide>
      {data.isLoading ? (
        <LoadingBlock />
      ) : data.isError || !d ? (
        <LoadError error={data.error} what="this version" onRetry={() => void data.refetch()} />
      ) : parts.length === 0 ? (
        <p className="text-sm text-ink-600">It is the same as it is now.</p>
      ) : (
        <div className="space-y-4">
          <p className="text-sm text-ink-700">
            Restoring it changes: <span className="font-medium">{d.restoring.map(partName).join(", ")}</span>.
          </p>
          {parts.map((p) => (
            <div key={p.key}>
              <h3 className="mb-1.5 text-xs font-semibold tracking-wide text-ink-500 uppercase">{partName(p.key)}</h3>
              <div className="grid gap-2 sm:grid-cols-2">
                <Value label={`Version #${number}`} value={p.then} />
                <Value label="Now" value={p.now} />
              </div>
            </div>
          ))}
          <p className="text-xs text-ink-500">Secrets show as __private__: versions never keep them.</p>
        </div>
      )}
    </Dialog>
  );
}

function Value({ label, value }: { label: string; value: unknown }) {
  const text = value === null || value === undefined || value === "" ? "(none)" : typeof value === "object" ? JSON.stringify(value, null, 2) : String(value);
  return (
    <div className="min-w-0 rounded-lg border border-ink-200 bg-ink-50 px-3 py-2">
      <p className="mb-1 text-[11px] font-medium text-ink-500">{label}</p>
      <pre className="max-h-64 overflow-auto font-mono text-xs break-words whitespace-pre-wrap text-ink-800">{text}</pre>
    </div>
  );
}
