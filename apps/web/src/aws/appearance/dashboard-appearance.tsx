import { useState } from "react";
import { Button } from "@carelik/ui";
import { ChartView } from "../ui/chart";
import { CHART_KINDS, CHART_KIND_HELP, CHART_KIND_LABEL, resolveChart, type ChartKind } from "./appearance";
import { useDashboardAppearance, type DashboardChartStyle, type DashboardPalette } from "./appearance-hooks";
import { CHART_PALETTES, DEFAULT_CUSTOM, colorProblem, contrastOnWhite, type ChartPaletteKey } from "./chart-palettes";
import { InfoTip } from "../ui/info-tip";
import { HelpLine } from "../ui/help-line";

const SAMPLE = [
  { label: "Personal care", value: 42, display: "42 h" },
  { label: "Respite", value: 28, display: "28 h" },
  { label: "Homemaker", value: 17, display: "17 h" },
  { label: "Companionship", value: 9, display: "9 h" },
];

/**
 * Personal chart settings: choose a chart type and colours, preview them on sample figures, then Save. Nothing changes in the app until Save Chart Settings,
 * so previewing never overwrites a saved choice. These are the person's own settings; the agency's default chart type is set under Agency defaults, and Agency
 * Branding (logo, name, accent) is a separate screen that a chart preview never touches.
 */
export function DashboardAppearanceControls() {
  const store = useDashboardAppearance();
  const savedKind: DashboardChartStyle = store.savedStyle ?? "current";
  const [kind, setKind] = useState<DashboardChartStyle>(savedKind);
  const [palette, setPalette] = useState<DashboardPalette>(store.palette);
  const [custom, setCustom] = useState<string[]>(() => [...store.custom]);
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const problems = custom.map(colorProblem);
  const customBad = palette === "custom" && problems.some((p) => p !== null);
  const dirty = kind !== savedKind || palette !== store.palette || (palette === "custom" && custom.join() !== store.custom.join());
  const previewColors: readonly string[] = palette === "custom" ? custom.map((c, i) => (problems[i] === null ? c : DEFAULT_CUSTOM[i]!)) : CHART_PALETTES[palette].colors;
  const previewKind: ChartKind = kind === "current" ? "bar" : resolveChart(kind, "parts-of-whole").kind;
  const field = "rounded-md border border-og-line bg-og-card px-2 py-1 text-sm";

  function save() {
    const error = store.saveAll({ style: kind, palette, custom });
    setMessage(error ? { tone: "error", text: error } : { tone: "ok", text: "Chart settings saved. Every chart now uses them." });
  }
  function reset() {
    store.reset();
    setKind("current"); setPalette("care"); setCustom([...DEFAULT_CUSTOM]);
    setMessage({ tone: "ok", text: "Chart settings reset to the agency default." });
  }
  return (
    <section className="space-y-3 rounded-og border border-og-line bg-og-card p-3" aria-label="Dashboard charts" data-testid="chart-settings">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="flex items-center gap-1.5"><h2 className="text-sm font-semibold">Chart settings</h2><InfoTip label="About Chart settings">Personal: only you see these. The agency&apos;s default is under Agency defaults. Each color needs at least 3:1 contrast on white. Warnings, statuses, text and buttons keep their own colors.</InfoTip></div>
      </div>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="space-y-3">
          <fieldset className="space-y-1">
            <legend className="text-sm font-medium">Chart type</legend>
            <div className="flex flex-wrap gap-1.5">
              {(["current", ...CHART_KINDS] as DashboardChartStyle[]).map((k) => (
                <label key={k} className={`og-row inline-flex min-h-[44px] cursor-pointer items-center gap-1 rounded-md border px-3 text-sm focus-within:outline focus-within:outline-2 md:min-h-[32px] ${kind === k ? "border-og-ink font-semibold" : "border-og-line"}`}>
                  <input type="radio" className="sr-only" name="chart-kind" checked={kind === k} onChange={() => { setKind(k); setMessage(null); }} />
                  {kind === k ? <span aria-hidden="true">✓</span> : null}
                  {k === "current" ? "Agency default" : CHART_KIND_LABEL[k]}
                </label>
              ))}
            </div>
            <p className="text-xs text-og-sub" data-testid="chart-kind-help">{kind === "current" ? "Follows the agency's default chart type." : CHART_KIND_HELP[kind]}</p>
          </fieldset>
          <fieldset className="space-y-1">
            <legend className="text-sm font-medium">Colors</legend>
            <div className="grid gap-1.5 sm:grid-cols-2">
              {([...Object.keys(CHART_PALETTES), "custom"] as DashboardPalette[]).map((key) => {
                const swatch = key === "custom" ? custom : CHART_PALETTES[key as ChartPaletteKey].colors;
                return (
                  <label key={key} className={`inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-md border px-2 text-sm focus-within:outline focus-within:outline-2 md:min-h-[36px] ${palette === key ? "border-og-ink font-semibold" : "border-og-line"}`}>
                    <input type="radio" className="sr-only" name="chart-palette" checked={palette === key} onChange={() => { setPalette(key); setMessage(null); }} aria-label={key === "custom" ? "Custom colors" : CHART_PALETTES[key as ChartPaletteKey].name} />
                    <span className="flex overflow-hidden rounded-full ring-1 ring-og-line" aria-hidden="true">{swatch.map((c, i) => <span key={`${c}${i}`} className="h-4 w-6" style={{ backgroundColor: c }} />)}</span>
                    <span>{palette === key ? "✓ " : ""}{key === "custom" ? "Custom colors" : CHART_PALETTES[key as ChartPaletteKey].name}</span>
                  </label>
                );
              })}
            </div>
          </fieldset>
          {palette === "custom" ? (
            <fieldset className="space-y-1.5" data-testid="custom-colors">
              <legend className="text-sm font-medium">Custom colors (four)</legend>
              {custom.map((c, i) => (
                <div key={i} className="flex flex-wrap items-center gap-2">
                  <input type="color" aria-label={`Color ${i + 1} picker`} value={/^#[0-9a-fA-F]{6}$/.test(c) ? c : "#000000"} className="h-9 w-12 cursor-pointer rounded border border-og-line"
                    onChange={(e) => { const next = [...custom]; next[i] = e.target.value.toUpperCase(); setCustom(next); setMessage(null); }} />
                  <input type="text" aria-label={`Color ${i + 1} hex`} value={c} maxLength={7} spellCheck={false} className={`${field} w-28 font-og-mono`}
                    onChange={(e) => { const next = [...custom]; next[i] = e.target.value.startsWith("#") ? e.target.value : `#${e.target.value}`; setCustom(next); setMessage(null); }} />
                  {problems[i] ? <span role="alert" className="text-xs text-red-700" data-testid="custom-problem">{problems[i]}</span> : <span className="text-xs text-og-sub">Contrast {contrastOnWhite(c).toFixed(1)}:1</span>}
                </div>
              ))}
            </fieldset>
          ) : null}
        </div>
        <div className="space-y-2" data-testid="chart-preview">
          <p className="text-sm font-medium">Preview</p>
          <div className="rounded-md border border-og-line p-3">
            <p className="mb-2 text-xs font-semibold text-og-ink">Worked hours by service (sample figures)</p>
            <ChartView data={SAMPLE} kind={previewKind} colors={previewColors} />
          </div>
          {kind === "line" ? <div data-testid="preview-note"><HelpLine>Line charts show change over time. Where a chart shows separate groups or parts of a whole, it is drawn as bars and says so.</HelpLine></div> : null}
        </div>
      </div>
      {message ? <p role={message.tone === "error" ? "alert" : "status"} className={`text-sm ${message.tone === "error" ? "text-red-700" : "text-emerald-800"}`} data-testid="chart-save-message">{message.text}</p> : null}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" onClick={save} disabled={!dirty || customBad}>Save Chart Settings</Button>
        <Button type="button" variant="secondary" disabled={!dirty} onClick={() => { setKind(savedKind); setPalette(store.palette); setCustom([...store.custom]); setMessage(null); }}>Discard changes</Button>
        <button type="button" className="min-h-[44px] text-sm font-semibold underline md:min-h-[32px]" onClick={reset}>Reset to agency default</button>
      </div>
    </section>
  );
}
