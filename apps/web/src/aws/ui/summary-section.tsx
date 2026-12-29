import type { ReactNode } from "react";
import { InfoTip } from "./info-tip";

/**
 * A page section that is collapsed to one line: title, a status chip and the key figure stay visible in the summary;
 * the detail opens on tap (native <details>: keyboard, touch and screen-reader friendly). Open it by default only when
 * the section needs attention. Content stays in the page either way.
 */
export function SummarySection({ title, help, helpLabel, status, summary, defaultOpen = false, hideSummaryWhenOpen = false, id, testId, children }: {
  title: string; help?: ReactNode; helpLabel?: string; status?: ReactNode; summary?: ReactNode; defaultOpen?: boolean; hideSummaryWhenOpen?: boolean; id?: string; testId?: string; children: ReactNode;
}) {
  const section = (
    <details open={defaultOpen} id={id} data-testid={testId} className="group rounded-lg border border-slate-200 bg-og-card">
      <summary className={`flex min-h-[44px] md:min-h-[36px] cursor-pointer list-none flex-wrap items-center gap-x-2 gap-y-0.5 px-3 py-1.5 [@media(pointer:coarse)]:min-h-[44px] [&::-webkit-details-marker]:hidden${help ? " pl-9 [@media(pointer:coarse)]:pl-11" : ""}`}>
        <h2 className="text-sm font-semibold text-slate-950">{title}</h2>
        {status}
        {summary ? <span className={`min-w-0 flex-1 max-md:order-last max-md:basis-full text-sm text-slate-800${hideSummaryWhenOpen ? " group-open:hidden" : ""}`}>{summary}</span> : <span className="flex-1" />}
        <span aria-hidden="true" className="ml-auto text-slate-600 transition-transform group-open:rotate-180">▾</span>
      </summary>
      <div className="border-t border-slate-100 p-3">{children}</div>
    </details>
  );
  if (!help) return section;
  // The ⓘ sits just before the title but outside <summary>: a button may not be nested in it.
  return (
    <div className="relative">
      {section}
      <span className="absolute left-2 top-3 flex items-center print:hidden md:top-2 [@media(pointer:coarse)]:left-0">
        <InfoTip label={helpLabel ?? `About ${title}`}>{help}</InfoTip>
      </span>
    </div>
  );
}
