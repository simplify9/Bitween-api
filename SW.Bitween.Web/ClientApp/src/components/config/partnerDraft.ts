import { type Partner, type PortalAccessLevel } from "../../api";
import type { KvRow } from "../ui/KeyValueEditor";
import { newRowsProblem, toRecord, toRows } from "../ui/keyValueRows";
import { retypeMessage } from "../../lib/storedSecrets";
import type { PartnerDraft } from "./PartnerFields";

export const partnerDraftOf = (
  p: Pick<Partner, "name" | "adapterProperties" | "secretProperties" | "loginIdentity"> & {
    portalAccess?: Record<string, PortalAccessLevel>;
  },
): PartnerDraft => ({
  name: p.name,
  // Each row remembers its saved key, so a renamed property keeps what they saw of it.
  properties: toRows(p.adapterProperties).map((r) => (p.portalAccess ? { ...r, savedKey: r.key } : r)),
  secretProperties: [...p.secretProperties],
  loginIdentity: p.loginIdentity ?? "",
  ...(p.portalAccess ? { portalAccess: { ...p.portalAccess } } : {}),
});

/** A level set for this key, ignoring names every object inherits, such as `constructor`. */
const setFor = (access: PartnerDraft["portalAccess"], key: string) =>
  access && Object.hasOwn(access, key) ? access[key] : undefined;

/**
 * What their people see of one property row. A row the partner already had keeps what was saved
 * for it, through a rename, Hidden unless set, so nothing hidden shows by itself; a row added since
 * the page loaded starts Visible.
 */
export const accessLevel = (draft: PartnerDraft, row: KvRow): PortalAccessLevel | "hidden" => {
  const key = row.key.trim();
  const set = setFor(draft.portalAccess, key);
  if (set) return set;
  if (!draft.portalAccess) return "hidden";
  if (row.savedKey !== undefined) return setFor(draft.portalAccess, row.savedKey) ?? "hidden";
  return "visible";
};

/** What they see of the properties still there, sorted, so a renamed or removed one doesn't count. */
const accessOf = (draft: PartnerDraft) =>
  draft.properties
    .filter((r, i, all) => r.key.trim() && all.findIndex((x) => x.key.trim() === r.key.trim()) === i)
    .map((r) => [r.key.trim(), accessLevel(draft, r)] as const)
    .filter((e): e is readonly [string, PortalAccessLevel] => e[1] !== "hidden")
    .sort(([a], [b]) => a.localeCompare(b));

export const partnerDirty = (draft: PartnerDraft, saved: PartnerDraft): boolean =>
  draft.name !== saved.name ||
  JSON.stringify(toRecord(draft.properties)) !== JSON.stringify(toRecord(saved.properties)) ||
  !!newRowsProblem(draft.properties, saved.properties) ||
  // Locking a property changes nothing about its value, so the value comparison above
  // cannot see it - without this the save bar never appears for a lock on its own.
  JSON.stringify([...draft.secretProperties].sort()) !==
    JSON.stringify([...saved.secretProperties].sort()) ||
  draft.loginIdentity.trim() !== saved.loginIdentity.trim() ||
  JSON.stringify(accessOf(draft)) !== JSON.stringify(accessOf(saved));

/** Why this draft can't be saved yet, in a sentence. */
export const partnerProblem = (draft: PartnerDraft, saved: PartnerDraft): string | undefined =>
  newRowsProblem(draft.properties, saved.properties) ?? retypeMessage(toRecord(saved.properties), toRecord(draft.properties));

/** What the host sends to `updatePartner`. */
export const partnerChanges = (draft: PartnerDraft) => ({
  name: draft.name.trim(),
  adapterProperties: toRecord(draft.properties.filter((r) => r.key.trim())),
  // A lock on a property that was renamed or removed would otherwise linger forever.
  secretProperties: draft.secretProperties.filter((n) =>
    draft.properties.some((r) => r.key.trim().toLowerCase() === n.toLowerCase()),
  ),
  loginIdentity: draft.loginIdentity.trim() || null,
  ...(draft.portalAccess ? { portalAccess: Object.fromEntries(accessOf(draft)) } : {}),
});
