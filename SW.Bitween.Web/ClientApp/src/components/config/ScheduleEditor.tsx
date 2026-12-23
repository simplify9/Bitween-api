import { useState } from "react";
import { CalendarClock, Pencil, Plus, Trash2 } from "lucide-react";
import type { Recurrence, Schedule } from "../../api";
import { WEEKDAYS, monthlyDays, scheduleSummary, toLocal, toUtc, utcSummary } from "../../lib/schedules";
import { Button } from "../ui/basics";
import { Checkbox, Field, Select, TextInput } from "../ui/forms";
import { Dialog } from "../ui/overlays";

/** On the viewer's own clock, like everything in the dialog. */
const DEFAULT_SCHEDULE: Schedule = { recurrence: "Daily", days: 0, hours: 2, minutes: 0, backwards: false };

const pad = (n: number) => String(n).padStart(2, "0");
const monthDay = (day: number) => (day === 0 ? "Last day" : String(day));

/** Asks in the viewer's own time, and hands the schedule back in UTC, as Bitween keeps it. */
function ScheduleDialog({
  initial,
  onSubmit,
  onClose,
}: {
  initial?: Schedule;
  onSubmit: (schedule: Schedule) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<Schedule>(initial ? toLocal(initial) : DEFAULT_SCHEDULE);
  const set = <K extends keyof Schedule>(key: K, value: Schedule[K]) =>
    setDraft((d) => ({ ...d, [key]: value }));

  const setRecurrence = (recurrence: Recurrence) =>
    setDraft((d) => ({
      ...d,
      recurrence,
      // keep days meaningful per recurrence
      days: recurrence === "Monthly" ? Math.min(Math.max(d.days, 1), 27) : recurrence === "Weekly" ? Math.min(d.days, 6) : 0,
    }));

  const kept = toUtc(draft);
  const { first, last } = monthlyDays(draft);
  const wrongDay = draft.recurrence === "Monthly" && (draft.days < first || draft.days > last);
  // The picked day stays listed when a change of time rules it out, with the reason under it.
  const monthOptions = Array.from({ length: 29 }, (_, day) => day).filter(
    (day) => (day >= first && day <= last) || day === draft.days,
  );

  const submit = () => {
    onSubmit(kept);
    onClose();
  };

  return (
    <Dialog title={initial ? "Edit schedule" : "Add schedule"} onClose={onClose}>
      <div className="space-y-4">
        <Field label="Runs" htmlFor="sc-rec">
          <Select
            id="sc-rec"
            value={draft.recurrence}
            onChange={(e) => setRecurrence(e.target.value as Recurrence)}
            options={[
              { value: "Hourly", label: "Every hour" },
              { value: "Daily", label: "Every day" },
              { value: "Weekly", label: "Every week" },
              { value: "Monthly", label: "Every month" },
            ]}
          />
        </Field>

        <div className="grid gap-3 sm:grid-cols-2">
          {draft.recurrence === "Weekly" && (
            <Field label="On" htmlFor="sc-day">
              <Select
                id="sc-day"
                value={String(draft.days)}
                onChange={(e) => set("days", Number(e.target.value))}
                options={WEEKDAYS.map((d, i) => ({ value: String(i), label: d }))}
              />
            </Field>
          )}
          {draft.recurrence === "Monthly" && (
            <Field
              label="On day"
              htmlFor="sc-dom"
              hint="A day that exists in every month."
              error={
                wrongDay
                  ? `At this time, pick ${first === 0 ? "the last day, or a day up to 26" : `a day from ${first} to ${last}`}.`
                  : undefined
              }
            >
              <Select
                id="sc-dom"
                value={String(draft.days)}
                onChange={(e) => set("days", Number(e.target.value))}
                options={monthOptions.map((day) => ({ value: String(day), label: monthDay(day) }))}
              />
            </Field>
          )}
          {draft.recurrence === "Hourly" ? (
            <Field label="At minute" htmlFor="sc-m">
              <TextInput
                id="sc-m"
                type="number"
                min={0}
                max={59}
                value={draft.minutes}
                onChange={(e) => set("minutes", Math.min(Math.max(Number(e.target.value), 0), 59))}
              />
            </Field>
          ) : (
            <Field label="At (your time)" htmlFor="sc-t">
              <TextInput
                id="sc-t"
                type="time"
                required
                value={`${pad(draft.hours)}:${pad(draft.minutes)}`}
                onChange={(e) => {
                  const [hours, minutes] = e.target.value.split(":").map(Number);
                  // Empty while part of it is cleared.
                  if (e.target.value) setDraft((d) => ({ ...d, hours, minutes }));
                }}
              />
            </Field>
          )}
        </div>

        <Checkbox
          label="Count from the end of the period"
          description='e.g. "2 hours before the end of the day" instead of "2 hours after it starts".'
          checked={draft.backwards}
          onChange={(e) => set("backwards", e.target.checked)}
        />

        {!wrongDay && (
          <div className="rounded-lg bg-ink-50 px-3 py-2 text-[13px]">
            <p className="text-ink-600">{scheduleSummary(kept)}</p>
            <p className="text-ink-500">Kept as {utcSummary(kept)}, so your time for it moves if your clocks change.</p>
          </div>
        )}

        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={submit} disabled={wrongDay}>
            {initial ? "Update schedule" : "Add schedule"}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

/** Controlled list of run schedules, for either scheduled type. */
export function ScheduleEditor({
  schedules,
  onChange,
  disabled,
}: {
  schedules: Schedule[];
  onChange: (schedules: Schedule[]) => void;
  disabled: boolean;
}) {
  const [editing, setEditing] = useState<number | "new" | null>(null);

  return (
    <div>
      {schedules.length === 0 ? (
        <p className="pb-2 text-sm text-ink-500">
          No schedule yet - this never runs on its own.
        </p>
      ) : (
        <ul className="space-y-1.5">
          {schedules.map((s, i) => (
            <li key={i} className="flex items-center gap-2.5 text-sm">
              <CalendarClock className="size-3.5 shrink-0 text-ink-300" aria-hidden />
              <span className="min-w-0 flex-1 truncate text-ink-800" title={`In your time zone. Kept as ${utcSummary(s)}`}>
                {scheduleSummary(s)}
              </span>
              {!disabled && (
                <span className="flex gap-1">
                  <button
                    onClick={() => setEditing(i)}
                    aria-label={`Edit schedule ${i + 1}`}
                    className="rounded-md p-1.5 text-ink-500 hover:bg-ink-100 hover:text-ink-700"
                  >
                    <Pencil className="size-3.5" />
                  </button>
                  <button
                    onClick={() => onChange(schedules.filter((_, x) => x !== i))}
                    aria-label={`Remove schedule ${i + 1}`}
                    className="rounded-md p-1.5 text-ink-500 hover:bg-danger-50 hover:text-danger-700"
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {!disabled && (
        <Button size="sm" className="mt-2" onClick={() => setEditing("new")}>
          <Plus className="size-3.5" /> Add schedule
        </Button>
      )}
      {editing !== null && (
        <ScheduleDialog
          initial={editing === "new" ? undefined : schedules[editing]}
          onSubmit={(schedule) =>
            onChange(
              editing === "new" ? [...schedules, schedule] : schedules.map((s, i) => (i === editing ? schedule : s)),
            )
          }
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}
