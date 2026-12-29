import { afterEach, describe, expect, it, vi } from "vitest";
import type { Schedule } from "../../api";

const machine = process.env.TZ;
/** The time helpers as they load for a viewer in that zone: formatters take theirs once, when made. */
async function viewIn(zone: string) {
  process.env.TZ = zone;
  vi.resetModules();
  return { ...(await import("../dates")), ...(await import("../schedules")) };
}
afterEach(() => {
  if (machine === undefined) delete process.env.TZ;
  else process.env.TZ = machine;
});

/** Node separates the time from AM/PM with a narrow no-break space. */
const plain = (text: string) => text.replace(/\u202f/g, " ");
const daily = (hours: number, minutes = 0): Schedule => ({ recurrence: "Daily", days: 0, hours, minutes, backwards: false });

describe("times in the viewer's own time zone", () => {
  it("names the zone a time is in", async () => {
    const amman = await viewIn("Asia/Amman");
    expect(plain(amman.formatDateTime("2026-12-23T09:40:00Z"))).toBe("Dec 23, 12:40 PM GMT+3");
    expect(plain(amman.formatUtcTime(23))).toBe("2:00 AM GMT+3");
    const losAngeles = await viewIn("America/Los_Angeles");
    expect(plain(losAngeles.formatDateTime("2026-12-23T04:40:00Z"))).toBe("Dec 22, 8:40 PM PST");
  });

  it("turns the UTC times of a server's message, and nothing else in it", async () => {
    const { localTimes } = await viewIn("Asia/Amman");
    expect(plain(localTimes("The next run, 2026-12-23 22:40 UTC, removes 3 of 2026-12-23."))).toBe(
      "The next run, Dec 24, 1:40 AM GMT+3, removes 3 of 2026-12-23.",
    );
  });
});

describe("schedules in the viewer's own time zone", () => {
  it("says them on the viewer's clock, and as they are kept", async () => {
    let { scheduleSummary } = await viewIn("Asia/Amman");
    expect(plain(scheduleSummary(daily(2)))).toBe("Daily at 5:00 AM GMT+3");
    expect((await viewIn("Asia/Amman")).utcSummary(daily(2))).toBe("Daily at 02:00 UTC");
    // Sunday 23:30 UTC is already Monday in Amman.
    expect(plain(scheduleSummary({ ...daily(23, 30), recurrence: "Weekly" }))).toBe("Weekly on Monday at 2:30 AM GMT+3");
    expect(plain(scheduleSummary({ ...daily(23), recurrence: "Monthly", days: 27 }))).toBe("Monthly on day 28 at 2:00 AM GMT+3");
    ({ scheduleSummary } = await viewIn("Asia/Kolkata"));
    expect(scheduleSummary({ ...daily(0, 45), recurrence: "Hourly" })).toBe("Hourly at :15");
    ({ scheduleSummary } = await viewIn("America/Los_Angeles"));
    expect(plain(scheduleSummary({ ...daily(2), recurrence: "Weekly" }))).toMatch(/^Weekly on Saturday at [67]:00 PM P[SD]T$/);
    expect(plain(scheduleSummary({ ...daily(2), recurrence: "Monthly", days: 1 }))).toMatch(/^Monthly on the last day at/);
  });

  it.each(["UTC", "Asia/Amman", "Asia/Kolkata", "America/Los_Angeles", "Pacific/Kiritimati", "Pacific/Pago_Pago"])(
    "keeps the same moment when edited from %s",
    async (zone) => {
      const { monthlyDays, toLocal, toUtc } = await viewIn(zone);
      for (const recurrence of ["Hourly", "Daily", "Weekly", "Monthly"] as const)
        for (const days of recurrence === "Weekly" ? [0, 3, 6] : recurrence === "Monthly" ? [1, 14, 27] : [0])
          // An hourly one has no hour.
          for (let hours = 0; hours < (recurrence === "Hourly" ? 1 : 24); hours++)
            for (const minutes of [0, 45]) {
              const kept: Schedule = { recurrence, days, hours, minutes, backwards: false };
              const local = toLocal(kept);
              expect(toUtc(local)).toEqual(kept);
              expect(local.hours).toBeGreaterThanOrEqual(0);
              expect(local.hours).toBeLessThan(24);
              if (recurrence === "Monthly") {
                const { first, last } = monthlyDays(local);
                expect(local.days).toBeGreaterThanOrEqual(first);
                expect(local.days).toBeLessThanOrEqual(last);
              }
            }
    },
  );
});
