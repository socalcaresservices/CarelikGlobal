import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@carelik/ui";
import { useOrganization } from "@/providers/organization-provider";
import { useOperationalOverrides, useOverrideCommand } from "../operational-overrides-data";
import { useShiftExceptions } from "./shift-exception-data";
import { actionError, type CheckRow } from "./format";
import { InfoTip } from "../ui/info-tip";

/** The two blocks of OD-1228-12 that are recorded as override decisions (0174). The server decides whether a decision releases anything. */
const FAMILY = { hours: { family: "hours", issueKey: "hours_limit" }, client: { family: "client_requirement", issueKey: "client_requirement" } } as const;
type Blocked = CheckRow & { check: keyof typeof FAMILY };

/** An hour limit set to warn does not refuse anything; an open client requirement is refused on saving even while its check is report-only. */
function overridableBlocks(checks: CheckRow[]): Blocked[] {
  return checks.filter((c): c is Blocked => c.status === "blocked" && ((c.check === "hours" && c.blocking) || c.check === "client"));
}

/**
 * The Owner's "Allow for this shift" for a work-hour limit or an unconfirmed client requirement. `shiftId` is an existing shift being assigned at its recorded time;
 * without one (a new shift) only a short line says what to do. A time change gets neither: a decision keeps the shift's recorded time.
 * Shown only where the server support is switched on (the same release switch as the one-shift exception, and the override command itself).
 */
export function ShiftOverride({ checks, caregiverRecordId, shiftId }: { checks: CheckRow[]; caregiverRecordId: string; shiftId: string | null }) {
  const { hasPermission } = useOrganization();
  const blocks = overridableBlocks(checks);
  const wanted = hasPermission("overrides.manage") && blocks.length > 0;
  const exceptions = useShiftExceptions(caregiverRecordId, wanted);
  const overrides = useOperationalOverrides(wanted);
  const command = useOverrideCommand();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const save = useMutation({
    mutationFn: async () => {
      for (const b of blocks) await command({ action: "record_override", ...FAMILY[b.check], subjectType: "shift", subjectId: shiftId, originalWarning: { code: b.code, message: b.message }, reason: reason.trim() });
    },
    onSuccess: async () => { await qc.invalidateQueries({ queryKey: ["assignment-checks"] }); },
  });
  // A recorded client-requirement decision leaves the row listed (no longer blocking), so success is remembered here.
  if (save.isSuccess) {
    return blocks.some((b) => b.blocking)
      ? <p role="alert" className="text-sm text-red-700">Recorded, but this shift is still blocked.</p>
      : <p role="status" className="text-sm font-semibold text-emerald-900">Allowed for this shift. Choose Assign.</p>;
  }
  const families = overrides.data?.families ?? [];
  if (!wanted || !exceptions.available || !blocks.every((b) => families.includes(FAMILY[b.check].family))) return null;
  if (!shiftId) return <p className="text-sm text-slate-700">To allow this, save the shift without a caregiver, then assign.</p>;
  if (!open) return <Button type="button" variant="secondary" onClick={() => setOpen(true)}>Allow for this shift…</Button>;
  return (
    <div role="group" className="space-y-2" aria-label="Allow for this shift">
      <label className="block text-sm font-medium text-slate-800">Reason for allowing this shift
        <textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={2} maxLength={1000} className="mt-1 block w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-sm" />
      </label>
      <InfoTip label="About allowing this shift">Owner only, for the work-hour limit or client requirement shown, on this one shift as it is timed now. The reason is kept on record. It does not change the limit, the requirement or any other shift.</InfoTip>
      {save.isError ? <p role="alert" className="text-sm text-red-700">{actionError(save.error, "It could not be saved.")}</p> : null}
      <Button type="button" variant="secondary" disabled={save.isPending || reason.trim().length < 3} onClick={() => save.mutate()}>{save.isPending ? "Saving…" : "Allow for this shift"}</Button>
    </div>
  );
}
