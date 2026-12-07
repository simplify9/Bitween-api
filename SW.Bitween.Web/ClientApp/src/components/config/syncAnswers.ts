import type { SyncAnswerSettings, SyncErrorDetail } from "../../api";

/** Shown where an empty value goes: what the level above comes to, and which level that is. */
export interface InheritedSyncAnswers {
  errorDetail: { value?: SyncErrorDetail; from: string };
  longestWaitSeconds: { value?: number; from: string };
}

export const SYNC_WAIT_MIN = 1;
export const SYNC_WAIT_MAX = 900;

/** The same check the server makes, so the save bar says so before a save is tried. */
export const syncAnswersProblem = (v: SyncAnswerSettings): string | undefined => {
  const s = v.longestWaitSeconds;
  return s === null || (Number.isInteger(s) && s >= SYNC_WAIT_MIN && s <= SYNC_WAIT_MAX)
    ? undefined
    : `The longest sync wait is ${SYNC_WAIT_MIN} to ${SYNC_WAIT_MAX} seconds, or empty to follow the level above.`;
};

export const sameSyncAnswers = (a: SyncAnswerSettings, b: SyncAnswerSettings) =>
  a.errorDetail === b.errorDetail && a.longestWaitSeconds === b.longestWaitSeconds;

/** The first level that sets a value, most specific first. */
export const firstSet = <T,>(...levels: [T | null | undefined, string][]): { value?: T; from: string } => {
  const set = levels.find(([v]) => v !== null && v !== undefined);
  return set ? { value: set[0] as T, from: set[1] } : { from: levels[levels.length - 1][1] };
};

/** How each choice reads, the same words the Settings page offers. */
export const ERROR_DETAIL_LABELS: Record<SyncErrorDetail, string> = {
  None: "Not included",
  DestinationAnswer: "What the destination answered",
  FullMessage: "Full error message",
};
