import type { PortalSubscription } from "../../api";
import { Badge } from "../../components/ui/basics";

/** Running, Paused or Off, the way their Subscriptions pages say it. */
export const stateBadge = (state: PortalSubscription["state"]) =>
  state === "Running" ? (
    <Badge tone="ok" title="Running: what comes in for it is processed.">
      Running
    </Badge>
  ) : state === "Paused" ? (
    <Badge tone="warn" title="Paused: it holds what comes in until we resume it.">
      Paused
    </Badge>
  ) : (
    <Badge title="Off: nothing runs through it.">Off</Badge>
  );
