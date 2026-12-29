import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRef, useState, type ReactNode } from "react";
import { Button } from "@carelik/ui";
import { newIdempotencyKey } from "@/lib/sv-backend";
import { formatDateOnly } from "@/lib/service-verification";
import { useOrganization } from "@/providers/organization-provider";
import { useAwsApi } from "../aws-workspace";
import { actionError } from "./format";
import { InfoTip } from "../ui/info-tip";
import type { OverridePreview, OverrideSave, OverrideTarget } from "./shift-override-data";

/**
 * The Owner's override, inline where a shift is saved: new shift, caregiver assignment and time change (0176).
 * The server lists every block, says which can be allowed, and saves the shift and the approvals together or not at all.
 * Nothing here appears unless the server says the whole control is installed and switched on.
 */
/**
 * The Owner's override, inline where a shift is saved: new shift, caregiver assignment and time change (0176).
 * The server lists every block, says which can be allowed, and saves the shift and the approvals together or not at all.
 */
export function ShiftOverride({ target, preview, save: context, note, details }: { target: OverrideTarget; preview: OverridePreview; save: OverrideSave; note?: string | undefined; details?: ReactNode }) {
  const api = useAwsApi();
  const qc = useQueryClient();
  const { activeOrganizationId } = useOrganization();
  const [reason, setReason] = useState("");
  const blocks = preview.blocks.filter((b) => !b.inForce);
  const allAllowed = blocks.every((b) => b.allowed);
  const body = {
    organizationId: activeOrganizationId, ...target, reason: reason.trim(), expected: blocks.map((b) => `${b.check}:${b.code}`),
    ...(context.changeReason?.trim() ? { changeReason: context.changeReason.trim() } : {}), ...(context.confirmLongShift ? { confirmLongShift: true } : {}),
  };
  // The same request retried keeps its key; anything changed gets a new one.
  const key = useRef({ of: "", value: "" });
  const signature = JSON.stringify(body);
  if (key.current.of !== signature) key.current = { of: signature, value: newIdempotencyKey() };
  const save = useMutation({
    mutationFn: async () => (await api.post<{ saved: { reservedMinutes: number | null; remainingMinutes: number | string | null } }>("/v1/shift-override", body, { idempotencyKey: key.current.value })).saved,
    onSuccess: async (saved) => { await context.onSaved(saved); },
    onError: () => { void qc.invalidateQueries({ queryKey: ["shift-override"] }); },
  });
  return (
    <div role="group" aria-label="Owner override" data-testid="owner-override" className="space-y-1.5 border-t border-slate-200 pt-1.5 text-sm">
      <div className="flex flex-wrap items-center gap-x-1.5">
        <h4 className="font-semibold text-og-ink">Owner override</h4>
        <InfoTip label="About the Owner override">Allows the listed restrictions for this one shift. The shift and the approval are saved together. Your reason is kept on record. Limits, documents and approvals are not changed. Changing the time or caregiver ends the approval.</InfoTip>
        {note ? <span className="text-xs text-slate-600">{note}</span> : null}
        {details}
      </div>
      <ul className="space-y-0.5">
        {blocks.map((b) => (
          <li key={`${b.check}:${b.code}`} className="break-words text-slate-900">
            {b.message} <span className={b.allowed ? "text-xs font-semibold text-amber-900" : "text-xs font-semibold text-red-800"}>{b.allowed ? "Can be allowed" : "Cannot be overridden"}</span>
          </li>
        ))}
      </ul>
      {allAllowed ? (
        <>
          <p className="break-words text-slate-700" data-testid="override-scope">
            <span className="font-medium">This shift only:</span> {formatDateOnly(preview.date)}, {preview.startTime} to {preview.endTime}, {preview.caregiverName}, {context.clientName ?? preview.clientCode ?? "client"}, {preview.serviceName ?? "service"}
          </p>
          {preview.endsEarlierApproval ? <p className="text-slate-700">The earlier approval ends and stays in history.</p> : null}
          <label className="block font-medium text-slate-800">Override reason (required)
            <textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={2} maxLength={1000} className="mt-1 block w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-sm font-normal" />
          </label>
          {save.isError ? <p role="alert" className="text-red-700">{actionError(save.error, "Nothing was saved.")}</p> : null}
          <Button type="button" className="min-h-11" disabled={save.isPending || context.disabled || reason.trim().length < 5} onClick={() => save.mutate()}>{save.isPending ? "Saving…" : "Allow and save"}</Button>
        </>
      ) : (
        <>
          <p className="font-medium text-red-800">This cannot be saved with an override.</p>
          {save.isError ? <p role="alert" className="text-red-700">{actionError(save.error, "Nothing was saved.")}</p> : null}
        </>
      )}
    </div>
  );
}
