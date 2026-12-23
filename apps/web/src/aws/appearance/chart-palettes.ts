// Chart palettes (personal chart settings). Four coordinated colours each; the first is the main colour. Every preset keeps at least 3:1 contrast against a white card
// (WCAG 1.4.11, graphical objects), and a custom colour must too: a chart may never be pale enough to hide. Status and warning colours elsewhere are not touched by a palette.
export interface ChartPalette { name: string; colors: readonly [string, string, string, string] }
export const CHART_PALETTES = {
  care: { name: "Care blue", colors: ["#235AE7", "#14B8A6", "#73A9FF", "#182B54"] },
  mono: { name: "Blue shades", colors: ["#244986", "#3B72BB", "#68A4E8", "#A7CEF5"] },
  primary: { name: "Primary colors", colors: ["#1D4ED8", "#DC2626", "#EAB308", "#16A34A"] },
  brand: { name: "Ogevia branding", colors: ["#032393", "#00CCBB", "#7577F5", "#FDAC02"] },
  professional: { name: "Professional blue", colors: ["#1E3A8A", "#2563EB", "#0E7490", "#475569"] },
  teal: { name: "Teal and green", colors: ["#0F766E", "#15803D", "#0891B2", "#4D7C0F"] },
  indigo: { name: "Indigo and purple", colors: ["#4338CA", "#7E22CE", "#6D28D9", "#4F46E5"] },
  earth: { name: "Warm earth tones", colors: ["#9A3412", "#B45309", "#78716C", "#65A30D"] },
  neutral: { name: "Soft neutrals", colors: ["#475569", "#64748B", "#78716C", "#52525B"] },
  dark: { name: "Dark professional", colors: ["#0F172A", "#1E293B", "#334155", "#7F1D1D"] },
} as const satisfies Record<string, ChartPalette>;
export type ChartPaletteKey = keyof typeof CHART_PALETTES;
export type PaletteChoice = ChartPaletteKey | "custom";
export const DEFAULT_CUSTOM: readonly string[] = ["#1D4ED8", "#0F766E", "#B45309", "#6D28D9"];

export const HEX = /^#[0-9a-fA-F]{6}$/;
const lin = (v: number) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
export function luminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  return 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
}
/** WCAG contrast ratio of a colour on a white card. */
export function contrastOnWhite(hex: string): number { return 1.05 / (luminance(hex) + 0.05); }
export const MIN_CHART_CONTRAST = 3;
/** Null when the colour is acceptable, else the plain-language reason. */
export function colorProblem(hex: string): string | null {
  if (!HEX.test(hex)) return "Enter a six-digit colour such as #1D4ED8.";
  return contrastOnWhite(hex) >= MIN_CHART_CONTRAST ? null : `Too light to read on a white page (contrast ${contrastOnWhite(hex).toFixed(1)}:1; at least ${MIN_CHART_CONTRAST}:1 is needed). Choose a darker colour.`;
}
