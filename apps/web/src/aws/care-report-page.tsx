import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button, Card } from "@carelik/ui";
import { useOrganization } from "@/providers/organization-provider";
import { useAwsApi } from "./aws-workspace";
import { REASON_LABEL, REVIEW_LABEL, useCareReportCommand, useMyCareReports } from "./operational-overrides-data";
import { InfoTip } from "./ui/info-tip";
import { HelpLine } from "./ui/help-line";

const field = "mt-1 block w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-sm";
const lab = "block text-sm font-medium text-slate-700";
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString(undefined, { month: "2-digit", day: "2-digit", year: "numeric", hour: "numeric", minute: "2-digit" }) : "");

/** For the caregiver: report care that was actually delivered when the normal visit screen cannot be used. The office reviews it. It is never billable by itself and never authorizes future care. */
export function CareReportPage() {
  const api = useAwsApi();
  const { activeOrganizationId } = useOrganization();
  const run = useCareReportCommand();
  const reports = useMyCareReports(true);
  const clients = useQuery({ queryKey: ["care-report-clients", activeOrganizationId], retry: false, enabled: !!activeOrganizationId,
    queryFn: async () => (await api.get<{ clients: Array<{ client_id: string; client_code: string; client_name?: string | null }> }>("/v1/clients/assigned", { organizationId: activeOrganizationId })).clients });
  const services = useQuery({ queryKey: ["care-report-services", activeOrganizationId], retry: false, enabled: !!activeOrganizationId,
    queryFn: async () => (await api.get<{ services: Array<{ id: string; name: string }> }>("/v1/services", { organizationId: activeOrganizationId })).services });
  const [f, setF] = useState({ clientId: "", serviceId: "", reasonCode: "workflow_unavailable", reason: "", start: "", end: "", notes: "" });
  const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null); const [saved, setSaved] = useState(false);
  const open = (reports.data ?? []).find((r) => r.status === "open");
  const set = (k: keyof typeof f, v: string) => { setF((x) => ({ ...x, [k]: v })); setSaved(false); };
  async function go(body: Record<string, unknown>) {
    setBusy(true); setError(null);
    try { await run(body); setSaved(true); } catch (c) { setError(c instanceof Error ? c.message : "Not saved. Try again."); } finally { setBusy(false); }
  }
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-1.5"><h1 className="text-xl font-semibold text-slate-900">Record care I delivered</h1><InfoTip label="About Record care I delivered">Use this when you gave care but could not use the normal visit screen. Tell the office what happened. Your report is reviewed. It does not approve future care or billing.</InfoTip></div>
      <Card className="space-y-3 p-4">
        {open ? (
          <>
            <p role="status" className="text-sm">You have a report open since {when(open.started_at)}.</p>
            <label className={lab}>Notes (optional)<textarea className={field} rows={2} maxLength={2000} value={f.notes} onChange={(e) => set("notes", e.target.value)} /></label>
            {error ? <p role="alert" className="text-sm text-red-700">{error}</p> : null}
            <Button type="button" className="min-h-11" disabled={busy} onClick={() => void go({ action: "end", reportId: open.id, notes: f.notes || undefined })}>Finish report</Button>
          </>
        ) : (
          <form className="space-y-3" onSubmit={(e) => { e.preventDefault();
            if (!f.clientId || !f.serviceId) return setError("Choose the client and the service.");
            if (f.reason.trim().length < 3) return setError("Say in a few words why the normal visit could not be used.");
            if (f.start && !f.end) return setError("Enter the end time too, or clear the start time to start now.");
            void go(f.start ? { action: "record", clientId: f.clientId, serviceId: f.serviceId, startedAt: new Date(f.start).toISOString(), endedAt: new Date(f.end).toISOString(), reasonCode: f.reasonCode, reason: f.reason.trim(), notes: f.notes || undefined }
              : { action: "start", clientId: f.clientId, serviceId: f.serviceId, reasonCode: f.reasonCode, reason: f.reason.trim() }); }}>
            <label className={lab}>Client<select className={field} value={f.clientId} onChange={(e) => set("clientId", e.target.value)}><option value="">Choose</option>{(clients.data ?? []).map((c) => <option key={c.client_id} value={c.client_id}>{c.client_name || c.client_code}</option>)}</select></label>
            <label className={lab}>Service<select className={field} value={f.serviceId} onChange={(e) => set("serviceId", e.target.value)}><option value="">Choose</option>{(services.data ?? []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
            <label className={lab}>What happened<select className={field} value={f.reasonCode} onChange={(e) => set("reasonCode", e.target.value)}>{Object.entries(REASON_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
            <label className={lab}>In a few words<input className={field} maxLength={1000} value={f.reason} onChange={(e) => set("reason", e.target.value)} /></label>
            <HelpLine>Care is happening now? Leave the times empty: the server clock starts the report. Already finished? Enter when you started and ended; these times are marked as stated by you.</HelpLine>
            <div className="grid grid-cols-2 gap-2"><label className={lab}>Started<input type="datetime-local" className={field} value={f.start} onChange={(e) => set("start", e.target.value)} /></label><label className={lab}>Ended<input type="datetime-local" className={field} value={f.end} onChange={(e) => set("end", e.target.value)} /></label></div>
            {error ? <p role="alert" className="text-sm text-red-700">{error}</p> : null}
            <Button type="submit" className="min-h-11" disabled={busy}>{f.start ? "Send report" : "Start report"}</Button>
          </form>
        )}
        {saved ? <p role="status" className="text-sm text-green-800">Changes saved.</p> : null}
      </Card>
      <div className="flex items-center gap-1.5"><h2 className="text-base font-semibold">My reports</h2><InfoTip label="About My reports">Reports you sent and where they stand.</InfoTip></div>
      <ul className="space-y-1 text-sm">
        {(reports.data ?? []).map((r) => <li key={r.id} className="rounded-lg border border-slate-200 bg-white p-2">{when(r.started_at)}: {REASON_LABEL[r.reason_code] ?? r.reason_code}. {r.status === "reviewed" ? `Reviewed: ${REVIEW_LABEL[r.review_decision ?? ""] ?? ""}` : r.status === "open" ? "Open" : "Waiting for the office"}</li>)}
        {reports.data?.length === 0 ? <li className="text-slate-600">No reports yet.</li> : null}
      </ul>
    </div>
  );
}
