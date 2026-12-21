// Caregiver Portal shell and non-visit screens: ONE small adapter over the shared language framework (`@/i18n`), not a second system.
// Several of these pages are shared between caregivers and agency staff. Agency Staff and Management stay English-only, so the app's own words are
// translated ONLY when the signed-in person is using the caregiver view; everyone else gets the English catalogue text, whatever their saved language.
import { useOptionalOrganization } from "@/providers/organization-provider";
import { translate, useI18n, type I18n } from "@/i18n/core";
import { viewKind } from "./aws-workspace";

/** True only for the caregiver view (not for staff or management, even one who also manages their own availability). */
export function useCaregiverView(): boolean {
  // A control used outside the signed-in workspace (a stand-alone widget or test) is not the caregiver view; answer English there rather than throw.
  const org = useOptionalOrganization();
  return org ? viewKind(org.role) === "CAREGIVER" : false;
}

export interface CgI18n { t: I18n["t"]; cg: boolean; language: I18n["language"]; locale: string }

/** `t` answers in the caregiver's language in the caregiver view and in English everywhere else. Pass `active` to narrow it further (for example, a caregiver-only mode of a shared page). */
export function useCgT(active: boolean = true): CgI18n {
  const cg = useCaregiverView() && active;
  const i18n = useI18n();
  if (cg) return { t: i18n.t, cg, language: i18n.language, locale: i18n.locale };
  return { t: (key, vars) => translate("en", key, vars), cg, language: "en", locale: "en-US" };
}
