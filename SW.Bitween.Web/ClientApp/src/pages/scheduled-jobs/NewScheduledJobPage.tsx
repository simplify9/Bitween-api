import { useState } from "react";
import { useNavigate } from "react-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api, type Schedule } from "../../api";
import { keys } from "../../api/queryKeys";
import { Field, TextInput } from "../../components/ui/forms";
import { AdapterConfig } from "../../components/config/AdapterConfig";
import { useAdapterCatalog } from "../../components/config/adapterCatalog";
import { ScheduleEditor } from "../../components/config/ScheduleEditor";
import { InfoTypePicker } from "../../components/config/pickers";
import { FieldProblem, useFormCheck } from "../../components/ui/formCheck";
import { adapterIncomplete } from "../subscriptions/studio/faces";
import { DataSourceBinding } from "../subscriptions/studio/DataSourceBinding";
import { useBindsToDataSource } from "../data-sources/providers";
import { DraftStudio } from "../bus-gateways/studio/DraftStudio";
import { PanelSection } from "../bus-gateways/studio/PanelSection";
import { schedulesSummary } from "../../lib/schedules";
import { receiverLabel } from "./receivers";
import { useLeaveGuard } from "../../lib/useLeaveGuard";

interface Draft {
  name: string;
  informationTypeId: number | null;
  receiverId: string | null;
  receiverProperties: Record<string, string>;
  dataSourceId: number | null;
  schedules: Schedule[];
}

const EMPTY: Draft = {
  name: "",
  informationTypeId: null,
  receiverId: null,
  receiverProperties: {},
  dataSourceId: null,
  // A sensible default, so the job can be turned on as soon as it has routes.
  schedules: [{ recurrence: "Daily", days: 0, hours: 0, minutes: 0, backwards: false }],
};

/**
 * A new scheduled job, on its canvas before it exists: what it is (a name and the type it reads), where
 * it reads from and when. What happens to what it reads is its routes, added on the same canvas once
 * Create has made it - so it is made off, and turned on there once it has somewhere to send things.
 */
export function NewScheduledJobPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const receivers = useAdapterCatalog("receiver");
  const bindsToDataSource = useBindsToDataSource();
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const update = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));

  const { leave, dialog: leaveDialog } = useLeaveGuard(JSON.stringify(draft) !== JSON.stringify(EMPTY));

  const create = useMutation({
    mutationFn: (_then: { addRoute: boolean }) =>
      api.createScheduledJob({
        name: draft.name.trim(),
        informationTypeId: draft.informationTypeId!,
        receiverId: draft.receiverId,
        receiverVersion: null,
        receiverProperties: draft.receiverProperties,
        dataSourceId: draft.dataSourceId,
        schedules: draft.schedules,
        inactive: true,
        whenNoRoute: "Leave",
      }),
    onSuccess: (id, then) => {
      void queryClient.invalidateQueries({ queryKey: keys.scheduledJobs.all });
      leave(() => navigate(`/scheduled-jobs/${id}${then.addRoute ? "?route=new&node=route" : ""}`, { replace: true }));
    },
  });

  const check = useFormCheck([
    {
      field: "name",
      failing: draft.name.trim().length < 2,
      needs: "a name",
      message: draft.name.trim() ? "A name needs at least two characters." : "Give the job a name, e.g. Acme purchase-order intake.",
      focus: "nj-name",
    },
    {
      field: "type",
      failing: draft.informationTypeId === null,
      needs: "an information type",
      message: "Pick the information type this job reads.",
      focus: "nj-type",
    },
    {
      field: "source",
      failing: draft.receiverId === null,
      needs: "a source",
      message: "Pick where the job reads from.",
      focus: "nj-source-problem",
    },
    {
      field: "sourceFields",
      failing: draft.receiverId !== null && adapterIncomplete(receivers, draft.receiverId, draft.receiverProperties),
      needs: "the source's required fields",
      message: "Fill in the source's required fields.",
      focus: "nj-source-problem",
    },
    {
      field: "schedule",
      failing: draft.schedules.length === 0,
      needs: "a schedule",
      message: "Add at least one schedule, or the job never runs.",
      focus: "nj-schedule-problem",
    },
  ]);

  const sourceProblem = check.errors.source ?? check.errors.sourceFields;

  return (
    <DraftStudio
      noun="scheduled job"
      name={draft.name}
      listPath="/scheduled-jobs"
      listLabel="Scheduled jobs"
      madeOff
      storagePrefix="bitween-job-studio"
      source={{
        title: draft.receiverId ? receiverLabel(draft.receiverId, draft.dataSourceId) : "Pick a source",
        detail: draft.schedules.length ? schedulesSummary(draft.schedules) : "No schedule yet",
        facts: ["Made off: turned on once it has routes"],
      }}
      stages={["validation", "transformation", "delivery", "response"]}
      description="What it reads, where from and when. Its routes - where each item goes and what it runs - come next, here."
      missing={check.missing}
      error={create.error?.message}
      // Made, the page it moves to is still loading: another click would make a second one.
      busy={create.isPending || create.isSuccess}
      leaveDialog={leaveDialog}
      onCreate={(then) => check.submit(() => create.mutate(then))}
    >
      <PanelSection title="The job" description="Its routes are added here once it is made.">
        <Field inline label="Name" htmlFor="nj-name" error={check.errors.name}>
          <TextInput
            id="nj-name"
            maxLength={100}
            required
            autoFocus
            value={draft.name}
            onChange={(e) => update({ name: e.target.value })}
            placeholder="e.g. Acme purchase-order intake"
          />
        </Field>
        <Field inline label="Carries" htmlFor="nj-type" hint="The information type it reads. Its routes run subscriptions of it." error={check.errors.type}>
          <InfoTypePicker id="nj-type" value={draft.informationTypeId} onChange={(id) => update({ informationTypeId: id })} />
        </Field>
      </PanelSection>

      <PanelSection title="Source" description="Where it reads documents from: a folder, a bucket, a mailbox, an HTTP API or a database." needed={draft.receiverId === null}>
        <div className="space-y-3 py-3">
        {sourceProblem && <FieldProblem id="nj-source-problem">{sourceProblem}</FieldProblem>}
        <AdapterConfig
          kind="receiver"
          adapterId={draft.receiverId}
          properties={draft.receiverProperties}
          onChange={(receiverId, receiverProperties) =>
            // A connection belongs to receivers that read a data source; another receiver drops it.
            update({ receiverId, receiverProperties, dataSourceId: bindsToDataSource(receiverId, "receiver") ? draft.dataSourceId : null })
          }
          disabled={false}
          required
        />
        {bindsToDataSource(draft.receiverId, "receiver") && (
          <DataSourceBinding
            slot="receiver"
            siblings={[]}
            dataSourceId={draft.dataSourceId}
            properties={draft.receiverProperties}
            onDataSourceChange={(dataSourceId) => update({ dataSourceId })}
            onPropertiesChange={(receiverProperties) => update({ receiverProperties })}
            disabled={false}
          />
        )}
        </div>
      </PanelSection>

      <PanelSection title="Schedule" description="When it checks its source for new documents." needed={draft.schedules.length === 0}>
        <div className="space-y-3 py-3">
        {check.errors.schedule && <FieldProblem id="nj-schedule-problem">{check.errors.schedule}</FieldProblem>}
        <ScheduleEditor schedules={draft.schedules} onChange={(schedules) => update({ schedules })} disabled={false} />
        </div>
      </PanelSection>
    </DraftStudio>
  );
}
