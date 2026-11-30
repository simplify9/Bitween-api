import { createContext, useContext } from "react";
import { api, type GlobalValuesSetRow } from "../../api";
import type { ApiClient } from "../../api/client";

/**
 * What the mapping editor asks of the server beyond the rules themselves, and which of its admin
 * tools it shows. The app uses the admin API; the partner portal supplies its own, since a partner's
 * person is refused every admin endpoint, and turns off what isn't theirs: choosing a partner to
 * preview as, AI suggestions, and global values.
 */
export interface MapperEditorServices {
  previewMappingRules: ApiClient["previewMappingRules"];
  /** The property names of a partner, to suggest in a Partner rule. */
  partnerPropertyKeys: (partnerId: number) => Promise<string[]>;
  listValueSets: () => Promise<GlobalValuesSetRow[]>;
  /** False when the partner is fixed, as in the portal: no picker for whose values to preview with. */
  choosePartner: boolean;
  ai: boolean;
  /** False keeps the Global choice off new rules; a rule already reading one still shows it. */
  globals: boolean;
  /**
   * Recent exchanges whose received document can be the sample, where the editor knows whose
   * mapping it is and the caller may read their documents; absent elsewhere.
   */
  samples?: RecentSamples;
}

/** A recent exchange to try a mapping with. */
export interface RecentSample {
  id: string;
  startedOn: string;
  name: string | null;
  /** Where its received document is read from, when that isn't the id; carried so a cached list loads too. */
  documentKey?: string;
}

export interface RecentSamples {
  /** Identifies the list in the cache: whose mapping, and through which API. */
  key: readonly unknown[];
  list: () => Promise<RecentSample[]>;
  /** The received document of one of them. */
  load: (sample: RecentSample) => Promise<string>;
}

/**
 * A subscription's recent exchanges, through our own API, a partner's only when one is named: the
 * received document of each is what the mapping runs on.
 */
export const staffSamples = (subscriptionId: number, partnerId: number | null = null): RecentSamples => ({
    key: ["mapper-samples", "staff", subscriptionId, partnerId],
    list: async () => {
      const page = await api.searchExchanges({
        subscriptionIds: [subscriptionId],
        ...(partnerId !== null ? { partnerIds: [partnerId] } : {}),
        offset: 0,
        limit: 10,
      });
      return page.result
        .filter((x) => x.files.input?.key)
        .map((x) => ({ id: x.id, startedOn: x.startedOn, name: x.files.input!.name || null, documentKey: x.files.input!.key! }));
    },
    load: (sample) => api.getExchangeDocument(sample.documentKey ?? ""),
});

export const ADMIN_MAPPER_SERVICES: MapperEditorServices = {
  previewMappingRules: (input) => api.previewMappingRules(input),
  partnerPropertyKeys: async (partnerId) => Object.keys(await api.getPartnerAdapterProperties(partnerId)),
  listValueSets: () => api.listValueSets(),
  choosePartner: true,
  ai: true,
  globals: true,
};

export const MapperEditorServicesContext = createContext<MapperEditorServices>(ADMIN_MAPPER_SERVICES);

export const useMapperEditorServices = () => useContext(MapperEditorServicesContext);
