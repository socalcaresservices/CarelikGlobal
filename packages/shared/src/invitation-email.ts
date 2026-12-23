/**
 * Branded sign-in invitation email (Phase 7.2). A pure renderer: no network, no AWS calls, no personal data.
 *
 * Cognito sends the invitation (AdminCreateUser / resend). Cognito fills exactly two placeholders in the body: {username} (the person's email,
 * because the pool uses email as the username) and {####} (the temporary password). Everything else here is fixed at deploy time, so one pool
 * means one brand per deployment. Per-office branding needs a Cognito "custom message" trigger and is NOT BUILT; `office` is accepted so the
 * same renderer can serve that trigger later (see docs/stabilization/feature-readiness.md and branded-invitation-emails.md).
 *
 * Email-client rules followed: table layout, inline styles, 600 px max width with a narrow-screen media query, bulletproof button, no scripts,
 * no remote CSS, the only remote asset is the optional logo (https), and a plain-text fallback line under the button.
 */
export interface InvitationBranding {
  /** Shown in the subject, header and footer, e.g. "SoCal Care Services". */
  readonly companyName: string;
  /** Optional https logo URL (max 200 px wide). Without it the company name is shown as text. */
  readonly logoUrl?: string;
  /** Header and button colour, #RRGGBB. Default is a dark teal with 4.5:1 contrast against white text. */
  readonly accentColor?: string;
  /** Where the person signs in (the app address). Shown as the button target and as visible text. */
  readonly signInUrl: string;
  /** Optional help address shown in the footer (display only; this is not the sender). */
  readonly supportEmail?: string;
  /** Optional office name and colour (the future per-office trigger); shown as a small line under the header. */
  readonly office?: { readonly name: string; readonly color?: string };
}

/** The two languages the app speaks. An unknown or unsupported value is English: it is never guessed from a name or an address. */
export type EmailLanguage = "en" | "es";
export const emailLanguageOf = (v: unknown): EmailLanguage | null => { const x = typeof v === "string" ? v.trim().toLowerCase().slice(0, 2) : ""; return x === "es" ? "es" : x === "en" ? "en" : null; };

interface Copy {
  subject: (company: string) => string; title: string; intro: (company: string) => string; userLabel: string; passLabel: string; expiry: string; button: string; fallback: (url: string) => string; help: (mail: string) => string;
  footer: (company: string) => string; text: (company: string, url: string) => string;
  resetTitle: string; resetBody: (company: string) => string; resetNote: string; resetFooter: (company: string) => string; resetSubject: (company: string) => string; resetText: (company: string) => string;
}
const COPY: Record<EmailLanguage, Copy> = {
  en: {
    subject: (c) => `You're invited to ${c} on Ogevia`, title: "Your sign-in is ready", intro: (c) => `${c} has invited you to Ogevia, where you see your schedule and record your visits.`,
    userLabel: "Your sign-in name", passLabel: "Your temporary password", expiry: "It works once and expires in 7 days. You will choose your own password the first time you sign in.", button: "Sign in to Ogevia",
    fallback: (u) => `If the button does not work, open this address: ${u}`, help: (m) => `Need help? Write to ${m}.`,
    footer: (c) => `You received this because ${c} created a sign-in for you. If you were not expecting it, do not use the password; tell ${c}.`,
    text: (c, u) => `${c} has invited you to Ogevia.\nSign-in name: ${COGNITO_USERNAME}\nTemporary password: ${COGNITO_PASSWORD} (works once; expires in 7 days)\nSign in: ${u}`,
    resetTitle: "Reset your password", resetBody: (c) => `Someone asked to reset the password for your ${c} sign-in on Ogevia. Enter this code on the reset page:`,
    resetNote: "The code works for a short time. If you did not ask for this, ignore this email: your password has not changed.",
    resetFooter: (c) => `You received this because a password reset was requested for your ${c} sign-in. ${c} will never ask you for this code.`,
    resetSubject: (c) => `Reset your ${c} password`, resetText: (c) => `Your ${c} password reset code is ${COGNITO_PASSWORD}. If you did not ask for it, ignore this email.`,
  },
  es: {
    subject: (c) => `${c} te invita a Ogevia`, title: "Tu acceso está listo", intro: (c) => `${c} te ha invitado a Ogevia, donde ves tu horario y registras tus visitas.`,
    userLabel: "Tu nombre de acceso", passLabel: "Tu contraseña temporal", expiry: "Funciona una sola vez y vence en 7 días. Elegirás tu propia contraseña la primera vez que inicies sesión.", button: "Iniciar sesión en Ogevia",
    fallback: (u) => `Si el botón no funciona, abre esta dirección: ${u}`, help: (m) => `¿Necesitas ayuda? Escribe a ${m}.`,
    footer: (c) => `Recibiste este mensaje porque ${c} creó un acceso para ti. Si no lo esperabas, no uses la contraseña y avisa a ${c}.`,
    text: (c, u) => `${c} te ha invitado a Ogevia.\nNombre de acceso: ${COGNITO_USERNAME}\nContraseña temporal: ${COGNITO_PASSWORD} (funciona una vez; vence en 7 días)\nInicia sesión: ${u}`,
    resetTitle: "Restablece tu contraseña", resetBody: (c) => `Alguien pidió restablecer la contraseña de tu acceso a ${c} en Ogevia. Escribe este código en la página de restablecimiento:`,
    resetNote: "El código funciona por poco tiempo. Si tú no lo pediste, ignora este mensaje: tu contraseña no ha cambiado.",
    resetFooter: (c) => `Recibiste este mensaje porque se pidió restablecer la contraseña de tu acceso a ${c}. ${c} nunca te pedirá este código.`,
    resetSubject: (c) => `Restablece tu contraseña de ${c}`, resetText: (c) => `Tu código para restablecer la contraseña de ${c} es ${COGNITO_PASSWORD}. Si no lo pediste, ignora este mensaje.`,
  },
};

export interface RenderedInvitationEmail { readonly subject: string; readonly html: string; readonly text: string }

export const COGNITO_USERNAME = "{username}";
export const COGNITO_PASSWORD = "{####}";
const DEFAULT_ACCENT = "#0f5f66";
const HEX = /^#[0-9a-fA-F]{6}$/;

const esc = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

/** Throws a plain error naming the field (never the value of a secret: there are none here). */
export function validateBranding(b: InvitationBranding): void {
  if (!b.companyName.trim() || b.companyName.length > 60) throw new Error("invitation email: companyName must be 1 to 60 characters");
  if (/[\r\n{}]/.test(b.companyName) || (b.office && /[\r\n{}]/.test(b.office.name))) throw new Error("invitation email: names must not contain line breaks or braces (they would break Cognito's placeholders)");
  if (b.accentColor !== undefined && !HEX.test(b.accentColor)) throw new Error("invitation email: accentColor must be #RRGGBB");
  if (b.office?.color !== undefined && !HEX.test(b.office.color)) throw new Error("invitation email: office colour must be #RRGGBB");
  if (!/^https:\/\/[^\s"'<>{}]+$/.test(b.signInUrl)) throw new Error("invitation email: signInUrl must be an https address");
  if (b.logoUrl !== undefined && !/^https:\/\/[^\s"'<>{}]+$/.test(b.logoUrl)) throw new Error("invitation email: logoUrl must be an https address");
  if (b.supportEmail !== undefined && !/^[^\s@<>"{}]+@[^\s@<>"{}]+\.[^\s@<>"{}]+$/.test(b.supportEmail)) throw new Error("invitation email: supportEmail is not an email address");
}

export function renderInvitationEmail(b: InvitationBranding, language: EmailLanguage = "en"): RenderedInvitationEmail {
  validateBranding(b);
  const c = COPY[language];
  const accent = b.accentColor ?? DEFAULT_ACCENT;
  const company = esc(b.companyName);
  const url = esc(b.signInUrl);
  const subject = c.subject(b.companyName);
  const header = b.logoUrl
    ? `<img src="${esc(b.logoUrl)}" alt="${company}" width="160" style="display:block;border:0;max-width:160px;height:auto;margin:0 auto">`
    : `<span style="font-size:22px;font-weight:700;color:#ffffff">${company}</span>`;
  const office = b.office ? `<tr><td style="padding:6px 24px;background:${esc(b.office.color ?? accent)};color:#ffffff;font-size:13px;text-align:center">${esc(b.office.name)}</td></tr>` : "";
  const help = b.supportEmail ? `<p style="margin:12px 0 0">${c.help(esc(b.supportEmail))}</p>` : "";
  const html = `<!doctype html>
<html lang="${language}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light"><title>${esc(subject)}</title>
<style>@media only screen and (max-width:480px){.wrap{width:100% !important}.pad{padding:20px 16px !important}.btn a{display:block !important}}</style></head>
<body style="margin:0;padding:0;background:#f3f5f6;font-family:Arial,Helvetica,sans-serif;color:#1d2a2e">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f5f6"><tr><td align="center" style="padding:16px 8px">
<table role="presentation" class="wrap" width="600" cellpadding="0" cellspacing="0" style="width:600px;max-width:100%;background:#ffffff;border-radius:8px;overflow:hidden">
<tr><td align="center" style="background:${esc(accent)};padding:20px 24px">${header}</td></tr>${office}
<tr><td class="pad" style="padding:28px 32px;font-size:16px;line-height:1.5">
<h1 style="margin:0 0 12px;font-size:22px;line-height:1.3;color:#1d2a2e">${c.title}</h1>
<p style="margin:0 0 12px">${c.intro(company)}</p>
<p style="margin:0 0 4px"><strong>${c.userLabel}</strong><br>${COGNITO_USERNAME}</p>
<p style="margin:12px 0 4px"><strong>${c.passLabel}</strong><br><span style="font-family:Consolas,Menlo,monospace;font-size:18px;letter-spacing:1px">${COGNITO_PASSWORD}</span></p>
<p style="margin:12px 0 20px;font-size:14px;color:#4a5a5f">${c.expiry}</p>
<table role="presentation" class="btn" cellpadding="0" cellspacing="0"><tr><td style="background:${esc(accent)};border-radius:6px"><a href="${url}" style="display:inline-block;padding:14px 28px;color:#ffffff;font-size:16px;font-weight:700;text-decoration:none">${c.button}</a></td></tr></table>
<p style="margin:16px 0 0;font-size:13px;color:#4a5a5f">${c.fallback(url)}</p>
${help}
</td></tr>
<tr><td style="padding:16px 32px;background:#f3f5f6;font-size:12px;line-height:1.5;color:#4a5a5f">${c.footer(company)}</td></tr>
</table></td></tr></table></body></html>`;
  const text = c.text(b.companyName, b.signInUrl);
  return { subject, html, text };
}

/** Cognito fills the reset code placeholder in the password-reset message. */
export function renderPasswordResetEmail(b: InvitationBranding, language: EmailLanguage = "en"): RenderedInvitationEmail {
  validateBranding(b);
  const c = COPY[language];
  const base = renderInvitationEmail(b, language);
  const accent = b.accentColor ?? DEFAULT_ACCENT;
  const company = esc(b.companyName);
  // Reuse the invitation frame (header, office line, footer) and swap the body, so one place owns the look.
  const headerEnd = base.html.indexOf('<tr><td class="pad"');
  const footerStart = base.html.indexOf("<tr><td style=\"padding:16px 32px;background:#f3f5f6");
  if (headerEnd < 0 || footerStart < 0) throw new Error("invitation email: template frame not found");
  const body = `<tr><td class="pad" style="padding:28px 32px;font-size:16px;line-height:1.5">
<h1 style="margin:0 0 12px;font-size:22px;line-height:1.3;color:#1d2a2e">${c.resetTitle}</h1>
<p style="margin:0 0 12px">${c.resetBody(company)}</p>
<p style="margin:12px 0 4px"><span style="font-family:Consolas,Menlo,monospace;font-size:24px;letter-spacing:2px;font-weight:700;color:${esc(accent)}">${COGNITO_PASSWORD}</span></p>
<p style="margin:12px 0 0;font-size:14px;color:#4a5a5f">${c.resetNote}</p>
</td></tr>
`;
  const footer = `<tr><td style="padding:16px 32px;background:#f3f5f6;font-size:12px;line-height:1.5;color:#4a5a5f">${c.resetFooter(company)}</td></tr>
</table></td></tr></table></body></html>`;
  const html = base.html.slice(0, headerEnd) + body + footer;
  return { subject: c.resetSubject(b.companyName), html, text: c.resetText(b.companyName) };
}

/** The reset message must contain the code placeholder exactly once (and no username placeholder is required). */
export function assertCognitoResetTemplate(t: RenderedInvitationEmail): void {
  if (t.subject.length > 140) throw new Error("invitation email: subject is longer than Cognito allows (140)");
  if (t.html.length > 20000) throw new Error("invitation email: body is longer than Cognito allows (20000)");
  if (t.html.split(COGNITO_PASSWORD).length !== 2) throw new Error(`invitation email: the body must contain ${COGNITO_PASSWORD} exactly once`);
}

/**
 * Office look for one invitation, passed by the API as Cognito ClientMetadata (all values strings). Anything malformed is dropped, never an error:
 * the invitation then simply uses the company look.
 */
export interface OfficeLook { readonly officeName?: string; readonly officeColor?: string; readonly officeLogoUrl?: string; readonly officeSupportEmail?: string }
export const OFFICE_LOOK_KEYS = ["officeName", "officeColor", "officeLogoUrl", "officeSupportEmail"] as const;
export function sanitizeOfficeLook(raw: unknown): OfficeLook {
  const out: Record<string, string> = {};
  if (typeof raw !== "object" || raw === null) return out;
  const m = raw as Record<string, unknown>;
  const str = (k: string) => (typeof m[k] === "string" ? (m[k] as string).trim() : "");
  const name = str("officeName"); if (name && name.length <= 60 && !/[\r\n{}<>]/.test(name)) out.officeName = name;
  const color = str("officeColor"); if (HEX.test(color)) out.officeColor = color;
  const logo = str("officeLogoUrl"); if (logo.length <= 300 && /^https:\/\/[^\s"'<>{}]+$/.test(logo)) out.officeLogoUrl = logo;
  const mail = str("officeSupportEmail"); if (mail.length <= 254 && /^[^\s@<>"{}]+@[^\s@<>"{}]+\.[^\s@<>"{}]+$/.test(mail)) out.officeSupportEmail = mail;
  return out;
}
/** Company look plus the office's, where the office has one: its colour, logo and help address replace the company's; its name shows under the header. */
export function brandingWithOffice(company: InvitationBranding, look: OfficeLook): InvitationBranding {
  return {
    ...company,
    ...(look.officeColor ? { accentColor: look.officeColor } : {}),
    ...(look.officeLogoUrl ? { logoUrl: look.officeLogoUrl } : {}),
    ...(look.officeSupportEmail ? { supportEmail: look.officeSupportEmail } : {}),
    ...(look.officeName ? { office: { name: look.officeName, ...(look.officeColor ? { color: look.officeColor } : {}) } } : {}),
  };
}

/** The Cognito message-template limits (documented: subject up to 140 chars, body up to 20,000, and both placeholders required). */
export function assertCognitoTemplate(t: RenderedInvitationEmail): void {
  if (t.subject.length > 140) throw new Error("invitation email: subject is longer than Cognito allows (140)");
  if (t.html.length > 20000) throw new Error("invitation email: body is longer than Cognito allows (20000)");
  for (const p of [COGNITO_USERNAME, COGNITO_PASSWORD]) if (!t.html.includes(p)) throw new Error(`invitation email: the body must contain ${p}`);
  if (t.html.split(COGNITO_PASSWORD).length !== 2) throw new Error("invitation email: the temporary password placeholder must appear exactly once");
}
