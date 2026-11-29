import { useSyncExternalStore } from "react";

export type DashboardChartStyle = "current" | "pie" | "bar" | "treemap";
export const DASHBOARD_PALETTES = {
  care: { name: "Care blue", colors: ["#235AE7", "#14B8A6", "#73A9FF", "#182B54"] },
  mono: { name: "Blue shades", colors: ["#244986", "#3B72BB", "#68A4E8", "#A7CEF5"] },
  primary: { name: "Primary colors", colors: ["#1D4ED8", "#DC2626", "#EAB308", "#16A34A"] },
  brand: { name: "Ogevia", colors: ["#032393", "#00CCBB", "#7577F5", "#FDAC02"] },
} as const;
export type DashboardPalette = keyof typeof DASHBOARD_PALETTES;
const styleKey = "ogevia.dashboard.chartStyle";
const paletteKey = "ogevia.dashboard.palette";

// One shared setting, not one copy per component: the Appearance controls and every chart read the same store, so a change shows at once everywhere
// (and in another open tab, through the storage event). Browser storage is optional; without it the choice lasts until the page is closed.
const memory: { style?: DashboardChartStyle; palette?: DashboardPalette } = {};
/** The saved value when browser storage works (null = nothing saved); the in-memory choice only when storage is unavailable. */
function stored(key: string, fallback: string | undefined): string | null {
  try { return localStorage.getItem(key); } catch { return fallback ?? null; }
}
const listeners = new Set<() => void>();
function notify() { for (const listener of listeners) listener(); }
function subscribe(listener: () => void) {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => { if (event.key === null || event.key === styleKey || event.key === paletteKey) listener(); };
  window.addEventListener("storage", onStorage);
  return () => { listeners.delete(listener); window.removeEventListener("storage", onStorage); };
}
function currentStyle(): DashboardChartStyle {
  const saved = stored(styleKey, memory.style);
  if (saved === "dot") return "treemap";
  return saved === "current" || saved === "pie" || saved === "bar" || saved === "treemap" ? saved : "treemap";
}
function currentPalette(): DashboardPalette {
  const saved = stored(paletteKey, memory.palette);
  return saved !== null && Object.hasOwn(DASHBOARD_PALETTES, saved) ? (saved as DashboardPalette) : "care";
}

export function useDashboardAppearance() {
  const chartStyle = useSyncExternalStore(subscribe, currentStyle, () => "treemap" as DashboardChartStyle);
  const palette = useSyncExternalStore(subscribe, currentPalette, () => "care" as DashboardPalette);
  function chooseStyle(value: DashboardChartStyle) {
    memory.style = value;
    try { localStorage.setItem(styleKey, value); } catch { /* Browser storage is optional. */ }
    notify();
  }
  function choosePalette(value: DashboardPalette) {
    memory.palette = value;
    try { localStorage.setItem(paletteKey, value); } catch { /* Browser storage is optional. */ }
    notify();
  }
  return { chartStyle, palette, chooseStyle, choosePalette, colors: DASHBOARD_PALETTES[palette].colors };
}

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@carelik/auth";
import { useOrganization } from "@/providers/organization-provider";
import { useAwsApi } from "../aws-workspace";
import { readCachedAppearance, SYSTEM_DEFAULTS, toEffective, type AppearanceState, type EffectiveAppearance, type PartialAppearance } from "./appearance";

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
