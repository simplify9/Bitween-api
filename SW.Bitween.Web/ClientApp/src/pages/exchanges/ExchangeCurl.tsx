import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Check, Copy, Terminal } from "lucide-react";
import { api, ApiRequestError } from "../../api";
import { keys } from "../../api/queryKeys";
import { Button, LoadingBlock, ProblemText } from "../../components/ui/basics";
import { Dialog } from "../../components/ui/overlays";
import { SegmentedControl } from "../../components/ui/SegmentedControl";

type Which = "sent" | "received";

/** What running it does, which is easy to miss in something copied to look at. */
const RUNNING: Record<Which, string> = {
  sent: "Running it sends the document to the partner again, outside Bitween.",
  received: "Running it sends the document into Bitween again, as a new exchange.",
};

/**
 * "Copy cURL": the exchange's HTTP request as a command, to run, import into Postman or send to
 * someone. The server leaves a placeholder for every key and password.
 */
export function ExchangeCurl({ xchangeId }: { xchangeId: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        size="sm"
        onClick={() => setOpen(true)}
        title="This exchange's HTTP request as a cURL command, for a terminal or Postman. Keys and passwords are left out."
      >
        <Terminal className="size-3.5" aria-hidden />
        Copy cURL
      </Button>
      {open && <CurlDialog xchangeId={xchangeId} onClose={() => setOpen(false)} />}
    </>
  );
}

function CurlDialog({ xchangeId, onClose }: { xchangeId: string; onClose: () => void }) {
  const { data, error } = useQuery({ queryKey: keys.exchanges.curl(xchangeId), queryFn: () => api.getExchangeCurl(xchangeId) });
  const [picked, setPicked] = useState<Which | null>(null);
  const [copied, setCopied] = useState(false);

  // The delivery first, unless only the call that came in can be shown.
  const which = picked ?? (data && !data.sent.command && data.received?.command ? "received" : "sent");
  const curl = data?.[which];

  const copy = async (command: string) => {
    await navigator.clipboard.writeText(command);
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };

  return (
    <Dialog title="cURL for this exchange" onClose={onClose} wide>
      {error ? (
        <ProblemText>{error instanceof ApiRequestError ? error.message : "The command couldn't be made."}</ProblemText>
      ) : !data ? (
        <LoadingBlock label="Reading the document…" />
      ) : (
        <div className="space-y-3">
          {data.received && (
            <SegmentedControl<Which>
              label="Which request"
              value={which}
              onChange={setPicked}
              options={[
                { value: "sent", label: "Bitween to the partner", title: "The request Bitween made to deliver this exchange" },
                { value: "received", label: "Into Bitween", title: "The API gateway call that brought this exchange in" },
              ]}
            />
          )}
          {curl?.command ? (
            <>
              <pre
                aria-label="cURL command"
                className="max-h-80 overflow-y-auto rounded-lg bg-ink-950 px-3 py-2.5 font-mono text-[11.5px] leading-relaxed wrap-anywhere whitespace-pre-wrap text-ink-100"
              >
                {curl.command}
              </pre>
              <ul className="space-y-1 text-[13px] text-ink-600">
                {curl.command.includes("YOUR_") && (
                  <li>
                    Keys and passwords are left out: put your own in place of each <code className="font-mono text-xs">YOUR_…</code>.
                  </li>
                )}
                {curl.notes.map((note) => (
                  <li key={note}>{note}</li>
                ))}
                <li>{RUNNING[which]} The document in it is the real one.</li>
              </ul>
            </>
          ) : (
            <p className="text-sm text-ink-600">{curl?.reason}</p>
          )}
          <div className="flex justify-end gap-2">
            <Button onClick={onClose}>Close</Button>
            {curl?.command && (
              <Button variant="primary" onClick={() => void copy(curl.command!)}>
                {copied ? <Check className="size-3.5" aria-hidden /> : <Copy className="size-3.5" aria-hidden />}
                {copied ? "Copied" : "Copy"}
              </Button>
            )}
          </div>
        </div>
      )}
    </Dialog>
  );
}
