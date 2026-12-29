import { useQuery } from "@tanstack/react-query";
import { api, type InformationTypeRow, type PartnerRow } from "../../api";
import { informationTypeLabels } from "../../api/http/documents";
import { partnerNameMap } from "../../api/http/partners";
import { keys } from "../../api/queryKeys";
import { useSessionCan } from "../../auth/useSessionCan";

/**
 * Partners and information types to filter or send by. Their lists need permissions of their own;
 * the names are open to everyone, so a role without them is offered those rather than nothing.
 */
export function usePartnerChoices(enabled = true) {
  const canList = useSessionCan("partners.view");
  return useQuery({
    queryKey: canList ? keys.partners.list : [...keys.partners.list, "names"],
    queryFn: async (): Promise<Pick<PartnerRow, "id" | "name">[]> =>
      canList ? api.listPartners() : [...(await partnerNameMap())].map(([id, name]) => ({ id, name })),
    enabled,
  }).data;
}

export function useInformationTypeChoices(enabled = true) {
  const canList = useSessionCan("documents.view");
  return useQuery({
    queryKey: canList ? keys.informationTypes.list : [...keys.informationTypes.list, "names"],
    queryFn: async (): Promise<InformationTypeRow[]> =>
      canList
        ? api.listInformationTypes()
        : [...(await informationTypeLabels())].map(
            ([id, name]) => ({ id, name, promotedProperties: [] }) as unknown as InformationTypeRow,
          ),
    enabled,
  }).data;
}
