import { useEffect, useState } from "react";

/** True from 768 px up (and where matchMedia is unavailable, as in tests): report tables render as a table there and as cards below it, never both at once. */
export function useIsDesktop(): boolean {
  const q = "(min-width: 768px)";
  const [wide, setWide] = useState(() => (typeof window === "undefined" || !window.matchMedia ? true : window.matchMedia(q).matches));
  useEffect(() => {
    if (!window.matchMedia) return;
    const m = window.matchMedia(q); const on = () => setWide(m.matches); on(); m.addEventListener?.("change", on); return () => m.removeEventListener?.("change", on);
  }, []);
  return wide;
}
