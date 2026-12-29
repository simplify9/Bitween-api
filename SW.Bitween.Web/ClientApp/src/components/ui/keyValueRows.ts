import type { KvRow } from "./KeyValueEditor";

/** Record<string,string> ⇄ ordered rows helpers. */
export const toRows = (record: Record<string, string>): KvRow[] =>
  Object.entries(record).map(([key, value]) => ({ key, value }));

export const toRecord = (rows: KvRow[]): Record<string, string> =>
  Object.fromEntries(rows.filter((r) => r.key.trim()).map((r) => [r.key.trim(), r.value]));

/**
 * Why rows can't be saved as they are: `toRecord` keeps one of two rows with the same name and drops
 * a value with no name, which would lose what was typed without a word.
 */
export function rowsProblem(rows: KvRow[]): string | undefined {
  const names = rows.map((r) => r.key.trim());
  if (rows.some((r, i) => !names[i] && r.value)) return "A value has no name. Name it or remove the row.";
  // Read ignoring case, so "Host" and "host" are one setting to an adapter.
  const twice = names.find((n, i) => n && names.findIndex((x) => x.toLowerCase() === n.toLowerCase()) !== i);
  return twice ? `${twice} is there twice. Rename or remove one.` : undefined;
}

/** The same, for rows being edited: a pair already stored that way stops no other change. */
export const newRowsProblem = (rows: KvRow[], saved: KvRow[]): string | undefined => {
  const problem = rowsProblem(rows);
  const names = rows.map((r) => r.key.trim()).filter(Boolean);
  // Stored ones differ in case alone, and both are kept; the same name twice would lose a value.
  return problem === rowsProblem(saved) && new Set(names).size === names.length ? undefined : problem;
};
