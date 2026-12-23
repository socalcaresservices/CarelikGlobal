import { useSyncExternalStore } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@carelik/auth";
import { useOrganization } from "@/providers/organization-provider";
import { useAwsApi } from "../aws-workspace";
import { readCachedAppearance, SYSTEM_DEFAULTS, toEffective, type AppearanceState, type EffectiveAppearance, type PartialAppearance } from "./appearance";
import { CHART_PALETTES, DEFAULT_CUSTOM, HEX, colorProblem, type PaletteChoice } from "./chart-palettes";
import type { ChartKind } from "./appearance";

// ONE store for chart appearance. The Appearance screen and every chart (Dashboard visuals, the shared Chart, report charts) read it, so a saved choice shows everywhere at once.
// "current" means "no personal choice saved": charts then follow the agency default (or the built-in default) from the server's appearance record.
export type DashboardChartStyle = "current" | ChartKind;
export const DASHBOARD_PALETTES = CHART_PALETTES;
export type DashboardPalette = PaletteChoice;
const styleKey = "ogevia.dashboard.chartStyle";
const paletteKey = "ogevia.dashboard.palette";
const customKey = "ogevia.dashboard.customColors";
const STYLES: readonly string[] = ["current", "bar", "pie", "line", "treemap", "donut"];

// Browser storage is optional; without it the choice lasts until the page is closed. A change is also announced to other tabs through the storage event.
const memory: { style?: DashboardChartStyle | undefined; palette?: DashboardPalette | undefined; custom?: string | undefined } = {};
/** The saved value when browser storage works (null = nothing saved); the in-memory choice only when storage is unavailable. */
function stored(key: string, fallback: string | undefined): string | null {
  try { return localStorage.getItem(key); } catch { return fallback ?? null; }
}
const listeners = new Set<() => void>();
function notify() { for (const listener of listeners) listener(); }
function subscribe(listener: () => void) {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => { if (event.key === null || event.key === styleKey || event.key === paletteKey || event.key === customKey) listener(); };
  window.addEventListener("storage", onStorage);
  return () => { listeners.delete(listener); window.removeEventListener("storage", onStorage); };
}
/** The personal choice that was saved, or null when none was (an old "dot" value reads as treemap). */
function savedStyle(): DashboardChartStyle | null {
  const saved = stored(styleKey, memory.style);
  if (saved === "dot") return "treemap";
  return saved !== null && STYLES.includes(saved) ? (saved as DashboardChartStyle) : null;
}
function currentPalette(): DashboardPalette {
  const saved = stored(paletteKey, memory.palette);
  return saved === "custom" || (saved !== null && Object.hasOwn(CHART_PALETTES, saved)) ? (saved as DashboardPalette) : "care";
}
/** The saved custom colours (four valid, readable hex colours) or the starting set. */
function customColors(): string[] {
  try {
    const raw = stored(customKey, memory.custom);
    const v = raw ? (JSON.parse(raw) as unknown) : null;
    if (Array.isArray(v) && v.length === 4 && v.every((c) => typeof c === "string" && HEX.test(c) && colorProblem(c) === null)) return v as string[];
  } catch { /* damaged value: use the starting set */ }
  return [...DEFAULT_CUSTOM];
}
let customCache: { raw: string; value: string[] } | null = null;
function customSnapshot(): string[] {
  const raw = JSON.stringify(customColors());
  if (!customCache || customCache.raw !== raw) customCache = { raw, value: JSON.parse(raw) as string[] };
  return customCache.value;
}
const SERVER_CUSTOM = [...DEFAULT_CUSTOM];

export function paletteColors(palette: DashboardPalette, custom: readonly string[]): readonly string[] {
  return palette === "custom" ? custom : CHART_PALETTES[palette].colors;
}

export interface ChartSettings { style: DashboardChartStyle; palette: DashboardPalette; custom: string[] }
export function useDashboardAppearance() {
  const saved = useSyncExternalStore(subscribe, savedStyle, () => null);
  const palette = useSyncExternalStore(subscribe, currentPalette, () => "care" as DashboardPalette);
  const custom = useSyncExternalStore(subscribe, customSnapshot, () => SERVER_CUSTOM);
  function write(key: string, value: string) { try { localStorage.setItem(key, value); } catch { /* Browser storage is optional. */ } }
  function chooseStyle(value: DashboardChartStyle) { memory.style = value; write(styleKey, value); notify(); }
  function choosePalette(value: DashboardPalette) { memory.palette = value; write(paletteKey, value); notify(); }
  /** Saves style, palette and custom colours together (the "Save Chart Settings" action). Invalid custom colours are refused and nothing is changed. */
  function saveAll(next: ChartSettings): string | null {
    if (next.palette === "custom") {
      const bad = next.custom.map(colorProblem).find((p) => p !== null);
      if (bad || next.custom.length !== 4) return bad ?? "Choose four colours.";
      memory.custom = JSON.stringify(next.custom); write(customKey, memory.custom);
    }
    memory.style = next.style; memory.palette = next.palette;
    write(styleKey, next.style); write(paletteKey, next.palette);
    notify();
    return null;
  }
  function reset() {
    memory.style = undefined; memory.palette = undefined; memory.custom = undefined;
    try { localStorage.removeItem(styleKey); localStorage.removeItem(paletteKey); localStorage.removeItem(customKey); } catch { /* optional */ }
    notify();
  }
  /** chartStyle: what Dashboard visuals draw (a personal choice, else treemap as before). savedStyle: the personal choice only, null when none. */
  return { chartStyle: (saved ?? "treemap") as DashboardChartStyle, savedStyle: saved, palette, custom, chooseStyle, choosePalette, saveAll, reset, colors: paletteColors(palette, custom) };
}


export function useAppearanceState() {
  const api = useAwsApi();
  const { activeOrganizationId } = useOrganization();
  return useQuery({
    queryKey: ["appearance", activeOrganizationId],
    queryFn: async () => (await api.get<{ appearance: AppearanceState }>("/v1/appearance", { organizationId: activeOrganizationId })).appearance,
    enabled: !!activeOrganizationId,
    staleTime: 5 * 60_000,
  });
}

/** The choices in force for this person right now (their own, else the agency's, else the built-in defaults). */
export function useEffectiveAppearance(): EffectiveAppearance {
  const { user } = useAuth();
  const { activeOrganizationId } = useOrganization();
  const q = useAppearanceState();
  return q.data ? toEffective(q.data) : readCachedAppearance(user?.id, activeOrganizationId) ?? SYSTEM_DEFAULTS;
}

/** Mounted once in the shell: applies the effective choices to <html> and remembers them for the next first paint. */
type Level = "organization" | "me";
export function useSaveAppearance(level: Level) {
  const api = useAwsApi();
  const { activeOrganizationId } = useOrganization();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (choices: PartialAppearance) =>
      (await api.post<{ appearance: AppearanceState }>(level === "organization" ? "/v1/appearance/organization" : "/v1/appearance/me", { organizationId: activeOrganizationId, ...choices })).appearance,
    onSuccess: (appearance) => {
      queryClient.setQueryData(["appearance", activeOrganizationId], appearance);
    },
  });
}
