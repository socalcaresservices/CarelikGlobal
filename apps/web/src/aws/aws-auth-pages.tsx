import { useEffect, useRef, useState, type PropsWithChildren } from "react";
import { Navigate, useLocation, useNavigate } from "react-router-dom";
import { isAuthError, useAuth } from "@carelik/auth";
import { Button, Card } from "@carelik/ui";
import { EnvironmentBanner } from "./environment-marker";
import { LanguageSwitch } from "@/i18n";
import { useI18n } from "@/i18n/core";
import { localizedFailure } from "@/lib/localized-failure";

/** The environment band sits above every sign-in screen (TEST and not-verified builds; production shows none). */
function Centered({ children }: PropsWithChildren) {
  return (
    <div className="flex min-h-screen flex-col bg-white">
      <EnvironmentBanner />
      <div className="flex flex-1 items-center justify-center px-4">{children}</div>
    </div>
  );
}

function fromPath(state: unknown): string {
  const from = (state as { from?: { pathname?: string; search?: string } } | null)?.from;
  return from?.pathname ? `${from.pathname}${from.search ?? ""}` : "/";
}

/** AWS build sign-in: hands off to Cognito managed login (code + PKCE). */
export function AwsLoginPage() {
  const { user, loading, signIn, error, sessionExpired } = useAuth();
  const { t, language } = useI18n();
  const location = useLocation();
  const [redirecting, setRedirecting] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  if (!loading && user) return <Navigate to={fromPath(location.state)} replace />;

  async function start() {
    setFailure(null);
    setRedirecting(true);
    try {
      await signIn(fromPath(location.state), { lang: language });
    } catch (cause) {
      setFailure(localizedFailure(cause, t("cg.auth.startFail"), t, language));
      setRedirecting(false);
    }
  }

  const notice = failure ?? (error ? localizedFailure(error, t("cg.auth.startFail"), t, language) : null) ?? (sessionExpired ? t("cg.auth.expired") : null);
  return (
    <div className="flex min-h-screen flex-col bg-white font-og">
      <EnvironmentBanner />
      <div className="flex flex-1 flex-col px-6 pb-10 pt-4">
        <div className="flex flex-col items-end">
          <LanguageSwitch quiet />
        </div>
        <main className="flex flex-1 items-center justify-center">
          <div className="w-full max-w-[380px]">
            <h1 className="mb-12 flex justify-center">
              <img src="/ogevia-logo.png" alt="Ogevia" width={220} height={148} className="h-auto w-[220px]" />
            </h1>
            {notice ? <p role="alert" className="mb-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{notice}</p> : null}
            <Button type="button" loading={redirecting} disabled={loading || redirecting} onClick={() => void start()}
              className="h-[52px] w-full rounded-xl bg-[#001676] text-[17px] font-semibold text-white hover:bg-[#0A2BB0] hover:opacity-100 focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[#6C75FC] disabled:hover:bg-slate-200">
              {redirecting ? t("cg.auth.opening") : t("cg.auth.signIn")}
            </Button>
            <div className="mt-8 border-t border-[#E1E4EE] pt-6 text-center">
              {/* An account that never finished first sign-in gets nothing from "Forgot password", and the hosted page does not say so. */}
              <h2 className="text-[15px] font-semibold text-[#14182B]">{t("cg.auth.firstTimeTitle")}</h2>
              <p className="mt-1 text-[15px] leading-[23px] text-[#545B73]">{t("cg.auth.firstTime")}</p>
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}

/** Set while one automatic restart of sign-in is under way, so a browser that cannot keep the request never loops. */
const RETRY_KEY = "ogevia.auth.retried";

/** /auth/callback: completes the code exchange exactly once, then returns to the saved in-app path. */
export function AuthCallbackPage() {
  const { completeSignIn, signIn } = useAuth();
  const { t, language } = useI18n();
  const navigate = useNavigate();
  const started = useRef(false);
  const [failure, setFailure] = useState<string | null>(null);

  useEffect(() => {
    if (started.current) return; // StrictMode double-invoke: the code is single-use
    started.current = true;
    const url = window.location.href;
    // Remove code/state from the address bar and history immediately.
    window.history.replaceState(null, "", window.location.pathname);
    completeSignIn(url)
      .then((returnTo) => {
        window.sessionStorage.removeItem(RETRY_KEY);
        navigate(returnTo, { replace: true });
      })
      .catch((cause: unknown) => {
        // The sign-in request is gone (page left open too long, opened in another tab, or reloaded). Start a fresh one once:
        // the sign-in service still knows the person, so they come straight back. The returned code is never used.
        if (isAuthError(cause) && cause.code === "transaction_expired" && !window.sessionStorage.getItem(RETRY_KEY)) {
          window.sessionStorage.setItem(RETRY_KEY, "1");
          void signIn("/", { lang: language }).catch(() => setFailure(localizedFailure(cause, t("cg.auth.completeFail"), t, language)));
          return;
        }
        window.sessionStorage.removeItem(RETRY_KEY);
        setFailure(localizedFailure(cause, t("cg.auth.completeFail"), t, language));
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once: the code is single-use
  }, [completeSignIn, navigate]);

  return (
    <Centered>
      {failure ? (
        <Card className="w-full max-w-sm">
          <p role="alert" className="text-sm text-red-700">{failure}</p>
          <Button type="button" className="mt-4 w-full" onClick={() => navigate("/login", { replace: true })}>
            {t("cg.auth.back")}
          </Button>
        </Card>
      ) : (
        <p className="text-sm text-slate-500">{t("cg.auth.signingIn")}</p>
      )}
    </Centered>
  );
}

/** Protected area: loading, expired-session and signed-out states. */
export function AwsProtectedRoute({ children }: PropsWithChildren) {
  const { user, loading, sessionExpired } = useAuth();
  const { t } = useI18n();
  const location = useLocation();
  if (loading) {
    return (
      <Centered>
        <p className="text-sm text-slate-500">{t("cg.exp.loading")}</p>
      </Centered>
    );
  }
  if (!user) {
    return <Navigate to="/login" replace state={{ from: location, expired: sessionExpired }} />;
  }
  return <>{children}</>;
}
