import { useNavigate } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { api, type PortalMappingPlace, type PortalSubscription } from "../../api";
import { keys } from "../../api/queryKeys";
import { useSessionCan } from "../../auth/useSessionCan";
import { PageHeader } from "../../components/layout/PageHeader";
import { Badge, EmptyState, LoadError, LoadingBlock } from "../../components/ui/basics";
import { Table } from "../../components/ui/Table";
import { stateBadge } from "./stateBadge";

/** Ours, or their own version, and whether a change of theirs waits. */
function MappingBadges({ m }: { m: PortalMappingPlace }) {
  return (
    <span className="inline-flex flex-wrap gap-1">
      {m.waiting && (
        <Badge tone="warn" title="A change of yours waits for our approval.">
          Waiting
        </Badge>
      )}
      {m.setAside ? (
        <Badge tone="warn" title="Yours reads an internal value our mapping no longer sends, so ours is used for now.">
          Set aside
        </Badge>
      ) : m.customized ? (
        <Badge tone="ok" title="Your own mapping is used for your exchanges.">
          Yours
        </Badge>
      ) : (
        <Badge title="You get our mapping, the same as everyone on it.">Ours</Badge>
      )}
    </span>
  );
}

/** What runs for their company. Open one to see its steps and its mapping. */
export function PortalSubscriptionsPage() {
  const navigate = useNavigate();
  const canMappings = useSessionCan("portal-mappings.view");
  const subscriptions = useQuery({ queryKey: keys.portal.subscriptions, queryFn: () => api.listPortalSubscriptions() });
  const places = useQuery({ queryKey: keys.portal.mappings, queryFn: () => api.listPortalMappings(), enabled: canMappings });
  const placeOf = (s: PortalSubscription) => places.data?.find((p) => String(p.subscriptionId) === s.id);

  return (
    <div>
      <PageHeader
        title="Subscriptions"
        description={
          canMappings
            ? "What runs for your company. Open one to see its steps, and how what you receive is shaped."
            : "What runs for your company. Open one to see its steps."
        }
      />
      {subscriptions.isPending ? (
        <LoadingBlock />
      ) : subscriptions.isError ? (
        <LoadError error={subscriptions.error} what="your subscriptions" onRetry={() => void subscriptions.refetch()} />
      ) : subscriptions.data.length === 0 ? (
        <EmptyState title="None yet">When something runs for your company, it shows here.</EmptyState>
      ) : (
        <Table
          rows={subscriptions.data}
          rowKey={(s) => s.id}
          onRowClick={(s) => void navigate(`/portal/subscriptions/${s.id}`)}
          columns={[
            { header: "Name", wrap: true, cell: (s) => <span className="font-medium text-ink-900">{s.name}</span> },
            {
              header: "How you're connected",
              headerTitle: "Your own subscription, an API gateway, a bus gateway route, or a response of one of them",
              cell: (s) => placeOf(s)?.via ?? "-",
            },
            { header: "Information type", headerTitle: "The kind of information it carries", cell: (s) => s.documentName },
            ...(canMappings
              ? [
                  {
                    header: "Mapping",
                    headerTitle: "Ours, or your own version",
                    cell: (s: PortalSubscription) => {
                      const place = placeOf(s);
                      return place ? <MappingBadges m={place} /> : "-";
                    },
                  },
                ]
              : []),
            { header: "State", headerTitle: "Running, paused, or off", align: "right", cell: (s) => stateBadge(s.state) },
          ]}
          card={(s) => ({ title: s.name, status: stateBadge(s.state), subtitle: placeOf(s)?.via ?? s.documentName })}
        />
      )}
    </div>
  );
}
