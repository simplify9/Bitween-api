import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * A colour written as `var(--color-…)` in code - an SVG stroke, a chart series - isn't checked by
 * Tailwind the way a class is: one the theme doesn't define draws in no colour, silently. The flow
 * map's failing paths did, as `--color-danger-400`. This checks each against the theme.
 */
const SRC = join(fileURLToPath(new URL(".", import.meta.url)), "..");

function* files(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) yield* files(path);
    else if (/\.(ts|tsx|css)$/.test(name) && !name.endsWith(".test.ts") && !name.endsWith(".test.tsx")) yield path;
  }
}

describe("colour variables", () => {
  it("are all ones the theme defines", () => {
    const theme = readFileSync(join(SRC, "index.css"), "utf8");
    const missing: string[] = [];
    for (const path of files(SRC))
      for (const [, name] of readFileSync(path, "utf8").matchAll(/var\((--color-[a-z]+-\d+)\)/g))
        if (!theme.includes(`${name}:`)) missing.push(`${relative(SRC, path)}: ${name}`);
    expect(missing).toEqual([]);
  });
});
