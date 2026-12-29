import { Fragment, useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Button, Card } from "@carelik/ui";
import { useAwsApi } from "./aws-workspace";
import { AwsProtectedRoute } from "./aws-auth-pages";
import { useI18n } from "@/i18n/core";
import { localizedFailure } from "@/lib/localized-failure";
import { HelpLine } from "./ui/help-line";

/**
 * The caregiver's side of "Change sign-in email" (release switch `caregiverSignIn`, migration 0127). The link in the NEW inbox carries a one-time token in the address fragment. The token is
 * moved into session storage and removed from the address bar at once; the caregiver signs in with the CURRENT login (the app sends them to sign-in and back), then confirms. The server
 * accepts the token only for the person it was issued for. Nothing changes until Confirm is pressed.
 */
const STORAGE = "ogevia.signinEmailChange";
const TOKEN = /^[0-9a-f]{64}$/i;
const LIFETIME_MS = 30 * 60 * 1000;
const read = (): string | null => {
  try { const v = JSON.parse(sessionStorage.getItem(STORAGE) ?? "null"); return v && v.expires > Date.now() && TOKEN.test(v.token) ? (v.token as string) : null; } catch { return null; }
};

export function VerifySigninEmailGate({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const token = window.location.hash.slice(1);
    if (window.location.pathname === "/verify-signin-email" && token) {
      try { sessionStorage.removeItem(STORAGE); if (TOKEN.test(token)) sessionStorage.setItem(STORAGE, JSON.stringify({ token, expires: Date.now() + LIFETIME_MS })); } catch { /* Without session storage the link cannot be completed. */ }
      window.history.replaceState(window.history.state, "", "/verify-signin-email");
    }
    setReady(true);
  }, []);
  return ready ? <AwsProtectedRoute>{children}</AwsProtectedRoute> : null;
}

/** The sentence with the email address in bold, wherever the language puts it. */
const withBold = (text: string, bold: string): ReactNode => (bold && text.includes(bold) ? text.split(bold).flatMap((part, i, all) => (i < all.length - 1 ? [<Fragment key={i}>{part}</Fragment>, <strong key={`b${i}`}>{bold}</strong>] : [<Fragment key={i}>{part}</Fragment>])) : text);
type Peek = { valid: boolean; agencyName?: string | null; newEmail?: string | null };
export function VerifySigninEmailPage() {
  const api = useAwsApi();
  const { t, language } = useI18n();
  const [token] = useState(read);
  const [peek, setPeek] = useState<{ loading: boolean; value: Peek | null; error: string | null }>({ loading: !!token, value: null, error: null });
  const [done, setDone] = useState<{ busy: boolean; ok: boolean; error: string | null }>({ busy: false, ok: false, error: null });
  useEffect(() => {
    if (!token) return;
    let live = true;
    api.get<Peek>(`/v1/me/signin-email/${token}`).then((value) => live && setPeek({ loading: false, value, error: null }))
      .catch((cause) => live && setPeek({ loading: false, value: null, error: localizedFailure(cause, t("cg.vse.checkFail"), t, language) }));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the language only changes how an error is worded
  }, [api, token]);
  const cannot = (text: string) => (
    <Card><p role="alert" className="text-sm text-slate-900">{text}</p><p className="mt-2 text-sm"><Link to="/" className="font-semibold underline">{t("cg.vse.goHome")}</Link></p></Card>
  );
  return (
    <div className="mx-auto max-w-md space-y-3 py-4" data-testid="verify-signin-email">
      <h1 className="text-xl font-bold tracking-tight text-og-ink">{t("cg.vse.title")}</h1>
      {done.ok ? (
        <Card><p role="status" className="text-sm text-slate-900">{withBold(t("cg.vse.done", { email: peek.value?.newEmail ?? "" }), peek.value?.newEmail ?? "")}</p>
          <p className="mt-2 text-sm"><Link to="/login" className="font-semibold underline">{t("cg.vse.signAgain")}</Link></p></Card>
      ) : !token ? cannot(t("cg.vse.expired"))
        : peek.loading ? <Card><p className="text-sm text-slate-700">{t("cg.vse.checking")}</p></Card>
        : peek.error ? cannot(peek.error)
        : !peek.value?.valid ? cannot(t("cg.vse.invalid"))
        : (
          <Card>
            <p className="text-sm text-slate-900">{withBold(t("cg.vse.changing", { agency: peek.value.agencyName ?? t("cg.vse.agency"), email: peek.value.newEmail ?? "" }), peek.value.newEmail ?? "")}</p>
            <HelpLine>{t("cg.vse.same")}</HelpLine>
            <div className="mt-3"><Button type="button" disabled={done.busy} onClick={async () => {
              setDone({ busy: true, ok: false, error: null });
              try { await api.post(`/v1/me/signin-email/${token}/confirm`, {}); try { sessionStorage.removeItem(STORAGE); } catch { /* nothing to clear */ } setDone({ busy: false, ok: true, error: null }); }
              catch (cause) { setDone({ busy: false, ok: false, error: localizedFailure(cause, t("cg.vse.confirmFail"), t, language) }); }
            }}>{done.busy ? t("cg.vse.confirming") : t("cg.vse.confirm")}</Button></div>
            {done.error ? <p role="alert" className="mt-2 text-sm text-red-700">{done.error}</p> : null}
          </Card>
        )}
    </div>
  );
}
