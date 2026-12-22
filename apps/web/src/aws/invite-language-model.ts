export type InviteLanguage = "" | "en" | "es";
export const inviteLanguageBody = (v: InviteLanguage): { language?: "en" | "es" } => (v ? { language: v } : {});
