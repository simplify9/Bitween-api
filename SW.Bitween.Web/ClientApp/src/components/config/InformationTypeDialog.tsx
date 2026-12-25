import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../api";
import { useSessionCan } from "../../auth/useSessionCan";
import { Button, FormError, LoadingBlock } from "../ui/basics";
import { Dialog } from "../ui/overlays";
import { keys } from "../../api/queryKeys";
import { BusTypeRenameConfirm, InformationTypeFields, type InformationTypeDraft } from "./InformationTypeFields";
import {
  EMPTY_INFORMATION_TYPE,
  renamesBusQueue,
  informationTypeChanges,
  informationTypeDirty,
  informationTypeDraftOf,
  informationTypeMissing,
  stillNeeds,
} from "./informationTypeDraft";
import { splitErrors } from "../../lib/fieldErrors";
import { INFORMATION_TYPE_ERRORS } from "./informationTypeErrors";

/**
 * An information type, created or edited without leaving whatever you were doing.
 *
 * Creating is one save: `POST /documents` carries the whole definition, promoted
 * properties included, so the dialog asks for everything once and closes. (It used
 * to stay open as an editor, because create could not carry them - unlike
 * `PartnerDialog`, which still must, since a key can only be issued to a partner
 * that already exists.)
 */
export function InformationTypeDialog({
  typeId,
  busRequired = false,
  onClose,
  onSaved,
}: {
  /** null opens it empty, to create. */
  typeId: number | null;
  /** Force "available on the message bus" - the caller reaches this type over the bus. */
  busRequired?: boolean;
  onClose: () => void;
  /** Fires as soon as the type exists, so a picker can select it immediately. */
  onSaved?: (type: { id: number; busMessageTypeName: string }) => void;
}) {
  const queryClient = useQueryClient();
  // A new type is filled in to create it, which documents.create allows on its own.
  const canCreate = useSessionCan("documents.create");
  const canChange = useSessionCan("documents.edit");
  const canEdit = typeId === null ? canCreate : canChange;

  const existing = useQuery({
    queryKey: keys.informationTypes.detail(typeId),
    queryFn: () => api.getInformationType(typeId!),
    enabled: typeId !== null,
  });

  const seed = { ...EMPTY_INFORMATION_TYPE, busEnabled: busRequired };
  const [draft, setDraft] = useState<InformationTypeDraft | null>(typeId === null ? seed : null);
  const [saved, setSaved] = useState<InformationTypeDraft | null>(typeId === null ? seed : null);
  const [confirmingRename, setConfirmingRename] = useState(false);

  useEffect(() => {
    if (existing.data && draft === null) {
      const next = informationTypeDraftOf(existing.data);
      setDraft(next);
      setSaved(structuredClone(next));
    }
  }, [existing.data, draft]);

  const save = useMutation({
    mutationFn: async () => {
      const changes = informationTypeChanges(draft!);
      const body = {
        name: changes.name,
        code: changes.code,
        format: changes.format,
        busEnabled: changes.busEnabled,
        busMessageTypeName: changes.busMessageTypeName,
        duplicateIntervalMinutes: changes.duplicateIntervalMinutes,
        dropDuplicates: changes.dropDuplicates,
        disregardsUnfilteredMessages: changes.disregardsUnfilteredMessages,
        promotedProperties: changes.promotedProperties,
        // Left out, the save would send an empty one and remove the schema.
        validationSchema: changes.validationSchema,
      };
      if (typeId !== null) {
        await api.updateInformationType(typeId, body);
        return typeId;
      }
      return (await api.createInformationType(body)).id;
    },
    onSuccess: async (savedId) => {
      await queryClient.invalidateQueries({ queryKey: keys.informationTypes.all });
      onSaved?.({ id: savedId, busMessageTypeName: informationTypeChanges(draft!).busMessageTypeName ?? "" });
      if (typeId === null) {
        onClose();
        return;
      }
      // Re-seed from the server, so what the dialog compares against is what was stored.
      setDraft(null);
      setSaved(null);
    },
  });

  const dirty = !!draft && !!saved && informationTypeDirty(draft, saved);
  const refused = splitErrors(save.error, INFORMATION_TYPE_ERRORS);
  // A type already saved without one of these isn't stopped from changing something else.
  const already = typeId !== null && saved ? informationTypeMissing(saved) : [];
  const missing = draft ? informationTypeMissing(draft).filter((m) => !already.includes(m)) : [];

  return (
    <Dialog title={typeId === null ? "New information type" : "Information type"} onClose={onClose} wide>
      {!draft ? (
        <LoadingBlock label="Loading the information type…" />
      ) : (
        <div className="space-y-4">
          <InformationTypeFields
            draft={draft}
            onChange={(next) => {
              // A refusal was about what was sent, not about what is being typed now.
              if (save.isError) save.reset();
              setDraft(next);
            }}
            canEdit={canEdit}
            busRequired={busRequired}
            idPrefix="itd"
            saved={existing.data}
            errors={refused.byField}
          />

          <FormError>{refused.rest}</FormError>
          <div className="flex items-center justify-end gap-3 border-t border-ink-100 pt-4">
            {missing.length > 0 && <p className="text-[13px] text-ink-500">{stillNeeds(missing)}</p>}
            <Button onClick={onClose}>{typeId === null ? "Cancel" : "Close"}</Button>
            <Button
              variant="primary"
              busy={save.isPending}
              disabled={missing.length > 0 || (typeId !== null && !dirty)}
              onClick={() =>
                typeId !== null && renamesBusQueue(existing.data?.busMessageTypeName, draft)
                  ? setConfirmingRename(true)
                  : save.mutate()
              }
            >
              {typeId === null ? "Create information type" : "Save changes"}
            </Button>
          </div>
        </div>
      )}
      {confirmingRename && typeId !== null && draft && existing.data?.busMessageTypeName && (
        <BusTypeRenameConfirm
          typeId={typeId}
          from={existing.data.busMessageTypeName}
          to={draft.busMessageTypeName.trim()}
          onConfirm={async () => {
            await save.mutateAsync();
          }}
          onClose={() => setConfirmingRename(false)}
        />
      )}
    </Dialog>
  );
}
