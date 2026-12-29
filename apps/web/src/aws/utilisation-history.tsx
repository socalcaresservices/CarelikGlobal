// "Utilisation by month" on the Dashboard: authorised, worked, billable-eligible, billing-approved, scheduled/reserved, available, over-limit and unused hours for each month, with the change from the previous full month.
// Built from the existing one-month report (see utilisation-history-model.ts for every definition). Hours only: no money here.
import { HOURS_TERMS } from "./hours-terms";
import { useState } from "react";
import { useQueries } from "@tanstack/react-query";
import { Card } from "@carelik/ui";
import { useOrganization } from "@/providers/organization-provider";
import { hoursLabel, useAwsApi, type UtilisationRow } from "./aws-workspace";
import { ExportMenu } from "./export-menu";
import { monthFigures, monthList, percent, pointsChange, type HistoryRow } from "./utilisation-history-model";
import { InfoTip } from "./ui/info-tip";

const RANGES = [{ n: 1, label: "Last month" }, { n: 3, label: "Last 3 months" }, { n: 6, label: "Last 6 months" }, { n: 12, label: "Last 12 months" }] as const;
const monthName = (m: string) => new Date(`${m}-01T12:00:00Z`).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
const COLUMNS = [["Month", "monthLabel"], ["Status", "status"], ["Authorised (h)", "authorizedH"], ["Worked Hours (h)", "workedH"], ["Billable Hours (h)", "billableH"], ["Billing-Approved Hours (h)", "approvedH"], ["Scheduled / reserved (h)", "reservedH"], ["Available (h)", "availableH"], ["Over limit (h)", "overH"], ["Unused (h)", "unusedH"], ["Utilisation", "utilisationText"], ["Change vs previous full month (points)", "change"]] as const;

export function UtilisationHistory({ currentMonth, office }: { currentMonth: string; office: string }) {
  const api = useAwsApi();
  const { activeOrganizationId, hasPermission } = useOrganization();
  const [range, setRange] = useState<number>(6);
  const months = monthList(currentMonth, range);
  const results = useQueries({
    queries: months.map((m) => ({
      queryKey: ["aws-utilisation", activeOrganizationId, `${m}-01`, office],   // the same key the Dashboard's own month figures use, so a month is fetched once
      queryFn: async () => (await api.get<{ services: UtilisationRow[] }>("/v1/reports/utilisation", { organizationId: activeOrganizationId, monthStart: `${m}-01`, ...(office === "none" ? { office: "none" } : office ? { officeId: office } : {}) })).services,
      enabled: !!activeOrganizationId && hasPermission("visits.read"),
    })),
  });
  if (!hasPermission("visits.read")) return null;
  const failed = results.filter((r) => r.isError).length;
  const loading = results.some((r) => r.isLoading);
  const rows: HistoryRow[] = months.flatMap((m, i) => (results[i]?.data ? [{ month: m, open: m === currentMonth, ...monthFigures(results[i]!.data!) }] : []));
  const closed = rows.filter((r) => !r.open);
  const closedAuthorized = closed.reduce((t, r) => t + r.authorized, 0);
  const closedBillable = closed.reduce((t, r) => t + r.billable, 0);
  const closedUnused = closed.reduce((t, r) => t + r.unused, 0);
  const exportRowsData = rows.map((r, i) => ({
    monthLabel: monthName(r.month), status: r.open ? "Month to date" : "Completed", authorizedH: (r.authorized / 60).toFixed(1), workedH: (r.worked / 60).toFixed(1), billableH: (r.billable / 60).toFixed(1), approvedH: r.approved === null ? "" : (r.approved / 60).toFixed(1), overH: (r.over / 60).toFixed(1), reservedH: (r.reserved / 60).toFixed(1),
    availableH: (r.available / 60).toFixed(1), unusedH: (r.unused / 60).toFixed(1), utilisationText: percent(r.utilisation), change: pointsChange(rows[i - 1], r) ?? "",
  }));
  return (
    <Card className="space-y-2 p-3" data-testid="utilisation-history">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5"><h2 className="text-base font-semibold text-slate-950">Utilisation by month</h2><InfoTip label="About Utilisation by month">Authorised, worked and unused hours for each month.</InfoTip></div>
        <div role="group" aria-label="Months shown" className="flex flex-wrap gap-1.5">
          {RANGES.map((r) => (
            <button key={r.n} type="button" aria-pressed={range === r.n} onClick={() => setRange(r.n)} className={`min-h-[44px] rounded-full border px-3 text-sm md:min-h-[32px] ${range === r.n ? "border-og-ink bg-og-ink text-white" : "border-og-line bg-og-card text-og-ink"}`}>{r.label}</button>
          ))}
        </div>
      </div>
      {loading ? <p className="text-sm text-slate-600" data-testid="history-loading">Loading the months…</p> : null}
      {failed > 0 ? <p role="alert" className="text-sm text-red-700" data-testid="history-failed">{failed} {failed === 1 ? "month" : "months"} could not be loaded and {failed === 1 ? "is" : "are"} left out. They are not shown as zero. Use Refresh on the Dashboard to try again.</p> : null}
      {rows.length > 0 ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[56rem] text-left text-sm">
            <caption className="sr-only">Authorised, worked, billable-eligible, billing-approved, scheduled or reserved, available, over-limit and unused hours for each month, oldest first</caption>
            <thead><tr className="border-b border-og-line text-xs uppercase tracking-wide text-og-sub">
              <th scope="col" className="py-1 pr-2">Month</th><th scope="col" className="px-2 text-right">Authorised</th><th scope="col" className="px-2 text-right">Worked Hours</th><th scope="col" className="px-2 text-right">Billable Hours</th><th scope="col" className="px-2 text-right">Billing-Approved Hours</th><th scope="col" className="px-2 text-right">Scheduled / reserved</th>
              <th scope="col" className="px-2 text-right">Available</th><th scope="col" className="px-2 text-right">Over limit</th><th scope="col" className="px-2 text-right">Unused</th><th scope="col" className="px-2 text-right">Billable utilisation</th><th scope="col" className="pl-2 text-right">Change</th>
            </tr></thead>
            <tbody>
              {rows.map((r, i) => {
                const change = pointsChange(rows[i - 1], r);
                return (
                  <tr key={r.month} className="border-b border-og-line last:border-0" data-testid={`history-${r.month}`}>
                    <th scope="row" className="py-1 pr-2 font-medium text-slate-900">{monthName(r.month)}{r.open ? <span className="block text-xs font-normal text-og-sub">month to date</span> : null}</th>
                    <td className="px-2 text-right tabular-nums">{hoursLabel(r.authorized)}</td>
                    <td className="px-2 text-right tabular-nums">{hoursLabel(r.worked)}</td>
                    <td className="px-2 text-right tabular-nums">{hoursLabel(r.billable)}</td>
                    <td className="px-2 text-right tabular-nums">{r.approved === null ? "—" : hoursLabel(r.approved)}</td>
                    <td className="px-2 text-right tabular-nums">{hoursLabel(r.reserved)}</td>
                    <td className="px-2 text-right tabular-nums">{hoursLabel(r.available)}</td>
                    <td className={`px-2 text-right tabular-nums ${r.over > 0 ? "font-semibold text-red-700" : ""}`}>{r.over > 0 ? <span aria-hidden="true">● </span> : null}{hoursLabel(r.over)}</td>
                    <td className="px-2 text-right tabular-nums">{hoursLabel(r.unused)}</td>
                    <td className="px-2 text-right tabular-nums">{percent(r.utilisation)}</td>
                    <td className="pl-2 text-right tabular-nums">{change === null ? "—" : `${change > 0 ? "+" : ""}${change} pts`}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}
      {closed.length > 0 ? (
        <p className="text-sm text-slate-800" data-testid="history-summary">
          Completed months shown: authorised <strong>{hoursLabel(closedAuthorized)}</strong>, billable-eligible <strong>{hoursLabel(closedBillable)}</strong>, unused <strong>{hoursLabel(closedUnused)}</strong>{closedAuthorized > 0 ? ` (${percent(closedBillable / closedAuthorized)} utilised)` : ""}.
        </p>
      ) : null}
      <p className="text-xs text-og-sub" data-testid="history-cause">Why hours went unused (staffing shortage, cancellations, client choice): <strong>Reason not recorded</strong>. No cause is stored against unused hours yet, so none is shown or assumed. Unused hours are not confirmed lost revenue.</p>
      <details className="text-xs text-og-sub">
        <summary className="min-h-[44px] cursor-pointer font-semibold text-og-ink md:min-h-[28px]">What these figures mean</summary>
        <ul className="list-disc space-y-0.5 pl-5">
          <li><strong>Authorised</strong>: the authorised time in force that month.</li>
          <li><strong>{HOURS_TERMS.worked.label}</strong>: {HOURS_TERMS.worked.def}</li>
          <li><strong>{HOURS_TERMS.billable.label}</strong>: {HOURS_TERMS.billable.def}</li>
          <li><strong>{HOURS_TERMS.approved.label}</strong>: {HOURS_TERMS.approved.def} “—” where your role cannot see it. Verified Hours are in Client utilisation.</li>
          <li><strong>Unused</strong> for a completed month is a current calculation of that month (it includes any later corrections). It is not a stored month-end snapshot, and no snapshot is kept.</li>
          <li><strong>Over limit</strong>: beyond an authorisation, never netted against another’s unused time.</li>
          <li><strong>Scheduled / reserved</strong>: time held for shifts ahead, under way, or ended and awaiting reconciliation.</li>
          <li><strong>Available</strong>: hours left after billable, approved rounding and reserved time.</li>
          <li><strong>Unused</strong>: each authorisation's unused time after those. For a completed month this is the historical unused time. A completed month with reserved time still open is not settled.</li>
          <li><strong>Billable utilisation</strong>: billable-eligible divided by authorised. The current month is month to date and is not compared with a full month.</li>
        </ul>
      </details>
      <ExportMenu basename="utilisation-by-month" sheet="Utilisation by month" columns={COLUMNS} rows={exportRowsData} />
    </Card>
  );
}
