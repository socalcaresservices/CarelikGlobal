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
import { useI18n, I18nContext, LANGUAGES, captureInviteLanguage, hasSavedLanguage, initialLanguage, storageKey, takeInviteLanguage, translate, type I18n, type Language } from "./core";

const isLanguage = (v: unknown): v is Language => v === "en" || v === "es";

/** `userId` is the signed-in person (omit it where nobody is signed in). A different person gets a fresh provider (own state, own cache entry, own browser key): language never carries over from one person to the next. */
export function LanguageProvider({ api, userId, children }: { api?: AwsApiClient | undefined; userId?: string | null | undefined; children: ReactNode }) {
  return <PersonLanguage key={userId ?? "nobody"} api={api} userId={userId ?? null}>{children}</PersonLanguage>;
}

function PersonLanguage({ api, userId, children }: { api?: AwsApiClient | undefined; userId: string | null; children: ReactNode }) {
  const [language, setState] = useState<Language>(() => { if (!userId) captureInviteLanguage(); return initialLanguage(userId); });
  const remote = useQuery({ queryKey: ["my-language", userId], enabled: !!api, retry: false, staleTime: Infinity, queryFn: () => api!.get<{ language: Language | null }>("/v1/me/language") });
  const adopted = useRef(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const remember = useCallback((next: Language) => { try { localStorage.setItem(storageKey(userId), next); } catch { /* ignore */ } }, [userId]);
  useEffect(() => {
    if (adopted.current || !remote.isSuccess) return;
    adopted.current = true;
    const server = remote.data?.language;
    const invited = takeInviteLanguage();     // always consumed here, so it can never be adopted by a later person
    if (isLanguage(server)) { setState(server); remember(server); }
    else if (hasSavedLanguage(userId) && api) void api.post("/v1/me/language", { language: initialLanguage(userId) }).catch(() => undefined);     // first time: keep what THIS person already chose on this browser
    else { if (invited) { setState(invited); remember(invited); if (api) void api.post("/v1/me/language", { language: invited }).catch(() => undefined); } }   // first sign-in from an invitation: the language its sender chose
  }, [remote.isSuccess, remote.data, api, userId, remember]);
  useEffect(() => { document.documentElement.lang = language === "es" ? "es-US" : "en-US"; }, [language]);
  const setLanguage = useCallback((next: Language) => {
    setState(next);
    remember(next);
    setSaveFailed(false);
    if (api) void api.post("/v1/me/language", { language: next }).catch(() => setSaveFailed(true));
  }, [api, remember]);
  const value = useMemo<I18n>(() => ({ language, setLanguage, t: (key, vars) => translate(language, key, vars), locale: language === "es" ? "es-US" : "en-US", saveFailed }), [language, setLanguage, saveFailed]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

/** The compact EN | ES switch. A radio group, so a screen reader announces the choice. */
export function LanguageSwitch({ className, quiet = false }: { className?: string | undefined; quiet?: boolean }) {
  const { language, setLanguage, t, saveFailed } = useI18n();
  return (
    <>
    <div role="radiogroup" aria-label={t("lang.label")} className={className ?? (quiet ? "inline-flex gap-4 text-[15px]" : "inline-flex overflow-hidden rounded-lg border border-slate-300 bg-white text-sm")}>
      {LANGUAGES.map((l) => (
        <button key={l.code} type="button" role="radio" aria-checked={language === l.code} lang={l.code} onClick={() => setLanguage(l.code)}
          className={quiet
            ? `min-h-11 min-w-11 focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[#6C75FC] ${language === l.code ? "font-bold text-[#001676]" : "text-[#545B73]"}`
            : `min-h-11 px-3 font-medium ${language === l.code ? "bg-violet-800 text-white" : "text-slate-700"}`}>
          {quiet && language === l.code ? <span className="border-b-2 border-[#001676] pb-0.5">{l.label}</span> : l.label}
        </button>
      ))}
    </div>
    {saveFailed ? <p role="status" className="mt-1 text-xs text-amber-900">{t("cg.lang.saveFail")}</p> : null}
    </>
  );
}
