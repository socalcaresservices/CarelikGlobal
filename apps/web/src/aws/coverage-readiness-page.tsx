// Coverage Readiness (0128). Why an open shift may not reach any caregiver, in plain words, with what to fix and where. Nothing here sends an alert or changes a shift.
import { RecordOffice } from "./record-office";
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Button, Card } from "@carelik/ui";
import { newIdempotencyKey } from "@/lib/sv-backend";
import { useOrganization } from "@/providers/organization-provider";
import { useAwsApi } from "./aws-workspace";
import { COVERAGE_COLUMNS, detailWords, useCoverageReadiness, type CoverageIssue } from "./coverage-readiness-data";
import { ExportMenu } from "./export-menu";
import { InfoTip } from "./ui/info-tip";
import { HelpLine } from "./ui/help-line";

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString([], { weekday: "short", month: "2-digit", day: "2-digit", year: "numeric", hour: "numeric", minute: "2-digit" }) : "Whole agency");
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
  if (!canSee) return <p className="text-sm text-slate-600">You do not have access to Coverage Readiness.</p>;
  if (isLoading) return <p role="status" className="text-sm text-slate-600">Checking open shifts…</p>;
  if (isError || !available || !data) return <p role="alert" className="text-sm text-slate-700">{isError ? `${message(error, "Coverage Readiness could not be loaded.")}` : "Coverage Readiness is not turned on for your agency yet."}</p>;
  const { issues, settings, summary } = data;
  const blocking = issues.filter((i) => i.severity === "blocking");
  const canClients = hasPermission("clients.manage") || hasPermission("clients.names.read");

  async function scanNow() {
    setBusy(true); setNote(null);
    try {
      await api.post("/v1/coverage-readiness/scan", { organizationId: activeOrganizationId }, { idempotencyKey: newIdempotencyKey() });
      await qc.invalidateQueries({ queryKey: ["coverage-readiness"] });
      setNote({ error: false, text: "Checked just now." });
    } catch (cause) { setNote({ error: true, text: message(cause, "The check did not run.") }); } finally { setBusy(false); }
  }
  return (
    <div className="max-w-5xl space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5"><h1 className="text-xl font-bold tracking-tight text-og-ink">Coverage readiness</h1><InfoTip label="About Coverage readiness">Open shifts that cannot alert caregivers, and why.</InfoTip></div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" onClick={() => void scanNow()} disabled={busy}>Check now</Button>
          <ExportMenu basename="coverage-readiness" sheet="Coverage readiness" columns={COVERAGE_COLUMNS} rows={issues.map((i) => ({ ...i, startsAt: i.startsAt }))} notes={[`Open shifts starting in the next ${settings.windowHours} hours`]} />
        </div>
      </div>
      <HelpLine>Open shifts starting in the next {settings.windowHours} hours that caregivers have not been alerted about yet. A shift listed as <strong>Alert will not be sent</strong> will reach nobody until the problem is fixed.</HelpLine>
      {note ? <p role={note.error ? "alert" : "status"} className={`text-sm ${note.error ? "text-red-700" : "text-emerald-800"}`}>{note.text}</p> : null}

      {issues.length > 0 ? (
        <p aria-label="Summary" className="text-sm text-slate-800">
          <strong data-testid="count-blocking">{summary.blocking}</strong> alert{summary.blocking === 1 ? "" : "s"} that will not be sent · <strong data-testid="count-warning">{summary.warning}</strong> other note{summary.warning === 1 ? "" : "s"} · <strong data-testid="count-shifts">{summary.shifts}</strong> shift{summary.shifts === 1 ? "" : "s"} affected
        </p>
      ) : null}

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
              {i.shiftId ? <RecordOffice clientId={i.clientId} code={i.clientCode} /> : null}
              {detailWords(i) ? <p className="text-sm text-slate-700">{detailWords(i)}</p> : null}
              <p className="text-sm text-slate-900"><strong>To fix:</strong> {i.fix}</p>
              <FixLink issue={i} canClients={canClients} />
            </li>
          ))}
        </ul>
      )}
      {blocking.length > 0 ? <HelpLine>The check runs every 5 minutes with the open-shift alerts and clears a problem as soon as it is fixed. Use Check now to see it clear right away.</HelpLine> : null}

      <p className="text-sm text-slate-700"><Link className="font-semibold underline" to="/settings/coverage-report">Daily coverage report and email settings</Link></p>
    </div>
  );
}
