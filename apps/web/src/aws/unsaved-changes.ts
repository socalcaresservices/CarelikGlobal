// Unsaved-changes rules for edit forms (mockups C7 to C9): which forms hold unsaved entries, leaving, and the save-failure wording.
// The warning and the "Unsaved changes" line are in unsaved-changes-ui.tsx.
import { useEffect } from "react";

const dirtyForms = new Map<symbol, string | undefined>();
type Ask = (leave: () => void) => void;
let ask: Ask | null = null;

/** <LeaveGuard/> supplies the warning; without one, leaving goes straight through. Returns the undo. */
export function setLeaveAsker(next: Ask) {
  ask = next;
  return () => { if (ask === next) ask = null; };
}

export const isDirty = (scope?: string) => [...dirtyForms.values()].some((s) => scope === undefined || s === scope);

/** Register a form as holding unsaved entries while `dirty` is true. `scope` lets one editor be closed without asking about the others. */
export function useUnsavedChanges(dirty: boolean, scope?: string) {
  useEffect(() => {
    if (!dirty) return;
    const id = Symbol();
    dirtyForms.set(id, scope);
    return () => { dirtyForms.delete(id); };
  }, [dirty, scope]);
}

/** Run `leave` now, or first ask when it would drop unsaved entries (all forms, or only those in `scope`). */
export function confirmLeave(leave: () => void, scope?: string) {
  if (!ask || !isDirty(scope)) return leave();
  ask(() => {
    for (const [id, s] of [...dirtyForms]) if (scope === undefined || s === scope) dirtyForms.delete(id);
    leave();
  });
}

export const UNABLE_TO_SAVE = "Unable to save. Your entries are still here.";
/** The required failure words, followed by the server's reason when it gave one. */
export const saveFailed = (cause: unknown) => (cause instanceof Error && cause.message ? `${UNABLE_TO_SAVE} ${cause.message}` : UNABLE_TO_SAVE);
