// Caregiver-facing failure text. The app's own sentence is shown in the caregiver's language. In Spanish the server's English detail (it comes from the
// office system and is not translated) is kept after it, so the evidence for support is not lost and no English sentence is passed off as Spanish.
import type { MessageKey } from "@/i18n/en";
import type { Language } from "@/i18n/core";

type T = (key: MessageKey, vars?: Record<string, string | number>) => string;

export function serverDetail(cause: unknown): string | null {
  return cause && typeof cause === "object" && "message" in cause && typeof (cause as { message: unknown }).message === "string" && (cause as { message: string }).message.trim()
    ? (cause as { message: string }).message.trim()
    : null;
}

export function isNetworkFailure(cause: unknown): boolean {
  return cause instanceof TypeError || /failed to fetch|networkerror|load failed|network request failed/i.test(serverDetail(cause) ?? "");
}

/** English: the server's own message (unchanged behaviour). Spanish: the translated fallback (or the connection sentence) plus the original detail. */
export function localizedFailure(cause: unknown, fallback: string, t: T, language: Language): string {
  const detail = serverDetail(cause);
  if (language !== "es") return detail ?? fallback;
  const lead = isNetworkFailure(cause) ? t("cg.err.network") : fallback;
  return detail && !isNetworkFailure(cause) && detail !== fallback ? `${lead} ${t("cg.err.detail", { detail })}` : lead;
}
