// Permanent data management (0167): clean up obsolete shifts from the schedule (cancel, archive), and the Records history page where archived, voided, closed and former records
// are listed and can be restored. Every action needs a reason, shows its impact first, and is enforced again by the server. Nothing with worked time, signatures, payroll or billing is deleted.
import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@carelik/ui";
import { formatDateOnly, formatDuration } from "@/lib/service-verification";
import { useOrganization } from "@/providers/organization-provider";
import { useAwsApi } from "./aws-workspace";
import { refreshAfterShiftChange } from "./shift-refresh";
import type { Shift } from "./schedule-page";

const inputClass = "mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-base md:text-sm";
const fail = (cause: unknown) => (cause instanceof Error && cause.message ? cause.message : "Not saved. Check your connection and try again.");

/** A shift the cleanup can act on: still to be cancelled (no visit yet) or already cancelled / no-show and waiting to be archived. */
const cancellable = (s: Shift) => !s.hasVisit && (s.coverageState === "covered" || s.coverageState === "needs_coverage");
const archivable = (s: Shift) => s.coverageState === "cancelled" || s.coverageState === "no_show";

export function ShiftCleanup({ shifts, onDone }: { shifts: Shift[]; onDone: (text: string) => void }) {
  const api = useAwsApi();
  const queryClient = useQueryClient();
  const { activeOrganizationId } = useOrganization();
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [reason, setReason] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [state, setState] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null });
  const eligible = useMemo(() => shifts.filter((s) => cancellable(s) || archivable(s)).sort((a, b) => a.startsAt.localeCompare(b.startsAt)), [shifts]);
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
      if (r.result.cancelled + r.result.archived === 0) { onDone(`Nothing changed. ${r.result.skipped} ${r.result.skipped === 1 ? "shift was" : "shifts were"} skipped because a visit is recorded for ${r.result.skipped === 1 ? "it" : "them"} or ${r.result.skipped === 1 ? "it was" : "they were"} already handled. Handle a recorded visit from Visits & EVV.`); return; }
      onDone(`${r.result.cancelled} cancelled and ${r.result.archived} archived${r.result.skipped ? `; ${r.result.skipped} skipped (a visit exists, or it was already handled)` : ""}. ${formatDuration(r.result.releasedMinutes)} returned to the authorizations. They are in Records history, where they can be restored.`);
    } catch (cause) { setState({ busy: false, error: fail(cause) }); setConfirming(false); }
  }

  return (
    <section aria-label="Clean up shifts" className="rounded-xl border border-slate-200 bg-white p-3">
      <button type="button" className="min-h-11 text-sm font-semibold text-og-accent underline" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Close shift management" : "Manage shifts"}</button>
      {open ? (
        <div className="mt-2 space-y-3">
          <p className="text-sm text-slate-700">Pick shifts no longer needed. Scheduled ones are cancelled and their authorization hours released; cancelled ones are archived and leave this schedule.</p><p className="text-sm text-slate-700">A shift with a visit, worked time, a signature or billing is never touched.</p>
          {eligible.length === 0 ? <p className="text-sm text-slate-600">No shifts in this view can be cleaned up.</p> : (
            <>
              <label className="flex min-h-11 items-center gap-2 text-sm font-medium"><input type="checkbox" className="h-5 w-5" checked={selected.size === eligible.length} onChange={(e) => { setConfirming(false); setSelected(e.target.checked ? new Set(eligible.map((s) => s.shiftId)) : new Set()); }} />Select all {eligible.length} in this view</label>
              <ul className="max-h-72 divide-y divide-slate-200 overflow-auto rounded-lg border border-slate-200">
                {eligible.map((s) => (
                  <li key={s.shiftId}>
                    <label className="flex min-h-11 items-center gap-3 px-3 py-1 text-sm"><input type="checkbox" className="h-5 w-5" checked={selected.has(s.shiftId)} onChange={() => toggle(s.shiftId)} />
                      <span>{formatDateOnly(s.localDate)} · {s.clientName ?? s.clientCode} · {s.serviceName ?? "Service"} · {s.caregiverName ?? "No caregiver"} <span className="text-slate-600">({archivable(s) ? "cancelled" : "scheduled"})</span></span></label>
                  </li>
                ))}
              </ul>
              {selected.size > 0 ? (
                <div className="space-y-2">
                  <label className="block text-sm font-medium" htmlFor="cleanup-reason">Reason (kept on each shift)</label>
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
interface HistoryRow { id: string; kind: string; date: string | null; status: string; clientCode?: string | null; serviceName?: string | null; caregiverName?: string | null; exceptionKind?: string | null; reason?: string | null; restorable: boolean }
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
    queryFn: async () => (await api.get<{ clients: Array<{ clientId: string; clientCode: string }> }>("/v1/clients", { organizationId: activeOrganizationId })).clients,
  });
  const list = useQuery({
    queryKey: ["records-history", activeOrganizationId, kind, from, to, clientId],
    enabled: !!activeOrganizationId && from <= to,
    queryFn: async () => (await api.get<{ records: HistoryRow[] }>("/v1/records-history", { organizationId: activeOrganizationId, kind, from, to, ...(clientId ? { clientId } : {}) })).records,
  });
  const rows = list.data ?? [];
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
      <h1 className="text-xl font-semibold text-slate-950">Records history</h1>
      <p className="text-sm text-slate-700">Archived shifts, voided authorizations, inactive clients, former caregivers and closed exceptions. They stay out of the active screens and counts. Worked time, signatures, payroll and billing are never removed.</p>
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-sm font-medium">Show<select value={kind} onChange={(e) => { setKind(e.target.value as Kind); setSelected(new Set()); setMsg(null); }} className={inputClass}>{KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
        <label className="text-sm font-medium">From<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className={inputClass} /></label>
        <label className="text-sm font-medium">To<input type="date" value={to} onChange={(e) => setTo(e.target.value)} className={inputClass} /></label>
        {kind === "shifts" || kind === "authorizations" || kind === "clients" ? <label className="text-sm font-medium">Client<select value={clientId} onChange={(e) => setClientId(e.target.value)} className={inputClass}><option value="">All clients</option>{(clients.data ?? []).map((c) => <option key={c.clientId} value={c.clientId}>{c.clientCode}</option>)}</select></label> : null}
      </div>
      {from > to ? <p role="alert" className="text-sm text-red-700">The start date must not be after the end date.</p> : null}
      {list.isLoading ? <p className="text-sm text-slate-600">Loading…</p> : null}
      {list.isError ? <p role="alert" className="text-sm text-red-700">Records could not be loaded. {(list.error as Error).message}</p> : null}
      {list.data && rows.length === 0 ? <p className="text-sm text-slate-600">Nothing here for these dates.</p> : null}
      {rows.length > 0 ? (
        <table className="w-full text-left text-sm" aria-label="Records history">
          <thead><tr>{can && restorable.length > 0 ? <th scope="col" className="w-8 border-b px-2 py-2"><span className="sr-only">Select</span></th> : null}<th scope="col" className="border-b px-2 py-2">Date</th><th scope="col" className="border-b px-2 py-2">Record</th><th scope="col" className="border-b px-2 py-2">Status</th><th scope="col" className="border-b px-2 py-2">Reason</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="align-top odd:bg-slate-50">
                {can && restorable.length > 0 ? <td className="px-2 py-2">{r.restorable ? <input type="checkbox" className="h-5 w-5" aria-label="Select to restore" checked={selected.has(r.id)} onChange={() => setSelected((o) => { const n = new Set(o); if (n.has(r.id)) n.delete(r.id); else n.add(r.id); return n; })} /> : null}</td> : null}
                <td className="px-2 py-2">{r.date ? formatDateOnly(r.date) : ""}</td>
                <td className="px-2 py-2">{[r.clientCode, r.serviceName, r.caregiverName, r.exceptionKind?.replace(/_/g, " ")].filter(Boolean).join(" · ") || "Record"}</td>
                <td className="px-2 py-2">{STATUS_TEXT[r.status] ?? r.status}</td>
                <td className="px-2 py-2">{r.reason ?? ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      {kind === "clients" ? <p className="text-sm text-slate-600">To return a client to service, open the client and use Status → Change to Active.</p> : null}
      {kind === "caregivers" ? <p className="text-sm text-slate-600">To reactivate or rehire a caregiver, open the caregiver and use Manage employment status.</p> : null}
      {can && chosen.length > 0 ? (
        <div className="space-y-2 rounded-lg border border-slate-300 bg-slate-50 p-3">
          <label className="block text-sm font-medium" htmlFor="restore-reason">Reason for restoring</label>
          <input id="restore-reason" value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} className={inputClass} />
          <p className="text-sm text-slate-700">{kind === "shifts" ? "A restored shift returns to the schedule still cancelled; nothing is re-booked or re-reserved." : "A restored authorization counts again for scheduling and hours."}</p>
          <Button type="button" disabled={busy || reason.trim().length < 3} onClick={() => void restore()}>{busy ? "Restoring…" : `Restore ${chosen.length}`}</Button>
        </div>
      ) : null}
      {msg ? <p role={msg.ok ? "status" : "alert"} className={msg.ok ? "text-sm text-emerald-800" : "text-sm text-red-700"}>{msg.text}</p> : null}
    </div>
  );
}
