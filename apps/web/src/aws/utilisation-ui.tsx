// Small shared pieces for Planned usage and Service delivery: KPI cards and plain bars. Colours come from the person's saved chart palette (the same one Home uses); every bar also carries its numbers as text,
// so nothing depends on colour alone.
import type { ReactNode } from "react";
import { useDashboardAppearance } from "./appearance/appearance-hooks";

export function KpiCard({ label, value, note, tone }: { label: string; value: ReactNode; note?: ReactNode; tone?: "red" | "amber" | undefined }) {
  return (
    <div className="min-w-0 rounded-og border border-og-line bg-og-card px-3 py-2" data-testid="kpi">
      <p className="text-xs font-semibold text-og-sub">{label}</p>
      <p className={`text-xl font-semibold tabular-nums ${tone === "red" ? "text-red-700" : tone === "amber" ? "text-amber-800" : "text-og-ink"}`}>{value}</p>
      {note ? <p className="text-xs text-og-sub">{note}</p> : null}
    </div>
  );
}
export const KpiRow = ({ children }: { children: ReactNode }) => <div className="grid grid-cols-2 gap-2 md:grid-cols-5">{children}</div>;

/** One stacked bar: segments proportional to their values, each labelled with its value in the legend below. */
export function StackBar({ title, segments }: { title: string; segments: Array<{ label: string; value: number; text?: string }> }) {
  const { colors } = useDashboardAppearance();
  const total = segments.reduce((t, s) => t + Math.max(s.value, 0), 0);
  return (
    <figure className="space-y-1" aria-label={title}>
      <figcaption className="text-xs font-semibold text-og-sub">{title}</figcaption>
      <div className="flex h-4 w-full overflow-hidden rounded bg-og-line" role="img" aria-label={`${title}: ${segments.map((s) => `${s.label} ${s.text ?? s.value}`).join(", ")}`}>
        {total > 0 ? segments.map((s, i) => s.value > 0 ? <div key={s.label} style={{ width: `${(s.value / total) * 100}%`, backgroundColor: colors[i % colors.length] }} title={`${s.label}: ${s.text ?? s.value}`} /> : null) : null}
      </div>
      <ul className="flex flex-wrap gap-x-3 text-xs text-og-sub">{segments.map((s, i) => <li key={s.label} className="flex items-center gap-1"><span aria-hidden="true" className="inline-block h-2 w-2 rounded-sm" style={{ backgroundColor: colors[i % colors.length] }} />{s.label} <span className="tabular-nums text-og-ink">{s.text ?? s.value}</span></li>)}</ul>
    </figure>
  );
}

/** Rows of paired horizontal bars against one maximum (for example planned versus verified versus projected). */
export function CompareBars({ title, rows, series }: { title: string; rows: Array<{ key: string; label: string; values: number[]; texts: string[]; max: number }>; series: string[] }) {
  const { colors } = useDashboardAppearance();
  return (
    <figure className="space-y-1" aria-label={title}>
      <figcaption className="text-xs font-semibold text-og-sub">{title}</figcaption>
      <ul className="space-y-1">
        {rows.map((r) => (
          <li key={r.key} className="grid grid-cols-[minmax(0,9rem)_1fr] items-center gap-2 text-xs">
            <span className="truncate text-og-ink" title={r.label}>{r.label}</span>
            <div className="space-y-0.5">
              {r.values.map((v, i) => <div key={series[i]} className="flex items-center gap-1" title={`${series[i]}: ${r.texts[i]}`}><div className="h-2 rounded" style={{ width: `${r.max > 0 ? Math.min(100, (v / r.max) * 100) : 0}%`, minWidth: v > 0 ? 2 : 0, backgroundColor: colors[i % colors.length] }} /><span className="tabular-nums text-og-sub">{r.texts[i]}</span></div>)}
            </div>
          </li>
        ))}
      </ul>
      <ul className="flex flex-wrap gap-x-3 text-xs text-og-sub">{series.map((s, i) => <li key={s} className="flex items-center gap-1"><span aria-hidden="true" className="inline-block h-2 w-2 rounded-sm" style={{ backgroundColor: colors[i % colors.length] }} />{s}</li>)}</ul>
    </figure>
  );
}
