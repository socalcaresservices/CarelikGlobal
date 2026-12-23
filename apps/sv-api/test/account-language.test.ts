// Owner decision 2026-12-22: the recipient's English/Spanish preference is stored on their sign-in and used by the invitation and the password-reset email.
// Cognito security is untouched: only the standard `locale` attribute and ClientMetadata are used. SYNTHETIC values only.
import { describe, expect, it } from "vitest";
import { createCustomMessageHandler, type CustomMessageEvent } from "../src/custom-message-handler";
import { createIdentityHandler } from "../src/identity-handler";
import { lambdaIdentityAdmin, MemoryIdentityAdmin } from "../src/identity";

const COMPANY = { companyName: "SoCal Care Services", signInUrl: "https://app.example.invalid", supportEmail: "help@example.invalid" };
const SUB = "0f0e0d0c-1111-4222-8333-444455556666";
const ev = (source: string, o: { metadata?: Record<string, string>; locale?: string } = {}): CustomMessageEvent => ({
  triggerSource: source,
  request: { userAttributes: { email: "person@example.invalid", ...(o.locale ? { locale: o.locale } : {}) }, codeParameter: "{####}", usernameParameter: "{username}", ...(o.metadata ? { clientMetadata: o.metadata } : {}) },
  response: { smsMessage: null, emailMessage: null, emailSubject: null },
});
const h = createCustomMessageHandler(COMPANY, () => {});
function fakeCognito() { const sent: { name: string; input: Record<string, any> }[] = []; return { sent, client: { send: async (c: any) => { sent.push({ name: c.constructor.name, input: c.input }); return { User: { Attributes: [{ Name: "sub", Value: SUB }] } }; } } }; }

describe("custom message language", () => {
  it("the invitation uses the language its sender chose, keeps Cognito's two placeholders, and its link carries ?lang=", async () => {
    const out = await h(ev("CustomMessage_AdminCreateUser", { metadata: { language: "es" } }));
    expect(out.response!.emailSubject).toBe("SoCal Care Services te invita a Ogevia");
    const html = out.response!.emailMessage!;
    expect(html).toContain('<html lang="es">'); expect(html).toContain("Tu acceso está listo"); expect(html).toContain("{username}");
    expect(html.split("{####}").length).toBe(2);
    expect(html).toContain("https://app.example.invalid?lang=es");
  });
  it("a password reset uses the person's saved language (locale), and English only when it is genuinely unknown", async () => {
    const es = await h(ev("CustomMessage_ForgotPassword", { locale: "es" }));
    expect(es.response!.emailSubject).toBe("Restablece tu contraseña de SoCal Care Services");
    expect(es.response!.emailMessage).toContain("Restablece tu contraseña"); expect(es.response!.emailMessage!.split("{####}").length).toBe(2);
    for (const unknown of [undefined, "", "fr", "es-MX-x".slice(0, 0)]) {
      const en = await h(ev("CustomMessage_ForgotPassword", unknown === undefined ? {} : { locale: unknown }));
      expect(en.response!.emailSubject).toBe("Reset your SoCal Care Services password");
    }
    expect((await h(ev("CustomMessage_ForgotPassword", { locale: "es-US" }))).response!.emailSubject).toBe("Restablece tu contraseña de SoCal Care Services");   // a regional tag still means Spanish
  });
  it("an invitation resend with no language chosen follows the language already stored on the sign-in; with none it is English and the link has no ?lang=", async () => {
    expect((await h(ev("CustomMessage_AdminCreateUser", { locale: "es" }))).response!.emailSubject).toBe("SoCal Care Services te invita a Ogevia");
    const plain = await h(ev("CustomMessage_AdminCreateUser"));
    expect(plain.response!.emailSubject).toBe("You're invited to SoCal Care Services on Ogevia");
    expect(plain.response!.emailMessage).not.toContain("?lang=");
  });
});

describe("identity Lambda language", () => {
  it("an invitation stores the chosen language on the sign-in (locale) and sends it to the message trigger; no password or other attribute is added", async () => {
    const c = fakeCognito(); const id = createIdentityHandler(c.client as never, "us-west-2_TEST", () => {});
    expect(await id({ action: "invite", email: "p@example.test", language: "es" })).toEqual({ ok: true, sub: SUB, existingAccount: false });
    expect(c.sent[0]!.input).toEqual({
      UserPoolId: "us-west-2_TEST", Username: "p@example.test", DesiredDeliveryMediums: ["EMAIL"],
      UserAttributes: [{ Name: "email", Value: "p@example.test" }, { Name: "email_verified", Value: "true" }, { Name: "locale", Value: "es" }],
      ClientMetadata: { language: "es" },
    });
  });
  it("an unknown or unsupported language is not stored and not sent (the message is then English)", async () => {
    const c = fakeCognito(); const id = createIdentityHandler(c.client as never, "us-west-2_TEST", () => {});
    await id({ action: "invite", email: "p@example.test", language: "fr" as never });
    expect(c.sent[0]!.input).not.toHaveProperty("ClientMetadata");
    expect(JSON.stringify(c.sent[0]!.input.UserAttributes)).not.toContain("locale");
  });
  it("set_language writes only locale, only en or es, addressed by sub", async () => {
    const c = fakeCognito(); const id = createIdentityHandler(c.client as never, "us-west-2_TEST", () => {});
    expect(await id({ action: "set_language", sub: SUB, language: "es" })).toEqual({ ok: true });
    expect(c.sent[0]!.name).toBe("AdminUpdateUserAttributesCommand");
    expect(c.sent[0]!.input).toEqual({ UserPoolId: "us-west-2_TEST", Username: SUB, UserAttributes: [{ Name: "locale", Value: "es" }] });
    expect(await id({ action: "set_language", sub: SUB, language: "de" as never })).toEqual({ ok: false, error: "invalid_request" });
    expect(await id({ action: "set_language", sub: "someone@example.test", language: "es" })).toEqual({ ok: false, error: "invalid_request" });
    expect(c.sent).toHaveLength(1);
  });
  it("the API-side admin passes the language through, and the in-memory stand-in records it", async () => {
    const seen: unknown[] = [];
    const admin = lambdaIdentityAdmin(async (r) => { seen.push(r); return r.action === "invite" ? { ok: true, sub: SUB, existingAccount: false } : { ok: true }; });
    await admin.invite("p@example.test", undefined, "es"); await admin.setLanguage(SUB, "en"); await admin.resend("p@example.test");
    expect(seen).toEqual([{ action: "invite", email: "p@example.test", language: "es" }, { action: "set_language", sub: SUB, language: "en" }, { action: "resend", email: "p@example.test" }]);
    const mem = new MemoryIdentityAdmin(); await mem.invite("q@example.test", undefined, "es");
    expect(mem.calls[0]).toMatchObject({ action: "invite", language: "es" });
  });
});
