import type { ScheduledJob } from "../../api";
import { Button } from "../../components/ui/basics";
import { Checkbox, Field, TextInput } from "../../components/ui/forms";
import type { StudioRouteFieldsProps } from "../bus-gateways/studio/kind";
import { itemNameOf, itemNoun } from "./receivers";

/**
 * What only a scheduled job's route answers: the item names it takes - a file name, or an email's
 * subject - and whether it runs at all. A receiver whose items have no name (HTTP, a database) gets
 * the filter alone, said so rather than offered a field that would match nothing.
 */
export function JobRouteFields({ gateway: job, draft, onChange, disabled, part }: StudioRouteFieldsProps<ScheduledJob>) {
  const name = itemNameOf(job.receiverId, job.dataSourceId);
  if (part === "notice") return null;
  if (part === "options")
    return (
      <Field inline label="State" hint="Off keeps the route, but it takes nothing.">
        <div className="pt-1.5">
          <Checkbox
            label="Runs"
            title="Turn the route off without removing it."
            checked={!draft.inactive}
            disabled={disabled}
            onChange={(e) => onChange({ inactive: !e.target.checked })}
          />
        </div>
      </Field>
    );
  return (
    <>
      {name === null ? (
        draft.namePattern.trim() && !draft.fallback ? (
          // Kept from a receiver that had names: it would now take nothing, so it is shown and can go.
          <div className="my-2.5 rounded-lg bg-warn-100 px-2.5 py-2 text-[12.5px] text-warn-700">
            <p>
              This route still takes only items named <code className="font-mono">{draft.namePattern}</code>, but this
              receiver's items have no name, so it takes nothing.
            </p>
            <Button
              variant="secondary"
              size="sm"
              className="mt-2"
              disabled={disabled}
              title="Remove the name pattern, so the route chooses by its filter alone"
              onClick={() => onChange({ namePattern: "" })}
            >
              Clear the name pattern
            </Button>
          </div>
        ) : (
          <p className="py-2.5 text-[13px] text-ink-500">
            This receiver's items have no name a route can match, so routes choose by the filter alone.
          </p>
        )
      ) : (
        <Field
          inline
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
    </>
  );
}
