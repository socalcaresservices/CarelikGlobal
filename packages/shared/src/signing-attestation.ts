// The wording a family signer accepts when signing a completed visit in the Parent Portal (R64, R66). ONE function renders it for both the screen and the server:
// the server stores the exact rendered text with the signature, so what was accepted is preserved word for word, in the language the signer used. The version tag pins the template.
// Names, service and times are the visit's own records and are never translated. Spanish is US Spanish; the template needs bilingual human review before release.
export type AttestationLanguage = "en" | "es";
export const PORTAL_ATTESTATION_VERSION = "portal-signing-v1";

export interface AttestationVisit { caregiverName: string | null; serviceName: string; timeIn: string; timeOut: string | null; timezone: string }

const LOCALE: Record<AttestationLanguage, string> = { en: "en-US", es: "es-US" };

export function renderPortalAttestation(language: AttestationLanguage, v: AttestationVisit): string {
  const locale = LOCALE[language];
  const date = new Date(v.timeIn).toLocaleDateString(locale, { weekday: "long", year: "numeric", month: "long", day: "numeric", timeZone: v.timezone });
  const clock = (iso: string) => new Date(iso).toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit", timeZone: v.timezone });
  const start = clock(v.timeIn);
  const end = v.timeOut ? clock(v.timeOut) : null;
  if (language === "es") {
    const who = v.caregiverName ?? "la persona cuidadora";
    return `Confirmo que ${who} brindó ${v.serviceName} el ${date}${end ? `, de ${start} a ${end}` : `, a partir de las ${start}`}. Estos datos son correctos.`;
  }
  const who = v.caregiverName ?? "the caregiver";
  return `I confirm that ${who} provided ${v.serviceName} on ${date}${end ? ` from ${start} to ${end}` : ` starting at ${start}`}. These details are correct.`;
}
