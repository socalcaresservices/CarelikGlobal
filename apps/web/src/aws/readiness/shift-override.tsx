import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Fragment, useRef, useState, type ReactNode } from "react";
import { Button } from "@carelik/ui";
import { newIdempotencyKey } from "@/lib/sv-backend";
import { useOrganization } from "@/providers/organization-provider";
import { useAwsApi } from "../aws-workspace";
import { actionError, timeLabel } from "./format";
import { InfoTip } from "../ui/info-tip";
import { ServiceSwatch } from "../service-color";
import { useServiceColor } from "../service-color-data";
import type { OverridePreview, OverrideSave, OverrideTarget } from "./shift-override-data";

/** "Tue, Dec 29 · 4 to 7 PM". The server's local date and times; nothing is converted to another zone. */
function shiftLabel(date: string, start: string, end: string): string {
  const day = new Intl.DateTimeFormat("en-US", { weekday: "short", month: "2-digit", day: "2-digit", year: "numeric", timeZone: "UTC" }).format(new Date(`${date}T12:00:00Z`));
  const from = timeLabel(start).replace(":00", ""), to = timeLabel(end).replace(":00", "");
  return `${day} · ${from.slice(-2) === to.slice(-2) && start < end ? from.slice(0, -3) : from} to ${to}${end <= start ? " (next day)" : ""}`;
}

/** What the person can do about one block. Words only: the server decides what blocks and what may be overridden. */
const NEXT_STEPS: Record<string, string[]> = {
  service: ["Approve the service", "choose someone else"],
  cpr: ["Get the CPR verified", "choose someone else"],
  tb: ["Get the TB verified", "choose someone else"],
  availability: ["Change the time", "choose someone else"],
  hours: ["Shorten the shift", "choose someone else"],
  client: ["Confirm the client requirement", "choose someone else"],
  authorization: ["Shorten the shift", "ask for an authorization change"],
  conflict: ["Change the time", "choose someone else"],
  background: ["Resolve the background check", "choose someone else"],
  client_hold: ["Ask for the hold to be lifted"],
  record: ["Use an active client and service"],
  started: ["Choose a shift that has not started"],
};
function nextAction(check: string, overridable: boolean): string {
  const steps = [...(NEXT_STEPS[check] ?? ["Choose someone else"]), ...(overridable ? ["use an override"] : [])];
  if (steps.length === 1) return `${steps[0]}.`;
  return `${steps.slice(0, -1).join(", ")}${steps.length > 2 ? "," : ""} or ${steps.at(-1)}.`;
}

/**
 * The Owner's override, inline where a shift is saved: new shift, caregiver assignment and time change (0176), laid out as mockup C4:
 * short summary, one box per blocking reason, then the reason and the actions. The server lists every block, says which can be allowed,
 * and saves the shift and the approvals together or not at all. Nothing here appears unless the server says the whole control is installed and switched on.
 */
export function ShiftOverride({ target, serviceId, preview, save: context, note, details }: { target: OverrideTarget; serviceId: string; preview: OverridePreview; save: OverrideSave; note?: string | undefined; details?: ReactNode }) {
  const api = useAwsApi();
  const qc = useQueryClient();
  const { activeOrganizationId } = useOrganization();
  const color = useServiceColor();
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
  const summary: [string, ReactNode][] = [
    ["Caregiver", preview.caregiverName],
    ["Client", context.clientName ?? preview.clientCode ?? "client"],
    ["Service", <><ServiceSwatch color={color(serviceId)} />{preview.serviceName ?? "service"}</>],
    ["Shift", shiftLabel(preview.date, preview.startTime, preview.endTime)],
  ];
  return (
    <div role="group" aria-label="Owner override" data-testid="owner-override" className="space-y-2.5 pt-1 text-sm">
      <dl data-testid="override-scope" className="grid grid-cols-[6rem_minmax(0,1fr)] gap-x-3 gap-y-1">
        {summary.map(([term, value]) => (
          <Fragment key={term}>
            <dt className="text-og-sub">{term}</dt>
            <dd className="flex min-w-0 flex-wrap items-center gap-x-1.5 break-words font-semibold text-og-ink">{value}</dd>
          </Fragment>
        ))}
      </dl>
      <ul className="space-y-2">
        {blocks.map((b) => (
          <li key={`${b.check}:${b.code}`} data-testid="override-block" className="break-words rounded-lg bg-red-100 px-3.5 py-2.5 text-red-900">
            <strong className="block">{b.message}</strong>
            {b.check === "authorization" ? <span className="my-0.5 inline-block rounded-full bg-slate-200 px-2 py-0.5 text-xs font-semibold text-slate-700">Not billable</span> : null}
            <span className="block">{nextAction(b.check, b.allowed && allAllowed)}</span>
            <span className="block text-xs font-semibold">{b.allowed ? "Can be overridden" : "Cannot be overridden"}</span>
          </li>
        ))}
      </ul>
      <div className="space-y-1.5 border-t border-slate-200 pt-2.5">
        <div className="flex flex-wrap items-center gap-x-1.5">
          <h4 className="font-bold text-og-ink">Override</h4>
          <InfoTip label="About the override">For this shift only. The caregiver&apos;s status does not change. Your name, the time and the reason are saved. The shift and approval are saved together. Changing the time or caregiver ends the approval.</InfoTip>
          {note ? <span className="text-xs text-slate-600">{note}</span> : null}
          {details}
        </div>
        {allAllowed ? (
          <>
            {preview.endsEarlierApproval ? <p className="text-slate-700">The earlier approval ends and stays in history.</p> : null}
            <input aria-label="Reason (required)" placeholder="Reason (required)" value={reason} onChange={(e) => setReason(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); /* never submits the surrounding shift form */ }} maxLength={1000} className="block min-h-11 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-base md:text-sm" />
          </>
        ) : <p className="font-medium text-red-800">This cannot be saved with an override.</p>}
        {save.isError ? <p role="alert" className="text-red-700">{actionError(save.error, "Nothing was saved.")}</p> : null}
      </div>
      <div className="flex flex-wrap justify-end gap-2">
        {context.onChooseAnother ? <Button type="button" variant="secondary" className="min-h-11" disabled={save.isPending} onClick={context.onChooseAnother}>Choose another caregiver</Button> : null}
        {allAllowed ? <Button type="button" className="min-h-11" disabled={save.isPending || context.disabled || reason.trim().length < 5} onClick={() => save.mutate()}>{save.isPending ? "Saving…" : target.action === "reschedule" ? "Override and save" : "Override and assign"}</Button> : null}
      </div>
    </div>
  );
}
