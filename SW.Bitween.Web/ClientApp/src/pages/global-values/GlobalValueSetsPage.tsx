import { useMemo, useState, type FormEvent } from "react";
import { useNavigate } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, SlidersHorizontal } from "lucide-react";
import { api, ApiRequestError, referencesGlobal } from "../../api";
import { Can } from "../../auth/guards";
import { SubscriptionMultiFilter } from "../../components/config/SubscriptionMultiFilter";
import { PageHeader } from "../../components/layout/PageHeader";
import { Button, EmptyState, FormError, LoadError, LoadingBlock } from "../../components/ui/basics";
import { Field, TextInput } from "../../components/ui/forms";
import { Dialog } from "../../components/ui/overlays";
import { Table } from "../../components/ui/Table";
import { UsedByCell } from "../../components/config/shared";
import { useSubscriptionsCache } from "../../components/config/lookups";
import { suggestSlug } from "../../lib/identifiers";
import { keys } from "../../api/queryKeys";
import { useListParams } from "../../lib/listParams";
import { NONE } from "../../lib/none";
import { SearchBox } from "../../components/ui/SearchBox";

function CreateValueSetDialog({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [slugTouched, setSlugTouched] = useState(false);

  // What a {{globals.<id>.<value>}} reference can spell, which the ID is only for.
  const badSlug = slug !== "" && !/^[a-z0-9-]+$/.test(slug);

  const create = useMutation({
    mutationFn: () => api.createValueSet({ id: slug, name, values: {} }),
    onSuccess: (set) => {
      void queryClient.invalidateQueries({ queryKey: keys.valueSets.all });
      // replace, not push: the ?new=1 entry this dialog opened on is still behind us,
      // and Back onto it would reopen the form that was just submitted.
      navigate(`/global-values/${set.id}`, { replace: true });
    },
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!badSlug) create.mutate();
  };

  return (
    <Dialog title="New value set" onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <Field label="Name" htmlFor="nvs-name">
          <TextInput
            id="nvs-name"
            maxLength={200}
            required
            autoFocus
            value={name}
            onChange={(e) => {
              create.reset();
              setName(e.target.value);
              if (!slugTouched) setSlug(suggestSlug(e.target.value));
            }}
            placeholder="e.g. SAP production"
          />
        </Field>
        <Field
          label="ID"
          htmlFor="nvs-id"
          hint="Used inside adapter references: {{globals.<id>.<value>}}. Lowercase letters, digits and dashes; can't change later."
          error={badSlug ? "Use only lowercase letters, digits and dashes." : undefined}
        >
          <TextInput
            id="nvs-id"
            maxLength={200}
            required
            value={slug}
            onChange={(e) => {
              create.reset();
              setSlugTouched(true);
              setSlug(e.target.value.toLowerCase());
            }}
            placeholder="sap-prod"
            className="font-mono"
          />
        </Field>
        <FormError>
          {create.error instanceof ApiRequestError && create.error.code === "ID_EXISTS"
            ? `A value set with the ID '${slug}' already exists.`
            : create.error?.message}
        </FormError>
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={badSlug} busy={create.isPending || create.isSuccess}>
            Create value set
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

/** ?subscriptions=3,5 - no id can be 0, so filter/join round-trip cleanly through this. */
const parseIds = (raw: string | null): number[] =>
  raw
    ? raw
        .split(",")
        .map(Number)
        .filter((n) => Number.isInteger(n) && n > 0)
    : [];

export function GlobalValueSetsPage() {
  const { params: searchParams, set: setParam, searchText, setSearchText } = useListParams();
  const navigate = useNavigate();
  const q = searchParams.get("q") ?? "";
  const subscriptionIds = parseIds(searchParams.get("subscriptions"));
  const creating = searchParams.get("new") === "1";

  const sets = useQuery({ queryKey: keys.valueSets.list, queryFn: () => api.listValueSets() });
  const subscriptions = useSubscriptionsCache().data ?? NONE;


  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const wantedSubscriptions = subscriptions.filter((i) => subscriptionIds.includes(i.id));
    return (sets.data ?? []).filter((s) => {
      if (needle && !s.name.toLowerCase().includes(needle) && !s.id.includes(needle)) return false;
      if (subscriptionIds.length > 0 && !wantedSubscriptions.some((i) => referencesGlobal(i, s.id))) return false;
      return true;
    });
  }, [sets.data, q, subscriptionIds, subscriptions]);

  // In the header, and in the empty list where there is nothing else to do.
  const createAction = (
    <Can permission="global-values.create">
      <Button variant="primary" onClick={() => setParam("new", "1")}>
        <Plus className="size-4" /> New value set
      </Button>
    </Can>
  );

  return (
    <div>
      <PageHeader
        title="Global values"
        description="Shared value sets any adapter can reference - change an endpoint here once instead of in every subscription."
        actions={createAction}
        help={{
          title: "How global values work",
          body: (
            <>
              <p>
                A <strong>value set</strong> is a named group of values. An adapter setting refers to one
                value as <code>{"{{globals.<id>.<value>}}"}</code>, so the value lives here rather than
                being copied into each subscription.
              </p>
              <p>
                The <strong>ID</strong> is what those references use, which is why it can't change after
                the set is created. <strong>Values</strong> counts the entries in the set, and{" "}
                <strong>Used by</strong> lists the subscriptions that reference it.
              </p>
              <p>
                Filtering by subscription narrows the list to the sets those subscriptions reference.
              </p>
            </>
          ),
        }}
      />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <SearchBox value={searchText} onChange={setSearchText} label="Search value sets" />
        <div className="w-60">
          <SubscriptionMultiFilter
            subscriptions={subscriptions}
            selected={subscriptionIds}
            onChange={(ids) => setParam("subscriptions", ids.length ? ids.join(",") : null)}
            label="Filter by subscription"
          />
        </div>
      </div>

      {sets.isPending ? (
        <LoadingBlock label="Loading value sets…" />
      ) : sets.isError ? (
        <LoadError error={sets.error} what="value sets" onRetry={() => void sets.refetch()} />
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={<SlidersHorizontal />}
          title={q || subscriptionIds.length > 0 ? "No value sets match" : "No value sets yet"} action={q || subscriptionIds.length > 0 ? undefined : createAction}
        >
          {q || subscriptionIds.length > 0
            ? "Try a different search or filter."
            : "Create a set of shared values your adapters can reference."}
        </EmptyState>
      ) : (
        <Table
          rows={filtered}
          rowKey={(s) => s.id}
          minWidth="min-w-120"
          onRowClick={(s) => navigate(`/global-values/${s.id}`)}
          columns={[
            { header: "ID", wrap: true, cell: (s) => <code className="font-mono text-xs wrap-anywhere text-ink-700">{s.id}</code> },
            { header: "Name", wrap: true, cell: (s) => <span className="font-medium wrap-anywhere text-ink-900">{s.name}</span> },
            {
              header: "Values",
              align: "right",
              cell: (s) => <span className="tabular-nums text-ink-600">{Object.keys(s.values).length || "-"}</span>,
            },
            {
              header: "Used by",
              wrap: true,
              cell: (s) => <UsedByCell items={subscriptions.filter((i) => referencesGlobal(i, s.id))} />,
            },
          ]}
        />
      )}

      {creating && <CreateValueSetDialog onClose={() => setParam("new", null)} />}
    </div>
  );
}
