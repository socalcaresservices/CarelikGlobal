// R66 core: language types, the catalogue lookup and the hook. (Components live in index.tsx so fast refresh stays happy.)
import { createContext, useContext } from "react";
import { en, type MessageKey } from "./en";
import { es } from "./es";

export type Language = "en" | "es";
export const LANGUAGES: ReadonlyArray<{ code: Language; label: string }> = [{ code: "en", label: "English" }, { code: "es", label: "Español" }];
export const LANGUAGE_STORAGE = "ogevia.language";
const CATALOGUES: Record<Language, Record<string, string>> = { en, es };
const isLanguage = (v: unknown): v is Language => v === "en" || v === "es";

/** Where the choice is kept in THIS browser. A signed-in person has their own key, so two people on one browser never see or inherit each other's language; the shared key is only for screens with no signed-in person (for example the secure-link page). */
export const storageKey = (userId?: string | null) => (userId ? `${LANGUAGE_STORAGE}.${userId}` : LANGUAGE_STORAGE);
const browserLanguage = (): Language => (typeof navigator !== "undefined" && /^es\b/i.test(navigator.language ?? "") ? "es" : "en");

/** English unless the browser says otherwise: this person's own saved choice first, then the browser's own language. Never another person's choice. */
export function initialLanguage(userId?: string | null): Language {
  try { const saved = localStorage.getItem(storageKey(userId)); if (isLanguage(saved)) return saved; } catch { /* a blocked store only means the default */ }
  return browserLanguage();
}
/** An invitation link carries ?lang=es|en (the language its sender chose for this person). It is read once, before sign-in: it sets the pre-sign-in screens and is kept apart, as an INVITATION choice, until the person's first sign-in adopts it (only if they have no language saved yet). */
export const INVITE_LANGUAGE_KEY = "ogevia.invite-language";
export function captureInviteLanguage(search: string = typeof window !== "undefined" ? window.location.search : ""): Language | null {
  const v = new URLSearchParams(search).get("lang");
  if (!isLanguage(v)) return null;
  try { localStorage.setItem(INVITE_LANGUAGE_KEY, v); localStorage.setItem(LANGUAGE_STORAGE, v); } catch { /* a blocked store only means the browser's language */ }
  return v;
}
export function takeInviteLanguage(): Language | null {
  try { const v = localStorage.getItem(INVITE_LANGUAGE_KEY); localStorage.removeItem(INVITE_LANGUAGE_KEY); return isLanguage(v) ? v : null; } catch { return null; }
}
export const hasSavedLanguage = (userId?: string | null) => { try { return isLanguage(localStorage.getItem(storageKey(userId))); } catch { return false; } };

export function translate(language: Language, key: MessageKey, vars?: Record<string, string | number>): string {
  const n = typeof vars?.n === "number" ? vars.n : undefined;
  const pick = (cat: Record<string, string>) => (n !== undefined ? cat[`${key}.${n === 1 ? "one" : "other"}`] : undefined) ?? cat[key];
  const raw = pick(CATALOGUES[language]) ?? pick(en) ?? key;
  return vars ? raw.replace(/\{(\w+)\}/g, (m, name: string) => (name in vars ? String(vars[name]) : m)) : raw;
}

export interface I18n { language: Language; setLanguage: (language: Language) => void; t: (key: MessageKey, vars?: Record<string, string | number>) => string; locale: string; /** True when the last language change could not be saved to the account (the change still applies on this device). */ saveFailed?: boolean }
export const I18nContext = createContext<I18n>({ language: "en", setLanguage: () => undefined, t: (key, vars) => translate("en", key, vars), locale: "en-US" });
export const useI18n = () => useContext(I18nContext);

