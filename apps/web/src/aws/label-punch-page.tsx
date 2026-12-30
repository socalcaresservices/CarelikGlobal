// Home label landing page (0124): a tap on an NFC sticker or a scan of its QR code opens /l#<token>. Opening it only PREVIEWS: the page asks the server what the person can do here.
// A time is saved only when the person presses "Clock in" or "Clock out" (an explicit authenticated action with a retry key). A repeated scan, a reload or a second phone can
// never turn an arrival into a checkout: the server decides from the preview, and the checkout is a separate, deliberate button.
import { useServiceVerificationBackend } from "@/lib/sv-backend-supabase";
import { EndByReminder, VisitHoursPanel } from "./visit-hours";
import { useVisitHours } from "./visit-hours-data";
import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Navigate, useNavigate } from "react-router-dom";
import { Button, Card } from "@carelik/ui";
import { newIdempotencyKey } from "@/lib/sv-backend";
import { useOrganization } from "@/providers/organization-provider";
import { useAwsApi } from "./aws-workspace";
import { AwsProtectedRoute } from "./aws-auth-pages";
import { useI18n } from "@/i18n/core";
import { VisitSigning } from "./visit-signing";
import { currentFix } from "./phone-location";
import { LABEL_STORAGE as STORAGE, LABEL_TOKEN_LIFETIME_MS as TOKEN_LIFETIME_MS } from "./label-address";

const TOKEN = /^[0-9a-f]{64}$/;
const QR_FLAG = "ogevia.label.qr";
/** ONE public message for every refusal (unknown, replaced or turned-off sticker, another agency, an account that is not an active caregiver, not scheduled for this client, an address that is not current). The office sees the real reason. */
export const UNVERIFIED = "We couldn't verify this visit. If you're scheduled for it, contact your office.";
/** Server messages shown exactly as written (no "Not saved." prefix). */
const EXACT_REASONS = new Set(["unverified", "too_early", "window_closed", "already_clocked_in", "no_active_visit"]);

/** Runs before the protected route redirects to sign-in: keeps the token in this tab only (never in a URL that is sent to the server) and removes it from the address bar. */
export function LabelPunchGate({ children }: { children: React.ReactNode }) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const viaQr = window.location.pathname === "/l" && new URLSearchParams(window.location.search).get("src") === "qr";
    if (viaQr && !window.location.hash) {
      // A QR scan only opens Ogevia for sign-in. It carries no sticker link, records nothing, and any token in the address is dropped unused.
      try { sessionStorage.removeItem(STORAGE); sessionStorage.setItem(QR_FLAG, String(Date.now() + TOKEN_LIFETIME_MS)); } catch { /* Without session storage the person simply lands on the home page after sign-in. */ }
      window.history.replaceState(window.history.state, "", "/l");
    } else if (window.location.pathname === "/l" && window.location.hash) {
      // NFC and QR now carry the same sticker link. Opening it only previews; the QR flag records which one the phone used (evidence, never an authorization).
      const token = window.location.hash.slice(1);
      try {
        sessionStorage.removeItem(STORAGE);
        if (viaQr) sessionStorage.setItem(QR_FLAG, String(Date.now() + TOKEN_LIFETIME_MS)); else sessionStorage.removeItem(QR_FLAG);
        if (TOKEN.test(token)) sessionStorage.setItem(STORAGE, JSON.stringify({ token, expires: Date.now() + TOKEN_LIFETIME_MS }));
      } catch { /* The preview stays unavailable when session storage is blocked. */ }
      window.history.replaceState(window.history.state, "", "/l");
    }
    setReady(true);
  }, []);
  return ready ? <AwsProtectedRoute>{children}</AwsProtectedRoute> : null;
}
function qrRequested(): boolean {
  try { const until = Number(sessionStorage.getItem(QR_FLAG)); return until > Date.now(); } catch { return false; }
}
function pendingToken(): string | null {
  try {
    const pending = JSON.parse(sessionStorage.getItem(STORAGE) ?? "null");
    if (pending?.expires > Date.now() && typeof pending.token === "string" && TOKEN.test(pending.token)) return pending.token;
    sessionStorage.removeItem(STORAGE);
  } catch { /* Invalid or unavailable browser storage. */ }
  return null;
}

interface Preview {
  warning?: string; message?: string; startsAt?: string;
  state: "unavailable" | "blocked" | "ready";
  action?: "arrival" | "departure" | "choose" | "none";
  reason?: string;
  organizationId?: string;
  clientCode?: string;
  city?: string;
  visit?: { id: string; timeIn: string };
  shifts?: Array<{ id: string; startsAt: string; endsAt: string }>;
}
interface PunchResult {
  outcome: "saved" | "needs_choice" | "needs_confirmation" | "not_saved";
  reason?: string; message?: string; intent: "arrival" | "departure"; visitId?: string; savedAt?: string; locationResult?: string; signing?: "sign_now" | "direct_required" | null;
  choices?: Array<{ id: string; startsAt: string; endsAt: string }>; organizationId?: string; replayed?: boolean; warning?: string | null;
}
const LOCATION_KEYS = {
  within_range: "cg.visit.lp.loc.within_range",
  outside_range: "cg.visit.lp.loc.outside_range",
  unavailable: "cg.visit.lp.loc.unavailable",
  low_accuracy: "cg.visit.lp.loc.low_accuracy",
} as const;
// English keeps the browser's own date format as before; Spanish asks for US Spanish so the day and month names match the screen.
const time = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
const stampIn = (locale: string | undefined) => (iso: string) => new Date(iso).toLocaleString(locale ?? [], { weekday: "short", month: "2-digit", day: "2-digit", year: "numeric", hour: "numeric", minute: "2-digit" });

export function LabelPunchPage() {
  const { t, language, locale } = useI18n();
  const stamp = stampIn(language === "es" ? locale : undefined);
  const api = useAwsApi();
  const navigate = useNavigate();
  const cache = useQueryClient();
  const { setActiveOrganizationId } = useOrganization();
  const [qr] = useState(qrRequested);
  const [token] = useState(pendingToken);
  const [shift, setShift] = useState("");
  const [result, setResult] = useState<PunchResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [signed, setSigned] = useState<"signed" | "later" | null>(null);
  const inFlight = useRef(false);
  const keys = useRef(new Map<string, string>());      // one retry key per intended action until the server answers

  const preview = useQuery({
    queryKey: ["label-preview"], enabled: !!token, retry: false, staleTime: 0, gcTime: 0, refetchOnMount: "always",
    queryFn: () => api.post<Preview>("/v1/label-punch/preview", { token }),
  });
  const p = preview.data;
  // The same server figure as Verify Visit: for the visit being clocked out, and after it is saved.
  const backend = useServiceVerificationBackend();
  const hoursVisit = result?.outcome === "saved" && result.intent === "departure" ? result.visitId : p?.action === "departure" ? p.visit?.id : undefined;
  const hours = useVisitHours(backend, result?.organizationId ?? p?.organizationId, hoursVisit ? { visitId: hoursVisit } : null, undefined, result?.outcome === "saved" ? "after" : "during");
  // The client's name for the caregiver, from the endpoint that already limits names to clients this caregiver is assigned to (first name and last initial).
  // No new server call shape; if it fails the code still shows.
  const nameQuery = useQuery({
    queryKey: ["label-client-name", p?.organizationId, p?.clientCode], enabled: !!p?.clientCode && !!p?.organizationId, retry: false, staleTime: 60_000,
    queryFn: () => api.get<{ clients: Array<{ client_code?: string; client_name?: string | null; display_label?: string | null }> }>("/v1/clients/assigned", { organizationId: p!.organizationId! }),
  });
  const clientName = nameQuery.data?.clients.find((c) => c.client_code === p?.clientCode);
  const shownName = clientName?.client_name || clientName?.display_label || null;
  useEffect(() => { if (p?.organizationId) setActiveOrganizationId(p.organizationId); }, [p?.organizationId, setActiveOrganizationId]);

  async function punch(intent: "arrival" | "departure", extra: { shiftId?: string; confirm?: boolean } = {}) {
    if (inFlight.current || !token) return;
    inFlight.current = true; setBusy(true); setError(null);
    const id = `${intent}:${extra.shiftId ?? ""}:${extra.confirm ? "c" : ""}`;
    if (!keys.current.has(id)) keys.current.set(id, newIdempotencyKey());
    try {
      const fix = await currentFix();
      const answer = await api.post<PunchResult>("/v1/label-punch", { token, intent, ...(extra.shiftId ? { shiftId: extra.shiftId } : {}), ...(extra.confirm ? { confirm: true } : {}), channel: qr ? "qr" : "nfc",
        ...(fix ? { latitude: fix.latitude, longitude: fix.longitude, accuracyM: Math.round(fix.accuracyM) } : {}) }, { idempotencyKey: keys.current.get(id)! });
      keys.current.delete(id);
      setResult(answer);
      if (answer.outcome === "saved") await cache.invalidateQueries({ queryKey: ["active-service-visit-v3"] });
      if (answer.reason === "already_clocked_in") await preview.refetch();        // open the active visit: the preview now offers Clock out; nothing was punched twice
    } catch {
      // The answer is unknown: nothing is shown as saved, and pressing again reuses the SAME key so a first success is never doubled.
      setError(t("cg.visit.lp.unconfirmed"));
    } finally { inFlight.current = false; setBusy(false); }
  }

  if (qr && !token) return <Navigate to="/service-verification" replace />;
  if (!token || p?.state === "unavailable") return <Card><h1 className="text-xl font-semibold">{t("cg.visit.lp.title")}</h1><p role="alert" data-testid="denied" className="rounded-xl bg-red-50 p-3 text-sm">{t("cg.visit.lp.denied")}</p></Card>;
  if (preview.isPending) return <Card><h1 className="text-xl font-semibold">{t("cg.visit.lp.title")}</h1><p>{t("cg.visit.lp.checking")}</p></Card>;
  if (preview.isError || !p) return <Card><h1 className="text-xl font-semibold">{t("cg.visit.lp.title")}</h1><p role="alert">{t("cg.visit.lp.checkErr")} <button type="button" className="underline" onClick={() => void preview.refetch()}>{t("cg.visit.lp.tryAgain")}</button></p><p className="text-sm">{t("cg.visit.lp.nothingClocked")}</p></Card>;

  if (result?.outcome === "saved") {
    const out = result.intent === "departure";
    return <Card>
      <h1 className="text-xl font-semibold" data-testid="saved-title">{out ? t("cg.visit.lp.outSaved") : t("cg.visit.lp.inSaved")}</h1>
      {result.savedAt ? <p data-testid="saved-time">{t("cg.visit.lp.savedAt", { time: stamp(result.savedAt) })}</p> : null}
      {out && result.warning ? <p role="status" className="rounded-xl bg-amber-50 p-3 text-sm" data-testid="timing-warning">{result.warning}</p> : null}
      {result.locationResult ? <p className="text-sm text-slate-700">{LOCATION_KEYS[result.locationResult as keyof typeof LOCATION_KEYS] ? t(LOCATION_KEYS[result.locationResult as keyof typeof LOCATION_KEYS]) : undefined}</p> : null}
      {!out ? <Button type="button" className="mt-3 min-h-12" onClick={() => navigate("/service-verification", { replace: true })}>{t("cg.visit.lp.goVisit")}</Button> : null}
      {out && hours ? <div className="mt-3"><VisitHoursPanel hours={hours} /></div> : null}
      {out && result.signing === "sign_now" && result.visitId && result.organizationId && !signed
        ? <VisitSigning organizationId={result.organizationId} visitId={result.visitId} onDone={setSigned} /> : null}
      {out && result.signing === "direct_required" ? <p role="status" className="mt-3 rounded-xl bg-sky-50 p-3 text-sm font-semibold" data-testid="signature-pending">{t("cg.visit.lp.sigPending")}</p> : null}
      {out && result.signing === "direct_required" ? <p role="status" className="mt-3 rounded-xl bg-amber-50 p-3 text-sm">{t("cg.visit.lp.direct")}</p> : null}
      {signed === "signed" ? <p role="status" className="mt-3 font-semibold" data-testid="signed-note">{t("cg.visit.lp.signed", { date: new Date().toLocaleDateString(language === "es" ? locale : [], { month: "2-digit", day: "2-digit", year: "numeric" }) })}</p> : null}
      {signed === "later" ? <><p role="status" className="mt-3 rounded-xl bg-sky-50 p-3 text-sm font-semibold" data-testid="signature-pending">{t("cg.visit.lp.sigPending")}</p><p className="mt-1 text-sm">{t("cg.visit.lp.followUp")}</p></> : null}
      {out && (signed || result.signing === "direct_required") ? <Button type="button" className="mt-3 min-h-12" onClick={() => navigate("/", { replace: true })}>{t("cg.visit.lp.done")}</Button> : null}
    </Card>;
  }

  const chooseShifts = result?.outcome === "needs_choice" ? result.choices : p.action === "choose" ? p.shifts : undefined;
  return <Card>
    <h1 className="text-xl font-semibold">{t("cg.visit.lp.title")}</h1>
    {p.clientCode ? <>
      {shownName ? <p className="text-lg font-semibold" data-testid="client-name">{shownName}</p> : null}
      <p className={shownName ? "text-sm text-slate-600" : ""}>{t("cg.visit.lp.client", { code: p.clientCode })}{p.city ? ` · ${p.city}` : ""}</p>
    </> : null}
    {p.state === "blocked" ? <>
      <p role="status">{p.reason === "previous_visit_not_finished" ? t("cg.visit.lp.finishLast") : t("cg.visit.lp.otherOpen")}</p>
      <Button type="button" className="mt-3 min-h-12" onClick={() => navigate("/service-verification")}>{t("cg.visit.lp.goOpen")}</Button>
    </> : null}
    {p.state === "ready" && p.action === "none" && (p.reason === "too_early" || p.reason === "window_closed") ? <p role="status" className="rounded-xl bg-amber-50 p-3 text-sm" data-testid="timing-warning">{p.message}</p> : null}
    {p.state === "ready" && p.action === "none" && p.reason !== "too_early" && p.reason !== "window_closed" ? <p role="status">{t("cg.visit.lp.noVisit")}</p> : null}
    {p.state === "ready" && p.action === "departure" && p.visit ? <>
      <p>{t("cg.visit.lp.clockedInAt", { time: time(p.visit.timeIn) })}</p>
      {hours ? <div className="my-3 space-y-3"><EndByReminder hours={hours} /><VisitHoursPanel hours={hours} /></div> : null}
      {p.warning === "after_scheduled_end" ? <p role="status" className="rounded-xl bg-amber-50 p-3 text-sm" data-testid="timing-warning">{p.message}</p> : null}
      {result?.outcome === "needs_confirmation"
        ? <><p role="alert" className="rounded-xl bg-amber-50 p-3 text-sm">{result.message}</p>
          <Button type="button" disabled={busy} className="mt-3 min-h-12 w-full" onClick={() => void punch("departure", { confirm: true })}>{t("cg.visit.lp.yesOut")}</Button></>
        : <Button type="button" disabled={busy} className="mt-3 min-h-12 w-full" onClick={() => void punch("departure")}>{busy ? t("cg.visit.lp.saving") : t("cg.visit.lp.out")}</Button>}
    </> : null}
    {p.state === "ready" && (p.action === "arrival" || chooseShifts) ? <>
      {p.action === "arrival" && p.shifts?.[0] ? <p>{stamp(p.shifts[0].startsAt)} – {time(p.shifts[0].endsAt)}</p> : null}
      {chooseShifts && chooseShifts.length > 1 ? <label className="mt-2 block text-sm font-medium">{t("cg.visit.lp.which")}
        <select value={shift} onChange={(e) => setShift(e.target.value)} className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-base">
          <option value="">{t("cg.visit.lp.chooseVisit")}</option>
          {chooseShifts.map((s) => <option key={s.id} value={s.id}>{stamp(s.startsAt)} – {time(s.endsAt)}</option>)}
        </select></label> : null}
      <Button type="button" disabled={busy || (!!chooseShifts && chooseShifts.length > 1 && !shift)} className="mt-3 min-h-12 w-full"
        onClick={() => void punch("arrival", chooseShifts && chooseShifts.length > 1 ? { shiftId: shift } : {})}>{busy ? t("cg.visit.lp.saving") : t("cg.visit.lp.in")}</Button>
    </> : null}
    {result && result.outcome === "not_saved" && result.reason === "already_clocked_in" ? <p role="status" className="mt-3 rounded-xl bg-sky-50 p-3 text-sm" data-testid="info">{result.message}</p> : null}
    {result && result.outcome === "not_saved" && (result.reason === "too_early" || result.reason === "window_closed") ? <p role="status" className="mt-3 rounded-xl bg-amber-50 p-3 text-sm" data-testid="timing-warning">{result.message}</p> : null}
    {result && result.outcome === "not_saved" && result.reason === "no_active_visit" ? <><p role="alert" className="mt-3 rounded-xl bg-red-50 p-3 text-sm" data-testid="not-saved">{result.message}</p>
      <Button type="button" className="mt-3 min-h-12" onClick={() => navigate("/my-shifts", { replace: true })}>{t("cg.visit.lp.toShifts")}</Button></> : null}
    {result && result.outcome === "not_saved" && !["already_clocked_in", "too_early", "window_closed", "no_active_visit"].includes(result.reason ?? "") ? <p role="alert" className="mt-3 rounded-xl bg-red-50 p-3 text-sm" data-testid="not-saved">{EXACT_REASONS.has(result.reason ?? "") ? "" : `${t("cg.visit.lp.notSaved")} `}{result.message}</p> : null}
    {error ? <p role="alert" className="mt-3 rounded-xl bg-red-50 p-3 text-sm">{error}</p> : null}
  </Card>;
}
