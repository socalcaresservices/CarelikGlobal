import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { formatDateOnly, formatDateTime } from "@/lib/service-verification";
import { useOrganization } from "@/providers/organization-provider";
import { useAwsApi } from "../aws-workspace";
import { rowButton } from "../profile-ui";
import { actionError } from "./format";
import { useShiftExceptions } from "./shift-exception-data";

/**
 * One-shift exceptions (0173) are no longer given (Owner, 2026-12-31: management assigns the shift, or extends or stops the extension). What was recorded stays on file.
 */
function useRefresh() {
  const qc = useQueryClient();
  return async () => { for (const k of ["shift-exceptions", "assignment-checks"]) await qc.invalidateQueries({ queryKey: [k] }); };
}
const shiftLabel = (s: { date: string; start: string; end: string; serviceName: string | null; clientCode: string | null }) =>
  `${formatDateOnly(s.date)}, ${s.start} to ${s.end}, ${s.serviceName ?? "Service"}, ${s.clientCode ?? "client"}`;

/** Under the requirements table, for the Owner: the record of past exceptions, and withdrawal of one still in force. */
export function ShiftExceptions({ caregiverRecordId, enabled }: { caregiverRecordId: string; enabled: boolean }) {
  const api = useAwsApi();
  const refresh = useRefresh();
  const { activeOrganizationId } = useOrganization();
  const { available, history } = useShiftExceptions(caregiverRecordId, enabled);
  const [withdraw, setWithdraw] = useState<{ id: string; reason: string; error: string | null } | null>(null);
  if (!available || !history.length) return null;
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
        <h3 className="font-semibold text-og-ink">Past one-shift exceptions</h3>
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
    </section>
  );
}
