import { useState, type ReactNode } from "react";
import { useNavigate } from "react-router";
import { Radar } from "lucide-react";
import { Badge, Button, FormError } from "../../../components/ui/basics";
import { StillNeeds } from "../../../components/ui/formCheck";
import { BackLink } from "../../../components/ui/BackLink";
import { useAdapterCatalog } from "../../../components/config/adapterCatalog";
import { useTooNarrowForEditor } from "../../../lib/useMediaQuery";
import { usePageTitle } from "../../../lib/pageTitle";
import { Canvas } from "./Canvas";
import { Panels } from "./Inspector";
import type { PipelineNode } from "./model";

/**
 * A new entry point or subscription, on the canvas its page will have, before it exists. Nothing is saved until
 * Create: the first card asks for what the kind can't be made without, and the routes beside it
 * unlock once it has been made. Creating swaps in the real page in place - same canvas, same panels -
 * so making one is never a form on a page of its own and then a jump somewhere else.
 */
export function DraftStudio({
  noun,
  name,
  listPath,
  listLabel,
  storagePrefix,
  source,
  stages,
  description,
  missing,
  error,
  busy,
  leaveDialog,
  onCreate,
  addRouteLabel = "Add route",
  madeOff = false,
  children,
}: {
  /** "API gateway", as in "New API gateway". */
  noun: string;
  /** As typed so far: the title once there is one. */
  name: string;
  listPath: string;
  listLabel: string;
  /** Its page's, so the panels open as tall as they are there. */
  storagePrefix: string;
  source: { title: string; detail: string; facts?: string[] };
  stages: PipelineNode[];
  description: string;
  /** What still blocks Create, for the sentence beside it. */
  missing: string[];
  error?: ReactNode;
  busy: boolean;
  /** The page's `useLeaveGuard` dialog: what has been filled in is lost by leaving. */
  leaveDialog: ReactNode;
  /** Makes it; `addRoute` opens its first new route once it is made. */
  onCreate: (then: { addRoute: boolean }) => void;
  /** What the routes' card says: a response or an aggregation has one pipeline, not routes. */
  addRouteLabel?: string;
  /** Made switched off, to be turned on once it has somewhere to send things; otherwise made running. */
  madeOff?: boolean;
  children: ReactNode;
}) {
  const navigate = useNavigate();
  const narrow = useTooNarrowForEditor();
  usePageTitle(`New ${noun}`);
  const PANEL_HEIGHT_KEY = `${storagePrefix}-panel-height`;
  const [panelHeight, setPanelHeight] = useState(() => Number(localStorage.getItem(PANEL_HEIGHT_KEY)) || 380);
  const catalogs = {
    receivers: useAdapterCatalog("receiver"),
    validators: useAdapterCatalog("validator"),
    mappers: useAdapterCatalog("mapper"),
    handlers: useAdapterCatalog("handler"),
  };
  const shownName = name.trim();

  const fields = <div className="space-y-5">{children}</div>;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {leaveDialog}
      <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-b border-ink-200 bg-white px-4 py-2.5">
        <BackLink to={listPath} label={listLabel} className="shrink-0" />
        <span className="h-5 w-px shrink-0 bg-ink-200 lg:hidden" aria-hidden />
        <h1 className={`min-w-0 truncate text-[17px] font-semibold tracking-tight ${shownName ? "text-ink-900" : "text-ink-400"}`}>
          {shownName || `New ${noun}`}
        </h1>
        <Badge
          tone="neutral"
          title={`Not made yet: nothing is saved until you press Create. ${
            madeOff ? "It is made off, and you turn it on once it has routes." : "With no routes yet, it does nothing once made."
          }`}
        >
          Not created yet
        </Badge>
      </div>

      {narrow ? (
        <div className="min-h-0 flex-1 overflow-y-auto bg-white p-4">{fields}</div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col">
          <Canvas
            source={{ ...source, selected: true, onSelect: () => undefined }}
            routes={[]}
            selectedRoute={null}
            hops={[]}
            stages={stages}
            path={[]}
            onFollow={() => undefined}
            openDepth={0}
            onOpenDepth={() => undefined}
            activeHop={0}
            selectedNode={null}
            onSelect={() => undefined}
            onAddRoute={() => onCreate({ addRoute: true })}
            addRouteLabel={addRouteLabel}
            addRouteHint={`Makes the ${noun} first, with what you filled in below, then opens its first ${addRouteLabel === "Add route" ? "route" : "step"}.`}
            catalogs={catalogs}
            subscriptionNames={[]}
            onOpenListener={() => undefined}
            routeChosen={false}
            resetKey="new"
          />
          <Panels
            icon={Radar}
            label={shownName || `New ${noun}`}
            description={description}
            dirty={false}
            height={panelHeight}
            onResize={(h) => {
              setPanelHeight(h);
              localStorage.setItem(PANEL_HEIGHT_KEY, String(h));
            }}
          >
            {fields}
          </Panels>
        </div>
      )}

      <div className="flex shrink-0 items-center justify-between gap-3 border-t border-ink-200 bg-ink-50 px-4 py-2.5">
        <div className="min-w-0">
          <p className="truncate text-[13px] font-medium text-ink-800">
            Nothing is saved until you press Create.{madeOff ? " It is made off." : ""}
          </p>
          {missing.length > 0 ? <StillNeeds missing={missing} className="truncate" /> : <FormError>{error}</FormError>}
        </div>
        <div className="flex shrink-0 gap-2">
          <Button size="sm" onClick={() => navigate(listPath)}>
            Cancel
          </Button>
          <Button
            size="sm"
            variant="primary"
            busy={busy}
            onClick={() => onCreate({ addRoute: false })}
            title={`Make the ${noun}${madeOff ? ", off" : ""}. Its page takes over here, to add the rest.`}
          >
            Create
          </Button>
        </div>
      </div>
    </div>
  );
}
