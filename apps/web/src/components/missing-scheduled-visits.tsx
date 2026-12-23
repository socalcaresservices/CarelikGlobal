import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Button, Card } from "@carelik/ui";
import { useOrganization } from "@/providers/organization-provider";
import { useServiceVerificationBackend } from "@/lib/sv-backend-supabase";
import { newIdempotencyKey, type MissingScheduledVisit, type VisitReportFilters } from "@/lib/sv-backend";
import { getAgencyTimeZone, pacificWallTimeToDate, toPacificWallTime, type PacificWallTime } from "@/lib/service-verification";
import { PacificDateTimeInputs } from "./pacific-time-out-field";
import { useIsDesktop } from "@/lib/use-is-desktop";
import { ClientCell } from "@/aws/report-cells";
import { reportDate, reportTimeRange } from "@/aws/report-format";

/** `clientLabel` (optional) turns a client id into the stored NAME where this role may see it (R68), or null; the row's own clientName (added by the server) is used first. */
/** The shift on the Schedule, which holds the shift's own authoritative actions (assign, reschedule, call-out, document no service). */
const shiftLink = (row: { shiftId: string; startsAt: string }) => `/schedule?shift=${row.shiftId}&at=${encodeURIComponent(row.startsAt)}`;

export function MissingScheduledVisits({ filters, clientLabel }: { filters: VisitReportFilters; clientLabel?: (clientId: string, code: string) => string | null }) {
  const backend = useServiceVerificationBackend();
  const { activeOrganizationId, hasPermission } = useOrganization();
  const qc = useQueryClient();
  const [selected, setSelected] = useState<MissingScheduledVisit | null>(null);
  const [start, setStart] = useState<PacificWallTime | null>(null);
  const [end, setEnd] = useState<PacificWallTime | null>(null);
  const [reasonLabel, setReasonLabel] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const keys = useRef(new Map<string, string>());
  const desktop = useIsDesktop();
  const query = useQuery({
    queryKey: ["missing-scheduled-visits", activeOrganizationId, filters],
    queryFn: () => backend.listMissingScheduledVisits!(activeOrganizationId!, filters),
    enabled: !!activeOrganizationId && hasPermission("visits.read") && !!backend.listMissingScheduledVisits,
  });
  const labels = useQuery({
    queryKey: ["missing-visit-reason-labels", activeOrganizationId],
    queryFn: () => backend.listMissingVisitReasonLabels!(activeOrganizationId!),
    enabled: !!activeOrganizationId && hasPermission("visits.read") && !!backend.listMissingVisitReasonLabels,
  });
  if (!backend.listMissingScheduledVisits || !hasPermission("visits.read")) return null;
  async function save() {
    if (busy || !selected || !start || !end || !backend.recordMissingScheduledVisit) return;
    const a = pacificWallTimeToDate(start), b = pacificWallTimeToDate(end);
    if (!a.ok || !b.ok) return setError(!a.ok ? a.error : !b.ok ? b.error : "Enter both times.");
    const minutes = (b.value.getTime() - a.value.getTime()) / 60000;
    if (minutes < 1 || minutes > 1440 || b.value.getTime() > Date.now()) return setError("Enter actual times in order, no more than 24 hours apart and not in the future.");
    if (backend.listMissingVisitReasonLabels && !reasonLabel.trim()) return setError("Choose a reason category or enter a short label.");
    if (reason.trim().length < 10) return setError("Enter a reason of at least 10 characters describing what you checked.");
    const fingerprint = JSON.stringify([activeOrganizationId, selected.shiftId, a.value.toISOString(), b.value.toISOString(), reason.trim(), reasonLabel.trim()]);
    if (!keys.current.has(fingerprint)) keys.current.set(fingerprint, newIdempotencyKey());
    setBusy(true); setError("");
    try {
      await backend.recordMissingScheduledVisit({ organizationId: activeOrganizationId!, shiftId: selected.shiftId, timeIn: a.value.toISOString(), timeOut: b.value.toISOString(), reason: reason.trim(), ...(reasonLabel.trim() ? { reasonLabel: reasonLabel.trim() } : {}), idempotencyKey: keys.current.get(fingerprint)! });
      setSelected(null); setReason(""); setReasonLabel("");
      setNotice("Actual times saved. Next: collect client confirmation. Billing is pending.");
      await Promise.all(["missing-scheduled-visits", "missing-visit-reason-labels", "service-visit-report", "aws-reconcile", "aws-shifts", "monthly-chain", "monthly-service-summary", "aws-utilisation", "attention-overview"].map((key) => qc.invalidateQueries({ queryKey: [key] })));
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Not saved. Try again."); }
    finally { setBusy(false); }
  }
  /** The client's NAME leads (from the row, which the server fills where this role may see names; else the directory label); a code only beside a shared name, or alone for a role that never sees names. */
  const who = (row: MissingScheduledVisit) => <ClientCell name={row.clientName ?? clientLabel?.(row.clientId, row.clientCode) ?? null} code={row.clientCode} duplicate={row.duplicateName} />;
  const recordButton = (row: MissingScheduledVisit) => hasPermission("visits.manage") && row.canRecord && backend.recordMissingScheduledVisit ? <Button type="button" className="min-h-11 whitespace-nowrap md:min-h-8" disabled={busy} onClick={() => {
    setSelected(row); setReason(""); setReasonLabel(""); setError(""); setNotice("");
    // Never imply the scheduled times are evidence of actual work.
    setStart({ ...toPacificWallTime(row.startsAt), hour: null, minute: null, meridiem: null });
    setEnd({ ...toPacificWallTime(row.endsAt), hour: null, minute: null, meridiem: null });
  }}>Record actual times</Button> : null;
  return <Card>
    <h3 className="font-semibold text-slate-950">Scheduled visits with both punches missing</h3>
    {labels.data?.length ? <details className="my-2 text-sm">
      <summary>Corrections by reason across all dates</summary>
      <ul>{labels.data.map(({ label, visits }) => <li key={label}>{label}: {visits}</li>)}</ul>
    </details> : null}
    <p className="mt-1 text-sm text-slate-600">Ended shifts without a visit record. A missing record does not prove no service occurred.</p>
    {query.isLoading ? <p role="status">Loading missing scheduled visits…</p> : null}
    {query.isError ? <p role="alert">Could not load missing scheduled visits. This exception report is incomplete. <button className="underline" onClick={() => void query.refetch()}>Retry</button></p> : null}
    {notice ? <p role="status" className="mt-2 text-emerald-800">{notice}</p> : null}
    {query.isSuccess && !query.data.length ? <p className="mt-2 text-sm">No missing scheduled visit records for these filters.</p> : null}
    {(query.data ?? []).length ? (desktop
      ? <div className="mt-2 w-full overflow-x-auto"><table className="w-full text-left text-sm" aria-label="Scheduled visits with both punches missing">
          <thead><tr>{["Client", "Caregiver", "Service", "Date", "Scheduled time", "Exception", "Action"].map((h) => <th key={h} scope="col" className="whitespace-nowrap border-b border-slate-300 px-3 py-2 font-semibold">{h}</th>)}</tr></thead>
          <tbody>{(query.data ?? []).map((row) => <tr key={row.shiftId} className="align-top odd:bg-slate-50" data-testid="missing-visit-row">
            <td className="px-3 py-2">{who(row)}</td><td className="px-3 py-2">{row.caregiverName}</td><td className="px-3 py-2">{row.serviceName ?? "Service not set"}</td>
            <td className="whitespace-nowrap px-3 py-2"><Link to={shiftLink(row)} data-testid="open-shift" className="font-medium text-violet-800 underline">{reportDate(row.startsAt)}</Link></td><td className="whitespace-nowrap px-3 py-2">{reportTimeRange(row.startsAt, row.endsAt)}</td>
            <td className="px-3 py-2"><span className="whitespace-nowrap rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-900">No punches recorded</span></td>
            <td className="px-3 py-2">{recordButton(row)}</td>
          </tr>)}</tbody></table></div>
      : <ul className="mt-2 space-y-2">{(query.data ?? []).map((row) => <li key={row.shiftId} className="rounded-xl border border-slate-200 bg-white p-3 text-sm" data-testid="missing-visit-row">
          <p className="text-base">{who(row)}</p>
          <p>{row.caregiverName} · {row.serviceName ?? "Service not set"}</p>
          <p><Link to={shiftLink(row)} data-testid="open-shift" className="font-medium text-violet-800 underline">{reportDate(row.startsAt)}</Link> · {reportTimeRange(row.startsAt, row.endsAt)}</p>
          <p className="mt-1"><span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-900">No punches recorded</span></p>
          <div className="mt-2">{recordButton(row)}</div>
        </li>)}</ul>) : null}
    {selected && start && end ? <div className="mt-3 space-y-3 rounded-lg border border-slate-300 p-3" data-testid="record-actual-times">
        <p className="font-semibold">Record actual times: {who(selected)} · {reportDate(selected.startsAt)}</p>
        <p>Enter the actual times you verified ({getAgencyTimeZone()}). The scheduled hours are not copied into the punches.</p>
        <PacificDateTimeInputs label="Actual Time In" value={start} onChange={setStart} />
        <PacificDateTimeInputs label="Actual Time Out" value={end} onChange={setEnd} />
        {backend.listMissingVisitReasonLabels ? <label className="block">Reason category (required)
          <input className="mt-1 block w-full rounded border p-2" list="missing-visit-categories" maxLength={80}
            value={reasonLabel} onChange={(event) => setReasonLabel(event.target.value)} />
          <datalist id="missing-visit-categories">
            {[...new Set(["Missed punches", "Device or connection issue", "Office verified visit", "Other", ...(labels.data ?? []).map((row) => row.label)])].map((label) =>
              <option key={label} value={label} />)}
          </datalist>
          <span className="text-xs text-slate-600">Select a category or enter a short label to reuse. Keep client details in the note below.</span>
        </label> : null}
        <label className="block">What you verified (required)<textarea className="mt-1 block w-full rounded border p-2" maxLength={1000} rows={3} value={reason} onChange={(e) => setReason(e.target.value)} /></label>
        <p className="text-sm text-slate-600">Next after saving: collect client confirmation.</p>
        {error ? <p role="alert" className="text-red-700">{error}</p> : null}
        <div className="flex flex-wrap gap-2"><Button disabled={busy} onClick={() => void save()}>{busy ? "Saving…" : "Save actual times"}</Button><Button disabled={busy} onClick={() => setSelected(null)}>Cancel</Button></div>
      </div> : null}
  </Card>;
}
