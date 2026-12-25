import { useNavigate } from "react-router";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Plus, Webhook } from "lucide-react";
import { api, type ApiGatewayRow, type MirrorListFilter, type SubscriptionRow } from "../../api";
import { Can } from "../../auth/guards";
import { PageHeader } from "../../components/layout/PageHeader";
import { BringFromProd } from "../mirror/BringFromProd";
import { PROD_FILTER_OPTIONS, ProdNotice, ProdStatus, TestFromProd, useProdListing } from "../mirror/ProdList";
import { Badge, Button, EmptyState, LoadError, LoadingBlock } from "../../components/ui/basics";
import { Pagination } from "../../components/ui/Pagination";
import { Table } from "../../components/ui/Table";
import { keys } from "../../api/queryKeys";
import { LinkListCell, WiredHealthBadge } from "../../components/config/shared";
import { useSubscriptionRowsById } from "../../components/config/lookups";
import { useFirstPagePastTheEnd, useListParams } from "../../lib/listParams";
import { SearchBox } from "../../components/ui/SearchBox";
import { FilterSelect } from "../../components/ui/SearchSelect";

/**
 * API gateways - the entry point partners push documents into. One row per
 * gateway entity, not per pipeline: the pipelines behind it are reached through
 * the attachment that names them.
 */
const PAGE_SIZE = 25;

const STATUS_OPTIONS = [
  { value: "", label: "Any status" },
  { value: "false", label: "Active" },
  { value: "true", label: "Deactivated" },
];

export function ApiGatewaysPage() {
  const { params: searchParams, set: setParam, searchText, setSearchText } = useListParams();
  const navigate = useNavigate();
  const q = searchParams.get("q") ?? "";
  const inactiveParam = searchParams.get("inactive");
  const inactive = inactiveParam === "true" ? true : inactiveParam === "false" ? false : null;
  const offset = searchParams.get("offset") ? Number(searchParams.get("offset")) : 0;
  const prod = useProdListing("apiGateways");
  const prodFilter = prod.ready ? (searchParams.get("prod") as MirrorListFilter | null) : null;

  const gateways = useQuery({
    queryKey: keys.apiGateways.search({ q, inactive, prodFilter, offset }),
    queryFn: () => api.searchApiGateways({ search: q, inactive, mirror: prodFilter, offset, limit: PAGE_SIZE }),
    placeholderData: keepPreviousData,
  });
  const subscriptionsById = useSubscriptionRowsById();


  const rows = gateways.data?.result ?? [];
  const total = gateways.data?.total ?? 0;
  useFirstPagePastTheEnd(offset, total);

  // In the header, and in the empty list where there is nothing else to do.
  const createAction = (
    <Can permission="api-gateways.create">
      <Button variant="primary" onClick={() => navigate("/api-gateways/new")}>
        <Plus className="size-4" /> New API gateway
      </Button>
    </Can>
  );

  return (
    <div>
      <PageHeader
        title="API gateways"
        description="URLs partners call to push documents in. Each call runs every route for its caller whose condition it meets."
        actions={
          <>
            <BringFromProd section="apiGateways" label="API gateways" />
            <TestFromProd listing={prod} section="apiGateways" label="API gateways" />
            {createAction}
          </>
        }
        help={{
          title: "How API gateways work",
          body: (
            <>
              <p>
                A gateway is one <strong>URL</strong>, <code>{"/api/gateway/<url name>"}</code>. The partners
                allowed to call it are its <strong>callers</strong>. Each call runs every route for that caller
                whose condition it meets.
              </p>
              <p>
                The caller is identified by its <strong>API key</strong> (or by a token from a login
                server, if the gateway is set to JWT), and that decides which caller the
                exchange runs as. Keys are issued on the partner's page.
              </p>
              <p>
                <strong>Health</strong> is the worst case across the subscriptions behind the gateway:
                failing, paused or disabled. A deactivated gateway feeds nothing, so it shows{" "}
                <strong>Off</strong> beside its name instead.
              </p>
            </>
          ),
        }}
      />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <SearchBox value={searchText} onChange={setSearchText} label="Search API gateways" placeholder="Search gateways" />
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

      {gateways.isPending ? (
        <LoadingBlock label="Loading API gateways…" />
      ) : gateways.isError ? (
        <LoadError error={gateways.error} what="API gateways" onRetry={() => void gateways.refetch()} />
      ) : rows.length === 0 ? (
        <EmptyState icon={<Webhook />} title={q || inactive !== null || prodFilter ? "No gateways match" : "No API gateways yet"} action={q || inactive !== null || prodFilter ? undefined : createAction}>
          {q || inactive !== null || prodFilter ? "Try a different search or filter." : "Create a gateway to give partners a URL to push documents to."}
        </EmptyState>
      ) : (
        <Table
          rows={rows}
          rowKey={(g) => g.id}
          minWidth="min-w-200"
          onRowClick={(g) => navigate(`/api-gateways/${g.id}`)}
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
              header: "Gateway",
              wrap: true,
              cell: (g) => (
                <span className="flex flex-wrap items-center gap-1.5">
                  <span className={`font-medium ${g.inactive ? "text-ink-500" : "text-ink-900"}`}>
                    {g.name}
                  </span>
                  {/* Beside the name, not in the Health column: health reports on what the
                      gateway feeds, and a deactivated one feeds nothing, so it would read
                      as healthy. */}
                  {g.inactive && <Badge tone="warn">Off</Badge>}
                </span>
              ),
            },
            {
              header: "URL",
              truncate: true,
              cell: (g) => (
                <code
                  className="block truncate font-mono text-xs text-ink-600"
                  title={`/api/gateway/${g.urlName}`}
                >
                  /api/gateway/{g.urlName}
                </code>
              ),
            },
            {
              header: "Callers",
              headerTitle: "The partners allowed to call it.",
              wrap: true,
              cell: (g) => (
                <LinkListCell
                  label="callers"
                  items={g.callers.map((c) => ({ key: c.partnerId, name: c.partnerName, href: `/partners/${c.partnerId}` }))}
                />
              ),
            },
            {
              header: "Routes",
              headerTitle: "Where calls go. Every route of a caller whose condition a call meets runs it.",
              wrap: true,
              cell: (g) => (
                <LinkListCell
                  label="routes"
                  items={g.routes.map((r) => ({
                    key: r.id,
                    name: r.name?.trim() || r.subscriptionName,
                    href: `/api-gateways/${g.id}?route=${r.id}&node=route`,
                    note: r.inactive ? (
                      <Badge title="Kept, but runs nothing.">Off</Badge>
                    ) : r.fallback ? (
                      <Badge title="Takes the calls no other route of its callers took.">Fallback</Badge>
                    ) : r.answersCaller ? (
                      <Badge title="Its result is what a /sync call from its callers gets back.">Answers</Badge>
                    ) : undefined,
                  }))}
                />
              ),
            },
            {
              // The worst of what its routes run: one failing route is a gateway to look at.
              header: "Health",
              headerTitle: "The worst health among the subscriptions its routes run.",
              cell: (g) => (
                <WiredHealthBadge
                  empty="No routes"
                  rows={g.routes
                    .filter((r) => !r.inactive)
                    .map((r) => subscriptionsById.get(r.subscriptionId))
                    .filter((r): r is SubscriptionRow => Boolean(r))}
                />
              ),
            },
            ...(prod.ready
              ? [{
                  header: "Prod",
                  headerTitle: "How the tests with prod's traffic of the subscriptions it leads to last went: Same, Check, Different or Not tested; - when prod has no gateway of its name.",
                  cell: (g: ApiGatewayRow) => <ProdStatus listing={prod} id={g.id} />,
                }]
              : []),
          ]}
        />
      )}
    </div>
  );
}
