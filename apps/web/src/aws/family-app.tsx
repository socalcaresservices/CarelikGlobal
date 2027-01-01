// Parent & Family Portal (0140, switch familyAccess). A signed-in authorized representative sees ONLY this area: Home, Schedule, Request Care, Visit History, Notifications, My Access.
// FamilyGate asks the server who the person is (GET /v1/family/me). Staff and caregivers are not representatives, so they get the normal app untouched; a representative never reaches
// the staff screens (the server refuses them anyway: a family sign-in has no agency membership). The client in the address is only a request: the server decides every time.
import { createContext, useContext, useEffect, useMemo, useRef, useState, type PropsWithChildren, type ReactNode } from "react";
import { MemoryRouter, NavLink, Navigate, Route, Routes, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, CalendarDays, ClipboardList, Home, KeyRound, LifeBuoy, LogOut, Menu, PlusCircle, ShieldCheck, UserRound } from "lucide-react";
import { useAuth } from "@carelik/auth";
import { cn } from "@carelik/ui";
import type { AwsApiClient } from "@/lib/aws-api";
import { newIdempotencyKey } from "@/lib/sv-backend";
import { LABEL_STORAGE } from "./label-address";
import { readOnlyPreviewApi } from "./family-preview-api";
import { ReviewAndSign } from "./family-sign";
import { LanguageSwitch } from "@/i18n";
import { useI18n } from "@/i18n/core";
import { InfoTip } from "./ui/info-tip";
import type { MessageKey } from "@/i18n/en";
import { formatMinutes, latestEnd, MAX_REQUEST_HOURS, REQUEST_STEPS, familyRequestProgress, requestStepsDone, requestTooLong, toLocalInput, FILTERS, matchesFilter, type SignatureFilter } from "./family-portal";

export interface FamilyMe { representative: { id: string; displayName: string; organizationName: string } | null; clients: Array<{ clientId: string; firstName: string; canViewHours: boolean; relationship?: string | null; relationshipOther?: string | null; canSign?: boolean }> }
interface Visit { startsAt: string; endsAt: string; coverage: "covered" | "not_covered" | "cancelled"; caregiverFirstName: string | null; visitState: string }
interface Req { requestId: string; status: string; decision: string | null; decisionReason: string | null; serviceName: string; startsAt: string; endsAt: string; caregiverName: string | null; shortNotice: boolean }
interface Hours { serviceName: string; authorisedMinutes: number; scheduledReservedMinutes: number; usedMinutes: number; underReviewMinutes: number; remainingMinutes: number }
const TOKEN = /^[0-9a-f]{64}$/;
/** Dates and times in the person's language. The recorded moments themselves are never altered. */
function useFmt() {
  const { locale } = useI18n();
  return useMemo(() => ({
    when: (iso: string) => new Date(iso).toLocaleString(locale, { weekday: "short", month: "2-digit", day: "2-digit", year: "numeric", hour: "numeric", minute: "2-digit" }),
    hm: (iso: string) => new Date(iso).toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" }),
  }), [locale]);
}

/**
 * Owner/Management preview (0157). The SAME portal screens, shown to an authorized staff member for ONE parent. Read-only in three independent ways: the API handed to the screens refuses every call
 * except a GET (and adds the preview parameter, which the server only honours for a staff member who may manage this agency's parents, audits, and runs read-only), the sign and request forms are not shown,
 * and nothing here can sign out or change the staff member's own language. It never reads or changes the staff member's own sign-in.
 */
const PreviewContext = createContext(false);
const usePreview = () => useContext(PreviewContext);
function useSignOut() {
  const { signOut } = useAuth();
  return usePreview() ? null : signOut;
}
function PreviewOnly({ what }: { what: string }) {
  const { t } = useI18n();
  return <Card><p role="status" className="text-sm font-medium">{what}</p><p className="mt-1 text-sm text-slate-700">{t("preview.notAvailable")}</p></Card>;
}
/** The portal for one parent, inside its own in-memory address space so the staff member's own address and sign-in are untouched. `representativeId` must come from the staff list. */
export function FamilyPortalPreview({ api, representativeId, clientId }: { api: AwsApiClient; representativeId: string; clientId?: string }) {
  const preview = useMemo(() => readOnlyPreviewApi(api, representativeId), [api, representativeId]);
  const me = useQuery({ queryKey: ["family-preview-me", representativeId], queryFn: () => preview.get<FamilyMe>("/v1/family/me"), retry: false, staleTime: 60_000, gcTime: 0 });
  const { t } = useI18n();
  if (me.isPending) return <p role="status" className="p-6 text-sm text-slate-600">{t("common.loading")}</p>;
  if (me.isError || !me.data?.representative) return <p role="alert" className="rounded-xl bg-red-50 p-4 text-sm">{t("preview.cannotOpen")}</p>;
  const start = clientId && me.data.clients.some((c) => c.clientId === clientId) ? `/portal/${clientId}` : "/portal";
  return (
    <PreviewContext.Provider value>
      <MemoryRouter key={representativeId} initialEntries={[start]}><FamilyPortal api={preview} me={me.data} /></MemoryRouter>
    </PreviewContext.Provider>
  );
}

const HINT = "ogevia.family.hint";
const hint = () => { try { return localStorage.getItem(HINT) === "1"; } catch { return false; } };
const remember = (isFamily: boolean) => { try { if (isFamily) localStorage.setItem(HINT, "1"); else localStorage.removeItem(HINT); } catch { /* A blocked store only means one brief wait next time. */ } };

/**
 * Wraps the signed-in app. Anyone who is not a representative (including when the feature is not switched on and the call fails) sees the normal app, unchanged and with no added wait.
 * The only exception is a browser that last saw a representative: it waits for the answer instead of flashing the staff screens. The hint is a convenience; the server decides everything.
 */
export function FamilyGate({ api, children }: PropsWithChildren<{ api: AwsApiClient }>) {
  const { t } = useI18n();
  const me = useQuery({ queryKey: ["family-me"], queryFn: () => api.get<FamilyMe>("/v1/family/me"), retry: false, staleTime: 60_000 });
  const isFamily = !!me.data?.representative;
  useEffect(() => { if (!me.isPending) remember(isFamily); }, [me.isPending, isFamily]);
  if (me.isPending) return hint() ? <p role="status" className="p-6 text-sm text-slate-600">{t("common.loading")}</p> : <>{children}</>;
  if (!isFamily) return <>{children}</>;
  return <FamilyPortal api={api} me={me.data!} />;
}

function FamilyPortal({ api, me }: { api: AwsApiClient; me: FamilyMe }) {
  return (
    <Routes>
      <Route path="/l" element={<StickerLanding api={api} />} />
      <Route path="/portal" element={<Chooser me={me} />} />
      <Route path="/portal/:clientId/*" element={<ClientArea api={api} me={me} />} />
      <Route path="*" element={<Navigate to="/portal" replace />} />
    </Routes>
  );
}

/** NFC / QR sticker for a signed-in family member: one question to the server; a refusal is ONE generic message that says nothing about the sticker, the client or the reason. */
function StickerLanding({ api }: { api: AwsApiClient }) {
  const navigate = useNavigate();
  const { t } = useI18n();
  const token = useMemo(() => {
    try { const p = JSON.parse(sessionStorage.getItem(LABEL_STORAGE) ?? "null"); sessionStorage.removeItem(LABEL_STORAGE); return p?.expires > Date.now() && TOKEN.test(p.token) ? (p.token as string) : null; } catch { return null; }
  }, []);
  const [state, setState] = useState<"working" | "denied">(token ? "working" : "denied");
  const sent = useRef(false);
  useEffect(() => {
    if (!token || sent.current) return;
    sent.current = true;
    api.post<{ clientId: string }>("/v1/family/sticker", { token }).then((r) => navigate(`/portal/${r.clientId}`, { replace: true }), () => setState("denied"));
  }, [api, navigate, token]);
  return (
    <Frame title="Ogevia">
      {state === "working" ? <p role="status">{t("sticker.opening")}</p> : (
        <div role="alert" data-testid="family-denied" className="rounded-2xl border border-slate-200 bg-white p-5">
          <h1 className="text-lg font-semibold">{t("sticker.deniedTitle")}</h1>
          <p className="mt-1 text-sm text-slate-700">{t("sticker.deniedBody")}</p>
          <NavLink to="/portal" className="mt-4 inline-flex min-h-11 items-center rounded-xl bg-violet-700 px-4 text-sm font-semibold text-white">{t("sticker.goPortal")}</NavLink>
        </div>
      )}
    </Frame>
  );
}

function Frame({ title, children }: { title: string; children: ReactNode }) {
  const signOut = useSignOut();
  const { t } = useI18n();
  return (
    <div className="min-h-screen bg-violet-50/60 text-slate-900">
      <header className="flex items-center justify-between bg-violet-800 px-4 py-3 text-white">
        <span className="text-base font-semibold">{title}</span>
        {signOut ? <button type="button" onClick={() => void signOut()} className="inline-flex min-h-11 items-center gap-1 rounded-lg px-2 text-sm underline-offset-2 hover:underline"><LogOut size={16} aria-hidden /> {t("common.signOut")}</button> : null}
      </header>
      <main className="mx-auto max-w-3xl p-4">{children}</main>
    </div>
  );
}

function Chooser({ me }: { me: FamilyMe }) {
  const { t } = useI18n();
  if (me.clients.length === 1) return <Navigate to={`/portal/${me.clients[0]!.clientId}`} replace />;
  return (
    <Frame title={me.representative!.organizationName}>
      <h1 className="text-xl font-semibold">{t("area.welcome", { name: me.representative!.displayName })}</h1>
      {me.clients.length === 0 ? <p className="mt-3 text-sm text-slate-700">{t("chooser.none")}</p> : <>
        <p className="mt-1 text-sm text-slate-700">{t("chooser.whose")}</p>
        <ul className="mt-3 space-y-2">{me.clients.map((c) => <li key={c.clientId}><NavLink to={`/portal/${c.clientId}`} className="flex min-h-12 items-center rounded-xl border border-violet-200 bg-white px-4 font-medium">{c.firstName}</NavLink></li>)}</ul></>}
    </Frame>
  );
}

function HelpScreen({ api, clientId }: { api: AwsApiClient; clientId: string }) {
  const { t } = useI18n();
  const q = useQuery({ queryKey: ["family-home", clientId], retry: false, queryFn: () => api.get<{ home: { organizationName: string; contactPhone: string | null; contactEmail: string | null } }>(`/v1/family/clients/${clientId}/home`) });
  return (
    <Status q={q}>{q.data ? <div className="space-y-4">
      <div className="flex items-center gap-1.5"><h1 className="text-2xl font-semibold text-violet-950">{t("help.title")}</h1><InfoTip>{t("help.note")}</InfoTip></div>
      <Card title={q.data.home.organizationName}>
        {q.data.home.contactPhone || q.data.home.contactEmail ? (
          <ul className="space-y-2 text-sm">
            {q.data.home.contactPhone ? <li>{t("help.phone")} <a className="inline-flex min-h-11 items-center font-medium text-violet-800 underline" href={`tel:${q.data.home.contactPhone.replace(/[^0-9+]/g, "")}`}>{q.data.home.contactPhone}</a></li> : null}
            {q.data.home.contactEmail ? <li>{t("help.email")} <a className="inline-flex min-h-11 items-center break-all font-medium text-violet-800 underline" href={`mailto:${q.data.home.contactEmail}`}>{q.data.home.contactEmail}</a></li> : null}
          </ul>
        ) : <p className="text-sm text-slate-700">{t("help.none")}</p>}
      </Card>
    </div> : null}</Status>
  );
}

/** R67: four primary destinations on the phone bar; the rest are secondary (reached through More on a phone, always listed on a wide screen). */
const PRIMARY = new Set(["", "schedule", "request", "visits"]);
const NAV: Array<{ to: string; label: MessageKey; icon: typeof Home; end: boolean }> = [
  { to: "", label: "nav.home", icon: Home, end: true }, { to: "schedule", label: "nav.schedule", icon: CalendarDays, end: false }, { to: "request", label: "nav.request", icon: PlusCircle, end: false },
  { to: "visits", label: "nav.visits", icon: ClipboardList, end: false }, { to: "notifications", label: "nav.notifications", icon: Bell, end: false }, { to: "access", label: "nav.access", icon: KeyRound, end: false },
  { to: "profile", label: "nav.profile", icon: UserRound, end: false }, { to: "help", label: "nav.help", icon: LifeBuoy, end: false },
];

function ClientArea({ api, me }: { api: AwsApiClient; me: FamilyMe }) {
  const { clientId = "" } = useParams();
  const signOut = useSignOut();
  const navigate = useNavigate();
  const { t } = useI18n();
  const mine = me.clients.find((c) => c.clientId === clientId);
  const unread = useQuery({ queryKey: ["family-notes", clientId], enabled: !!mine, retry: false, queryFn: () => api.get<{ unread: number }>(`/v1/family/clients/${clientId}/notifications`) });
  if (!mine) return <Navigate to="/portal" replace />;                 // a client the person was not granted is simply not there (the server refuses it as well)
  const base = `/portal/${clientId}`;
  return (
    <div className="min-h-screen bg-violet-50/60 text-slate-900 md:flex">
      <nav aria-label={t("nav.family")} className="fixed inset-x-0 bottom-0 z-10 flex border-t border-violet-200 bg-white md:static md:inset-auto md:w-60 md:flex-col md:border-r md:border-t-0 md:bg-violet-900 md:p-3 md:text-white">
        <p className="hidden px-2 py-3 text-lg font-semibold md:block">{me.representative!.organizationName}</p>
        {NAV.map((n) => (
          <NavLink key={n.label} to={n.to ? `${base}/${n.to}` : base} end={n.end}
            className={({ isActive }) => cn(!PRIMARY.has(n.to) && "max-md:hidden", !PRIMARY.has(n.to) && n.to === "notifications" && "md:mt-3", "relative flex min-h-14 min-w-0 flex-1 basis-0 flex-col items-center justify-center gap-0.5 px-1 text-center text-[11px] leading-tight md:min-h-11 md:flex-none md:flex-row md:justify-start md:gap-3 md:rounded-lg md:px-3 md:text-sm", isActive ? "font-semibold text-violet-800 md:bg-violet-700 md:text-white" : "text-slate-600 md:text-violet-100")}>
            <n.icon size={20} aria-hidden /><span className="max-w-full [overflow-wrap:anywhere] md:text-left">{t(n.label)}</span>
            {n.to === "notifications" && (unread.data?.unread ?? 0) > 0 ? <span aria-label={t("nav.unread", { n: unread.data!.unread })} className="absolute right-3 top-1 rounded-full bg-teal-600 px-1.5 text-[10px] font-bold text-white md:static md:ml-auto">{unread.data!.unread}</span> : null}
          </NavLink>
        ))}
        <NavLink to={`${base}/more`} className={({ isActive }) => cn("relative flex min-h-14 min-w-0 flex-1 basis-0 flex-col items-center justify-center gap-0.5 px-1 text-center text-[11px] leading-tight md:hidden", isActive ? "font-semibold text-violet-800" : "text-slate-600")}>
          <Menu size={20} aria-hidden /><span>{t("nav.more")}</span>
          {(unread.data?.unread ?? 0) > 0 ? <span aria-hidden className="absolute right-3 top-1 rounded-full bg-teal-600 px-1.5 text-[10px] font-bold text-white">{unread.data!.unread}</span> : null}
        </NavLink>
        {signOut ? <button type="button" onClick={() => void signOut()} className="hidden min-h-11 items-center gap-3 rounded-lg px-3 text-sm text-violet-100 md:mt-auto md:flex"><LogOut size={20} aria-hidden /> {t("common.signOut")}</button> : null}
      </nav>
      <main className="min-w-0 flex-1 p-4 pb-24 md:p-8">
        <div className="mx-auto max-w-3xl">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-slate-700">{t("area.welcome", { name: me.representative!.displayName })}</p>
            {me.clients.length > 1
              ? <label className="text-sm">{t("area.viewing")} <select aria-label={t("area.client")} value={clientId} onChange={(e) => navigate(`/portal/${e.target.value}`)} className="ml-1 min-h-11 rounded-lg border border-slate-300 bg-white px-2">{me.clients.map((c) => <option key={c.clientId} value={c.clientId}>{c.firstName}</option>)}</select></label>
              : <p className="text-sm text-slate-700">{t("area.viewing")} <strong>{mine.firstName}</strong></p>}
          </div>
          <Routes>
            <Route index element={<HomeScreen api={api} clientId={clientId} />} />
            <Route path="schedule" element={<ScheduleScreen api={api} clientId={clientId} />} />
            <Route path="request" element={<RequestScreen api={api} clientId={clientId} />} />
            <Route path="visits" element={<VisitsScreen api={api} clientId={clientId} />} />
            <Route path="visits/:visitId/sign" element={<SignRoute api={api} clientId={clientId} />} />
            <Route path="notifications" element={<NotificationsScreen api={api} clientId={clientId} />} />
            <Route path="access" element={<AccessScreen me={me} clientId={clientId} />} />
            <Route path="profile" element={<ProfileScreen me={me} />} />
            <Route path="more" element={<MoreScreen clientId={clientId} unread={unread.data?.unread ?? 0} />} />
            <Route path="help" element={<HelpScreen api={api} clientId={clientId} />} />
            <Route path="*" element={<Navigate to={base} replace />} />
          </Routes>
        </div>
      </main>
    </div>
  );
}

/** `help` is an explanation kept behind an info icon next to the title. */
const Card = ({ title, help, children, className }: { title?: string; help?: ReactNode; children: ReactNode; className?: string }) => (
  <section className={cn("rounded-2xl border border-violet-100 bg-white p-4 shadow-sm", className)}>{title ? <div className="mb-2 flex items-center gap-1.5"><h2 className="text-base font-semibold text-violet-900">{title}</h2>{help ? <InfoTip>{help}</InfoTip> : null}</div> : null}{children}</section>
);
function Status({ q, children }: { q: { isPending: boolean; isError: boolean; refetch: () => unknown }; children: ReactNode }) {
  const { t } = useI18n();
  if (q.isPending) return <p role="status" className="text-sm text-slate-600">{t("common.loading")}</p>;
  if (q.isError) return <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm">{t("common.couldNotLoad")} <button type="button" className="underline" onClick={() => void q.refetch()}>{t("common.tryAgain")}</button></p>;
  return <>{children}</>;
}
const chip = (v: Visit, t: ReturnType<typeof useI18n>["t"]) => v.coverage === "cancelled" ? [t("chip.cancelled"), "bg-slate-100 text-slate-700"] : v.coverage === "covered" ? [t("chip.confirmed"), "bg-teal-100 text-teal-900"] : [t("chip.awaiting"), "bg-amber-100 text-amber-900"];

/** 0143 (R65): visits waiting for THIS person's signature. Derived by the server from the visit's state, so it vanishes by itself when signed, reported or revoked. A refusal (switch off, not a signer) shows nothing. */
function useSignatureSummary(api: AwsApiClient, clientId: string) {
  return useQuery({ queryKey: ["family-signature-summary", clientId], retry: false, queryFn: () => api.get<{ awaiting: number; oldestTimeOut: string | null; canSign: boolean }>(`/v1/family/clients/${clientId}/signature-summary`) });
}

function HomeScreen({ api, clientId }: { api: AwsApiClient; clientId: string }) {
  const sig = useSignatureSummary(api, clientId);
  const { t } = useI18n(); const { when, hm } = useFmt();
  const q = useQuery({ queryKey: ["family-home", clientId], retry: false, queryFn: () => api.get<{ home: { organizationName: string; clientName: string; contactPhone: string | null; contactEmail: string | null }; nextVisits: Visit[]; openRequests: number; hours: Hours[] | null }>(`/v1/family/clients/${clientId}/home`) });
  return (
    <Status q={q}>{q.data ? <div className="space-y-4">
      <h1 className="text-2xl font-semibold text-violet-950">{q.data.home.clientName}</h1>
      {sig.data?.canSign && sig.data.awaiting > 0 ? <NavLink to={`/portal/${clientId}/visits?show=needs`} role="alert" className="flex min-h-14 items-center justify-between rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 font-semibold text-amber-950"><span>{t("alert.awaiting", { n: sig.data.awaiting })}</span><span className="text-sm underline">{t("visits.reviewSign")}</span></NavLink> : null}
      <Card title={t("home.nextVisit")}>
        {q.data.nextVisits[0] ? (() => { const v = q.data!.nextVisits[0]!; const [label, cls] = chip(v, t)!; return (
          <div data-testid="next-visit"><p className="text-lg font-medium">{when(v.startsAt)} – {hm(v.endsAt)}</p>
            <p className="text-sm text-slate-700">{v.caregiverFirstName ? t("home.caregiver", { name: v.caregiverFirstName }) : t("home.noCaregiver")}</p>
            <span className={cn("mt-2 inline-block rounded-full px-3 py-1 text-xs font-semibold", cls)}>{label}</span></div>); })()
          : <p className="text-sm text-slate-700">{t("home.noVisits")}</p>}
      </Card>
      {q.data.hours ? <Card title={t("home.hours")} help={t("hours.note")}><HoursBar hours={q.data.hours} /></Card> : null}
      <Card title={t("home.pending")}><p className="text-sm">{q.data.openRequests ? t("home.pendingCount", { n: q.data.openRequests }) : t("home.nothingWaiting")}</p></Card>
      <div className="grid grid-cols-2 gap-3">
        {([["request", "home.quickRequest", PlusCircle], ["schedule", "home.quickSchedule", CalendarDays], ["visits", "home.quickVisits", ClipboardList], ["notifications", "home.quickNotifications", Bell]] as const).map(([to, label, Icon]) => {
          const I = Icon as typeof Home; return <NavLink key={to} to={`/portal/${clientId}/${to}`} className="flex min-h-16 items-center gap-2 rounded-2xl bg-teal-600 px-4 font-semibold text-white"><I size={20} aria-hidden />{t(label)}</NavLink>; })}
      </div>
    </div> : null}</Status>
  );
}

/** Authorized, scheduled/reserved, used and remaining, in the office's own terms. Hours only; never a rate or an amount. */
function HoursBar({ hours }: { hours: Hours[] }) {
  const { t } = useI18n();
  return <div className="space-y-4">{hours.map((h) => {
    const total = Math.max(1, Number(h.authorisedMinutes)); const pct = (n: number) => `${Math.min(100, (Number(n) / total) * 100)}%`;
    return (<div key={h.serviceName}><p className="text-sm font-medium">{h.serviceName}</p>
      <div className="mt-1 flex h-3 overflow-hidden rounded-full bg-slate-100" role="img" aria-label={t("hours.remainingOf", { remaining: formatMinutes(h.remainingMinutes), total: formatMinutes(h.authorisedMinutes) })}>
        <div style={{ width: pct(h.usedMinutes) }} className="bg-violet-700" /><div style={{ width: pct(Number(h.scheduledReservedMinutes) + Number(h.underReviewMinutes)) }} className="bg-teal-500" /></div>
      <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-xs text-slate-700 sm:grid-cols-4">
        <div><dt>{t("hours.authorised")}</dt><dd className="font-semibold">{formatMinutes(h.authorisedMinutes)}</dd></div>
        <div><dt>{t("hours.scheduled")}</dt><dd className="font-semibold">{formatMinutes(Number(h.scheduledReservedMinutes) + Number(h.underReviewMinutes))}</dd></div>
        <div><dt>{t("hours.used")}</dt><dd className="font-semibold">{formatMinutes(h.usedMinutes)}</dd></div>
        <div><dt>{t("hours.remaining")}</dt><dd className="font-semibold">{formatMinutes(h.remainingMinutes)}</dd></div></dl></div>);
  })}</div>;
}

function ScheduleScreen({ api, clientId }: { api: AwsApiClient; clientId: string }) {
  const { t } = useI18n(); const { when, hm } = useFmt();
  const [scope, setScope] = useState<"upcoming" | "past" | "cancelled">("upcoming");
  const q = useQuery({ queryKey: ["family-schedule", clientId, scope], retry: false, queryFn: () => api.get<{ visits: Visit[] }>(`/v1/family/clients/${clientId}/schedule`, { scope }) });
  return (
    <div className="space-y-3"><h1 className="text-xl font-semibold">{t("schedule.title")}</h1>
      <div role="tablist" aria-label={t("schedule.title")} className="flex gap-2">{(["upcoming", "past", "cancelled"] as const).map((s) => <button key={s} type="button" role="tab" aria-selected={scope === s} onClick={() => setScope(s)} className={cn("min-h-11 flex-1 rounded-xl px-3 text-sm font-medium", scope === s ? "bg-violet-700 text-white" : "bg-white text-slate-700 ring-1 ring-slate-200")}>{t(`schedule.${s}`)}</button>)}</div>
      <Status q={q}>{q.data && (q.data.visits.length === 0 ? <Card><p className="text-sm text-slate-700">{t("schedule.empty")}</p></Card> :
        <ul className="space-y-2">{q.data.visits.map((v) => { const [label, cls] = scope === "past" ? [v.visitState === "completed" ? t("schedule.completed") : v.visitState === "awaiting_confirmation" ? t("schedule.awaitingConfirmation") : t("schedule.ended"), "bg-slate-100 text-slate-800"] : chip(v, t)!;
          return <li key={v.startsAt}><Card><p className="font-medium">{when(v.startsAt)} – {hm(v.endsAt)}</p><p className="text-sm text-slate-700">{v.caregiverFirstName ? t("home.caregiver", { name: v.caregiverFirstName }) : t("schedule.noCaregiver")}</p><span className={cn("mt-2 inline-block rounded-full px-3 py-1 text-xs font-semibold", cls)}>{label}</span></Card></li>; })}</ul>)}</Status>
    </div>
  );
}

function RequestScreen({ api, clientId }: { api: AwsApiClient; clientId: string }) {
  const preview = usePreview();
  const cache = useQueryClient();
  const { t, language } = useI18n();
  const list = useQuery({ queryKey: ["family-requests", clientId], retry: false, queryFn: () => api.get<{ requests: Req[]; services: Array<{ serviceId: string; serviceName: string }> }>(`/v1/family/clients/${clientId}/requests`) });
  const [service, setService] = useState(""); const [start, setStart] = useState(""); const [end, setEnd] = useState(""); const [note, setNote] = useState("");
  const [warn, setWarn] = useState<string | null>(null); const [blocked, setBlocked] = useState<string | null>(null); const [done, setDone] = useState(false);
  const key = useRef(newIdempotencyKey());
  const tooLong = requestTooLong(start, end);
  const ready = !!service && !!start && !!end && !tooLong && !blocked;
  useEffect(() => {
    setWarn(null); setBlocked(null);
    if (!service || !start || !end || tooLong || new Date(end) <= new Date(start)) return;
    let live = true;
    api.post<{ overlap: string }>(`/v1/family/clients/${clientId}/requests/check`, { serviceId: service, startsAt: new Date(start).toISOString(), endsAt: new Date(end).toISOString() }).then((r) => {
      if (!live) return;
      if (r.overlap === "visit") setBlocked(t("request.overlapVisit"));
      else if (r.overlap === "duplicate") setBlocked(t("request.overlapDuplicate"));
      else if (r.overlap === "request") setWarn(t("request.overlapRequest"));
    }, () => undefined);
    return () => { live = false; };
  }, [api, clientId, service, start, end, tooLong, t]);
  const submit = useMutation({
    mutationFn: () => api.post(`/v1/family/clients/${clientId}/requests`, { serviceId: service, startsAt: new Date(start).toISOString(), endsAt: new Date(end).toISOString(), note, requestKey: key.current }),
    onSuccess: () => { key.current = newIdempotencyKey(); setDone(true); setService(""); setStart(""); setEnd(""); setNote(""); void cache.invalidateQueries({ queryKey: ["family-requests", clientId] }); void cache.invalidateQueries({ queryKey: ["family-home", clientId] }); },
  });
  return (
    <div className="space-y-4"><h1 className="text-xl font-semibold">{t("request.title")}</h1>
      {preview ? <PreviewOnly what={t("preview.requestForm")} /> : <Card>
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); setDone(false); if (ready) submit.mutate(); }}>
          <Status q={list}>{list.data ? <label className="block text-sm font-medium">{t("request.service")}
            <select required value={service} onChange={(e) => setService(e.target.value)} className="mt-1 block min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-base"><option value="">{t("request.choose")}</option>{list.data.services.map((s) => <option key={s.serviceId} value={s.serviceId}>{s.serviceName}</option>)}</select></label> : null}</Status>
          <label className="block text-sm font-medium">{t("request.start")}<input required type="datetime-local" min={toLocalInput(new Date())} value={start} onChange={(e) => setStart(e.target.value)} className="mt-1 block min-h-11 w-full rounded-lg border border-slate-300 px-3 text-base" /></label>
          <label className="block text-sm font-medium">{t("request.end")}<input required type="datetime-local" value={end} max={latestEnd(start) || undefined} onChange={(e) => setEnd(e.target.value)} className="mt-1 block min-h-11 w-full rounded-lg border border-slate-300 px-3 text-base" /></label>
          <p className="text-xs text-slate-600">{t("request.lengthHint", { hours: MAX_REQUEST_HOURS })}</p>
          {tooLong ? <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm">{t("request.tooLong", { hours: MAX_REQUEST_HOURS })}</p> : null}
          {blocked ? <p role="alert" data-testid="blocked" className="rounded-xl bg-red-50 p-3 text-sm">{blocked}</p> : null}
          {warn ? <p role="status" data-testid="overlap-warning" className="rounded-xl bg-amber-50 p-3 text-sm">{warn}</p> : null}
          <label className="block text-sm font-medium">{t("request.note")}<textarea maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} rows={3} className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-base" /></label>
          <button type="submit" disabled={!ready || submit.isPending} className="min-h-12 w-full rounded-xl bg-violet-700 px-4 font-semibold text-white disabled:opacity-50">{submit.isPending ? t("request.submitting") : t("request.submit")}</button>
          {submit.isError ? <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm">{language === "en" ? (submit.error as { message?: string })?.message || t("request.failed") : t("request.failed")}</p> : null}
          {done ? <p role="status" data-testid="submitted" className="rounded-xl bg-teal-50 p-3 text-sm">{t("request.done")}</p> : null}
        </form>
      </Card>}
      <Status q={list}>{list.data ? <div className="space-y-2"><h2 className="text-base font-semibold">{t("request.yours")}</h2>{list.data.requests.length === 0 ? <p className="text-sm text-slate-700">{t("request.none")}</p> :
        list.data.requests.map((r) => <RequestCard key={r.requestId} r={r} clientId={clientId} api={api} />)}</div> : null}</Status>
    </div>
  );
}

/** The screen words for a request's state, by the same logic as `familyRequestProgress`; an agency-written decline reason is shown as recorded. */
const PROGRESS_LABEL: Record<string, MessageKey> = { Declined: "request.label.declined", Cancelled: "request.label.cancelled", Confirmed: "request.label.confirmed", "Unable to fulfil": "request.label.unable", Closed: "request.label.closed", "Finding a caregiver": "request.label.finding", "Under review": "request.label.reviewing" };
const PROGRESS_DETAIL: Record<string, MessageKey> = { "The agency could not accept this request.": "request.detail.declined", "This request was cancelled.": "request.detail.cancelled", "A caregiver is assigned to this visit.": "request.detail.confirmed",
  "The agency was unable to fulfil this request. Contact the agency if you have questions.": "request.detail.unable", "This request is closed. Contact the agency if you have questions.": "request.detail.closed",
  "The agency accepted your request and is finding a caregiver. It is not scheduled yet.": "request.detail.finding", "The agency has your request and is reviewing it.": "request.detail.reviewing" };
const STEP_KEYS: MessageKey[] = ["request.step.submitted", "request.step.review", "request.step.finding", "request.step.confirmed"];

function RequestCard({ r, clientId, api }: { r: Req; clientId: string; api: AwsApiClient }) {
  const preview = usePreview();
  const cache = useQueryClient();
  const { t } = useI18n(); const { when, hm } = useFmt();
  const p = familyRequestProgress(r); const done = requestStepsDone(p.stage);
  const label = PROGRESS_LABEL[p.label] ? t(PROGRESS_LABEL[p.label]!) : p.label;
  const detail = PROGRESS_DETAIL[p.detail] ? t(PROGRESS_DETAIL[p.detail]!) : p.detail;
  const cancel = useMutation({ mutationFn: () => api.post(`/v1/family/clients/${clientId}/requests/${r.requestId}/cancel`, { reason: "Cancelled by the family" }), onSuccess: () => { void cache.invalidateQueries({ queryKey: ["family-requests", clientId] }); void cache.invalidateQueries({ queryKey: ["family-home", clientId] }); } });
  const open = p.stage === "reviewing" || p.stage === "finding";
  return (
    <Card><p className="font-medium">{r.serviceName}</p><p className="text-sm text-slate-700">{when(r.startsAt)} – {hm(r.endsAt)}</p>
      {done ? <ol className="mt-3 flex gap-1" aria-label={t("request.progress")}>{REQUEST_STEPS.map((s, i) => <li key={s} aria-current={i === done - 1 ? "step" : undefined} className={cn("flex-1 rounded-lg px-1 py-1.5 text-center text-[11px] leading-tight", i < done ? "bg-violet-700 text-white" : "bg-slate-100 text-slate-600")}>{t(STEP_KEYS[i]!)}</li>)}</ol>
        : <span className="mt-2 inline-block rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold">{label}</span>}
      <p className="mt-2 text-sm"><strong>{label}.</strong> {detail}{p.stage === "confirmed" && r.caregiverName ? t("request.caregiverSuffix", { name: r.caregiverName }) : ""}</p>
      {open && !preview ? <button type="button" disabled={cancel.isPending} onClick={() => { if (window.confirm(t("request.cancelConfirm"))) cancel.mutate(); }} className="mt-2 min-h-11 rounded-lg px-3 text-sm font-medium text-red-700 underline">{t("request.cancel")}</button> : null}
      {cancel.isError ? <p role="alert" className="mt-2 text-sm text-red-700">{t("request.cancelFailed")}</p> : null}</Card>
  );
}

function SignRoute({ api, clientId }: { api: AwsApiClient; clientId: string }) {
  const { visitId } = useParams();
  const preview = usePreview(); const { t } = useI18n();
  if (preview) return <PreviewOnly what={t("preview.signForm")} />;
  return visitId ? <ReviewAndSign api={api} clientId={clientId} visitId={visitId} /> : <Navigate to={`/portal/${clientId}/visits`} replace />;
}

function VisitsScreen({ api, clientId }: { api: AwsApiClient; clientId: string }) {
  const { t } = useI18n(); const { when, hm } = useFmt();
  const q = useQuery({ queryKey: ["family-visits", clientId], retry: false, queryFn: () => api.get<{ visits: Array<{ visitId: string; serviceDate: string; timeIn: string; timeOut: string | null; workedMinutes: number | null; serviceName: string; caregiverFirstName: string | null; confirmation: string; signatureState?: string; canSign?: boolean }> }>(`/v1/family/clients/${clientId}/visits`) });
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [filter, setFilter] = useState<SignatureFilter>(params.get("show") === "needs" ? "needs" : "all");
  const words: Record<string, string> = { confirmed: t("visits.confirmed"), under_review: t("visits.underReview"), awaiting_confirmation: t("visits.awaitingConfirmation"), in_progress: t("visits.inProgress") };
  return (
    <div className="space-y-3"><h1 className="text-xl font-semibold">{t("visits.title")}</h1>
      {q.data?.visits.some((v) => v.signatureState !== undefined && v.signatureState !== "none") ? <div role="group" aria-label={t("visits.filterLabel")} className="flex flex-wrap gap-2">{FILTERS.map(([key]) => <button key={key} type="button" aria-pressed={filter === key} onClick={() => setFilter(key)} className={cn("min-h-11 rounded-full border px-4 text-sm font-medium", filter === key ? "border-violet-800 bg-violet-800 text-white" : "border-slate-300 bg-white")}>{t(`visits.${key}`)}</button>)}</div> : null}
      <Status q={q}>{q.data && (q.data.visits.filter((v) => matchesFilter(v.signatureState, filter)).length === 0 ? <Card><p className="text-sm text-slate-700">{filter === "all" ? t("visits.none") : t("visits.noneFiltered")}</p></Card> :
        <ul className="space-y-2">{q.data.visits.filter((v) => matchesFilter(v.signatureState, filter)).map((v) => <li key={v.visitId}><Card><p className="font-medium">{v.serviceName}</p>
          <p className="text-sm text-slate-700">{when(v.timeIn)}{v.timeOut ? ` – ${hm(v.timeOut)}` : ""}{v.workedMinutes ? ` · ${formatMinutes(v.workedMinutes)}` : ""}</p>
          <p className="text-sm text-slate-700">{v.caregiverFirstName ? t("home.caregiver", { name: v.caregiverFirstName }) : ""}</p>
          <span className="mt-2 inline-flex items-center gap-1.5"><span className="inline-block rounded-full bg-violet-100 px-3 py-1 text-xs font-semibold text-violet-900">{words[v.confirmation] ?? v.confirmation}</span>{v.confirmation === "awaiting_confirmation" && !(v.canSign && v.signatureState === "needs_signature") ? <InfoTip>{t("visits.linkNote")}</InfoTip> : null}</span>
          {v.canSign && v.signatureState === "needs_signature" ? <button type="button" onClick={() => navigate(`/portal/${clientId}/visits/${v.visitId}/sign`)} className="mt-2 block min-h-11 rounded-lg bg-violet-800 px-4 font-semibold text-white">{t("visits.reviewSign")}</button> : null}
          {v.signatureState === "reported" ? <p className="mt-2 text-xs text-slate-600">{t("visits.reported")}</p> : null}</Card></li>)}</ul>)}</Status>
    </div>
  );
}

function NotificationsScreen({ api, clientId }: { api: AwsApiClient; clientId: string }) {
  const cache = useQueryClient();
  const { t } = useI18n(); const { when } = useFmt();
  const sig = useSignatureSummary(api, clientId);
  const q = useQuery({ queryKey: ["family-notes", clientId], retry: false, queryFn: () => api.get<{ notifications: Array<{ requestId: string; stage: string; serviceName: string; startsAt: string; reason: string | null; changedAt: string; unread: boolean }> }>(`/v1/family/clients/${clientId}/notifications`) });
  const preview = usePreview();
  const mark = useMutation({ mutationFn: () => api.post(`/v1/family/clients/${clientId}/notifications/read`, {}), onSuccess: () => void cache.invalidateQueries({ queryKey: ["family-notes", clientId] }) });
  const text: Record<string, string> = { reviewing: t("notifications.reviewing"), finding: t("notifications.finding"), confirmed: t("notifications.confirmed"), declined: t("notifications.declined"), cancelled: t("notifications.cancelled"), closed: t("notifications.closed") };
  return (
    <div className="space-y-3"><div className="flex items-center justify-between"><div className="flex items-center gap-1.5"><h1 className="text-xl font-semibold">{t("notifications.title")}</h1><InfoTip>{t("notifications.note")}</InfoTip></div>
      <button type="button" onClick={() => mark.mutate()} disabled={preview || mark.isPending || !q.data?.notifications.some((n) => n.unread)} className="min-h-11 rounded-lg px-3 text-sm underline disabled:opacity-40">{t("notifications.markRead")}</button></div>
      {sig.data?.canSign && sig.data.awaiting > 0 ? <Card className="border-amber-300 bg-amber-50"><p className="text-sm font-semibold">{t("alert.awaiting", { n: sig.data.awaiting })}</p>
        <NavLink to={`/portal/${clientId}/visits?show=needs`} className="mt-2 inline-flex min-h-11 items-center rounded-lg bg-violet-800 px-4 font-semibold text-white">{t("visits.reviewSign")}</NavLink></Card> : null}
      <Status q={q}>{q.data && (q.data.notifications.length === 0 && !(sig.data?.canSign && sig.data.awaiting > 0) ? <Card><p className="text-sm text-slate-700">{t("notifications.none")}</p></Card> :
        <ul className="space-y-2">{q.data.notifications.map((n) => <li key={`${n.requestId}:${n.stage}`}><Card className={n.unread ? "border-teal-300" : ""}>
          <p className="text-sm"><strong>{n.serviceName}</strong> {t("notifications.on", { service: "", when: when(n.startsAt) }).trim()} {text[n.stage] ?? ""}</p>{n.reason ? <p className="mt-1 text-sm text-slate-700">{t("notifications.reason", { reason: n.reason })}</p> : null}
          <p className="mt-1 text-xs text-slate-600">{when(n.changedAt)}{n.unread ? ` · ${t("notifications.new")}` : ""}</p></Card></li>)}</ul>)}</Status>
    </div>
  );
}

function AccessScreen({ me, clientId }: { me: FamilyMe; clientId: string }) {
  const signOut = useSignOut();
  const { t } = useI18n();
  const rel = (relationship: string | null | undefined, other?: string | null) => !relationship ? t("rel.notSet") : relationship === "other" ? (other?.trim() ? t("rel.otherWith", { text: other.trim() }) : t("rel.otherKind")) : t(`rel.${relationship}` as MessageKey);
  return (
    <div className="space-y-3"><h1 className="text-xl font-semibold">{t("access.title")}</h1>
      <Card title={t("access.signedInAs")}><p className="text-sm">{me.representative!.displayName}</p><p className="text-sm text-slate-700">{me.representative!.organizationName}</p></Card>
      <Card title={t("access.youCanSee")} help={t("access.note")}><ul className="space-y-1 text-sm">{me.clients.map((c) => <li key={c.clientId} className="flex items-center gap-2"><ShieldCheck size={16} aria-hidden className="text-teal-700" /><span>{c.firstName}{c.clientId === clientId ? t("access.viewing") : ""}{c.relationship ? t("access.youAre", { relationship: rel(c.relationship, c.relationshipOther) }) : ""}{c.canViewHours ? t("access.hoursShown") : ""}{c.canSign ? t("access.maySign") : ""}</span></li>)}</ul></Card>
      {signOut ? <button type="button" onClick={() => void signOut()} className="min-h-12 w-full rounded-xl border border-slate-300 bg-white px-4 font-semibold">{t("common.signOut")}</button> : null}
    </div>
  );
}

/** On a phone: the secondary destinations (Notifications, My Access, Help / Contact, Profile). */
function MoreScreen({ clientId, unread }: { clientId: string; unread: number }) {
  const { t } = useI18n();
  const signOut = useSignOut();
  return (
    <div className="space-y-3"><h1 className="text-xl font-semibold">{t("nav.more")}</h1>
      <ul className="space-y-2">{NAV.filter((n) => !PRIMARY.has(n.to)).map((n) => <li key={n.to}><NavLink to={`/portal/${clientId}/${n.to}`} className="flex min-h-14 items-center gap-3 rounded-xl border border-violet-200 bg-white px-4 font-medium"><n.icon size={20} aria-hidden />{t(n.label)}
        {n.to === "notifications" && unread > 0 ? <span aria-label={t("nav.unread", { n: unread })} className="ml-auto rounded-full bg-teal-600 px-2 text-xs font-bold text-white">{unread}</span> : null}</NavLink></li>)}</ul>
      {signOut ? <button type="button" onClick={() => void signOut()} className="flex min-h-14 w-full items-center gap-3 rounded-xl border border-slate-300 bg-white px-4 font-semibold"><LogOut size={20} aria-hidden /> {t("common.signOut")}</button> : null}
    </div>
  );
}

/** Profile: who is signed in and the language. The language choice is the shared framework's (saved to the person, changes at once, no sign-out). */
function ProfileScreen({ me }: { me: FamilyMe }) {
  const { t } = useI18n();
  const signOut = useSignOut();
  return (
    <div className="space-y-3"><h1 className="text-xl font-semibold">{t("profile.title")}</h1>
      <Card title={t("access.signedInAs")}><p className="text-sm">{me.representative!.displayName}</p><p className="text-sm text-slate-700">{me.representative!.organizationName}</p></Card>
      {usePreview() ? null : <Card title={t("profile.language")} help={t("profile.languageNote")}><LanguageSwitch /></Card>}
      {signOut ? <button type="button" onClick={() => void signOut()} className="min-h-12 w-full rounded-xl border border-slate-300 bg-white px-4 font-semibold">{t("common.signOut")}</button> : null}
    </div>
  );
}
