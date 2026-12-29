// Daily coverage report: the morning email setting and the written reports (moved here from Coverage readiness, which now shows only the current problems).
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@carelik/ui";
import { newIdempotencyKey } from "@/lib/sv-backend";
import { useOrganization } from "@/providers/organization-provider";
import { useAwsApi } from "./aws-workspace";
import { COVERAGE_COLUMNS, useCoverageReadiness, type CoverageReport } from "./coverage-readiness-data";
import { exportRows } from "./report-export";
import { InfoTip } from "./ui/info-tip";
import { HelpLine } from "./ui/help-line";

const message = (cause: unknown, fallback: string) => (cause instanceof Error ? cause.message : fallback);

export function CoverageDailyReportPage() {
  const api = useAwsApi();
  const qc = useQueryClient();
  const { activeOrganizationId, hasPermission } = useOrganization();
  const canSee = hasPermission("shifts.manage");
  const isOwner = hasPermission("organization.update");
  const { available, data, isLoading } = useCoverageReadiness(canSee);
  const [note, setNote] = useState<{ error: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const reports = useQuery({ queryKey: ["coverage-reports", activeOrganizationId], enabled: canSee && available && !!activeOrganizationId, retry: false,
    queryFn: async () => (await api.get<{ reports: CoverageReport[] }>("/v1/coverage-readiness/reports", { organizationId: activeOrganizationId })).reports });
  if (!canSee) return <p className="text-sm text-slate-600">You do not have access to this page.</p>;
  if (isLoading) return <p role="status" className="text-sm text-slate-600">Loading…</p>;
  if (!available || !data) return <p role="alert" className="text-sm text-slate-700">Coverage readiness is not turned on for your agency yet.</p>;
  const { settings } = data;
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
      <div className="flex items-center gap-1.5"><h1 className="text-xl font-bold tracking-tight text-og-ink">Daily coverage report</h1><InfoTip label="About Daily coverage report">The morning report of open coverage problems, and its email setting.</InfoTip></div>
      <section aria-label="Daily report" className="space-y-2">
        <HelpLine>One report is written each morning with everything still open. {isOwner ? "" : "Only the agency owner changes the email setting."}</HelpLine>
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
      {note ? <p role={note.error ? "alert" : "status"} className={`text-sm ${note.error ? "text-red-700" : "text-emerald-800"}`}>{note.text}</p> : null}
    </div>
  );
}
