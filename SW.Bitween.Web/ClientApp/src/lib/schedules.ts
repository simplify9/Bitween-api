import type { Schedule } from "../api";
import { formatUtcTime } from "./dates";

export const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

const pad = (n: number) => String(n).padStart(2, "0");

/** Minutes the viewer's clock is ahead of UTC today. */
const utcOffset = () => -new Date().getTimezoneOffset();

/** The same moments on a clock `by` minutes ahead. Past midnight the day moves with it; an hourly one only has minutes. */
function shift(s: Schedule, by: number): Schedule {
  const total = s.hours * 60 + s.minutes + by;
  const minutes = ((total % 60) + 60) % 60;
  // Without an hour: the server refuses an hourly schedule that has one.
  if (s.recurrence === "Hourly") return { ...s, hours: 0, minutes };
  const days = Math.floor(total / 1440);
  const time = { hours: Math.floor((total - days * 1440) / 60), minutes };
  if (s.recurrence === "Weekly") return { ...s, ...time, days: (((s.days + days) % 7) + 7) % 7 };
  if (s.recurrence === "Monthly") return { ...s, ...time, days: s.days + days };
  return { ...s, ...time };
}

/**
 * A schedule on the viewer's own clock, to show and edit. Bitween keeps and runs it in UTC, so
 * `toUtc` it before saving. A monthly one can land on day 0 here: the last day of the month before.
 */
export const toLocal = (s: Schedule): Schedule => shift(s, utcOffset());
export const toUtc = (s: Schedule): Schedule => shift(s, -utcOffset());

/**
 * The days of the month, on the viewer's clock, a monthly schedule can run on at this time. Bitween
 * takes 1 to 27 in UTC, which is a day later or earlier here when the time is across midnight from UTC.
 */
export const monthlyDays = (local: Schedule): { first: number; last: number } => {
  const moved = local.days - toUtc(local).days;
  return { first: 1 + moved, last: 27 + moved };
};

const monthDay = (day: number): string => (day === 0 ? "the last day" : `day ${day}`);

// `backwards`, counted from the end of the period, is kept but has never changed when one runs, so it isn't said.
const summary = (s: Schedule, time: string): string => {
  switch (s.recurrence) {
    case "Hourly":
      return `Hourly at :${pad(s.minutes)}`;
    case "Daily":
      return `Daily at ${time}`;
    case "Weekly":
      return `Weekly on ${WEEKDAYS[s.days] ?? `day ${s.days}`} at ${time}`;
    case "Monthly":
      return `Monthly on ${monthDay(s.days)} at ${time}`;
  }
};

/** "Daily at 5:00 AM GMT+3", "Hourly at :15", "Weekly on Monday at 11:30 AM GMT+3"…, on the viewer's own clock. */
export const scheduleSummary = (s: Schedule): string => summary(toLocal(s), formatUtcTime(s.hours, s.minutes));

/** The same as it is kept, and runs all year: "Daily at 02:00 UTC". */
export const utcSummary = (s: Schedule): string =>
  s.recurrence === "Hourly" ? `${summary(s, "")} UTC` : summary(s, `${pad(s.hours)}:${pad(s.minutes)} UTC`);

export const schedulesSummary = (list: Schedule[]): string =>
  list.length === 0
    ? "No schedule"
    : list.length === 1
      ? scheduleSummary(list[0])
      : `${scheduleSummary(list[0])} · +${list.length - 1} more`;
