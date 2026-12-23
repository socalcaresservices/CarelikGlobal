import { resolveChart, type ChartKind, type ChartType, type DataShape } from "../appearance/appearance";
import { treemap } from "../appearance/treemap";
import { useDashboardAppearance, useEffectiveAppearance } from "../appearance/appearance-hooks";

export interface ChartDatum { label: string; value: number; display: string }

// ONE chart setting for the whole app: a personal choice saved under Settings > Appearance > Chart settings (type and colours), else the agency default type.
// A choice that does not fit the data is never ignored silently: bars are drawn and the chart says why (resolveChart).

/**
 * A chart that follows the person's chart choice only where that type is honest for the data (resolveChart). It always
 * keeps the labels, the units and a total, and an accessible table lists exactly the values drawn.
 */
export function Chart({ title, data, shape, unit, total }: { title: string; data: ChartDatum[]; shape: DataShape; unit: string; total: string }) {
  const { chartType } = useEffectiveAppearance();
  const { colors, savedStyle } = useDashboardAppearance();
  const preferred: ChartKind = savedStyle && savedStyle !== "current" ? savedStyle : (chartType as ChartType);
  const { kind, note } = resolveChart(preferred, shape);
  return (
    <figure className="space-y-2" aria-label={title} data-chart-kind={kind}>
      <ChartView data={data} kind={kind} colors={colors} />
      <figcaption className="text-xs text-og-sub">
        Total {total} {unit}
        {note ? <span className="ml-2" data-testid="chart-note">{note}</span> : null}
      </figcaption>
      <table className="sr-only">
        <caption>{title}</caption>
        <thead><tr><th scope="col">Item</th><th scope="col">{unit}</th></tr></thead>
        <tbody>{data.map((d) => <tr key={d.label}><th scope="row">{d.label}</th><td>{d.display}</td></tr>)}</tbody>
      </table>
    </figure>
  );
}

/** Draws data as the given kind in the given colours. Also used by the settings preview, so what is previewed is what is drawn. */
export function ChartView({ data, kind, colors }: { data: ChartDatum[]; kind: ChartKind; colors: readonly string[] }) {
  const max = Math.max(1, ...data.map((d) => d.value));
  const sum = data.reduce((t, d) => t + d.value, 0);
  if (kind === "donut") return <Donut data={data} sum={sum} colors={colors} />;
  if (kind === "pie") return <Pie data={data} sum={sum} colors={colors} />;
  if (kind === "treemap") return <Treemap data={data} colors={colors} />;
  if (kind === "line") return <Line data={data} max={max} color={colors[0]!} />;
  return <Bars data={data} max={max} color={colors[0]!} />;
}

/** Bars are categories, not statuses: one calm accent colour, so colour never suggests a warning. */
function Bars({ data, max, color }: { data: ChartDatum[]; max: number; color: string }) {
  return (
    <ul className="space-y-2" aria-hidden="true">
      {data.map((d) => (
        <li key={d.label} className="grid grid-cols-[minmax(0,9rem)_1fr_auto] items-center gap-2 text-sm sm:grid-cols-[minmax(0,12rem)_1fr_auto]">
          <span className="truncate text-og-ink">{d.label}</span>
          <span className="h-3 overflow-hidden rounded-full bg-og-line">
            <span className="block h-full rounded-full" style={{ width: `${(d.value / max) * 100}%`, background: color }} />
          </span>
          <span className="font-og-mono text-xs tabular-nums text-og-ink">{d.display}</span>
        </li>
      ))}
    </ul>
  );
}

function Legend({ data, sum, colors }: { data: ChartDatum[]; sum: number; colors: readonly string[] }) {
  return (
    <ul className="space-y-1 text-sm">
      {data.map((d, i) => (
        <li key={d.label} className="flex items-center gap-2">
          <span className="h-3 w-3 shrink-0 rounded-sm" style={{ background: colors[i % colors.length] }} />
          <span className="text-og-ink">{d.label}</span>
          <span className="font-og-mono text-xs tabular-nums text-og-sub">{d.display}{sum > 0 ? ` · ${Math.round((d.value / sum) * 100)}%` : ""}</span>
        </li>
      ))}
    </ul>
  );
}

function Donut({ data, sum, colors }: { data: ChartDatum[]; sum: number; colors: readonly string[] }) {
  const r = 40;
  const c = 2 * Math.PI * r;
  let offset = 0;
  return (
    <div className="flex flex-wrap items-center gap-4" aria-hidden="true">
      <svg viewBox="0 0 100 100" className="h-32 w-32 shrink-0 -rotate-90">
        <circle cx="50" cy="50" r={r} fill="none" stroke="rgb(var(--og-line))" strokeWidth="14" />
        {sum > 0 ? data.map((d, i) => {
          const len = (d.value / sum) * c;
          const el = <circle key={d.label} cx="50" cy="50" r={r} fill="none" stroke={colors[i % colors.length]} strokeWidth="14" strokeDasharray={`${len} ${c - len}`} strokeDashoffset={-offset} />;
          offset += len;
          return el;
        }) : null}
      </svg>
      <Legend data={data} sum={sum} colors={colors} />
    </div>
  );
}

function Pie({ data, sum, colors }: { data: ChartDatum[]; sum: number; colors: readonly string[] }) {
  let angle = 0;
  const stops = data.map((d, i) => { const start = angle; angle += sum ? (Math.max(0, d.value) / sum) * 360 : 0; return `${colors[i % colors.length]} ${start}deg ${angle}deg`; });
  return (
    <div className="flex flex-wrap items-center gap-4" aria-hidden="true">
      <div className="h-32 w-32 shrink-0 rounded-full ring-2 ring-og-card" data-testid="pie" style={{ background: sum > 0 ? `conic-gradient(${stops.join(", ")})` : "rgb(var(--og-line))" }} />
      <Legend data={data} sum={sum} colors={colors} />
    </div>
  );
}

function Treemap({ data, colors }: { data: ChartDatum[]; colors: readonly string[] }) {
  const sum = data.reduce((t, d) => t + d.value, 0);
  return (
    <div className="space-y-2" aria-hidden="true">
      <div className="relative h-32 overflow-hidden rounded-xl" data-testid="treemap">
        {sum > 0 ? treemap(data.filter((d) => d.value > 0)).map(({ row, x, y, w, h }) => (
          <div key={row.label} className="absolute rounded-md border-2 border-og-card" style={{ left: `${x}%`, top: `${y}%`, width: `${w}%`, height: `${h}%`, backgroundColor: colors[data.indexOf(row) % colors.length] }} />
        )) : null}
      </div>
      <Legend data={data} sum={sum} colors={colors} />
    </div>
  );
}

function Line({ data, max, color }: { data: ChartDatum[]; max: number; color: string }) {
  const n = Math.max(1, data.length - 1);
  const pts = data.map((d, i) => `${(i / n) * 100},${44 - (d.value / max) * 40}`);
  return (
    <div className="space-y-1" aria-hidden="true">
      <svg viewBox="0 0 100 48" preserveAspectRatio="none" className="h-28 w-full" data-testid="line-chart">
        <polyline points={pts.join(" ")} fill="none" stroke={color} strokeWidth="2" vectorEffect="non-scaling-stroke" />
        {data.map((d, i) => <circle key={d.label} cx={(i / n) * 100} cy={44 - (d.value / max) * 40} r="1.6" fill={color} />)}
      </svg>
      <ul className="flex flex-wrap justify-between gap-x-3 text-xs text-og-sub">{data.map((d) => <li key={d.label}>{d.label} <span className="font-og-mono text-og-ink">{d.display}</span></li>)}</ul>
    </div>
  );
}
