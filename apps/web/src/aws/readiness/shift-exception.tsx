import { useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { Button } from "@carelik/ui";
import { newIdempotencyKey } from "@/lib/sv-backend";
import { formatDateOnly, formatDateTime } from "@/lib/service-verification";
import { useOrganization } from "@/providers/organization-provider";
import { useAwsApi } from "../aws-workspace";
import { Dialog, rowButton } from "../profile-ui";
import { actionError } from "./format";
import { useShiftExceptions, type EligibleShift } from "./shift-exception-data";
import { InfoTip } from "../ui/info-tip";
import { HelpLine } from "../ui/help-line";

/**
 * The Owner's one-shift exception (0173, behind the shiftExceptions release switch). It names ONE upcoming shift; the server decides which shifts qualify and what is covered,
 * and keeps who, when, which shift, every block and the reason. It verifies no document, approves no service and changes nothing else.
 */
function useRefresh() {
  const qc = useQueryClient();
  return async () => { for (const k of ["shift-exceptions", "assignment-checks"]) await qc.invalidateQueries({ queryKey: [k] }); };
}
const shiftLabel = (s: { date: string; start: string; end: string; serviceName: string | null; clientCode: string | null }) =>
  `${formatDateOnly(s.date)}, ${s.start} to ${s.end}, ${s.serviceName ?? "Service"}, ${s.clientCode ?? "client"}`;

export function ShiftExceptionDialog({ caregiverRecordId, eligible, onClose, onSaved }: { caregiverRecordId: string; eligible: EligibleShift[]; onClose: () => void; onSaved?: () => void }) {
  const api = useAwsApi();
  const refresh = useRefresh();
  const { activeOrganizationId } = useOrganization();
  const [shiftId, setShiftId] = useState("");
  const [reason, setReason] = useState("");
  const [state, setState] = useState<{ busy: boolean; error: string | null; saved: boolean }>({ busy: false, error: null, saved: false });
  const key = useRef(newIdempotencyKey());
  const shift = eligible.find((s) => s.shiftId === shiftId);
  async function submit() {
    if (!shift) return setState({ busy: false, error: "Choose the shift.", saved: false });
    if (reason.trim().length < 5) return setState({ busy: false, error: "Write the reason for this exception (at least 5 characters).", saved: false });
    setState({ busy: true, error: null, saved: false });
    try {
      await api.post(`/v1/caregivers/${encodeURIComponent(caregiverRecordId)}/shift-exceptions`,
        { organizationId: activeOrganizationId, shiftId: shift.shiftId, reason: reason.trim(), covers: shift.covers.map((c) => `${c.check}:${c.code}`) }, { idempotencyKey: key.current });
      setState({ busy: false, error: null, saved: true });
      onSaved?.();
      await refresh();
    } catch (cause) { setState({ busy: false, error: actionError(cause, "The exception was not saved."), saved: false }); }
  }
  return (
    <Dialog title="Owner exception for one shift" onClose={onClose} testId="shift-exception-dialog">
      {state.saved ? (
        <>
          <p role="status" className="text-sm text-emerald-800">Recorded for that one shift. Assign the caregiver to it on the Schedule.</p>
          <div className="flex justify-end"><button type="button" className={rowButton} onClick={onClose}>Close</button></div>
        </>
      ) : (
        <>
          {eligible.length === 0 ? <p className="text-sm text-slate-700">No upcoming shift can be excepted. A shift is listed when it has not started, is within 60 days, and only CPR, TB or service approval stops this caregiver.</p> : (
            <>
              <label className="block text-sm font-medium text-slate-900">Shift
                <select value={shiftId} onChange={(e) => { setShiftId(e.target.value); key.current = newIdempotencyKey(); }} className="mt-1 block min-h-11 w-full min-w-0 rounded-lg border border-slate-300 px-2 text-sm">
                  <option value="">Choose one shift</option>
                  {eligible.map((s) => <option key={s.shiftId} value={s.shiftId}>{shiftLabel(s)}{s.currentCaregiverName ? ` (now ${s.currentCaregiverName})` : " (open)"}</option>)}
                </select>
              </label>
              {shift ? (
                <div className="text-sm text-slate-900" data-testid="shift-exception-covers">
                  <p>{shiftLabel(shift)}</p>
                  <p className="mt-1 font-medium">This covers</p>
                  <ul className="list-disc pl-5">{shift.covers.map((c) => <li key={`${c.check}:${c.code}`}>{c.message}</li>)}</ul>
                </div>
              ) : null}
              <HelpLine>For this caregiver on this shift only. Nothing is marked verified or approved. If the shift or its caregiver changes, the exception ends.</HelpLine>
              <HelpLine>Background check, overlapping care, hour limits and client authorization still apply.</HelpLine>
              <label className="block text-sm font-medium text-slate-900">Reason (required)
                <textarea value={reason} maxLength={1000} rows={3} onChange={(e) => { setReason(e.target.value); key.current = newIdempotencyKey(); }} className="mt-1 block w-full rounded-lg border border-slate-300 px-2.5 py-2 text-sm" />
              </label>
            </>
          )}
          {state.error ? <p role="alert" className="text-sm text-red-700">{state.error}</p> : null}
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className={rowButton} onClick={onClose}>Cancel</button>
            {eligible.length ? <Button type="button" disabled={state.busy} onClick={() => void submit()}>{state.busy ? "Saving…" : "Allow this one shift"}</Button> : null}
          </div>
        </>
      )}
    </Dialog>
  );
}

/** Under the requirements table, for the Owner: the button (also the way in when only a service approval is missing) and the record of every exception. */
export function ShiftExceptions({ caregiverRecordId, enabled }: { caregiverRecordId: string; enabled: boolean }) {
  const api = useAwsApi();
  const refresh = useRefresh();
  const { activeOrganizationId } = useOrganization();
  const { available, eligible, history } = useShiftExceptions(caregiverRecordId, enabled);
  const [open, setOpen] = useState(false);
  const [withdraw, setWithdraw] = useState<{ id: string; reason: string; error: string | null } | null>(null);
  if (!available || (!eligible.length && !history.length && !open)) return null;
  async function revoke() {
    if (!withdraw) return;
    if (withdraw.reason.trim().length < 3) return setWithdraw({ ...withdraw, error: "Give a reason to withdraw it." });
    try {
      await api.post(`/v1/shift-exceptions/${encodeURIComponent(withdraw.id)}/revoke`, { organizationId: activeOrganizationId, reason: withdraw.reason.trim() });
      setWithdraw(null);
      await refresh();
    } catch (cause) { setWithdraw({ ...withdraw, error: actionError(cause, "Not withdrawn.") }); }
  }
  return (
    <section aria-label="One-shift exceptions" className="space-y-1 text-sm">
      <div className="flex flex-wrap items-center gap-3">
        <h3 className="font-semibold text-og-ink">One-shift exceptions</h3><InfoTip label="About One-shift exceptions">Allows one shift despite a CPR, TB or service approval block.</InfoTip>
        {eligible.length ? <button type="button" className={rowButton} onClick={() => setOpen(true)}>Allow one shift</button> : null}
      </div>
      <ul className="space-y-1">
        {history.map((h) => (
          <li key={h.id} className="break-words">
            <span className="font-medium">{h.active ? "In force" : "Ended"}</span>: {shiftLabel(h)}. Covers {h.covers.map((c) => c.message.replace(/\.$/, "")).join("; ")}. {h.approvedByName ?? "Owner"}, {formatDateTime(h.approvedAt)}. Reason: {h.reason}
            {!h.active && h.endedReason ? <span className="block text-xs text-og-sub">Ended: {h.endedReason}</span> : null}
            {h.active ? <button type="button" className="ml-2 min-h-11 text-og-accent underline md:min-h-0" onClick={() => setWithdraw({ id: h.id, reason: "", error: null })}>Withdraw</button> : null}
            {withdraw?.id === h.id ? (
              <span className="mt-1 block">
                <label className="block text-xs font-medium">Reason for withdrawing
                  <input value={withdraw.reason} maxLength={1000} onChange={(e) => setWithdraw({ ...withdraw, reason: e.target.value, error: null })} className="mt-1 block w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm" />
                </label>
                <span className="block text-xs text-og-sub">A shift already assigned stays as it is.</span>
                {withdraw.error ? <span role="alert" className="block text-red-700">{withdraw.error}</span> : null}
                <button type="button" className={rowButton} onClick={() => void revoke()}>Confirm withdrawal</button>
              </span>
            ) : null}
          </li>
        ))}
      </ul>
      {open ? <ShiftExceptionDialog caregiverRecordId={caregiverRecordId} eligible={eligible} onClose={() => setOpen(false)} /> : null}
    </section>
  );
}
