// One reporting hub: every existing report, grouped, searchable, with a live check that the Dashboard and the Reports agree on the month's totals.
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Card } from "@carelik/ui";
import { formatDuration } from "@/lib/service-verification";
import { useOrganization } from "@/providers/organization-provider";
import { agencyMonth, useAgencyClock } from "./agency-clock";
import { useAwsApi, type UtilisationRow } from "./aws-workspace";
import type { ChainRow } from "./monthly-chain-report";
import { PageHeader } from "./ui/page-header";
import { REPORT_GROUPS, reconcile, visibleReports } from "./reports-catalog";

const n = (v: number | null | undefined) => Number(v ?? 0);

function ReconciliationCheck({ month }: { month: string }) {
  const api = useAwsApi();
  const { activeOrganizationId, hasPermission } = useOrganization();
  const monthStart = `${month}-01`;
  const enabled = !!activeOrganizationId && hasPermission("visits.read");
  const dash = useQuery({ queryKey: ["aws-utilisation", activeOrganizationId, monthStart, ""], enabled, queryFn: async () => (await api.get<{ services: UtilisationRow[] }>("/v1/reports/utilisation", { organizationId: activeOrganizationId, monthStart })).services });
  const chain = useQuery({ queryKey: ["monthly-chain", activeOrganizationId, monthStart], enabled, queryFn: async () => (await api.get<{ rows: ChainRow[] }>("/v1/reports/monthly-chain", { organizationId: activeOrganizationId, monthStart })).rows });
  if (!enabled) return null;
  if (dash.isError || chain.isError) return <p data-testid="reconcile-failed" className="text-sm text-red-700">The check could not be run because a report did not load. Nothing is assumed to agree.</p>;
  if (!dash.data || !chain.data) return <p className="text-sm text-og-sub">Checking the Dashboard against the Reports…</p>;
  const d = { authorized: dash.data.reduce((t, r) => t + n(r.authorizedMinutes), 0), billable: dash.data.reduce((t, r) => t + n(r.hoursBillableMinutes ?? r.billableMinutes), 0) };
  const c = { authorized: chain.data.reduce((t, r) => t + n(r.authorizedMinutes), 0), billable: chain.data.reduce((t, r) => t + n(r.hoursBillableMinutes ?? r.billableMinutes), 0) };
  const r = reconcile(d, c);
  return (
    <div data-testid="reconcile" className={`rounded-md border p-2 text-sm ${r.agrees ? "border-og-line" : "border-red-600 bg-og-alert"}`}>
      <p className="font-semibold text-og-ink">{r.agrees ? "✓ The Dashboard and the Reports agree for this month." : "● The Dashboard and the Reports differ for this month."}</p>
      <p className="text-xs text-og-sub">Authorised: Dashboard {formatDuration(d.authorized)}, Reports {formatDuration(c.authorized)}. Billable-eligible: Dashboard {formatDuration(d.billable)}, Reports {formatDuration(c.billable)}.{r.agrees ? "" : ` Difference: authorised ${r.authorizedDiff} min, billable ${r.billableDiff} min. Report this to support with the month; do not rely on either figure until it is explained.`}</p>
    </div>
  );
}

export function ReportsHubPage() {
  const { hasPermission } = useOrganization();
  const { tz } = useAgencyClock();
  const [text, setText] = useState("");
  const [month, setMonth] = useState(() => agencyMonth(tz));
  const list = visibleReports((p) => hasPermission(p as never), text);
  return (
    <div className="space-y-3" data-testid="reports-hub">
      <PageHeader title="Reports" lead="Every report in one place. Each opens its own page, where the rows and the CSV / Excel / Print buttons are." />
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-xs font-semibold text-og-sub">Find a report<input type="search" value={text} onChange={(e) => setText(e.target.value)} placeholder="For example: unused hours" className="block min-h-11 rounded-md border border-og-line bg-og-card px-2 text-base text-og-ink md:min-h-8 md:text-sm" /></label>
        <label className="text-xs font-semibold text-og-sub">Month for the check<input type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} className="block min-h-11 rounded-md border border-og-line bg-og-card px-2 text-base text-og-ink md:min-h-8 md:text-sm" /></label>
      </div>
      <ReconciliationCheck month={month} />
      {list.length === 0 ? <p className="text-sm text-og-sub" data-testid="reports-none">No report matches{text ? "" : " your access"}.</p> : null}
      {REPORT_GROUPS.map((g) => {
        const items = list.filter((r) => r.group === g);
        if (items.length === 0) return null;
        return (
          <Card key={g} className="space-y-1 p-3">
            <h2 className="text-base font-semibold text-og-ink">{g}</h2>
            <ul className="divide-y divide-og-line">
              {items.map((r) => (
                <li key={r.id} className="flex flex-wrap items-baseline justify-between gap-x-3 py-1.5" data-testid="report-entry">
                  <span><Link className="inline-flex min-h-11 items-center font-semibold text-og-link underline md:min-h-8" to={r.to}>{r.title}</Link><span className="block text-xs text-og-sub">{r.what}</span></span>
                  {r.exports ? <span className="text-xs text-og-sub">CSV · Excel · Print</span> : null}
                </li>
              ))}
            </ul>
          </Card>
        );
      })}
    </div>
  );
}
