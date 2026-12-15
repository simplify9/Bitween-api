import type { ScheduledJob } from "../../api";
import { Checkbox, Field, TextInput } from "../../components/ui/forms";
import type { StudioRouteFieldsProps } from "../bus-gateways/studio/kind";
import { itemNameOf, itemNoun } from "./receivers";

/**
 * What only a scheduled job's route answers: the item names it takes - a file name, or an email's
 * subject - and whether it runs at all. A receiver whose items have no name (HTTP, a database) gets
 * the filter alone, said so rather than offered a field that would match nothing.
 */
export function JobRouteFields({ gateway: job, draft, onChange, disabled }: StudioRouteFieldsProps<ScheduledJob>) {
  const name = itemNameOf(job.receiverId, job.dataSourceId);
  return (
    <div className="grid max-w-4xl gap-5 sm:grid-cols-2">
      {name === null ? (
        <p className="text-[13px] text-ink-500 sm:pt-6">
          This receiver's items have no name a route can match, so routes choose by the filter alone.
        </p>
      ) : (
        <Field
          label={name === "file" ? "File name" : "Email subject"}
          htmlFor="job-route-pattern"
          hint={
            draft.fallback
              ? "A fallback takes what no other route took, so it has no name of its own."
              : `Optional. Which ${itemNoun(name)}s it takes, e.g. ${name === "file" ? "returns_*" : "*Invoice*"}. * is any text, ? one character, case ignored.`
          }
        >
          <TextInput
            id="job-route-pattern"
            value={draft.namePattern}
            disabled={disabled || draft.fallback}
            maxLength={200}
            placeholder={name === "file" ? "Every file" : "Every email"}
            title={`Only ${itemNoun(name)}s whose ${name === "file" ? "name" : "subject"} matches go to this route.`}
            onChange={(e) => onChange({ namePattern: e.target.value })}
            className="font-mono"
          />
        </Field>
      )}
      <div className="sm:pt-6">
        <Checkbox
          label="Runs"
          description="Off keeps the route, but it takes nothing."
          title="Turn the route off without removing it."
          checked={!draft.inactive}
          disabled={disabled}
          onChange={(e) => onChange({ inactive: !e.target.checked })}
        />
      </div>
    </div>
  );
}
