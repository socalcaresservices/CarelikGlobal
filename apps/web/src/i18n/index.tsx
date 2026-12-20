// R66: the ONE shared language framework for the whole application (English and US Spanish). No per-portal system and no extra dependency.
//   * `useI18n()` gives `t(key, vars)`, the language and `setLanguage`. Without a provider it answers in English, so a screen that is not yet translated, or a test, still works.
//   * The catalogue (`en.ts`) is the source; `es.ts` must have exactly the same keys (a test checks it). A missing Spanish string falls back to English, never to a blank.
//   * Plurals: write `key.one` and `key.other`; `t("key", { n: 2 })` picks by n.
//   * The preference is per USER: kept on the server (so it follows the person across sessions and devices) and mirrored in this browser so the page is right before the server answers.
//     Changing it needs no sign-out. A failed save never blocks the change on screen.
//   * Records are never translated: names, service names, notes and the accepted signature wording are shown as they were recorded (see `packages/shared/src/signing-attestation.ts`).
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import type { AwsApiClient } from "@/lib/aws-api";
import { useI18n, I18nContext, LANGUAGES, LANGUAGE_STORAGE, hasSavedLanguage, initialLanguage, translate, type I18n, type Language } from "./core";

const isLanguage = (v: unknown): v is Language => v === "en" || v === "es";

export function LanguageProvider({ api, children }: { api?: AwsApiClient | undefined; children: ReactNode }) {
  const [language, setState] = useState<Language>(initialLanguage);
  const remote = useQuery({ queryKey: ["my-language"], enabled: !!api, retry: false, staleTime: Infinity, queryFn: () => api!.get<{ language: Language | null }>("/v1/me/language") });
  const adopted = useRef(false);
  useEffect(() => {
    if (adopted.current || !remote.isSuccess) return;
    adopted.current = true;
    const server = remote.data?.language;
    if (isLanguage(server)) { setState(server); try { localStorage.setItem(LANGUAGE_STORAGE, server); } catch { /* ignore */ } }
    else if (hasSavedLanguage() && api) void api.post("/v1/me/language", { language: initialLanguage() }).catch(() => undefined);     // first time: keep what this person already chose here
  }, [remote.isSuccess, remote.data, api]);
  useEffect(() => { document.documentElement.lang = language === "es" ? "es-US" : "en-US"; }, [language]);
  const setLanguage = useCallback((next: Language) => {
    setState(next);
    try { localStorage.setItem(LANGUAGE_STORAGE, next); } catch { /* ignore */ }
    if (api) void api.post("/v1/me/language", { language: next }).catch(() => undefined);
  }, [api]);
  const value = useMemo<I18n>(() => ({ language, setLanguage, t: (key, vars) => translate(language, key, vars), locale: language === "es" ? "es-US" : "en-US" }), [language, setLanguage]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

/** The compact EN | ES switch. A radio group, so a screen reader announces the choice. */
export function LanguageSwitch({ className }: { className?: string | undefined }) {
  const { language, setLanguage, t } = useI18n();
  return (
    <div role="radiogroup" aria-label={t("lang.label")} className={className ?? "inline-flex overflow-hidden rounded-lg border border-slate-300 bg-white text-sm"}>
      {LANGUAGES.map((l) => (
        <button key={l.code} type="button" role="radio" aria-checked={language === l.code} lang={l.code} onClick={() => setLanguage(l.code)}
          className={`min-h-11 px-3 font-medium ${language === l.code ? "bg-violet-800 text-white" : "text-slate-700"}`}>{l.label}</button>
      ))}
    </div>
  );
}
