import {
  Clock,
  CornerDownLeft,
  Download,
  Layers,
  Send,
  ShieldCheck,
  Wand2,
  Zap,
  type LucideIcon,
} from "lucide-react";
import type { SubscriptionType } from "../../../api";

export type StageId =
  | "trigger"
  | "source"
  | "schedule"
  | "aggregation"
  | "validation"
  | "transformation"
  | "delivery"
  | "response";

/**
 * Node title, icon, and the one-line purpose shown above the stage's
 * configuration.
 *
 * The icons are deliberately monochrome. Colour on this page means *status* -
 * a red node is broken, an amber one is degraded - so spending green and amber
 * on decoration would make a healthy pipeline look like a traffic light.
 */
export const STAGES: Record<StageId, { label: string; description: string; icon: LucideIcon }> = {
  trigger: { label: "Trigger", description: "What sets this subscription off.", icon: Zap },
  source: { label: "Source", description: "Where documents are pulled from.", icon: Download },
  schedule: {
    label: "Schedule",
    description: "When the source is checked for new documents.",
    icon: Clock,
  },
  aggregation: {
    label: "Rolls up",
    description: "Whose exchanges this collects, and which of their files it links to.",
    icon: Layers,
  },
  validation: {
    label: "Validation",
    description: "Rejects bad documents before they enter the pipeline.",
    icon: ShieldCheck,
  },
  transformation: {
    label: "Transformation",
    description: "Reshapes the document before delivery.",
    icon: Wand2,
  },
  delivery: { label: "Delivery", description: "Where the document ends up.", icon: Send },
  response: {
    label: "Response",
    description: "What happens to what the delivery hands back.",
    icon: CornerDownLeft,
  },
};

/**
 * The pipeline, per subscription type - the shape of the rail and, with it,
 * which configuration the page offers at all.
 *
 * A validator runs in every delivery a route starts - a bus gateway's, a scheduled
 * job's, a Then step's - and at the door for an API gateway's answering route. Two
 * absences are deliberate:
 *
 * - **No Validation for Internal.** Nothing routes to it: it runs by information
 *   type, and a validator saved here would never run.
 * - **No Validation for Aggregation.** Same reason: a roll-up exchange is created by
 *   `AggregationJob`, never by a route.
 *
 * Aggregation gets Schedule and Transformation like any other pipeline. It used to have
 * neither - a single "Aggregation" node saying it was not editable - while the schedule
 * fault badge was pinned to that very node. The page would tell you an aggregation's
 * schedule was broken and then offer no way to fix it, and the mapper it hid genuinely
 * runs on the roll-up.
 */
export function stagesFor(type: SubscriptionType): StageId[] {
  switch (type) {
    case "Receiving":
      return ["source", "schedule", "validation", "transformation", "delivery", "response"];
    case "Aggregation":
      return ["aggregation", "schedule", "transformation", "delivery", "response"];
    case "BusGateway":
    case "Response":
    case "GatewayApiCall":
    case "ApiCall":
      return ["trigger", "validation", "transformation", "delivery", "response"];
    case "Internal":
      return ["trigger", "transformation", "delivery", "response"];
  }
}
