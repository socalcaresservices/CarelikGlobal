// Caregiver employment status (0166): Active, Inactive, On leave, Resigned, Terminated. The one place to deactivate, record a resignation or termination, schedule it for a date,
// and reactivate or rehire. Every rule is enforced again by the server; this screen only shows the impact before the Owner confirms.
import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { EMPLOYMENT_BADGE, EMPLOYMENT_CHOICES, EMPLOYMENT_LABEL, type EmploymentStatus } from "./caregiver-employment-data";
import { Button } from "@carelik/ui";
import { newIdempotencyKey } from "@/lib/sv-backend";
import { formatDateOnly, formatDateTime } from "@/lib/service-verification";
import { useOrganization } from "@/providers/organization-provider";
import { useAwsApi } from "./aws-workspace";
import { ProfileRow, StatusChip, rowButton } from "./profile-ui";
import { InfoTip } from "./ui/info-tip";
import { HelpLine } from "./ui/help-line";
import { confirmLeave, saveFailed, useUnsavedChanges } from "./unsaved-changes";
import { UnsavedNote } from "./unsaved-changes-ui";
import { ReapplicationFields, ReinstatementForm } from "./caregiver-reinstatement";
import { reinstatementReady, type Reinstatement } from "./caregiver-reinstatement-data";

interface Shift { shiftId: string; startsAt: string; localDate: string; clientCode: string | null; serviceName: string | null; needsCoverage: boolean }
interface Detail {
  employmentStatus: EmploymentStatus; lastDayWorked: string | null; effectiveDate: string | null; reason: string | null; separated: boolean; hasSignIn: boolean; activeAssignments: number;
  pending: { employmentStatus: EmploymentStatus; lastDayWorked: string | null; effectiveDate: string; reason: string } | null;
  shifts: Shift[]; upcoming: Shift[];
  /** 0181: what a resigned or terminated caregiver needs before coming back; null when the rule does not apply. */
  reinstatement?: Reinstatement | null;
  history: Array<{ at: string; kind: string; employmentStatus: EmploymentStatus; lastDayWorked: string | null; effectiveDate: string | null; reason: string; endedAssignments: number; coverageNeeded: number; by: string | null }>;
}
interface Result { applied: boolean; employmentStatus: EmploymentStatus; endedAssignments: number; signInStatus: string | null; coverageNeeded: number; coverageSkipped: number; effectiveDate: string }

const inputClass = "mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-base md:text-sm";
const KIND_LABEL: Record<string, string> = { applied: "Recorded", scheduled: "Scheduled", cancelled: "Scheduled change cancelled", reactivated: "Reactivated", recorded: "Recorded" };
const EMPLOYMENT_FORM = "employment-form";   // lets Close ask about this form only
const todayLocal = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

/** The "Employment status" row of the Employment block on the Overview tab, with the visible "Manage employment status" action. */
export function EmploymentStatusRow({ caregiverRecordId, onChanged }: { caregiverRecordId: string; onChanged: () => Promise<void> | void }) {
  const api = useAwsApi();
  const { activeOrganizationId } = useOrganization();
  const [open, setOpen] = useState(false);
  const detail = useQuery({
    queryKey: ["caregiver-employment", "detail", activeOrganizationId, caregiverRecordId],
    queryFn: async () => (await api.get<{ employment: Detail }>(`/v1/caregivers/${encodeURIComponent(caregiverRecordId)}/employment-status`, { organizationId: activeOrganizationId })).employment,
    enabled: !!activeOrganizationId, retry: false,
  });
  const d = detail.data;
  const label = d ? EMPLOYMENT_LABEL[d.separated || d.employmentStatus !== "active" ? d.employmentStatus : "active"] : null;
  const value = detail.isError ? <span className="text-red-700">Could not load.</span> : !d ? <span className="text-slate-600">Loading…</span> : (
    <span>
      {d.separated && d.employmentStatus !== "active" ? <>{d.lastDayWorked ? `Last day worked ${formatDateOnly(d.lastDayWorked)}` : "Last day not recorded"}{d.effectiveDate ? ` · effective ${formatDateOnly(d.effectiveDate)}` : ""}{d.reason ? ` · ${d.reason}` : ""}</> : "Working"}
      {d.pending ? <span className="block text-amber-900" data-testid="employment-pending">{EMPLOYMENT_LABEL[d.pending.employmentStatus]} scheduled for {formatDateOnly(d.pending.effectiveDate)}{d.pending.lastDayWorked ? `, last day worked ${formatDateOnly(d.pending.lastDayWorked)}` : ""}.</span> : null}
    </span>
  );
  return (
    <ProfileRow testId="row-employment-status" label="Employment status" value={value}
      status={label && d ? <span className={`inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold ${EMPLOYMENT_BADGE[d.employmentStatus]}`}>{label}</span> : <StatusChip tone="neutral">…</StatusChip>}
      action={<button type="button" className={rowButton} aria-expanded={open} onClick={() => confirmLeave(() => setOpen((v) => !v), EMPLOYMENT_FORM)}>{open ? "Close" : "Manage employment status"}</button>}
      panel={open && d ? <EmploymentPanel caregiverRecordId={caregiverRecordId} d={d} onChanged={async () => { await detail.refetch(); await onChanged(); }} /> : null} />
  );
}

function EmploymentPanel({ caregiverRecordId, d, onChanged }: { caregiverRecordId: string; d: Detail; onChanged: () => Promise<void> }) {
  const api = useAwsApi();
  const qc = useQueryClient();
  const { activeOrganizationId } = useOrganization();
  const [status, setStatus] = useState<Exclude<EmploymentStatus, "active">>("inactive");
  const [last, setLast] = useState(todayLocal());
  const [eff, setEff] = useState(todayLocal());
  const [reason, setReason] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<Result | null>(null);
  const [key, setKey] = useState(() => newIdempotencyKey());
  const [newHire, setNewHire] = useState("");
  const [rechecked, setRechecked] = useState<string[]>([]);
  const back = d.reinstatement ?? null;
  const backReady = reinstatementReady(back, newHire, rechecked);
  const separated = d.separated && d.employmentStatus !== "active";
  const needsLastDay = status === "resigned" || status === "terminated";
  const afterLast = d.upcoming.filter((s) => !last || s.localDate > last);
  const reasonOk = reason.trim().length >= 3;
  const datesOk = (!needsLastDay || !!last) && (!last || !eff || last <= eff);
  const dirty = reason !== "" || confirming || newHire !== "" || rechecked.length > 0;
  useUnsavedChanges(dirty, EMPLOYMENT_FORM);

  async function submit(target: EmploymentStatus) {
    setBusy(true); setError(null);
    try {
      const r = await api.post<{ result: Result }>(`/v1/caregivers/${encodeURIComponent(caregiverRecordId)}/employment-status`,
        { organizationId: activeOrganizationId, employmentStatus: target, reason: reason.trim(), lastDayWorked: target === "active" ? null : last || null, effectiveDate: target === "active" ? null : eff || null, expectedStatus: d.employmentStatus, expectedPending: d.pending?.employmentStatus ?? null,
          ...(target === "active" && back?.kind === "reapplication" ? { newHireDate: newHire || null, recheckedRequirements: rechecked } : {}) }, { idempotencyKey: key });
      setDone(r.result); setConfirming(false); setReason(""); setNewHire(""); setRechecked([]); setKey(newIdempotencyKey());
      for (const k of ["aws-caregivers", "caregiver-readiness", "assignment-history", "people-facets", "aws-document-people", "caregiver-employment", "aws-documents", "document-readiness"]) await qc.invalidateQueries({ queryKey: [k] });
      await onChanged();
    } catch (cause) { setError(saveFailed(cause)); setConfirming(false); } finally { setBusy(false); }
  }
  const result = done ? (
    <div role="status" className="rounded-lg border border-emerald-300 bg-emerald-50 p-3 text-sm text-emerald-950" data-testid="employment-result">
      <p className="font-semibold">Changes saved. {done.applied ? (done.employmentStatus === "active" ? "Caregiver reactivated." : `Recorded: ${EMPLOYMENT_LABEL[done.employmentStatus]}.`) : `Scheduled: ${EMPLOYMENT_LABEL[done.employmentStatus]} on ${formatDateOnly(done.effectiveDate)}.`}</p>
      {done.applied && done.employmentStatus !== "active" ? <p>{done.endedAssignments} client assignment{done.endedAssignments === 1 ? "" : "s"} ended. {done.signInStatus === "suspended" ? "Sign-in suspended." : "No app sign-in to suspend."}</p> : null}
      {!done.applied ? <HelpLine>The caregiver keeps working until then; sign-in and assignments change on that date.</HelpLine> : null}
      {done.coverageNeeded > 0 ? <p className="font-semibold text-amber-900">{done.coverageNeeded} future shift{done.coverageNeeded === 1 ? " now needs" : "s now need"} coverage. <Link className="underline" to="/schedule">Open the Schedule to assign a replacement</Link>.</p> : null}
      {done.coverageSkipped > 0 ? <p>{done.coverageSkipped} shift{done.coverageSkipped === 1 ? " was" : "s were"} not changed (a visit already started, or it came from a Care Request). Review them on the Schedule.</p> : null}
    </div>
  ) : null;

  return (
    <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-3" data-testid="employment-panel">
      {result}
      {d.pending ? (
        <div className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
          <HelpLine><strong>{EMPLOYMENT_LABEL[d.pending.employmentStatus]}</strong> is scheduled for {formatDateOnly(d.pending.effectiveDate)}. Until then the caregiver can work and sign in. Shifts after the last day worked already need coverage.</HelpLine>
          <label className="block text-sm font-medium">Reason for cancelling the scheduled change<input value={reason} maxLength={500} onChange={(e) => { setReason(e.target.value); setKey(newIdempotencyKey()); }} className={inputClass} /></label>
          <div className="flex flex-wrap items-center gap-2"><Button type="button" variant="secondary" disabled={busy || !reasonOk} onClick={() => void submit("active")}>{busy ? "Saving..." : "Cancel the scheduled change"}</Button><UnsavedNote show={dirty && !busy} /></div>
          <p className="text-xs">Shifts already marked as needing coverage stay that way; assign the same person again or choose someone else.</p>
        </div>
      ) : null}
      {separated && back ? <ReinstatementForm caregiverRecordId={caregiverRecordId} r={back} onUploaded={onChanged} /> : null}
      {separated ? (
        <form onSubmit={(e) => { e.preventDefault(); if (backReady) void submit("active"); }} className="space-y-2" aria-label="Reactivate caregiver">
          <HelpLine>{EMPLOYMENT_LABEL[d.employmentStatus]}{d.effectiveDate ? ` since ${formatDateOnly(d.effectiveDate)}` : ""}. Reactivating or rehiring restores sign-in; the same approval for work as any caregiver applies, so readiness requirements must be met. Past visits, payroll and documents are unchanged.</HelpLine>
          <label className="block text-sm font-medium">Reason<input value={reason} maxLength={500} onChange={(e) => { setReason(e.target.value); setKey(newIdempotencyKey()); }} className={inputClass} /></label>
          {back ? <ReapplicationFields r={back} newHireDate={newHire} onHireDate={(v) => { setNewHire(v); setKey(newIdempotencyKey()); }} rechecked={rechecked} onRechecked={(v) => { setRechecked(v); setKey(newIdempotencyKey()); }} inputClass={inputClass} /> : null}
          <div className="flex flex-wrap items-center gap-2"><Button type="submit" disabled={busy || !reasonOk || !backReady}>{busy ? "Saving..." : "Reactivate / rehire"}</Button><UnsavedNote show={dirty && !busy} /></div>
        </form>
      ) : !d.pending ? (
        <form onSubmit={(e) => { e.preventDefault(); if (reasonOk && datesOk) setConfirming(true); }} className="space-y-2" aria-label="Change employment status">
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="block text-sm font-medium">New status
              <select value={status} onChange={(e) => { setStatus(e.target.value as typeof status); setConfirming(false); setKey(newIdempotencyKey()); }} className={inputClass}>
                {EMPLOYMENT_CHOICES.map((c) => <option key={c} value={c}>{EMPLOYMENT_LABEL[c]}{c === "inactive" ? " (deactivate)" : ""}</option>)}
              </select></label>
            <label className="block text-sm font-medium">Last day worked{needsLastDay ? "" : " (optional)"}
              <input type="date" value={last} onChange={(e) => { setLast(e.target.value); setConfirming(false); setKey(newIdempotencyKey()); }} className={inputClass} required={needsLastDay} /></label>
            <label className="block text-sm font-medium">Effective separation date
              <input type="date" value={eff} onChange={(e) => { setEff(e.target.value); setConfirming(false); setKey(newIdempotencyKey()); }} className={inputClass} required /></label>
            <label className="block text-sm font-medium">Reason
              <input value={reason} maxLength={500} onChange={(e) => { setReason(e.target.value); setConfirming(false); setKey(newIdempotencyKey()); }} className={inputClass} required /></label>
          </div>
          <HelpLine>Sign-in and scheduling stop at the start of the effective date. A future date is scheduled: the caregiver keeps working until then. The last day worked cannot be after the effective date.</HelpLine>
          {!datesOk ? <p role="alert" className="text-sm text-red-700">{needsLastDay && !last ? "Enter the last day worked." : "The last day worked cannot be after the effective date."}</p> : null}
          <div className="flex flex-wrap items-center gap-2"><Button type="submit" variant="secondary" disabled={!reasonOk || !datesOk}>Review impact</Button><UnsavedNote show={dirty && !busy} /></div>
          {confirming ? (
            <div className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950" role="region" aria-label="Impact" data-testid="employment-impact">
              <p className="font-semibold">Before you confirm: {EMPLOYMENT_LABEL[status]}{eff > todayLocal() ? `, scheduled for ${formatDateOnly(eff)}` : ", effective now"}</p>
              <ul className="list-disc space-y-0.5 pl-5">
                <li>{d.activeAssignments} active client assignment{d.activeAssignments === 1 ? "" : "s"} will end.</li>
                <li>{d.hasSignIn ? "App sign-in will be suspended." : "There is no app sign-in yet (nothing to suspend); the caregiver cannot be invited or scheduled."}</li>
                <li>{afterLast.length} future shift{afterLast.length === 1 ? "" : "s"} after the last day worked will be marked as needing coverage{afterLast.length ? ":" : "."}
                  {afterLast.length ? <ul className="list-none pl-0">{afterLast.slice(0, 5).map((s) => <li key={s.shiftId}>{formatDateTime(s.startsAt)} · {s.clientCode ?? "client"} · {s.serviceName ?? "service"}</li>)}{afterLast.length > 5 ? <li>and {afterLast.length - 5} more</li> : null}</ul> : null}</li>
                <li>Kept: worked hours, visits and EVV records, payroll, billing, documents and the audit trail. Compliance reminders stop. Nothing is deleted.</li>
              </ul>
              <div className="flex flex-wrap gap-2"><Button type="button" disabled={busy} onClick={() => void submit(status)}>{busy ? "Saving..." : "Confirm"}</Button><Button type="button" variant="secondary" onClick={() => setConfirming(false)}>Back</Button></div>
            </div>
          ) : null}
        </form>
      ) : null}
      {error ? <p role="alert" className="text-sm text-red-700">{error}</p> : null}
      {d.shifts.length > 0 ? (
        <section aria-label="Shifts needing coverage" className="text-sm" data-testid="employment-shifts">
          <div className="flex items-center gap-1.5"><h4 className="font-semibold text-slate-950">Future shifts after the last day worked ({d.shifts.length})</h4><InfoTip label="About this section">Shifts scheduled after the last day worked. They will need coverage.</InfoTip></div>
          <ul className="mt-1 space-y-0.5">{d.shifts.slice(0, 10).map((s) => <li key={s.shiftId}>{formatDateTime(s.startsAt)} · {s.clientCode ?? "client"} · {s.serviceName ?? "service"} · {s.needsCoverage ? <strong className="text-amber-900">Needs coverage</strong> : "Not yet marked"}</li>)}</ul>
          <p className="mt-1"><Link className="underline" to="/schedule">Open the Schedule to assign replacements</Link>.</p>
        </section>
      ) : null}
      {d.history.length > 0 ? (
        <section aria-label="Employment history" className="text-sm">
          <div className="flex items-center gap-1.5"><h4 className="font-semibold text-slate-950">History</h4></div>
          <ul className="mt-1 space-y-0.5">{d.history.map((h, i) => (
            <li key={i}>{formatDateTime(h.at)} · {KIND_LABEL[h.kind] ?? h.kind}: {EMPLOYMENT_LABEL[h.employmentStatus]}{h.lastDayWorked ? `, last day ${formatDateOnly(h.lastDayWorked)}` : ""}{h.effectiveDate ? `, effective ${formatDateOnly(h.effectiveDate)}` : ""} · {h.reason}{h.by ? ` · ${h.by}` : ""}</li>))}</ul>
        </section>
      ) : null}
    </div>
  );
}
