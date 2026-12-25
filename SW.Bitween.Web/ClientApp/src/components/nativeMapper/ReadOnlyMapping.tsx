import { lazy, Suspense, useMemo } from "react";
import { useSessionCan } from "../../auth/useSessionCan";
import { NATIVE_MAPPER_ID } from "../../lib/nativeMapper/types";
import { LoadingBlock } from "../ui/basics";
import { ADMIN_MAPPER_SERVICES, MapperEditorServicesContext, staffSamples, type MapperEditorServices } from "./editorServices";

const NativeMapperEditor = lazy(() => import("./NativeMapperEditor"));

/**
 * A mapping that isn't the subscription's own, such as a partner's version or a change waiting for
 * approval, in the mapping editor, read only: laid out as rules, and tried on the subscription's
 * recent exchanges (that partner's, when it is one) for a role that sees them.
 */
export function ReadOnlyMapping({
  rules,
  subscriptionId,
  partnerId,
  onClose,
}: {
  rules: string;
  subscriptionId: number;
  partnerId: number | null;
  onClose: () => void;
}) {
  const canSeeExchanges = useSessionCan("exchanges.view");
  // The server previews for a role that creates or edits subscriptions.
  const canCreate = useSessionCan("subscriptions.create");
  const canEdit = useSessionCan("subscriptions.edit");
  const canPreview = canCreate || canEdit;
  const services = useMemo<MapperEditorServices>(
    () => ({
      ...ADMIN_MAPPER_SERVICES,
      // A partner's mapping previews with that partner's values, so there is no one else to pick.
      choosePartner: partnerId === null,
      // It is this partner's, whichever one the subscription itself names, or none.
      ...(partnerId !== null ? { partnerPropertyKeys: () => ADMIN_MAPPER_SERVICES.partnerPropertyKeys(partnerId) } : {}),
      ...(canSeeExchanges ? { samples: staffSamples(subscriptionId, partnerId) } : {}),
    }),
    [canSeeExchanges, subscriptionId, partnerId],
  );

  return (
    <MapperEditorServicesContext.Provider value={services}>
      <Suspense fallback={<LoadingBlock label="Opening the mapping…" />}>
        <NativeMapperEditor
          readOnly
          preview={canPreview}
          target={{
            kind: "draft",
            mapperId: NATIVE_MAPPER_ID,
            mapperProperties: { MappingRules: rules },
            partnerId,
            onSave: () => undefined,
          }}
          onClose={onClose}
        />
      </Suspense>
    </MapperEditorServicesContext.Provider>
  );
}
