/**
 * An exception as Bitween records it is the whole .NET text: type, message, inner exceptions and
 * every stack frame, with the server's own source paths. Shown as is, the one thing an operator
 * needs ("connection refused to 127.0.0.1:9") was a line among forty. This picks it out.
 */
export interface ExceptionSummary {
  /** The message, in plain words: "Connection refused (127.0.0.1:9)". */
  summary: string;
  /** The exception's short type name, "HttpRequestException", when the text names one. */
  kind: string | null;
  /** Whether there is more than the summary to show behind a "details" toggle. */
  hasDetail: boolean;
}

// "System.Net.Http.HttpRequestException: message" or "AdapterInvocationException: message", and the
// plain "System.Exception: message" an adapter throws when it has no type of its own.
const TYPED = /^\s*(?:---> )?((?:[A-Za-z_][\w`]*\.)*((?:[A-Za-z_][\w`]*)?(?:Exception|Error)))(?::\s*(.*))?$/;

// Wrappers whose own message says nothing: their inner exception is the story.
const WRAPPERS = new Set(["AggregateException", "TargetInvocationException", "TypeInitializationException"]);

export function summarizeException(text: string | null | undefined): ExceptionSummary {
  const all = (text ?? "").replace(/\r\n/g, "\n").trim();
  if (!all) return { summary: "", kind: null, hasDetail: false };

  const lines = all.split("\n");
  const typed = lines
    .map((line, at) => Object.assign(TYPED.exec(line) ?? [], { at }) as RegExpExecArray & { at: number })
    .filter((m) => m.length > 0 && !!m[3]?.trim());
  const pick = typed.find((m) => !WRAPPERS.has(m[2])) ?? typed[0];

  if (!pick) {
    // Not a .NET exception: an adapter's own message, or a refusal written as a sentence.
    const first = withReasons(lines[0].trim(), lines, 0);
    return { summary: first, kind: null, hasDetail: lines.length > 1 };
  }
  return {
    summary: withReasons(pick[3].trim().replace(/\s*See the inner exception for details\.?$/i, ""), lines, pick.at),
    kind: pick[2],
    hasDetail: lines.length > 1 || all !== pick[3].trim(),
  };
}

/**
 * A message that ends in a colon lists its reasons on the lines after it, each "- …": "Refused by
 * checks:" or a schema's "does not match the schema of 'Shipment':". Alone it says nothing, so the
 * first reason comes along, with how many more there are.
 */
function withReasons(summary: string, lines: string[], at: number): string {
  if (!summary.endsWith(":")) return summary;
  const reasons: string[] = [];
  for (const line of lines.slice(at + 1)) {
    const m = /^\s*- (.+)$/.exec(line);
    if (!m) break;
    reasons.push(m[1].trim());
  }
  if (reasons.length === 0) return summary;
  return `${summary} ${reasons[0]}${reasons.length > 1 ? ` (and ${reasons.length - 1} more)` : ""}`;
}
