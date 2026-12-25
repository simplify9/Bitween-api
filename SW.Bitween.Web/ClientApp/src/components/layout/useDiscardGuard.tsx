import { useState } from "react";
import { Button } from "../ui/basics";
import { Dialog } from "../ui/overlays";

/**
 * Asks before a create dialog closes over what was typed into it: Escape, a click outside it and
 * its X all did so at once. Give `close` to the dialog as its onClose and render `confirm` beside it.
 */
export function useDiscardGuard(dirty: boolean, onClose: () => void) {
  const [asking, setAsking] = useState(false);
  const close = () => (dirty ? setAsking(true) : onClose());
  const confirm = asking ? (
    <Dialog title="Discard what you typed?" onClose={() => setAsking(false)}>
      <div className="space-y-4">
        <p className="text-sm text-ink-600">It hasn't been saved. Closing drops it.</p>
        <div className="flex justify-end gap-2">
          <Button onClick={() => setAsking(false)}>Keep editing</Button>
          <Button variant="danger" onClick={onClose}>
            Discard
          </Button>
        </div>
      </div>
    </Dialog>
  ) : null;
  return { close, confirm };
}
