// R66 core: language types, the catalogue lookup and the hook. (Components live in index.tsx so fast refresh stays happy.)
import { createContext, useContext } from "react";
import { en, type MessageKey } from "./en";
import { es } from "./es";

export type Language = "en" | "es";
export const LANGUAGES: ReadonlyArray<{ code: Language; label: string }> = [{ code: "en", label: "English" }, { code: "es", label: "Español" }];
export const LANGUAGE_STORAGE = "ogevia.language";
const CATALOGUES: Record<Language, Record<string, string>> = { en, es };
const isLanguage = (v: unknown): v is Language => v === "en" || v === "es";

/** English unless this browser says otherwise: a saved choice first, then the browser's own language. */
export function initialLanguage(): Language {
  try { const saved = localStorage.getItem(LANGUAGE_STORAGE); if (isLanguage(saved)) return saved; } catch { /* a blocked store only means the default */ }
  return typeof navigator !== "undefined" && /^es\b/i.test(navigator.language ?? "") ? "es" : "en";
}
export const hasSavedLanguage = () => { try { return isLanguage(localStorage.getItem(LANGUAGE_STORAGE)); } catch { return false; } };

export function translate(language: Language, key: MessageKey, vars?: Record<string, string | number>): string {
  const n = typeof vars?.n === "number" ? vars.n : undefined;
  const pick = (cat: Record<string, string>) => (n !== undefined ? cat[`${key}.${n === 1 ? "one" : "other"}`] : undefined) ?? cat[key];
  const raw = pick(CATALOGUES[language]) ?? pick(en) ?? key;
  return vars ? raw.replace(/\{(\w+)\}/g, (m, name: string) => (name in vars ? String(vars[name]) : m)) : raw;
}

export interface I18n { language: Language; setLanguage: (language: Language) => void; t: (key: MessageKey, vars?: Record<string, string | number>) => string; locale: string }
export const I18nContext = createContext<I18n>({ language: "en", setLanguage: () => undefined, t: (key, vars) => translate("en", key, vars), locale: "en-US" });
export const useI18n = () => useContext(I18nContext);

