import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { usePageHelp } from "./page-help-context";
import { Link } from "react-router-dom";
import { cn } from "@carelik/ui";

/** The longest help text shown in a tip, in characters. A longer explanation belongs behind the optional further-detail link. */
export const INFO_TIP_MAX_CHARS = 250;

/**
 * An info icon with its explanation behind it: a short title, one to three plain sentences and, optionally, a link to more detail.
 * Hover, keyboard focus, a click or a tap shows it; Escape, the close button, the icon again, or a tap elsewhere dismisses it. It floats (never moves the layout and never
 * blocks the page), and the text stays in the page for screen readers (aria-describedby). 44 px target on touch screens. Use for background and instructions, never for a
 * warning the person must act on (use CompactAlert for that).
 */
export function InfoTip({ children, label = "More information", title, more, className, print = false }: { children: ReactNode; label?: string; title?: string; more?: { to: string; label?: string }; className?: string; print?: boolean }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  // Dismissed on purpose (close button, Escape): stays hidden even while the pointer rests on the icon or it keeps focus, until the person leaves and comes back or taps the icon.
  const [dismissed, setDismissed] = useState(false);
  const root = useRef<HTMLSpanElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  // Inside the app shell the tip is also listed in the page's one help panel (the "?" in the header). The panel's copy exists only while it is open, so the text is not repeated in the page.
  // Where the floating text goes: measured when it is about to show, so it is never cut off by a scrolling table or pushed past the edge of a narrow screen.
  const [place, setPlace] = useState<CSSProperties | undefined>(undefined);
  const measure = () => {
    const r = button.current?.getBoundingClientRect();
    if (!r || !r.width) return;
    const width = Math.min(256, window.innerWidth - 16);
    const left = Math.max(8, Math.min(r.left, window.innerWidth - width - 8));
    setPlace(r.bottom > window.innerHeight * 0.6 ? { position: "fixed", left, width, bottom: window.innerHeight - r.top + 4, top: "auto", margin: 0 } : { position: "fixed", left, width, top: r.bottom + 4, margin: 0 });
  };
  const page = usePageHelp();
  const register = page?.register;
  useEffect(() => (register ? register(id) : undefined), [register, id]);
  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => { if (root.current && !root.current.contains(e.target as Node)) setOpen(false); };
    const moved = (e: Event) => { if (!(e.target instanceof Node && root.current?.contains(e.target))) setOpen(false); };
    document.addEventListener("pointerdown", away);
    window.addEventListener("scroll", moved, true);
    return () => { document.removeEventListener("pointerdown", away); window.removeEventListener("scroll", moved, true); };
  }, [open]);
  return (
    <span
      ref={root}
      className={cn("group relative inline-flex align-middle", !print && "print:hidden", className)}
      onMouseEnter={measure}
      onFocus={measure}
      onMouseLeave={() => setDismissed(false)}
      onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDismissed(false); }}
      onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); setOpen(false); setDismissed(true); button.current?.focus(); } }}
    >
      <button
        ref={button}
        type="button"
        aria-label={label}
        aria-describedby={id}
        aria-expanded={open}
        onClick={(e) => { e.preventDefault(); e.stopPropagation(); measure(); setDismissed(false); setOpen((o) => !o); }}
        // The circle stays small; on touch screens the button around it is 44 px, pulled in with a negative margin so it does not stretch the line.
        className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold leading-none text-og-sub focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-og-accent print:hidden [@media(pointer:coarse)]:-my-3 [@media(pointer:coarse)]:min-h-[44px] [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11"
      >
        <span aria-hidden="true" className="flex h-5 w-5 items-center justify-center rounded-full border border-og-line">i</span>
      </button>
      <span
        id={id}
        role="tooltip"
        style={place}
        className={cn(
          "absolute left-0 top-full z-50 mt-1 max-h-[50vh] w-64 max-w-[80vw] overflow-y-auto whitespace-normal rounded-lg border border-og-line bg-og-card p-2 pr-7 text-left text-xs font-normal normal-case leading-snug tracking-normal text-og-ink shadow-md",
          print && "print:!static print:!block print:!w-auto print:!max-w-none print:!overflow-visible print:border-0 print:p-0 print:shadow-none",
          dismissed ? "hidden" : open ? "block" : "hidden group-hover:block group-focus-within:block",
        )}
      >
        {title ? <span className="mb-0.5 block text-[12px] font-semibold">{title}</span> : null}
        <span className="block">{children}</span>
        {more ? <Link to={more.to} className="mt-1 inline-block font-medium text-og-link underline">{more.label ?? "More detail"}</Link> : null}
        <button type="button" aria-label="Close help" onClick={() => { setOpen(false); setDismissed(true); button.current?.focus(); }} className="absolute right-1 top-1 print:hidden inline-flex h-5 w-5 [@media(pointer:coarse)]:min-h-[44px] [@media(pointer:coarse)]:min-w-[44px] items-center justify-center rounded text-og-sub hover:bg-og-page focus-visible:outline focus-visible:outline-2 focus-visible:outline-og-accent">
          <span aria-hidden="true">×</span>
        </button>
      </span>
      {page?.open && page.slot
        ? createPortal(
            <section aria-label={label} className="space-y-0.5 border-b border-og-line pb-2 last:border-0 last:pb-0">
              {title ? <p className="text-[13px] font-semibold">{title}</p> : null}
              <p className="text-xs leading-snug">{children}</p>
              {more ? <Link to={more.to} className="inline-block text-xs font-medium text-og-link underline">{more.label ?? "More detail"}</Link> : null}
            </section>,
            page.slot,
          )
        : null}
    </span>
  );
}
