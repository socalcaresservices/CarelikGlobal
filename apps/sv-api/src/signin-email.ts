// The "confirm your new sign-in email" message (0127). It goes ONLY to the new address, carries one link and nothing else: no caregiver name, client, schedule or old address.
// The link proves the new address is reachable before the login is switched. Used once; stops working after the date shown.
import type { ComposedEmail } from "./signature-email";

export interface SigninEmailInput { readonly agencyName: string; readonly url: string; readonly expiresAt: Date }
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const day = (d: Date) => d.toLocaleDateString("en-US", { month: "2-digit", day: "2-digit", year: "numeric", timeZone: "UTC" });

export function composeSigninEmail(input: SigninEmailInput): ComposedEmail {
  const when = day(input.expiresAt);
  const agency = input.agencyName.replace(/[\r\n]+/g, " ").slice(0, 120);
  const lines = [
    `${agency} is changing the email you use to sign in to Ogevia to this address.`,
    `To confirm it, open this link: ${input.url}`,
    `The link works once and stops working after ${when}. Until you confirm, nothing changes and you keep signing in as you do now.`,
    "If you were not expecting this message, do not open the link; please contact your agency.",
  ];
  const html = `<!doctype html><html lang="en"><body style="font-family:Arial,Helvetica,sans-serif;color:#1d2a2e;line-height:1.5;max-width:560px">`
    + `<p style="font-size:18px;font-weight:700">Confirm your new sign-in email</p>`
    + `<p>${esc(agency)} is changing the email you use to sign in to Ogevia to this address.</p>`
    + `<p>To confirm it, open this link: <a href="${esc(input.url)}">${esc(input.url)}</a></p>`
    + `<p>The link works once and stops working after ${esc(when)}. Until you confirm, nothing changes and you keep signing in as you do now.</p>`
    + `<p style="color:#556">If you were not expecting this message, do not open the link; please contact your agency.</p></body></html>`;
  return { subject: "Confirm your new Ogevia sign-in email", text: lines.join("\n\n"), html };
}
