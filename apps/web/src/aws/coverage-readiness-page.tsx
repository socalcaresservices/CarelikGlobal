// Coverage Readiness (0128). Why an open shift may not reach any caregiver, in plain words, with what to fix and where. Nothing here sends an alert or changes a shift.
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Button, Card } from "@carelik/ui";
import { newIdempotencyKey } from "@/lib/sv-backend";
import { useOrganization } from "@/providers/organization-provider";
import { useAwsApi } from "./aws-workspace";
import { COVERAGE_COLUMNS, detailWords, useCoverageReadiness, type CoverageIssue, type CoverageReport } from "./coverage-readiness-data";
import { ExportMenu } from "./export-menu";
import { exportRows } from "./report-export";
import { useQuery } from "@tanstack/react-query";

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString([], { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "Whole agency");
const message = (cause: unknown, fallback: string) => (cause instanceof Error ? cause.message : fallback);

function FixLink({ issue, canClients }: { issue: CoverageIssue; canClients: boolean }) {
  const cls = "inline-flex min-h-[44px] items-center font-semibold text-slate-900 underline md:min-h-[28px]";
  if (issue.target === "client") return canClients && issue.clientId ? <Link className={cls} to={`/clients/${issue.clientId}`}>Open the client</Link> : <span className="text-slate-600">Ask someone who can edit clients</span>;
  if (issue.target === "shift") return <Link className={cls} to={issue.shiftId ? `/schedule?shift=${issue.shiftId}` : "/schedule"}>Open the shift</Link>;
  if (issue.target === "settings") return <Link className={cls} to="/notifications">Open alert settings</Link>;
  return <Link className={cls} to="/care-team">Open Caregivers</Link>;
}

export function CoverageReadinessPage() {
  const api = useAwsApi();
  const qc = useQueryClient();
  const { activeOrganizationId, hasPermission } = useOrganization();
  const canSee = hasPermission("shifts.manage");
  const { available, data, isLoading, isError, error } = useCoverageReadiness(canSee);
  const [note, setNote] = useState<{ error: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const reports = useQuery({ queryKey: ["coverage-reports", activeOrganizationId], enabled: canSee && available && !!activeOrganizationId, retry: false,
    queryFn: async () => (await api.get<{ reports: CoverageReport[] }>("/v1/coverage-readiness/reports", { organizationId: activeOrganizationId })).reports });
  if (!canSee) return <p className="text-sm text-slate-600">You do not have access to Coverage Readiness.</p>;
  if (isLoading) return <p role="status" className="text-sm text-slate-600">Checking open shifts…</p>;
  if (isError || !available || !data) return <p role="alert" className="text-sm text-slate-700">{isError ? `${message(error, "Coverage Readiness could not be loaded.")}` : "Coverage Readiness is not turned on for your agency yet."}</p>;
  const { issues, settings, summary } = data;
  const blocking = issues.filter((i) => i.severity === "blocking");
  const canClients = hasPermission("clients.manage") || hasPermission("clients.names.read");
  const isOwner = hasPermission("organization.update");

  async function scanNow() {
    setBusy(true); setNote(null);
    try {
      await api.post("/v1/coverage-readiness/scan", { organizationId: activeOrganizationId }, { idempotencyKey: newIdempotencyKey() });
      await qc.invalidateQueries({ queryKey: ["coverage-readiness"] });
      setNote({ error: false, text: "Checked just now." });
    } catch (cause) { setNote({ error: true, text: message(cause, "The check did not run.") }); } finally { setBusy(false); }
  }
  async function saveSettings(digestEnabled: boolean, digestHour: number) {
    setBusy(true); setNote(null);
    try {
      await api.post("/v1/coverage-readiness/settings", { organizationId: activeOrganizationId, digestEnabled, digestHour }, { idempotencyKey: newIdempotencyKey() });
      await qc.invalidateQueries({ queryKey: ["coverage-readiness"] });
      setNote({ error: false, text: digestEnabled ? `The daily report will be emailed to owners, managers and schedulers from ${digestHour}:00.` : "The daily email is off. The report is still written in the app each day." });
    } catch (cause) { setNote({ error: true, text: message(cause, "The setting was not saved.") }); } finally { setBusy(false); }
  }

  return (
    <div className="max-w-5xl space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-bold tracking-tight text-og-ink">Coverage readiness</h1>
        <div className="flex flex-wrap gap-2">
          <Button type="button" onClick={() => void scanNow()} disabled={busy}>Check now</Button>
          <ExportMenu basename="coverage-readiness" sheet="Coverage readiness" columns={COVERAGE_COLUMNS} rows={issues.map((i) => ({ ...i, startsAt: i.startsAt }))} notes={[`Open shifts starting in the next ${settings.windowHours} hours`]} />
        </div>
      </div>
      <p className="text-sm text-slate-700">Open shifts starting in the next {settings.windowHours} hours that caregivers have not been alerted about yet. A shift listed as <strong>Alert will not be sent</strong> will reach nobody until the problem is fixed.</p>
      {note ? <p role={note.error ? "alert" : "status"} className={`text-sm ${note.error ? "text-red-700" : "text-emerald-800"}`}>{note.text}</p> : null}

      <section aria-label="Summary" className="grid grid-cols-3 gap-2">
        <Card><p className="text-2xl font-semibold" data-testid="count-blocking">{summary.blocking}</p><p className="text-sm text-slate-700">Alerts that will not be sent</p></Card>
        <Card><p className="text-2xl font-semibold" data-testid="count-warning">{summary.warning}</p><p className="text-sm text-slate-700">Other notes</p></Card>
        <Card><p className="text-2xl font-semibold" data-testid="count-shifts">{summary.shifts}</p><p className="text-sm text-slate-700">Shifts affected</p></Card>
      </section>

      {issues.length === 0 ? (
        <Card><p role="status" className="text-sm text-slate-900">No problems found. Every open shift in the alert window can alert caregivers, or already has.</p></Card>
      ) : (
        <ul className="space-y-2" aria-label="Problems to fix">
          {issues.map((i) => (
            <li key={i.issueId} data-testid={`issue-${i.code}`} className={`rounded-lg border p-3 ${i.severity === "blocking" ? "border-red-300 bg-red-50" : "border-amber-300 bg-amber-50"}`}>
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                <p className="text-sm font-semibold text-slate-950">{i.title}</p>
                <span className="text-xs font-semibold">{i.severity === "blocking" ? "Alert will not be sent" : "Note"}</span>
              </div>
              <p className="text-sm text-slate-800">{i.shiftId ? `${when(i.startsAt)} · ${i.clientName ? (i.duplicateName ? `${i.clientName} (${i.clientCode})` : i.clientName) : i.clientCode ?? "client"}` : "Whole agency"}</p>
              {detailWords(i) ? <p className="text-sm text-slate-700">{detailWords(i)}</p> : null}
              <p className="text-sm text-slate-900"><strong>To fix:</strong> {i.fix}</p>
              <FixLink issue={i} canClients={canClients} />
            </li>
          ))}
        </ul>
      )}
      {blocking.length > 0 ? <p className="text-xs text-slate-600">The check runs every 5 minutes with the open-shift alerts and clears a problem as soon as it is fixed. Use Check now to see it clear right away.</p> : null}

      <section aria-label="Daily report" className="space-y-2">
        <h2 className="text-base font-semibold text-slate-950">Daily exception report</h2>
        <p className="text-sm text-slate-700">One report is written each morning with everything still open. {isOwner ? "" : "Only the agency owner changes the email setting."}</p>
        {isOwner ? (
          <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget); void saveSettings(f.get("digest") === "on", Number(f.get("hour"))); }}>
            <label className="flex min-h-[44px] items-center gap-2 text-sm"><input type="checkbox" name="digest" defaultChecked={settings.digestEnabled} /> Email the daily report to owners, managers and schedulers</label>
            <label className="text-sm">From hour
              <select name="hour" defaultValue={String(settings.digestHour)} className="ml-2 rounded-lg border border-slate-300 px-2 py-1">{Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{h}:00</option>)}</select>
            </label>
            <Button type="submit" variant="secondary" disabled={busy}>Save</Button>
          </form>
        ) : <p className="text-sm text-slate-800">{settings.digestEnabled ? `Emailed from ${settings.digestHour}:00 to owners, managers and schedulers.` : "Not emailed. The report is in the app."}</p>}
        {reports.isError ? <p role="alert" className="text-sm text-red-700">The reports could not be loaded.</p> : null}
        <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
          {(reports.data ?? []).length === 0 ? <li className="p-3 text-sm text-slate-600">No report yet. The first one is written at the chosen hour.</li> : null}
          {(reports.data ?? []).map((r) => (
            <li key={r.reportId} className="flex flex-wrap items-center justify-between gap-2 p-3 text-sm" data-testid="report-row">
              <span><strong>{r.reportDate}</strong> · {r.blockingCount} alert{r.blockingCount === 1 ? "" : "s"} blocked, {r.warningCount} note{r.warningCount === 1 ? "" : "s"}, {r.shiftsAffected} shift{r.shiftsAffected === 1 ? "" : "s"}</span>
              <button type="button" className="inline-flex min-h-[44px] items-center font-semibold underline md:min-h-[28px]" onClick={() => exportRows("csv", `coverage-report-${r.reportDate}`, "Coverage report", COVERAGE_COLUMNS, r.rows)}>Download CSV</button>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
