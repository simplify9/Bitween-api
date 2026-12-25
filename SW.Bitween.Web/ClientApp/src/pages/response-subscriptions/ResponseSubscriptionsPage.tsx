import { useMemo } from "react";
import { Link, useNavigate } from "react-router";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { CornerDownLeft, Plus } from "lucide-react";
import { api, type MirrorListFilter, type SubscriptionRow } from "../../api";
import { Can } from "../../auth/guards";
import { useSessionCan } from "../../auth/useSessionCan";
import { PageHeader } from "../../components/layout/PageHeader";
import { BringFromProd } from "../mirror/BringFromProd";
import { PROD_FILTER_OPTIONS, ProdNotice, ProdStatus, TestFromProd, useProdListing } from "../mirror/ProdList";
import { Button, EmptyState, LoadError, LoadingBlock, ProblemText } from "../../components/ui/basics";
import { ExceptionLine } from "../../components/ui/Exception";
import { Pagination } from "../../components/ui/Pagination";
import { Table } from "../../components/ui/Table";
import { HealthBadge, LinkListCell, SubscriptionStatusBadges } from "../../components/config/shared";
import { useRetryPolicyNames, useSubscriptionsCache, useWorkGroupNames } from "../../components/config/lookups";
import { keys } from "../../api/queryKeys";
import { useFirstPagePastTheEnd, useListParams } from "../../lib/listParams";
import { subscriptionPath } from "../../lib/subscriptionPaths";
import { SearchBox } from "../../components/ui/SearchBox";
import { FilterSelect } from "../../components/ui/SearchSelect";

const STATUS_OPTIONS = [
  { value: "", label: "Any status" },
  { value: "false", label: "Active" },
  { value: "true", label: "Disabled" },
];

const PAGE_SIZE = 25;

/**
 * Response subscriptions - pipelines that run on what another subscription's delivery
 * hands back. They also appear on the Subscriptions page; this page exists for the one
 * column only they have: which subscriptions feed them.
 */
export function ResponseSubscriptionsPage() {
  const { params: searchParams, set: setParam, searchText, setSearchText } = useListParams();
  const navigate = useNavigate();
  const q = searchParams.get("q") ?? "";
  const inactiveParam = searchParams.get("inactive");
  const inactive = inactiveParam === "true" ? true : inactiveParam === "false" ? false : null;
  const offset = searchParams.get("offset") ? Number(searchParams.get("offset")) : 0;
  const prod = useProdListing("subscriptions");
  const prodFilter = prod.ready ? (searchParams.get("prod") as MirrorListFilter | null) : null;
  const canSeeInfoTypes = useSessionCan("documents.view");

  const rows = useQuery({
    queryKey: keys.subscriptions.rowsSearch({ type: "Response", q, inactive, prodFilter, offset }),
    queryFn: () =>
      api.searchSubscriptionRows({ search: q, type: "Response", inactive, mirror: prodFilter, offset, limit: PAGE_SIZE }),
    placeholderData: keepPreviousData,
  });
  // The list rows don't carry work group, retry policy or who points at what; the
  // subscriptions cache does, and every page already holds it.
  const cachedSetups = useSubscriptionsCache().data;
  const setups = useMemo(() => cachedSetups ?? [], [cachedSetups]);
  const setupById = useMemo(() => new Map(setups.map((s) => [s.id, s])), [setups]);
  const workGroupNames = useWorkGroupNames();
  const retryPolicyNames = useRetryPolicyNames();


  const filtered = rows.data?.result ?? [];
  const total = rows.data?.total ?? 0;
  useFirstPagePastTheEnd(offset, total);

  // In the header, and in the empty list where there is nothing else to do.
  const createAction = (
    <Can permission="subscriptions.create">
      <Button variant="primary" onClick={() => navigate("/response-subscriptions/new")}>
        <Plus className="size-4" /> New response subscription
      </Button>
    </Can>
  );

  return (
    <div>
      <PageHeader
        title="Response subscriptions"
        description="Pipelines that run on what another subscription's delivery hands back - an order id, an acknowledgement, a label."
        actions={
          <>
            <BringFromProd section="subscriptions" type="Response" label="response subscriptions" />
            <TestFromProd listing={prod} section="subscriptions" type="Response" label="response subscriptions" />
            {createAction}
          </>
        }
        help={{
          title: "How response subscriptions work",
          body: (
            <>
              <p>
                A response subscription doesn't receive documents on its own. It runs when another
                subscription, one that picks it in its <strong>Response</strong> step, delivers and gets
                something back.
              </p>
              <p>
                <strong>Fed by</strong> lists those subscriptions. One that nothing feeds never runs, which
                is why it is flagged here. <strong>Carries</strong> is the information type of the responses
                it runs on.
              </p>
              <p>
                These also appear on the Subscriptions page; this list exists for the Fed by column.
              </p>
            </>
          ),
        }}
      />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <SearchBox value={searchText} onChange={setSearchText} label="Search response subscriptions" />
        <div className="w-40">
          <FilterSelect
            aria-label="Filter by status"
            value={inactiveParam ?? ""}
            onChange={(v) => setParam("inactive", v || null)}
            options={STATUS_OPTIONS}
          />
        </div>
        {prod.ready && (
          <div className="w-44">
            <FilterSelect
              aria-label="Filter by how it stands against prod"
              value={prodFilter ?? ""}
              onChange={(v) => setParam("prod", v || null)}
              options={PROD_FILTER_OPTIONS}
            />
          </div>
        )}
      </div>

      <ProdNotice listing={prod} />

      {rows.isPending ? (
        <LoadingBlock label="Loading response subscriptions…" />
      ) : rows.isError ? (
        <LoadError error={rows.error} what="response subscriptions" onRetry={() => void rows.refetch()} />
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={<CornerDownLeft />}
          title={q || inactive !== null || prodFilter ? "No response subscriptions match" : "No response subscriptions yet"} action={q || inactive !== null || prodFilter ? undefined : createAction}
        >
          {q || inactive !== null || prodFilter
            ? "Try a different search or filter."
            : "Create one, then pick it in another subscription's Response step."}
        </EmptyState>
      ) : (
        <Table
          rows={filtered}
          rowKey={(r) => r.id}
          minWidth="min-w-230"
          onRowClick={(r) => navigate(subscriptionPath(r.id, "Response"))}
          footer={
            <Pagination
              offset={offset}
              limit={PAGE_SIZE}
              total={total}
              onOffsetChange={(o) => setParam("offset", String(o))}
            />
          }
          columns={[
            {
              header: "Response subscription",
              wrap: true,
              cell: (r) => <span className="block font-medium text-ink-900">{r.name}</span>,
            },
            {
              header: "Carries",
              headerTitle: "The information type of the responses it runs on.",
              cell: (r) =>
                canSeeInfoTypes ? (
                  <Link
                    to={`/information-types/${r.informationTypeId}`}
                    onClick={(e) => e.stopPropagation()}
                    className="font-mono text-xs text-ink-600 hover:link"
                  >
                    {r.informationTypeCode}
                  </Link>
                ) : (
                  <code className="font-mono text-xs text-ink-600">{r.informationTypeCode}</code>
                ),
            },
            {
              // The thing this page is for: a response subscription nothing feeds never runs,
              // and the list is the only place that says so without opening each one.
              header: "Fed by",
              headerTitle: "The subscriptions that hand it their delivery's response. With none, it never runs.",
              wrap: true,
              cell: (r) => {
                const feeders = setups.filter((s) => s.then.some((t) => t.subscriptionId === r.id));
                if (feeders.length === 0) return <ProblemText plain>Nothing</ProblemText>;
                return (
                  <LinkListCell
                    label="subscriptions"
                    items={feeders.map((s) => ({ key: s.id, name: s.name, href: `/subscriptions/${s.id}` }))}
                  />
                );
              },
            },
            {
              header: "Work group",
              wrap: true,
              cell: (r) => {
                const id = setupById.get(r.id)?.workGroupId ?? null;
                const name = id === null ? null : (workGroupNames.get(id) ?? null);
                if (id === null) return <span className="text-[13px] text-ink-500">Ungrouped</span>;
                return name ? (
                  <Link
                    to={`/work-groups/${id}`}
                    onClick={(e) => e.stopPropagation()}
                    className="block text-[13px] text-ink-700 hover:link"
                  >
                    {name}
                  </Link>
                ) : (
                  <span className="text-[13px] text-ink-500">-</span>
                );
              },
            },
            {
              header: "Retry policy",
              wrap: true,
              cell: (r) => {
                const id = setupById.get(r.id)?.retryPolicyId ?? null;
                const name = id === null ? null : (retryPolicyNames.get(id) ?? null);
                if (id === null) return <span className="text-[13px] text-ink-500">None</span>;
                return name ? (
                  <Link
                    to={`/retry-policies/${id}`}
                    onClick={(e) => e.stopPropagation()}
                    className="block text-[13px] text-ink-700 hover:link"
                  >
                    {name}
                  </Link>
                ) : (
                  <span className="text-[13px] text-ink-500">-</span>
                );
              },
            },
            {
              header: "Status",
              cell: (r) => (
                <span className="flex max-w-20 flex-wrap items-center gap-1">
                  <SubscriptionStatusBadges enabled={r.enabled} paused={r.paused} />
                  <HealthBadge isRunning={r.isRunning} consecutiveFailures={r.consecutiveFailures} />
                </span>
              ),
            },
            ...(prod.ready
              ? [{
                  header: "Prod",
                  headerTitle: "How its test with prod's traffic last went: Same, Check, Different or Not tested; - when prod has no subscription of its name.",
                  cell: (r: SubscriptionRow) => <ProdStatus listing={prod} id={r.id} />,
                }]
              : []),
            {
              header: "Last error",
              headerTitle: "Kept by scheduled jobs and aggregations, and otherwise only with Auto-pause on. A dash doesn't mean nothing has failed.",
              truncate: true,
              cell: (r) =>
                r.lastException ? (
                  <ExceptionLine text={r.lastException} icon className="font-mono text-[11px] text-danger-700" />
                ) : (
                  <span className="text-ink-500">-</span>
                ),
            },
          ]}
        />
      )}
    </div>
  );
}
