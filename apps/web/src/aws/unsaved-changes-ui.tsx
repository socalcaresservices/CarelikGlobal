// The "Unsaved changes" line (C8) and the leave warning (C9). The app uses BrowserRouter (no data router, so no useBlocker): while <LeaveGuard/>
// is mounted it holds back the router's push/replace, browser Back/Forward and page unload. Buttons that close an editor call confirmLeave().
import { useCallback, useContext, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { UNSAFE_NavigationContext, useLocation, type To } from "react-router-dom";
import { Button } from "@carelik/ui";
import { Dialog, rowButton } from "./profile-ui";
import { confirmLeave, isDirty, setLeaveAsker } from "./unsaved-changes";

export function UnsavedNote({ show, className = "" }: { show: boolean; className?: string }) {
  return show ? <p role="status" className={`text-[13px] text-og-sub ${className}`}>Unsaved changes</p> : null;
}

const historyIndex = () => (window.history.state as { idx?: number } | null)?.idx;
const pathOf = (to: To) => (typeof to === "string" ? to : `${to.pathname ?? ""}${to.search ?? ""}${to.hash ?? ""}`);

/** `page` names what is being edited on screens other than the caregiver profile (the C9 mockup wording stays the default). */
export function LeaveGuard({ page = "this profile" }: { page?: string }) {
  const { navigator } = useContext(UNSAFE_NavigationContext);
  const location = useLocation();
  const here = useRef("");
  here.current = `${location.pathname}${location.search}${location.hash}`;
  const [pending, setPending] = useState<(() => void) | null>(null);
  const keep = useCallback(() => setPending(null), []);

  useEffect(() => {
    const release = setLeaveAsker((leave) => setPending(() => leave));
    const { push, replace } = navigator;
    let index = historyIndex();
    let restoring = false;
    const guard = (go: typeof push): typeof push => (to, state, ...rest) => {
      const run = () => { go.call(navigator, to, state, ...rest); index = historyIndex(); };
      if (pathOf(to) === here.current) return run();   // same address: nothing is left behind
      confirmLeave(run);
    };
    navigator.push = guard(push);
    navigator.replace = guard(replace);
    const onPop = (e: PopStateEvent) => {
      if (restoring) { restoring = false; e.stopImmediatePropagation(); return; }
      const next = historyIndex();
      const delta = next === undefined || index === undefined ? 0 : next - index;
      if (!isDirty() || !delta) { index = next; return; }
      e.stopImmediatePropagation();   // the router must not see it: put the address back, then ask
      restoring = true;
      window.history.go(-delta);
      confirmLeave(() => window.history.go(delta));
    };
    const onUnload = (e: BeforeUnloadEvent) => {
      if (!isDirty()) return;
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("popstate", onPop, true);
    window.addEventListener("beforeunload", onUnload);
    return () => {
      release();
      navigator.push = push;
      navigator.replace = replace;
      window.removeEventListener("popstate", onPop, true);
      window.removeEventListener("beforeunload", onUnload);
    };
  }, [navigator]);

  if (!pending) return null;
  // Rendered on the page body, above a side panel: a form inside a Drawer must not cover its own warning.
  return createPortal(
    <div className="og-app relative z-[60] text-og-ink">
    <Dialog title="Leave without saving?" role="alertdialog" onClose={keep}>
      <p className="text-sm">Your changes to {page} have not been saved.</p>
      <div className="flex flex-wrap justify-end gap-2 pt-1">
        <button type="button" className={rowButton} onClick={() => { setPending(null); pending(); }}>Discard changes</button>
        <Button type="button" autoFocus className="max-md:min-h-[44px]" onClick={keep}>Keep editing</Button>
      </div>
    </Dialog>
    </div>,
    document.body,
  );
}
