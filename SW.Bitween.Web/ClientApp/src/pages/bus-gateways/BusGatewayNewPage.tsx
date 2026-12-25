import { useState } from "react";
import { useNavigate } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type InformationTypeRow } from "../../api";
import { Field, TextInput } from "../../components/ui/forms";
import { InfoTypePicker } from "../../components/config/pickers";
import { useFormCheck } from "../../components/ui/formCheck";
import { keys } from "../../api/queryKeys";
import { DraftStudio } from "./studio/DraftStudio";
import { PanelSection } from "./studio/PanelSection";
import { useLeaveGuard } from "../../lib/useLeaveGuard";

interface Draft {
  name: string;
  informationTypeId: number | null;
}

const EMPTY: Draft = { name: "", informationTypeId: null };
const busEnabled = (t: InformationTypeRow) => t.busEnabled;

/**
 * A new bus gateway, on its canvas before it exists: its name and what it listens for. Where it
 * listens - the internal bus or a connection - and its routes are set on the same canvas once Create
 * has made it.
 */
export function BusGatewayNewPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const update = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const informationTypes = useQuery({ queryKey: keys.informationTypes.list, queryFn: () => api.listInformationTypes() });
  const type = informationTypes.data?.find((t) => t.id === draft.informationTypeId);

  const { leave, dialog: leaveDialog } = useLeaveGuard(JSON.stringify(draft) !== JSON.stringify(EMPTY));

  const create = useMutation({
    mutationFn: (_then: { addRoute: boolean }) =>
      api.createBusGateway({ name: draft.name, informationTypeId: draft.informationTypeId! }),
    onSuccess: (gateway, then) => {
      void queryClient.invalidateQueries({ queryKey: keys.busGateways.all });
      leave(() => navigate(`/bus-gateways/${gateway.id}${then.addRoute ? "?route=new&node=route" : ""}`, { replace: true }));
    },
  });

  const check = useFormCheck([
    {
      field: "name",
      failing: !draft.name.trim(),
      needs: "a name",
      message: "Give the gateway a name, e.g. ERP events.",
      focus: "nbg-name",
    },
    {
      field: "type",
      failing: draft.informationTypeId === null,
      needs: "an information type to listen for",
      message: "Pick the information type it listens for.",
      focus: "nbg-type",
    },
  ]);

  return (
    <DraftStudio
      noun="bus gateway"
      name={draft.name}
      listPath="/bus-gateways"
      listLabel="Bus gateways"
      storagePrefix="bitween-bus-studio"
      source={{
        title: "Internal bus",
        detail: type ? (type.busMessageTypeName ?? type.code ?? type.name) : "Pick what it listens for",
        facts: ["Messages published on Bitween's bus", "Another broker can be picked once it is made"],
      }}
      stages={["validation", "transformation", "delivery", "response"]}
      description="What it is called, and the information type it listens for. Where it listens and its routes come next, here."
      missing={check.missing}
      error={create.error?.message}
      // Made, the page it moves to is still loading: another click would make a second one.
      busy={create.isPending || create.isSuccess}
      leaveDialog={leaveDialog}
      onCreate={(then) => check.submit(() => create.mutate(then))}
    >
      <PanelSection title="The gateway" description="Where it listens and its routes are set here once it is made.">
        <Field inline label="Name" htmlFor="nbg-name" error={check.errors.name}>
          <TextInput
            id="nbg-name"
            required
            autoFocus
            maxLength={200}
            value={draft.name}
            onChange={(e) => update({ name: e.target.value })}
            placeholder="e.g. ERP events"
          />
        </Field>
        <Field
          inline
          label="Listens for"
          htmlFor="nbg-type"
          hint="Only bus-enabled information types can be listened for. The choice is permanent."
          error={check.errors.type}
        >
          <InfoTypePicker
            id="nbg-type"
            value={draft.informationTypeId}
            onChange={(id) => update({ informationTypeId: id })}
            filter={busEnabled}
            busRequired
          />
        </Field>
      </PanelSection>
    </DraftStudio>
  );
}
