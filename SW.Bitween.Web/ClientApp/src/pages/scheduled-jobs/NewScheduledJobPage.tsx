import { type FormEvent, useState } from "react";
import { useNavigate } from "react-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api, type Schedule } from "../../api";
import { keys } from "../../api/queryKeys";
import { Button, FormError } from "../../components/ui/basics";
import { Field, TextInput } from "../../components/ui/forms";
import { AdapterConfig } from "../../components/config/AdapterConfig";
import { useAdapterCatalog } from "../../components/config/adapterCatalog";
import { ScheduleEditor } from "../../components/config/ScheduleEditor";
import { InfoTypePicker } from "../../components/config/pickers";
import { BackLink } from "../../components/ui/BackLink";
import { FieldProblem, StillNeeds, useFormCheck } from "../../components/ui/formCheck";
import { adapterIncomplete } from "../subscriptions/studio/faces";
import { DataSourceBinding } from "../subscriptions/studio/DataSourceBinding";
import { useBindsToDataSource } from "../data-sources/providers";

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
 * A new scheduled job, as a new gateway is made: what it is (a name and the type it reads), where it
 * reads from and when. What happens to what it reads is its routes, added on its page - so it is made
 * off, and turned on there once it has somewhere to send things.
 */
export function NewScheduledJobPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const receivers = useAdapterCatalog("receiver");
  const bindsToDataSource = useBindsToDataSource();
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const update = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));

  const create = useMutation({
    mutationFn: () =>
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
    onSuccess: (id) => {
      void queryClient.invalidateQueries({ queryKey: keys.scheduledJobs.all });
      navigate(`/scheduled-jobs/${id}`, { replace: true });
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

  const submit = (e: FormEvent) => {
    e.preventDefault();
    check.submit(() => create.mutate());
  };
  const sourceProblem = check.errors.source ?? check.errors.sourceFields;

  return (
    <div>
      <BackLink to="/scheduled-jobs" label="Scheduled jobs" />

      <h1 className="text-[22px] font-semibold tracking-tight text-ink-900">New scheduled job</h1>
      <p className="mt-1 text-sm text-ink-500">
        Reads documents in on a schedule. Add its routes afterwards on its page - where each item goes and what it
        runs - then turn it on.
      </p>

      <form noValidate onSubmit={submit} className="mt-6 max-w-3xl space-y-6 rounded-xl border border-ink-200 bg-white p-5">
        <div className="grid gap-5 sm:grid-cols-2">
          <Field label="Name" htmlFor="nj-name" error={check.errors.name}>
            <TextInput
              id="nj-name"
              required
              autoFocus
              value={draft.name}
              onChange={(e) => update({ name: e.target.value })}
              placeholder="e.g. Acme purchase-order intake"
            />
          </Field>
          <Field label="Carries" htmlFor="nj-type" hint="The information type it reads. Its routes run subscriptions of it." error={check.errors.type}>
            <InfoTypePicker id="nj-type" value={draft.informationTypeId} onChange={(id) => update({ informationTypeId: id })} />
          </Field>
        </div>

        <section aria-labelledby="nj-source-title" className="space-y-3">
          <div>
            <h2 id="nj-source-title" className="text-sm font-semibold text-ink-900">
              Source
            </h2>
            <p className="text-[13px] text-ink-500">Where it reads documents from: a folder, a bucket, a mailbox, an HTTP API or a database.</p>
          </div>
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
        </section>

        <section aria-labelledby="nj-schedule-title" className="space-y-3">
          <div>
            <h2 id="nj-schedule-title" className="text-sm font-semibold text-ink-900">
              Schedule
            </h2>
            <p className="text-[13px] text-ink-500">When it checks its source for new documents.</p>
          </div>
          {check.errors.schedule && <FieldProblem id="nj-schedule-problem">{check.errors.schedule}</FieldProblem>}
          <ScheduleEditor schedules={draft.schedules} onChange={(schedules) => update({ schedules })} disabled={false} />
        </section>

        <FormError>{create.error?.message}</FormError>
        <div className="flex items-center justify-end gap-3">
          <StillNeeds missing={check.missing} />
          <Button type="submit" variant="primary" busy={create.isPending} title="Make the job, off, and open it to add its routes">
            Create job
          </Button>
        </div>
      </form>
    </div>
  );
}
