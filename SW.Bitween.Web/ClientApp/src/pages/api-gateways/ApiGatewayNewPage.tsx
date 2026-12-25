import { useState } from "react";
import { useNavigate } from "react-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "../../api";
import { Field, TextInput } from "../../components/ui/forms";
import { finishUrlName, suggestSlug, toUrlName, urlNameProblem } from "../../lib/identifiers";
import { useFormCheck } from "../../components/ui/formCheck";
import { DraftStudio } from "../bus-gateways/studio/DraftStudio";
import { PanelSection } from "../bus-gateways/studio/PanelSection";
import { keys } from "../../api/queryKeys";
import { splitErrors } from "../../lib/fieldErrors";
import { GATEWAY_ERRORS } from "./gatewayErrors";
import { useLeaveGuard } from "../../lib/useLeaveGuard";

/**
 * A new API gateway, on its canvas before it exists: its name and the URL partners call. Its callers,
 * checks and routes are added on the same canvas once Create has made it.
 */
export function ApiGatewayNewPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [urlName, setUrlName] = useState("");
  const [urlTouched, setUrlTouched] = useState(false);

  const { leave, dialog: leaveDialog } = useLeaveGuard(name !== "" || urlName !== "");

  const create = useMutation({
    mutationFn: (_then: { addRoute: boolean }) => api.createApiGateway({ name, urlName: finishUrlName(urlName) }),
    onSuccess: (gateway, then) => {
      void queryClient.invalidateQueries({ queryKey: keys.apiGateways.all });
      leave(() => navigate(`/api-gateways/${gateway.id}${then.addRoute ? "?route=new&node=route" : ""}`, { replace: true }));
    },
  });

  // Empty is left to the check on Create, or the page would open on an error.
  const urlProblem = urlName ? urlNameProblem(urlName) : null;
  const refused = splitErrors(create.error, GATEWAY_ERRORS);

  const check = useFormCheck([
    {
      field: "name",
      failing: !name.trim(),
      needs: "a name",
      message: "Give the gateway a name, e.g. Orders inbound.",
      focus: "nag-name",
    },
    {
      field: "url",
      failing: !urlName,
      needs: "a URL name",
      message: "Give it the URL name partners will call, e.g. orders.",
      focus: "nag-url",
    },
    // Already said under the field as it is typed, so the message adds nothing.
    { field: "url", failing: !!urlProblem, needs: "a valid URL name", message: urlProblem ?? "", focus: "nag-url" },
  ]);

  return (
    <DraftStudio
      noun="API gateway"
      name={name}
      listPath="/api-gateways"
      listLabel="API gateways"
      storagePrefix="bitween-api-studio"
      source={{
        title: "Partners call",
        detail: `/api/gateway/${finishUrlName(urlName) || "…"}`,
        facts: ["API key in partnerkey", "No callers yet"],
      }}
      stages={["validation", "transformation", "delivery", "response"]}
      description="What it is called, and the URL partners call. Its callers, checks and routes come next, here."
      missing={check.missing}
      error={refused.rest}
      // Made, the page it moves to is still loading: another click would make a second one.
      busy={create.isPending || create.isSuccess}
      leaveDialog={leaveDialog}
      onCreate={(then) => check.submit(() => create.mutate(then))}
    >
      <PanelSection title="The gateway" description="Its callers, checks and routes are added here once it is made.">
        <Field inline label="Name" htmlFor="nag-name" error={check.errors.name ?? refused.byField.name}>
          <TextInput
            id="nag-name"
            required
            autoFocus
            maxLength={200}
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              if (!urlTouched) setUrlName(suggestSlug(e.target.value));
            }}
            placeholder="e.g. Orders inbound"
          />
        </Field>
        <Field
          inline
          label="URL name"
          htmlFor="nag-url"
          error={urlProblem ?? check.errors.url ?? refused.byField.url}
          hint={`Partners will call /api/gateway/${urlName || "…"}/sync or /async. Use / to split it into parts, e.g. logistics/slim/orders.`}
        >
          <TextInput
            id="nag-url"
            required
            maxLength={200}
            value={urlName}
            className="font-mono"
            onChange={(e) => {
              setUrlTouched(true);
              setUrlName(toUrlName(e.target.value));
            }}
            placeholder="orders"
          />
        </Field>
      </PanelSection>
    </DraftStudio>
  );
}
