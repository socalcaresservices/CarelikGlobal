// Service delivery: was each scheduled shift actually delivered? One row per shift with the server's classification, scheduled versus actual times and delivered time. A visit finished at a different time
// the same day is "Completed — Time changed" (not missed). A flexible (EOR) caregiver without a shift is never a missed shift. Read-only except for the note that records WHY times changed; the note changes neither the
// schedule nor the visit times, and approves nothing for billing.
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, Card } from "@carelik/ui";
import { formatDuration } from "@/lib/service-verification";
import { newIdempotencyKey } from "@/lib/sv-backend";
import { useOrganization } from "@/providers/organization-provider";
import { useAwsApi } from "./aws-workspace";
import { clientLabel } from "./name-label";
import { defaultMonth } from "./planned-usage-model";
import { STATUS_CHOICES, deliveryWord, monthRange, type DeliveryRow } from "./service-delivery-model";

const field = "block max-w-full min-h-11 rounded-md border border-og-line bg-og-card px-2 text-base text-og-ink md:min-h-8 md:text-sm";
const time = (iso: string | null) => (iso ? new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "—");

function TimeChangeNote({ row, org, onSaved }: { row: DeliveryRow; org: string; onSaved: () => void }) {
  const api = useAwsApi();
  const [reason, setReason] = useState("");
  const [asked, setAsked] = useState(true);
  const [note, setNote] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: async () => { await api.post(`/v1/visits/${row.visitId}/time-change`, { organizationId: org, reason: reason.trim(), clientRequested: asked }, { idempotencyKey: newIdempotencyKey() }); },
    onSuccess: () => { setNote("Saved."); setReason(""); onSaved(); },
    onError: (e) => setNote(e instanceof Error && e.message ? e.message : "That did not save. Try again."),
  });
  return (
    <form className="flex flex-wrap items-end gap-2" aria-label={`Why the times changed for ${clientLabel(row) ?? "this client"}`} onSubmit={(e) => { e.preventDefault(); if (reason.trim().length >= 3) save.mutate(); else setNote("Say why the times changed (at least 3 characters)."); }}>
      <label className="text-xs font-semibold text-og-sub">Why did the times change?<input className={`${field} mt-1 w-56`} value={reason} onChange={(e) => setReason(e.target.value)} /></label>
      <label className="flex min-h-11 items-center gap-1 text-xs text-og-sub md:min-h-8"><input type="checkbox" className="h-5 w-5" checked={asked} onChange={(e) => setAsked(e.target.checked)} />The client asked</label>
      <Button type="submit" disabled={save.isPending}>Save reason</Button>
      {note ? <span role="status" className="text-xs text-og-sub">{note}</span> : null}
    </form>
  );
}

export function ServiceDeliveryPage() {
  const api = useAwsApi();
  const qc = useQueryClient();
  const { activeOrganizationId: org, hasPermission } = useOrganization();
  const [month, setMonth] = useState(defaultMonth());
  const [status, setStatus] = useState("");
  const [attentionOnly, setAttentionOnly] = useState(false);
  const canRead = hasPermission("visits.read");
  const { from, to } = /^\d{4}-\d{2}$/.test(month) ? monthRange(month) : { from: "", to: "" };
  const q = useQuery({
    queryKey: ["service-delivery", org, month, status, attentionOnly],
    queryFn: () => api.get<{ rows: DeliveryRow[] }>("/v1/service-delivery", { organizationId: org, from, to, ...(status ? { status } : {}), ...(attentionOnly ? { attentionOnly: "true" } : {}) }),
    enabled: !!org && canRead && !!from,
  });
  if (!canRead) return <Card className="p-4"><p>You do not have access to service delivery reports.</p></Card>;
  const rows = q.data?.rows ?? [];
  const refresh = () => { void qc.invalidateQueries({ queryKey: ["service-delivery", org] }); };
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold text-og-ink">Service delivery</h1>
        <p className="mt-1 text-sm text-og-sub">Each scheduled shift, with whether the care was delivered. A visit done at a different time the same day is Completed — Time changed, not missed. A flexible caregiver with no shift is not a missed shift.</p>
      </div>
      <Card className="p-3">
        <div className="flex flex-wrap items-end gap-4">
          <label className="text-xs font-semibold text-og-sub">Month<input type="month" className={`${field} mt-1`} value={month} onChange={(e) => setMonth(e.target.value)} /></label>
          <label className="min-w-0 max-w-full text-xs font-semibold text-og-sub">Status<select className={`${field} mt-1 w-full`} value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All</option>{STATUS_CHOICES.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          <label className="flex min-h-11 items-center gap-1 text-sm text-og-ink md:min-h-8"><input type="checkbox" className="h-5 w-5" checked={attentionOnly} onChange={(e) => setAttentionOnly(e.target.checked)} />Needs attention only</label>
        </div>
      </Card>
      {q.isLoading ? <p role="status">Loading service delivery…</p> : null}
      {q.isError ? <p role="alert" className="text-red-700">Service delivery could not be loaded. Try again; nothing was changed.</p> : null}
      {q.data && rows.length === 0 ? <p>No shifts match.</p> : null}
      {rows.length > 0 ? (
        <div className="relative overflow-x-auto">
          <table className="min-w-full text-sm" data-testid="service-delivery-table">
            <thead><tr className="text-left text-xs text-og-sub"><th className="px-2 py-1">Scheduled</th><th className="px-2 py-1">Client</th><th className="px-2 py-1">Service</th><th className="px-2 py-1">Caregiver</th><th className="px-2 py-1">Actual</th>
              <th className="px-2 py-1 text-right">Scheduled time</th><th className="px-2 py-1 text-right">Delivered</th><th className="px-2 py-1 text-right">Short by</th><th className="px-2 py-1">Status</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.shiftId} className="border-t border-og-line align-top" data-testid="service-delivery-row">
                  <td className="px-2 py-1">{time(r.startsAt)} – {time(r.endsAt)}</td><td className="px-2 py-1">{clientLabel(r) ?? "—"}</td><td className="px-2 py-1">{r.serviceName}</td><td className="px-2 py-1">{r.caregiverName ?? "—"}</td>
                  <td className="px-2 py-1">{r.actualStart ? `${time(r.actualStart)} – ${time(r.actualEnd)}` : "—"}</td>
                  <td className="px-2 py-1 text-right">{formatDuration(r.scheduledMinutes)}</td><td className="px-2 py-1 text-right">{r.deliveredMinutes === null ? "—" : formatDuration(r.deliveredMinutes)}</td>
                  <td className="px-2 py-1 text-right">{r.shortfallMinutes ? formatDuration(r.shortfallMinutes) : "—"}</td>
                  <td className="px-2 py-1"><span className={r.needsAttention ? "font-semibold" : ""}>{r.needsAttention ? <span aria-hidden="true">● </span> : null}{deliveryWord(r.status)}</span>
                    {r.status === "completed_time_changed" && r.visitId && hasPermission("visits.manage") ? <div className="mt-1"><TimeChangeNote row={r} org={org!} onSaved={refresh} /></div> : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}
