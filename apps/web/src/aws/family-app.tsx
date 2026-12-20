// Parent & Family Portal (0140, switch familyAccess). A signed-in authorised representative sees ONLY this area: Home, Schedule, Request Care, Visit History, Notifications, My Access.
// FamilyGate asks the server who the person is (GET /v1/family/me). Staff and caregivers are not representatives, so they get the normal app untouched; a representative never reaches
// the staff screens (the server refuses them anyway: a family sign-in has no agency membership). The client in the address is only a request: the server decides every time.
import { useEffect, useMemo, useRef, useState, type PropsWithChildren, type ReactNode } from "react";
import { NavLink, Navigate, Route, Routes, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, CalendarDays, ClipboardList, Home, KeyRound, LifeBuoy, LogOut, PlusCircle, ShieldCheck } from "lucide-react";
import { useAuth } from "@carelik/auth";
import { cn } from "@carelik/ui";
import type { AwsApiClient } from "@/lib/aws-api";
import { newIdempotencyKey } from "@/lib/sv-backend";
import { LABEL_STORAGE } from "./label-address";
import { ReviewAndSign } from "./family-sign";
import { formatMinutes, latestEnd, MAX_REQUEST_HOURS, REQUEST_STEPS, familyRequestProgress, requestStepsDone, requestTooLong, toLocalInput, relationshipLabel, FILTERS, matchesFilter, type SignatureFilter } from "./family-portal";

export interface FamilyMe { representative: { id: string; displayName: string; organizationName: string } | null; clients: Array<{ clientId: string; firstName: string; canViewHours: boolean; relationship?: string | null; relationshipOther?: string | null; canSign?: boolean }> }
interface Visit { startsAt: string; endsAt: string; coverage: "covered" | "not_covered" | "cancelled"; caregiverFirstName: string | null; visitState: string }
interface Req { requestId: string; status: string; decision: string | null; decisionReason: string | null; serviceName: string; startsAt: string; endsAt: string; caregiverName: string | null; shortNotice: boolean }
interface Hours { serviceName: string; authorisedMinutes: number; scheduledReservedMinutes: number; usedMinutes: number; underReviewMinutes: number; remainingMinutes: number }
const TOKEN = /^[0-9a-f]{64}$/;
const when = (iso: string) => new Date(iso).toLocaleString([], { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const hm = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

const HINT = "ogevia.family.hint";
const hint = () => { try { return localStorage.getItem(HINT) === "1"; } catch { return false; } };
const remember = (isFamily: boolean) => { try { if (isFamily) localStorage.setItem(HINT, "1"); else localStorage.removeItem(HINT); } catch { /* A blocked store only means one brief wait next time. */ } };

/**
 * Wraps the signed-in app. Anyone who is not a representative (including when the feature is not switched on and the call fails) sees the normal app, unchanged and with no added wait.
 * The only exception is a browser that last saw a representative: it waits for the answer instead of flashing the staff screens. The hint is a convenience; the server decides everything.
 */
export function FamilyGate({ api, children }: PropsWithChildren<{ api: AwsApiClient }>) {
  const me = useQuery({ queryKey: ["family-me"], queryFn: () => api.get<FamilyMe>("/v1/family/me"), retry: false, staleTime: 60_000 });
  const isFamily = !!me.data?.representative;
  useEffect(() => { if (!me.isPending) remember(isFamily); }, [me.isPending, isFamily]);
  if (me.isPending) return hint() ? <p role="status" className="p-6 text-sm text-slate-600">Loading…</p> : <>{children}</>;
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
      {state === "working" ? <p role="status">Opening…</p> : (
        <div role="alert" data-testid="family-denied" className="rounded-2xl border border-slate-200 bg-white p-5">
          <h1 className="text-lg font-semibold">Access not available</h1>
          <p className="mt-1 text-sm text-slate-700">This sticker cannot be used with your sign-in. If you think this is a mistake, contact the agency.</p>
          <NavLink to="/portal" className="mt-4 inline-flex min-h-11 items-center rounded-xl bg-violet-700 px-4 text-sm font-semibold text-white">Go to my portal</NavLink>
        </div>
      )}
    </Frame>
  );
}

function Frame({ title, children }: { title: string; children: ReactNode }) {
  const { signOut } = useAuth();
  return (
    <div className="min-h-screen bg-violet-50/60 text-slate-900">
      <header className="flex items-center justify-between bg-violet-800 px-4 py-3 text-white">
        <span className="text-base font-semibold">{title}</span>
        <button type="button" onClick={() => void signOut()} className="inline-flex min-h-11 items-center gap-1 rounded-lg px-2 text-sm underline-offset-2 hover:underline"><LogOut size={16} aria-hidden /> Sign out</button>
      </header>
      <main className="mx-auto max-w-3xl p-4">{children}</main>
    </div>
  );
}

function Chooser({ me }: { me: FamilyMe }) {
  if (me.clients.length === 1) return <Navigate to={`/portal/${me.clients[0]!.clientId}`} replace />;
  return (
    <Frame title={me.representative!.organizationName}>
      <h1 className="text-xl font-semibold">Welcome, {me.representative!.displayName}</h1>
      {me.clients.length === 0 ? <p className="mt-3 text-sm text-slate-700">You do not have access to any client right now. Contact the agency.</p> : <>
        <p className="mt-1 text-sm text-slate-700">Whose care would you like to see?</p>
        <ul className="mt-3 space-y-2">{me.clients.map((c) => <li key={c.clientId}><NavLink to={`/portal/${c.clientId}`} className="flex min-h-12 items-center rounded-xl border border-violet-200 bg-white px-4 font-medium">{c.firstName}</NavLink></li>)}</ul></>}
    </Frame>
  );
}

function HelpScreen({ api, clientId }: { api: AwsApiClient; clientId: string }) {
  const q = useQuery({ queryKey: ["family-home", clientId], retry: false, queryFn: () => api.get<{ home: { organizationName: string; contactPhone: string | null; contactEmail: string | null } }>(`/v1/family/clients/${clientId}/home`) });
  return (
    <Status q={q}>{q.data ? <div className="space-y-4">
      <h1 className="text-2xl font-semibold text-violet-950">Help / Contact</h1>
      <Card title={q.data.home.organizationName}>
        {q.data.home.contactPhone || q.data.home.contactEmail ? (
          <ul className="space-y-2 text-sm">
            {q.data.home.contactPhone ? <li>Phone: <a className="inline-flex min-h-11 items-center font-medium text-violet-800 underline" href={`tel:${q.data.home.contactPhone.replace(/[^0-9+]/g, "")}`}>{q.data.home.contactPhone}</a></li> : null}
            {q.data.home.contactEmail ? <li>Email: <a className="inline-flex min-h-11 items-center break-all font-medium text-violet-800 underline" href={`mailto:${q.data.home.contactEmail}`}>{q.data.home.contactEmail}</a></li> : null}
          </ul>
        ) : <p className="text-sm text-slate-700">Your agency has not added contact details here yet. Please use the phone number or email they gave you.</p>}
        <p className="mt-3 text-xs text-slate-600">For changes to a visit, use Request Care or call the agency. This page does not send messages.</p>
      </Card>
    </div> : null}</Status>
  );
}

const NAV = [
  { to: "", label: "Home", icon: Home, end: true }, { to: "schedule", label: "Schedule", icon: CalendarDays, end: false }, { to: "request", label: "Request Care", icon: PlusCircle, end: false },
  { to: "visits", label: "Visit History", icon: ClipboardList, end: false }, { to: "notifications", label: "Notifications", icon: Bell, end: false }, { to: "access", label: "My Access", icon: KeyRound, end: false },
  { to: "help", label: "Help / Contact", icon: LifeBuoy, end: false },
];

function ClientArea({ api, me }: { api: AwsApiClient; me: FamilyMe }) {
  const { clientId = "" } = useParams();
  const { signOut } = useAuth();
  const navigate = useNavigate();
  const mine = me.clients.find((c) => c.clientId === clientId);
  const unread = useQuery({ queryKey: ["family-notes", clientId], enabled: !!mine, retry: false, queryFn: () => api.get<{ unread: number }>(`/v1/family/clients/${clientId}/notifications`) });
  if (!mine) return <Navigate to="/portal" replace />;                 // a client the person was not granted is simply not there (the server refuses it as well)
  const base = `/portal/${clientId}`;
  return (
    <div className="min-h-screen bg-violet-50/60 text-slate-900 md:flex">
      <nav aria-label="Family portal" className="fixed inset-x-0 bottom-0 z-10 flex border-t border-violet-200 bg-white md:static md:inset-auto md:w-60 md:flex-col md:border-r md:border-t-0 md:bg-violet-900 md:p-3 md:text-white">
        <p className="hidden px-2 py-3 text-lg font-semibold md:block">{me.representative!.organizationName}</p>
        {NAV.map((n) => (
          <NavLink key={n.label} to={n.to ? `${base}/${n.to}` : base} end={n.end}
            className={({ isActive }) => cn(n.to === "help" && "max-md:hidden", "relative flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 px-1 text-[11px] md:min-h-11 md:flex-none md:flex-row md:justify-start md:gap-3 md:rounded-lg md:px-3 md:text-sm", isActive ? "font-semibold text-violet-800 md:bg-violet-700 md:text-white" : "text-slate-600 md:text-violet-100")}>
            <n.icon size={20} aria-hidden /><span>{n.label}</span>
            {n.label === "Notifications" && (unread.data?.unread ?? 0) > 0 ? <span aria-label={`${unread.data!.unread} unread`} className="absolute right-3 top-1 rounded-full bg-teal-600 px-1.5 text-[10px] font-bold text-white md:static md:ml-auto">{unread.data!.unread}</span> : null}
          </NavLink>
        ))}
        <button type="button" onClick={() => void signOut()} className="hidden min-h-11 items-center gap-3 rounded-lg px-3 text-sm text-violet-100 md:mt-auto md:flex"><LogOut size={20} aria-hidden /> Sign out</button>
      </nav>
      <main className="min-w-0 flex-1 p-4 pb-24 md:p-8">
        <div className="mx-auto max-w-3xl">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-slate-700">Welcome, <strong>{me.representative!.displayName}</strong> <NavLink to={`${base}/help`} className="ml-2 inline-flex min-h-11 items-center font-medium text-violet-800 underline md:hidden">Help</NavLink></p>
            {me.clients.length > 1
              ? <label className="text-sm">Viewing: <select aria-label="Client" value={clientId} onChange={(e) => navigate(`/portal/${e.target.value}`)} className="ml-1 min-h-11 rounded-lg border border-slate-300 bg-white px-2">{me.clients.map((c) => <option key={c.clientId} value={c.clientId}>{c.firstName}</option>)}</select></label>
              : <p className="text-sm text-slate-700">Viewing: <strong>{mine.firstName}</strong></p>}
          </div>
          <Routes>
            <Route index element={<HomeScreen api={api} clientId={clientId} />} />
            <Route path="schedule" element={<ScheduleScreen api={api} clientId={clientId} />} />
            <Route path="request" element={<RequestScreen api={api} clientId={clientId} />} />
            <Route path="visits" element={<VisitsScreen api={api} clientId={clientId} />} />
            <Route path="visits/:visitId/sign" element={<SignRoute api={api} clientId={clientId} />} />
            <Route path="notifications" element={<NotificationsScreen api={api} clientId={clientId} />} />
            <Route path="access" element={<AccessScreen me={me} clientId={clientId} />} />
            <Route path="help" element={<HelpScreen api={api} clientId={clientId} />} />
            <Route path="*" element={<Navigate to={base} replace />} />
          </Routes>
        </div>
      </main>
    </div>
  );
}

const Card = ({ title, children, className }: { title?: string; children: ReactNode; className?: string }) => (
  <section className={cn("rounded-2xl border border-violet-100 bg-white p-4 shadow-sm", className)}>{title ? <h2 className="mb-2 text-base font-semibold text-violet-900">{title}</h2> : null}{children}</section>
);
function Status({ q, children }: { q: { isPending: boolean; isError: boolean; refetch: () => unknown }; children: ReactNode }) {
  if (q.isPending) return <p role="status" className="text-sm text-slate-600">Loading…</p>;
  if (q.isError) return <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm">We could not load this. <button type="button" className="underline" onClick={() => void q.refetch()}>Try again</button></p>;
  return <>{children}</>;
}
const chip = (v: Visit) => v.coverage === "cancelled" ? ["Cancelled", "bg-slate-100 text-slate-700"] : v.coverage === "covered" ? ["Confirmed", "bg-teal-100 text-teal-900"] : ["Awaiting caregiver", "bg-amber-100 text-amber-900"];

/** 0143 (R65): visits waiting for THIS person's signature. Derived by the server from the visit's state, so it vanishes by itself when signed, reported or revoked. A refusal (switch off, not a signer) shows nothing. */
function useSignatureSummary(api: AwsApiClient, clientId: string) {
  return useQuery({ queryKey: ["family-signature-summary", clientId], retry: false, queryFn: () => api.get<{ awaiting: number; oldestTimeOut: string | null; canSign: boolean }>(`/v1/family/clients/${clientId}/signature-summary`) });
}
const awaitingText = (n: number) => `${n} Visit${n === 1 ? "" : "s"} Awaiting Your Signature`;

function HomeScreen({ api, clientId }: { api: AwsApiClient; clientId: string }) {
  const sig = useSignatureSummary(api, clientId);
  const q = useQuery({ queryKey: ["family-home", clientId], retry: false, queryFn: () => api.get<{ home: { organizationName: string; clientName: string; contactPhone: string | null; contactEmail: string | null }; nextVisits: Visit[]; openRequests: number; hours: Hours[] | null }>(`/v1/family/clients/${clientId}/home`) });
  return (
    <Status q={q}>{q.data ? <div className="space-y-4">
      <h1 className="text-2xl font-semibold text-violet-950">{q.data.home.clientName}</h1>
      {sig.data?.canSign && sig.data.awaiting > 0 ? <NavLink to={`/portal/${clientId}/visits?show=needs`} role="alert" className="flex min-h-14 items-center justify-between rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 font-semibold text-amber-950"><span>{awaitingText(sig.data.awaiting)}</span><span className="text-sm underline">Review &amp; Sign</span></NavLink> : null}
      <Card title="Next visit">
        {q.data.nextVisits[0] ? (() => { const v = q.data!.nextVisits[0]!; const [label, cls] = chip(v)!; return (
          <div data-testid="next-visit"><p className="text-lg font-medium">{when(v.startsAt)} – {hm(v.endsAt)}</p>
            <p className="text-sm text-slate-700">{v.caregiverFirstName ? `Caregiver: ${v.caregiverFirstName}` : "A caregiver has not been confirmed yet."}</p>
            <span className={cn("mt-2 inline-block rounded-full px-3 py-1 text-xs font-semibold", cls)}>{label}</span></div>); })()
          : <p className="text-sm text-slate-700">No visits are scheduled yet.</p>}
      </Card>
      {q.data.hours ? <Card title="Care & authorisation (this month)"><HoursBar hours={q.data.hours} /></Card> : null}
      <Card title="Pending requests"><p className="text-sm">{q.data.openRequests ? `${q.data.openRequests} request${q.data.openRequests === 1 ? "" : "s"} waiting for the agency.` : "Nothing is waiting."}</p></Card>
      <div className="grid grid-cols-2 gap-3">
        {[["request", "Request care", PlusCircle], ["schedule", "View schedule", CalendarDays], ["visits", "Visit history", ClipboardList], ["notifications", "Notifications", Bell]].map(([to, label, Icon]) => {
          const I = Icon as typeof Home; return <NavLink key={to as string} to={`/portal/${clientId}/${to}`} className="flex min-h-16 items-center gap-2 rounded-2xl bg-teal-600 px-4 font-semibold text-white"><I size={20} aria-hidden />{label as string}</NavLink>; })}
      </div>
    </div> : null}</Status>
  );
}

/** Authorised, scheduled/reserved, used and remaining, in the office's own terms. Hours only; never a rate or an amount. */
function HoursBar({ hours }: { hours: Hours[] }) {
  return <div className="space-y-4">{hours.map((h) => {
    const total = Math.max(1, Number(h.authorisedMinutes)); const pct = (n: number) => `${Math.min(100, (Number(n) / total) * 100)}%`;
    return (<div key={h.serviceName}><p className="text-sm font-medium">{h.serviceName}</p>
      <div className="mt-1 flex h-3 overflow-hidden rounded-full bg-slate-100" role="img" aria-label={`${formatMinutes(h.remainingMinutes)} remaining of ${formatMinutes(h.authorisedMinutes)}`}>
        <div style={{ width: pct(h.usedMinutes) }} className="bg-violet-700" /><div style={{ width: pct(Number(h.scheduledReservedMinutes) + Number(h.underReviewMinutes)) }} className="bg-teal-500" /></div>
      <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-xs text-slate-700 sm:grid-cols-4">
        <div><dt>Authorised</dt><dd className="font-semibold">{formatMinutes(h.authorisedMinutes)}</dd></div>
        <div><dt>Scheduled / reserved</dt><dd className="font-semibold">{formatMinutes(Number(h.scheduledReservedMinutes) + Number(h.underReviewMinutes))}</dd></div>
        <div><dt>Used</dt><dd className="font-semibold">{formatMinutes(h.usedMinutes)}</dd></div>
        <div><dt>Remaining</dt><dd className="font-semibold">{formatMinutes(h.remainingMinutes)}</dd></div></dl></div>);
  })}
    <p className="text-xs text-slate-600">Scheduled / reserved includes booked visits and visits still waiting to be confirmed. Hours only; this is not a billing statement.</p></div>;
}

function ScheduleScreen({ api, clientId }: { api: AwsApiClient; clientId: string }) {
  const [scope, setScope] = useState<"upcoming" | "past" | "cancelled">("upcoming");
  const q = useQuery({ queryKey: ["family-schedule", clientId, scope], retry: false, queryFn: () => api.get<{ visits: Visit[] }>(`/v1/family/clients/${clientId}/schedule`, { scope }) });
  return (
    <div className="space-y-3"><h1 className="text-xl font-semibold">Schedule</h1>
      <div role="tablist" aria-label="Schedule" className="flex gap-2">{(["upcoming", "past", "cancelled"] as const).map((s) => <button key={s} type="button" role="tab" aria-selected={scope === s} onClick={() => setScope(s)} className={cn("min-h-11 flex-1 rounded-xl px-3 text-sm font-medium capitalize", scope === s ? "bg-violet-700 text-white" : "bg-white text-slate-700 ring-1 ring-slate-200")}>{s}</button>)}</div>
      <Status q={q}>{q.data && (q.data.visits.length === 0 ? <Card><p className="text-sm text-slate-700">Nothing to show here.</p></Card> :
        <ul className="space-y-2">{q.data.visits.map((v) => { const [label, cls] = scope === "past" ? [v.visitState === "completed" ? "Completed" : v.visitState === "awaiting_confirmation" ? "Awaiting confirmation" : "Ended", "bg-slate-100 text-slate-800"] : chip(v)!;
          return <li key={v.startsAt}><Card><p className="font-medium">{when(v.startsAt)} – {hm(v.endsAt)}</p><p className="text-sm text-slate-700">{v.caregiverFirstName ? `Caregiver: ${v.caregiverFirstName}` : "No caregiver confirmed"}</p><span className={cn("mt-2 inline-block rounded-full px-3 py-1 text-xs font-semibold", cls)}>{label}</span></Card></li>; })}</ul>)}</Status>
    </div>
  );
}

function RequestScreen({ api, clientId }: { api: AwsApiClient; clientId: string }) {
  const cache = useQueryClient();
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
      if (r.overlap === "visit") setBlocked("That time overlaps a visit already scheduled. Choose a different time.");
      else if (r.overlap === "duplicate") setBlocked("This request has already been submitted.");
      else if (r.overlap === "request") setWarn("That time overlaps another request that is still waiting. You can still submit; the office will review both so you are not booked twice.");
    }, () => undefined);
    return () => { live = false; };
  }, [api, clientId, service, start, end, tooLong]);
  const submit = useMutation({
    mutationFn: () => api.post(`/v1/family/clients/${clientId}/requests`, { serviceId: service, startsAt: new Date(start).toISOString(), endsAt: new Date(end).toISOString(), note, requestKey: key.current }),
    onSuccess: () => { key.current = newIdempotencyKey(); setDone(true); setService(""); setStart(""); setEnd(""); setNote(""); void cache.invalidateQueries({ queryKey: ["family-requests", clientId] }); void cache.invalidateQueries({ queryKey: ["family-home", clientId] }); },
  });
  return (
    <div className="space-y-4"><h1 className="text-xl font-semibold">Request care</h1>
      <Card>
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); setDone(false); if (ready) submit.mutate(); }}>
          <Status q={list}>{list.data ? <label className="block text-sm font-medium">Service
            <select required value={service} onChange={(e) => setService(e.target.value)} className="mt-1 block min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-base"><option value="">Choose a service</option>{list.data.services.map((s) => <option key={s.serviceId} value={s.serviceId}>{s.serviceName}</option>)}</select></label> : null}</Status>
          <label className="block text-sm font-medium">Start<input required type="datetime-local" min={toLocalInput(new Date())} value={start} onChange={(e) => setStart(e.target.value)} className="mt-1 block min-h-11 w-full rounded-lg border border-slate-300 px-3 text-base" /></label>
          <label className="block text-sm font-medium">End<input required type="datetime-local" value={end} max={latestEnd(start) || undefined} onChange={(e) => setEnd(e.target.value)} className="mt-1 block min-h-11 w-full rounded-lg border border-slate-300 px-3 text-base" /></label>
          <p className="text-xs text-slate-600">Requests are 3 to {MAX_REQUEST_HOURS} hours long.</p>
          {tooLong ? <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm">The longest request is {MAX_REQUEST_HOURS} hours.</p> : null}
          {blocked ? <p role="alert" data-testid="blocked" className="rounded-xl bg-red-50 p-3 text-sm">{blocked}</p> : null}
          {warn ? <p role="status" data-testid="overlap-warning" className="rounded-xl bg-amber-50 p-3 text-sm">{warn}</p> : null}
          <label className="block text-sm font-medium">Note for the office (optional)<textarea maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} rows={3} className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-base" /></label>
          <button type="submit" disabled={!ready || submit.isPending} className="min-h-12 w-full rounded-xl bg-violet-700 px-4 font-semibold text-white disabled:opacity-50">{submit.isPending ? "Submitting…" : "Submit request"}</button>
          {submit.isError ? <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm">{(submit.error as { message?: string })?.message || "Not submitted. Check your connection and try again; it will not be sent twice."}</p> : null}
          {done ? <p role="status" data-testid="submitted" className="rounded-xl bg-teal-50 p-3 text-sm">Submitted. The agency has your request. You will see it move below.</p> : null}
        </form>
      </Card>
      <Status q={list}>{list.data ? <div className="space-y-2"><h2 className="text-base font-semibold">Your requests</h2>{list.data.requests.length === 0 ? <p className="text-sm text-slate-700">No requests yet.</p> :
        list.data.requests.map((r) => <RequestCard key={r.requestId} r={r} clientId={clientId} api={api} />)}</div> : null}</Status>
    </div>
  );
}

function RequestCard({ r, clientId, api }: { r: Req; clientId: string; api: AwsApiClient }) {
  const cache = useQueryClient();
  const p = familyRequestProgress(r); const done = requestStepsDone(p.stage);
  const cancel = useMutation({ mutationFn: () => api.post(`/v1/family/clients/${clientId}/requests/${r.requestId}/cancel`, { reason: "Cancelled by the family" }), onSuccess: () => { void cache.invalidateQueries({ queryKey: ["family-requests", clientId] }); void cache.invalidateQueries({ queryKey: ["family-home", clientId] }); } });
  const open = p.stage === "reviewing" || p.stage === "finding";
  return (
    <Card><p className="font-medium">{r.serviceName}</p><p className="text-sm text-slate-700">{when(r.startsAt)} – {hm(r.endsAt)}</p>
      {done ? <ol className="mt-3 flex gap-1" aria-label="Progress">{REQUEST_STEPS.map((s, i) => <li key={s} aria-current={i === done - 1 ? "step" : undefined} className={cn("flex-1 rounded-lg px-1 py-1.5 text-center text-[11px] leading-tight", i < done ? "bg-violet-700 text-white" : "bg-slate-100 text-slate-600")}>{s}</li>)}</ol>
        : <span className="mt-2 inline-block rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold">{p.label}</span>}
      <p className="mt-2 text-sm"><strong>{p.label}.</strong> {p.detail}{p.stage === "confirmed" && r.caregiverName ? ` Caregiver: ${r.caregiverName}.` : ""}</p>
      {open ? <button type="button" disabled={cancel.isPending} onClick={() => { if (window.confirm("Cancel this request?")) cancel.mutate(); }} className="mt-2 min-h-11 rounded-lg px-3 text-sm font-medium text-red-700 underline">Cancel request</button> : null}
      {cancel.isError ? <p role="alert" className="mt-2 text-sm text-red-700">Not cancelled. Try again.</p> : null}</Card>
  );
}

function SignRoute({ api, clientId }: { api: AwsApiClient; clientId: string }) {
  const { visitId } = useParams();
  return visitId ? <ReviewAndSign api={api} clientId={clientId} visitId={visitId} /> : <Navigate to={`/portal/${clientId}/visits`} replace />;
}

function VisitsScreen({ api, clientId }: { api: AwsApiClient; clientId: string }) {
  const q = useQuery({ queryKey: ["family-visits", clientId], retry: false, queryFn: () => api.get<{ visits: Array<{ visitId: string; serviceDate: string; timeIn: string; timeOut: string | null; workedMinutes: number | null; serviceName: string; caregiverFirstName: string | null; confirmation: string; signatureState?: string; canSign?: boolean }> }>(`/v1/family/clients/${clientId}/visits`) });
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [filter, setFilter] = useState<SignatureFilter>(params.get("show") === "needs" ? "needs" : "all");
  const words: Record<string, string> = { confirmed: "Confirmed", under_review: "Under review by the office", awaiting_confirmation: "Waiting for confirmation", in_progress: "In progress" };
  return (
    <div className="space-y-3"><h1 className="text-xl font-semibold">Visit history</h1>
      {q.data?.visits.some((v) => v.signatureState !== undefined && v.signatureState !== "none") ? <div role="group" aria-label="Show" className="flex flex-wrap gap-2">{FILTERS.map(([key, label]) => <button key={key} type="button" aria-pressed={filter === key} onClick={() => setFilter(key)} className={cn("min-h-11 rounded-full border px-4 text-sm font-medium", filter === key ? "border-violet-800 bg-violet-800 text-white" : "border-slate-300 bg-white")}>{label}</button>)}</div> : null}
      <Status q={q}>{q.data && (q.data.visits.filter((v) => matchesFilter(v.signatureState, filter)).length === 0 ? <Card><p className="text-sm text-slate-700">{filter === "all" ? "No visits yet." : "Nothing to show here."}</p></Card> :
        <ul className="space-y-2">{q.data.visits.filter((v) => matchesFilter(v.signatureState, filter)).map((v) => <li key={v.visitId}><Card><p className="font-medium">{v.serviceName}</p>
          <p className="text-sm text-slate-700">{when(v.timeIn)}{v.timeOut ? ` – ${hm(v.timeOut)}` : ""}{v.workedMinutes ? ` · ${formatMinutes(v.workedMinutes)}` : ""}</p>
          <p className="text-sm text-slate-700">{v.caregiverFirstName ? `Caregiver: ${v.caregiverFirstName}` : ""}</p>
          <span className="mt-2 inline-block rounded-full bg-violet-100 px-3 py-1 text-xs font-semibold text-violet-900">{words[v.confirmation] ?? v.confirmation}</span>
          {v.canSign && v.signatureState === "needs_signature" ? <button type="button" onClick={() => navigate(`/portal/${clientId}/visits/${v.visitId}/sign`)} className="mt-2 block min-h-11 rounded-lg bg-violet-800 px-4 font-semibold text-white">Review &amp; Sign</button> : null}
          {v.signatureState === "reported" ? <p className="mt-2 text-xs text-slate-600">You reported a problem. The agency is reviewing it.</p> : null}
          {v.confirmation === "awaiting_confirmation" && !(v.canSign && v.signatureState === "needs_signature") ? <p className="mt-2 text-xs text-slate-600">The agency sends a secure signing link to confirm or question this visit. Visit times are recorded by the system and cannot be edited here.</p> : null}</Card></li>)}</ul>)}</Status>
    </div>
  );
}

function NotificationsScreen({ api, clientId }: { api: AwsApiClient; clientId: string }) {
  const cache = useQueryClient();
  const sig = useSignatureSummary(api, clientId);
  const q = useQuery({ queryKey: ["family-notes", clientId], retry: false, queryFn: () => api.get<{ notifications: Array<{ requestId: string; stage: string; serviceName: string; startsAt: string; reason: string | null; changedAt: string; unread: boolean }> }>(`/v1/family/clients/${clientId}/notifications`) });
  const mark = useMutation({ mutationFn: () => api.post(`/v1/family/clients/${clientId}/notifications/read`, {}), onSuccess: () => void cache.invalidateQueries({ queryKey: ["family-notes", clientId] }) });
  const text: Record<string, string> = { reviewing: "was received. The agency is reviewing it.", finding: "was accepted. The agency is finding a caregiver; it is not scheduled yet.", confirmed: "is confirmed. A caregiver is assigned.", declined: "was declined.", cancelled: "was cancelled.", closed: "could not be fulfilled." };
  return (
    <div className="space-y-3"><div className="flex items-center justify-between"><h1 className="text-xl font-semibold">Notifications</h1>
      <button type="button" onClick={() => mark.mutate()} disabled={mark.isPending || !q.data?.notifications.some((n) => n.unread)} className="min-h-11 rounded-lg px-3 text-sm underline disabled:opacity-40">Mark all as read</button></div>
      {sig.data?.canSign && sig.data.awaiting > 0 ? <Card className="border-amber-300 bg-amber-50"><p className="text-sm font-semibold">{awaitingText(sig.data.awaiting)}</p>
        <NavLink to={`/portal/${clientId}/visits?show=needs`} className="mt-2 inline-flex min-h-11 items-center rounded-lg bg-violet-800 px-4 font-semibold text-white">Review &amp; Sign</NavLink></Card> : null}
      <Status q={q}>{q.data && (q.data.notifications.length === 0 && !(sig.data?.canSign && sig.data.awaiting > 0) ? <Card><p className="text-sm text-slate-700">No notifications.</p></Card> :
        <ul className="space-y-2">{q.data.notifications.map((n) => <li key={`${n.requestId}:${n.stage}`}><Card className={n.unread ? "border-teal-300" : ""}>
          <p className="text-sm"><strong>{n.serviceName}</strong> on {when(n.startsAt)} {text[n.stage] ?? ""}</p>{n.reason ? <p className="mt-1 text-sm text-slate-700">Reason: {n.reason}</p> : null}
          <p className="mt-1 text-xs text-slate-600">{when(n.changedAt)}{n.unread ? " · New" : ""}</p></Card></li>)}</ul>)}</Status>
      <p className="text-xs text-slate-600">Notifications appear here. If you are authorised to sign visits, the agency may also email you a reminder that contains no client details.</p>
    </div>
  );
}

function AccessScreen({ me, clientId }: { me: FamilyMe; clientId: string }) {
  const { signOut } = useAuth();
  return (
    <div className="space-y-3"><h1 className="text-xl font-semibold">My access</h1>
      <Card title="Signed in as"><p className="text-sm">{me.representative!.displayName}</p><p className="text-sm text-slate-700">{me.representative!.organizationName}</p></Card>
      <Card title="You can see"><ul className="space-y-1 text-sm">{me.clients.map((c) => <li key={c.clientId} className="flex items-center gap-2"><ShieldCheck size={16} aria-hidden className="text-teal-700" /><span>{c.firstName}{c.clientId === clientId ? " (viewing)" : ""}{c.relationship ? ` · You are: ${relationshipLabel(c.relationship, c.relationshipOther)}` : ""}{c.canViewHours ? " · hours shown" : ""}{c.canSign ? " · you may sign completed visits" : ""}</span></li>)}</ul>
        <p className="mt-3 text-xs text-slate-600">The agency decides who can see what. To add, change or remove access, contact the agency.</p></Card>
      <button type="button" onClick={() => void signOut()} className="min-h-12 w-full rounded-xl border border-slate-300 bg-white px-4 font-semibold">Sign out</button>
    </div>
  );
}
