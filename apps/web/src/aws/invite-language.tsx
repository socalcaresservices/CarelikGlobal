// Language of an invitation, chosen by the person sending it BEFORE the invitee first signs in. Stored on the invitee's sign-in (Cognito `locale`) and carried in the invitation
// link, so the invitation email, the first sign-in screen and later account emails (password reset) use it. "Not chosen" is English; nothing is guessed from a name or address.
export type InviteLanguage = "" | "en" | "es";
export const inviteLanguageBody = (v: InviteLanguage): { language?: "en" | "es" } => (v ? { language: v } : {});

export function InviteLanguageSelect({ value, onChange, id }: { value: InviteLanguage; onChange: (v: InviteLanguage) => void; id: string }) {
  return (
    <label className="block text-sm font-medium text-slate-800" htmlFor={id}>
      Invitation language
      <select id={id} value={value} onChange={(e) => onChange(e.target.value as InviteLanguage)} className="mt-1 block min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 md:min-h-9">
        <option value="">Not chosen (English)</option>
        <option value="en">English</option>
        <option value="es">Español (Spanish)</option>
      </select>
      <span className="mt-0.5 block text-xs font-normal text-slate-600">Used for the invitation email, the first sign-in screen and later account emails. The person can change it after signing in.</span>
    </label>
  );
}
