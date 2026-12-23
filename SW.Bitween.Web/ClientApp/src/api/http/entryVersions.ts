import type { ApiClient } from "../client";
import type { EntryKind, EntryPointRevision, EntryPointRevisionDetail } from "../types";
import { get, post } from "./request";

export const entryVersionMethods = {
  listEntryPointRevisions: (entryKind: EntryKind, entryId: number) =>
    get<EntryPointRevision[]>(`/entrypointversions/history?entryKind=${entryKind}&entryId=${entryId}`),
  getEntryPointRevision: (entryKind: EntryKind, entryId: number, number: number) =>
    get<EntryPointRevisionDetail>(`/entrypointversions/revision?entryKind=${entryKind}&entryId=${entryId}&number=${number}`),
  async restoreEntryPointRevision(entryKind: EntryKind, entryId: number, number: number) {
    await post("/entrypointversions/restore", { entryKind, entryId, number });
  },
} satisfies Partial<ApiClient>;
