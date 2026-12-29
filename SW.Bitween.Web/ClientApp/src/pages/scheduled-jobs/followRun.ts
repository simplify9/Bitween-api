import { useEffect, useRef } from "react";

/** What a scheduled job's and an aggregation's toolbar share: following a run, and the stuck mark. */

/** A run that is due or under way ends in moments; this far overdue, something is keeping it from running. */
export const overdueMs = (nextRunOn: string | null) => (nextRunOn ? Date.now() - new Date(nextRunOn).getTime() : -1);

/**
 * Reads again while a run is due or under way - running by hand makes one due at once - so the page
 * shows the run and the next one as the schedule has it, not "overdue". Two minutes at most: a run
 * that takes longer, or a scheduler that is down, is for the Runs to show.
 */
export function useFollowRun(waiting: boolean, refresh: () => void) {
  const polls = useRef(0);
  useEffect(() => {
    if (!waiting) {
      polls.current = 0;
      return;
    }
    const timer = setInterval(() => {
      if (++polls.current > 40) return clearInterval(timer);
      refresh();
    }, 3000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- refresh only invalidates; its identity doesn't matter.
  }, [waiting]);
}
