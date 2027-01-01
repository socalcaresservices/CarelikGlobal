// Permanent data management (0167): clean up obsolete shifts from the schedule (cancel, archive), and the Records history page where archived, voided, closed and former records
// are listed and can be restored. Every action needs a reason, shows its impact first, and is enforced again by the server. Nothing with worked time, signatures, payroll or billing is deleted.
import { RecordOffice } from "./record-office";
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@carelik/ui";
import { formatDateOnly, formatDuration } from "@/lib/service-verification";
import { useOrganization } from "@/providers/organization-provider";
import { useAwsApi } from "./aws-workspace";
import { refreshAfterShiftChange } from "./shift-refresh";
import { clientLabel } from "./name-label";
import type { Shift } from "./schedule-page";
import { InfoTip } from "./ui/info-tip";
import { HelpLine } from "./ui/help-line";

const inputClass = "mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-base md:text-sm";
const fail = (cause: unknown) => (cause instanceof Error && cause.message ? cause.message : "Not saved. Check your connection and try again.");

/** A shift the cleanup can act on: still to be cancelled (no visit yet) or already cancelled / no-show and waiting to be archived. */
const cancellable = (s: Shift) => !s.hasVisit && (s.coverageState === "covered" || s.coverageState === "needs_coverage");
const archivable = (s: Shift) => s.coverageState === "cancelled" || s.coverageState === "no_show";

/** The panel only. Its button sits beside Add shift in the Schedule heading (Owner, 01/01/2027), so the page owns whether it is open. */
export function ShiftCleanup({ shifts, onDone, open, onClose }: { shifts: Shift[]; onDone: (text: string) => void; open: boolean; onClose: () => void }) {
  const api = useAwsApi();
  const queryClient = useQueryClient();
  const { activeOrganizationId } = useOrganization();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [reason, setReason] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [state, setState] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null });
  // Filters: the schedule's own range by default; picking both dates loads that range instead.
  const [rangeFrom, setRangeFrom] = useState("");
  const [rangeTo, setRangeTo] = useState("");
  const [fClient, setFClient] = useState("");
  const [fCaregiver, setFCaregiver] = useState("");
  const [fService, setFService] = useState("");
  const [fStatus, setFStatus] = useState<"" | "scheduled" | "cancelled">("");
  const [fWhen, setFWhen] = useState<"" | "past" | "upcoming">("");
  const ranged = open && rangeFrom !== "" && rangeTo !== "" && rangeFrom <= rangeTo;
  const loaded = useQuery({
    queryKey: ["aws-shifts", activeOrganizationId, "manage", rangeFrom, rangeTo],
    enabled: !!activeOrganizationId && ranged,
    queryFn: async () => (await api.get<{ shifts: Shift[] }>("/v1/shifts", { organizationId: activeOrganizationId, from: rangeFrom, to: rangeTo })).shifts,
  });
  const loadedShifts = loaded.data;
  const actionable = useMemo(() => (ranged ? (loadedShifts ?? []) : shifts).filter((s) => cancellable(s) || archivable(s)), [ranged, loadedShifts, shifts]);
  const uniq = (pick: (s: Shift) => [string, string] | null) => { const m = new Map<string, string>(); for (const s of actionable) { const v = pick(s); if (v) m.set(v[0], v[1]); } return [...m].sort((a, b) => a[1].localeCompare(b[1])); };
  const clientOpts = useMemo(() => uniq((s) => [s.clientId, s.clientName ?? s.clientCode]), [actionable]);   // eslint-disable-line react-hooks/exhaustive-deps
  const caregiverOpts = useMemo(() => uniq((s) => (s.caregiverRecordId ? [s.caregiverRecordId, s.caregiverName ?? s.caregiverCode ?? "Caregiver"] : null)), [actionable]);   // eslint-disable-line react-hooks/exhaustive-deps
  const serviceOpts = useMemo(() => uniq((s) => (s.serviceName ? [s.serviceId ?? s.serviceName, s.serviceName] : null)), [actionable]);   // eslint-disable-line react-hooks/exhaustive-deps
  const nowIso = new Date().toISOString();
  const eligible = useMemo(() => actionable.filter((s) =>
    (!fClient || s.clientId === fClient) && (!fCaregiver || s.caregiverRecordId === fCaregiver) && (!fService || (s.serviceId ?? s.serviceName) === fService)
    && (!fStatus || (fStatus === "cancelled") === archivable(s)) && (!fWhen || (fWhen === "past") === (s.endsAt < nowIso)),
  ).sort((a, b) => a.startsAt.localeCompare(b.startsAt)), [actionable, fClient, fCaregiver, fService, fStatus, fWhen, nowIso]);
  const chosen = eligible.filter((s) => selected.has(s.shiftId));
  const toCancel = chosen.filter(cancellable);
  const toArchive = chosen.filter(archivable);
  const held = toCancel.reduce((sum, s) => sum + (s.reservedMinutes ?? 0), 0);
  const toggle = (id: string) => { setConfirming(false); setSelected((o) => { const n = new Set(o); if (n.has(id)) n.delete(id); else n.add(id); return n; }); };

  async function run() {
    setState({ busy: true, error: null });
    try {
      const r = await api.post<{ result: { cancelled: number; archived: number; skipped: number; releasedMinutes: number } }>("/v1/shift-actions/bulk-cancel", { organizationId: activeOrganizationId, shiftIds: chosen.map((s) => s.shiftId), reason: reason.trim(), archive: true });
      setState({ busy: false, error: null });
      setSelected(new Set()); setReason(""); setConfirming(false);
      await refreshAfterShiftChange(queryClient);
      void queryClient.invalidateQueries({ queryKey: ["records-history"] });
      if (r.result.cancelled + r.result.archived === 0) { onDone(`Nothing changed. ${r.result.skipped} ${r.result.skipped === 1 ? "shift was" : "shifts were"} skipped because a visit is recorded for ${r.result.skipped === 1 ? "it" : "them"} or ${r.result.skipped === 1 ? "it was" : "they were"} already handled. Handle a recorded visit from Visits, under Approvals.`); return; }
      onDone(`${r.result.cancelled} cancelled and ${r.result.archived} archived${r.result.skipped ? `; ${r.result.skipped} skipped (a visit exists, or it was already handled)` : ""}. ${formatDuration(r.result.releasedMinutes)} returned to the authorizations. They are in Records history, where they can be restored.`);
    } catch (cause) { setState({ busy: false, error: fail(cause) }); setConfirming(false); }
  }

  if (!open) return null;
  return (
    <section id="shift-cleanup" aria-label="Cancel or archive old shifts" className="rounded-xl border border-slate-200 bg-white p-3">
      <div className="flex items-center justify-between gap-2"><h2 className="text-sm font-semibold text-og-ink">Cancel or archive old shifts</h2><button type="button" className="min-h-11 text-sm font-semibold text-og-accent underline" onClick={onClose}>Close</button></div>
      {open ? (
        <div className="mt-2 space-y-3">
          <HelpLine>Pick shifts no longer needed. Scheduled ones are cancelled and their authorization hours released; cancelled ones are archived and leave this schedule.</HelpLine><HelpLine>A shift with a visit, worked time, a signature or billing is never touched.</HelpLine>
          <div className="grid grid-cols-2 gap-2 md:grid-cols-4" aria-label="Filter shifts">
            <label className="text-xs font-medium">From<input type="date" value={rangeFrom} onChange={(e) => { setRangeFrom(e.target.value); setSelected(new Set()); setConfirming(false); }} className={inputClass} /></label>
            <label className="text-xs font-medium">To<input type="date" value={rangeTo} onChange={(e) => { setRangeTo(e.target.value); setSelected(new Set()); setConfirming(false); }} className={inputClass} /></label>
            <label className="text-xs font-medium">Client<select value={fClient} onChange={(e) => { setFClient(e.target.value); setSelected(new Set()); setConfirming(false); }} className={inputClass}><option value="">All clients</option>{clientOpts.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
            <label className="text-xs font-medium">Caregiver<select value={fCaregiver} onChange={(e) => { setFCaregiver(e.target.value); setSelected(new Set()); setConfirming(false); }} className={inputClass}><option value="">All caregivers</option>{caregiverOpts.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
            <label className="text-xs font-medium">Service<select value={fService} onChange={(e) => { setFService(e.target.value); setSelected(new Set()); setConfirming(false); }} className={inputClass}><option value="">All services</option>{serviceOpts.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
            <label className="text-xs font-medium">Status<select value={fStatus} onChange={(e) => { setFStatus(e.target.value as typeof fStatus); setSelected(new Set()); setConfirming(false); }} className={inputClass}><option value="">Scheduled and cancelled</option><option value="scheduled">Scheduled</option><option value="cancelled">Cancelled</option></select></label>
            <label className="text-xs font-medium">When<select value={fWhen} onChange={(e) => { setFWhen(e.target.value as typeof fWhen); setSelected(new Set()); setConfirming(false); }} className={inputClass}><option value="">Past and upcoming</option><option value="past">Past</option><option value="upcoming">Upcoming</option></select></label>
          </div>
          {rangeFrom !== "" && rangeTo !== "" && rangeFrom > rangeTo ? <p role="alert" className="text-sm text-red-700">The start date must not be after the end date.</p> : null}
          {ranged && loaded.isLoading ? <p role="status" className="text-sm text-slate-600">Loading…</p> : null}
          {ranged && loaded.isError ? <p role="alert" className="text-sm text-red-700">Shifts could not be loaded. Try again.</p> : null}
          {eligible.length === 0 ? <p className="text-sm text-slate-600">No shifts match. Change the filters or dates.</p> : (
            <>
              <label className="flex min-h-11 items-center gap-2 text-sm font-medium"><input type="checkbox" className="h-5 w-5" checked={selected.size === eligible.length} onChange={(e) => { setConfirming(false); setSelected(e.target.checked ? new Set(eligible.map((s) => s.shiftId)) : new Set()); }} />Select all {eligible.length} in this view</label>
              <ul className="max-h-72 divide-y divide-slate-200 overflow-auto rounded-lg border border-slate-200">
                {eligible.map((s) => (
                  <li key={s.shiftId}>
                    <label className="flex min-h-11 items-center gap-3 px-3 py-1 text-sm"><input type="checkbox" className="h-5 w-5" checked={selected.has(s.shiftId)} onChange={() => toggle(s.shiftId)} />
                      <span>{formatDateOnly(s.localDate)} · {s.clientName ?? s.clientCode} · {s.serviceName ?? "Service"} · {s.caregiverName ?? "No caregiver"} <span className="text-slate-600">({archivable(s) ? "cancelled" : "scheduled"})</span><RecordOffice clientId={s.clientId} /></span></label>
                  </li>
                ))}
              </ul>
              {selected.size > 0 ? (
                <div className="space-y-2">
                  <label className="block text-sm font-medium" htmlFor="cleanup-reason">Reason (kept on each shift)</label>
                  {chosen.some((s) => s.endsAt < nowIso) ? (
                    <div className="flex flex-wrap items-center gap-2 text-sm" aria-label="Past shifts">
                      <span className="font-medium">Past shifts:</span>
                      <button type="button" className="min-h-11 rounded-lg border border-slate-300 px-3" onClick={() => { setReason("Service did not occur"); setConfirming(false); }}>Service did not occur</button>
                      <button type="button" className="min-h-11 rounded-lg border border-slate-300 px-3" onClick={() => { setReason("Entered in error"); setConfirming(false); }}>Entered in error</button>
                      <span className="text-slate-700">If the service did occur, record it from <Link className="font-semibold underline" to="/outage-visits">Outage records</Link>; no punch is created here.</span>
                    </div>
                  ) : null}
                  <input id="cleanup-reason" value={reason} maxLength={500} onChange={(e) => { setReason(e.target.value); setConfirming(false); }} className={inputClass} />
                  <Button type="button" variant="secondary" disabled={reason.trim().length < 3} onClick={() => setConfirming(true)}>Review {selected.size} selected</Button>
                  {confirming ? (
                    <div className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950" role="region" aria-label="Impact" data-testid="cleanup-impact">
                      <p className="font-semibold">{toCancel.length} will be cancelled and archived{toArchive.length ? `; ${toArchive.length} already cancelled will be archived` : ""}.</p>
                      <p>{formatDuration(held)} held on authorizations will be released. Archived shifts leave the schedule and can be restored from Records history. Nothing is deleted.</p>
                      <div className="flex gap-2"><Button type="button" disabled={state.busy} onClick={() => void run()}>{state.busy ? "Saving…" : `Confirm (${selected.size})`}</Button><Button type="button" variant="secondary" onClick={() => setConfirming(false)}>Back</Button></div>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </>
          )}
          {state.error ? <p role="alert" className="text-sm text-red-700">{state.error}</p> : null}
        </div>
      ) : null}
    </section>
  );
}

type Kind = "shifts" | "authorizations" | "clients" | "caregivers" | "exceptions";
const KINDS: Array<[Kind, string]> = [["shifts", "Shifts"], ["authorizations", "Authorizations"], ["clients", "Clients"], ["caregivers", "Caregivers"], ["exceptions", "Exceptions"]];
interface HistoryRow { id: string; kind: string; date: string | null; status: string; clientCode?: string | null; serviceName?: string | null; caregiverName?: string | null; exceptionKind?: string | null; reason?: string | null; archivedBy?: string | null; restorable: boolean }
const STATUS_TEXT: Record<string, string> = { archived: "Archived", cancelled: "Cancelled", no_show: "No-show", voided: "Voided", inactive: "Inactive", discharged: "Discharged", on_leave: "On leave", resigned: "Resigned", terminated: "Terminated", resolved: "Resolved", dismissed: "Dismissed", not_applicable: "Not applicable" };
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export function RecordsHistoryPage() {
  const api = useAwsApi();
  const queryClient = useQueryClient();
  const { activeOrganizationId, hasPermission } = useOrganization();
  const [kind, setKind] = useState<Kind>("shifts");
  const [from, setFrom] = useState(() => iso(new Date(Date.now() - 90 * 864e5)));
  const [to, setTo] = useState(() => iso(new Date(Date.now() + 90 * 864e5)));
  const [clientId, setClientId] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [reason, setReason] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const clients = useQuery({
    queryKey: ["records-history-clients", activeOrganizationId],
    enabled: !!activeOrganizationId,
    queryFn: async () => (await api.get<{ clients: Array<{ clientId: string; clientCode: string; legalFirstName?: string | null; legalLastName?: string | null; duplicateName?: boolean }> }>("/v1/clients", { organizationId: activeOrganizationId })).clients
      .map((c) => ({ ...c, clientName: [c.legalFirstName, c.legalLastName].filter(Boolean).join(" ") || null })),     // the server sends the two name parts, and only to a role that may read names
  });
  const list = useQuery({
    queryKey: ["records-history", activeOrganizationId, kind, from, to, clientId],
    enabled: !!activeOrganizationId && from <= to,
    queryFn: async () => (await api.get<{ records: HistoryRow[] }>("/v1/records-history", { organizationId: activeOrganizationId, kind, from, to, ...(clientId ? { clientId } : {}) })).records,
  });
  const clientByCode = useMemo(() => new Map((clients.data ?? []).map((c) => [c.clientCode, c])), [clients.data]);
  const [statusFilter, setStatusFilter] = useState("");
  const allRows = list.data ?? [];
  const statuses = [...new Set(allRows.map((r) => r.status))].sort();
  const rows = statusFilter ? allRows.filter((r) => r.status === statusFilter) : allRows;
  const nameOf = (code?: string | null) => { const c = code ? clientByCode.get(code) : undefined; return c ? clientLabel(c) : code; };
  const restorable = rows.filter((r) => r.restorable && (kind === "shifts" || kind === "authorizations"));
  const can = kind === "shifts" ? hasPermission("shifts.manage") : kind === "authorizations" ? hasPermission("authorizations.update") : false;
  const chosen = restorable.filter((r) => selected.has(r.id));

  async function restore() {
    setBusy(true); setMsg(null);
    try {
      if (kind === "shifts") await api.post("/v1/shift-actions/restore", { organizationId: activeOrganizationId, shiftIds: chosen.map((r) => r.id), reason: reason.trim() });
      else for (const r of chosen) await api.post(`/v1/authorizations/${encodeURIComponent(r.id)}/restore`, { organizationId: activeOrganizationId, reason: reason.trim() });
      setMsg({ ok: true, text: `${chosen.length} restored.` });
      setSelected(new Set()); setReason("");
      await refreshAfterShiftChange(queryClient);
      void queryClient.invalidateQueries({ queryKey: ["records-history"] });
      void queryClient.invalidateQueries({ queryKey: ["aws-attention"] });
    } catch (cause) { setMsg({ ok: false, text: fail(cause) }); } finally { setBusy(false); }
  }

  return (
    <div className="mx-auto max-w-5xl space-y-4 p-4">
      <div className="flex items-center gap-1.5"><h1 className="text-xl font-semibold text-slate-950">Records history</h1><InfoTip label="About Records history">Archived shifts, voided authorizations, inactive clients, former caregivers and closed exceptions, kept out of active screens and counts. Worked time, signatures, payroll and billing are never removed.</InfoTip></div>
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-sm font-medium">Show<select value={kind} onChange={(e) => { setKind(e.target.value as Kind); setSelected(new Set()); setMsg(null); }} className={inputClass}>{KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
        <label className="text-sm font-medium">From<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className={inputClass} /></label>
        <label className="text-sm font-medium">To<input type="date" value={to} onChange={(e) => setTo(e.target.value)} className={inputClass} /></label>
        {kind === "shifts" || kind === "authorizations" || kind === "clients" ? <label className="text-sm font-medium">Client<select value={clientId} onChange={(e) => setClientId(e.target.value)} className={inputClass}><option value="">All clients</option>{(clients.data ?? []).map((c) => <option key={c.clientId} value={c.clientId}>{clientLabel(c)}</option>)}</select></label> : null}
        {statuses.length > 1 ? <label className="text-sm font-medium">Status<select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className={inputClass}><option value="">All</option>{statuses.map((st) => <option key={st} value={st}>{STATUS_TEXT[st] ?? st}</option>)}</select></label> : null}
      </div>
      {from > to ? <p role="alert" className="text-sm text-red-700">The start date must not be after the end date.</p> : null}
      {list.isLoading ? <p className="text-sm text-slate-600">Loading…</p> : null}
      {list.isError ? <p role="alert" className="text-sm text-red-700">Records could not be loaded. {(list.error as Error).message}</p> : null}
      {list.data && rows.length === 0 ? <p className="text-sm text-slate-600">Nothing here for these dates.</p> : null}
      {rows.length > 0 ? (
        <table className="w-full text-left text-sm" aria-label="Records history">
          <thead><tr>{can && restorable.length > 0 ? <th scope="col" className="w-8 border-b px-2 py-2"><span className="sr-only">Select</span></th> : null}<th scope="col" className="border-b px-2 py-2">Date</th><th scope="col" className="border-b px-2 py-2">Record</th><th scope="col" className="border-b px-2 py-2">Status</th><th scope="col" className="border-b px-2 py-2">Reason</th><th scope="col" className="border-b px-2 py-2">By</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="align-top odd:bg-slate-50">
                {can && restorable.length > 0 ? <td className="px-2 py-2">{r.restorable ? <input type="checkbox" className="h-5 w-5" aria-label="Select to restore" checked={selected.has(r.id)} onChange={() => setSelected((o) => { const n = new Set(o); if (n.has(r.id)) n.delete(r.id); else n.add(r.id); return n; })} /> : null}</td> : null}
                <td className="px-2 py-2">{r.date ? formatDateOnly(r.date) : ""}</td>
                <td className="px-2 py-2">{[nameOf(r.clientCode), r.serviceName, r.caregiverName, r.exceptionKind?.replace(/_/g, " ")].filter(Boolean).join(" · ") || "Record"}</td>
                <td className="px-2 py-2">{STATUS_TEXT[r.status] ?? r.status}</td>
                <td className="px-2 py-2">{r.reason ?? ""}</td>
                <td className="px-2 py-2" data-testid="history-by">{r.archivedBy ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      {kind === "clients" ? <HelpLine>To return a client to service, open the client and use Status → Change to Active.</HelpLine> : null}
      {kind === "caregivers" ? <HelpLine>To reactivate or rehire a caregiver, open the caregiver and use Manage employment status.</HelpLine> : null}
      {can && chosen.length > 0 ? (
        <div className="space-y-2 rounded-lg border border-slate-300 bg-slate-50 p-3">
          <div className="flex items-center gap-1.5"><label className="block text-sm font-medium" htmlFor="restore-reason">Reason for restoring</label><InfoTip label="About restoring">{kind === "shifts" ? "A restored shift returns to the schedule still cancelled; nothing is re-booked or re-reserved." : "A restored authorization counts again for scheduling and hours."}</InfoTip></div>
          <input id="restore-reason" value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} className={inputClass} />
          <Button type="button" disabled={busy || reason.trim().length < 3} onClick={() => void restore()}>{busy ? "Restoring…" : `Restore ${chosen.length}`}</Button>
        </div>
      ) : null}
      {msg ? <p role={msg.ok ? "status" : "alert"} className={msg.ok ? "text-sm text-emerald-800" : "text-sm text-red-700"}>{msg.text}</p> : null}
    </div>
  );
}
