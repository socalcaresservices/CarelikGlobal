// One reporting hub: every existing report, grouped, searchable, with a live check that the Dashboard and the Reports agree on the month's totals.
import { useContext, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Card } from "@carelik/ui";
import { formatDuration } from "@/lib/service-verification";
import { useOrganization } from "@/providers/organization-provider";
import { agencyMonth, useAgencyClock } from "./agency-clock";
import { AwsApiContext, useAwsApi, type UtilisationRow } from "./aws-workspace";
import { useWorklistAvailable, type WorklistRow } from "./authorization-worklist-data";
import { useQueueTiers } from "./action-queue-data";
import { addDays, addMonths, monthTotals } from "./schedule-model";
import type { Shift } from "./schedule-page";
import { buildChecks, summarise } from "./reconciliation-model";
import type { ChainRow } from "./monthly-chain-report";
import { PageHeader } from "./ui/page-header";
import { REPORT_GROUPS, visibleReports } from "./reports-catalog";
import { InfoTip } from "./ui/info-tip";
import { HelpLine } from "./ui/help-line";


const sym = { agrees: "✓", differs: "●", unavailable: "—", info: "ⓘ" } as const;
const word = { agrees: "Agree", differs: "Differ", unavailable: "Could not check", info: "Different measures" } as const;

/** Dashboard, Client utilisation, Reports, Authorizations and Scheduling checked against each other for one month (reconciliation-model.ts). */
function ReconciliationCheck({ month }: { month: string }) {
  const api = useAwsApi();
  const rawApi = useContext(AwsApiContext);
  const { activeOrganizationId, hasPermission } = useOrganization();
  const monthStart = `${month}-01`;
  const monthEnd = addDays(addMonths(monthStart, 1), -1);
  const enabled = !!activeOrganizationId && hasPermission("visits.read");
  const dash = useQuery({ queryKey: ["aws-utilisation", activeOrganizationId, monthStart, ""], enabled, queryFn: async () => (await api.get<{ services: UtilisationRow[] }>("/v1/reports/utilisation", { organizationId: activeOrganizationId, monthStart })).services });
  const chain = useQuery({ queryKey: ["monthly-chain", activeOrganizationId, monthStart], enabled, queryFn: async () => (await api.get<{ rows: ChainRow[] }>("/v1/reports/monthly-chain", { organizationId: activeOrganizationId, monthStart })).rows });
  const wl = useWorklistAvailable(enabled);
  const worklist = useQuery({ queryKey: ["authorization-worklist", { organizationId: activeOrganizationId, month: monthStart, scope: "programme-map" }], enabled: enabled && wl.available, retry: false, queryFn: async () => (await rawApi!.get<{ rows: WorklistRow[] }>("/v1/authorization-worklist", { organizationId: activeOrganizationId, month: monthStart })).rows });
  const canSchedule = hasPermission("shifts.manage") || hasPermission("visits.manage");
  const shifts = useQuery({ queryKey: ["aws-shifts", activeOrganizationId, monthStart, monthEnd], enabled: enabled && canSchedule, queryFn: async () => (await api.get<{ shifts: Shift[] }>("/v1/shifts", { organizationId: activeOrganizationId, from: monthStart, to: monthEnd })).shifts });
  const tiers = useQueueTiers();
  if (!enabled) return null;
  if (dash.isError || chain.isError) return <p data-testid="reconcile-failed" className="text-sm text-red-700">The check could not be run because a report did not load. Nothing is assumed to agree.</p>;
  if (!dash.data || !chain.data) return <p className="text-sm text-og-sub">Checking the Dashboard against the Reports…</p>;
  const checks = buildChecks({
    month, dash: dash.data, chain: chain.data,
    worklist: wl.available && worklist.data ? worklist.data : null,
    shiftMinutes: canSchedule && shifts.data ? monthTotals(shifts.data).scheduledMinutes : null,
    tier: tiers.counts && tiers.query.data ? { urgent: tiers.counts.urgent, actionNeeded: tiers.query.data.counts?.actionNeeded ?? null, partial: tiers.partial } : null,
  });
  const sm = summarise(checks);
  const ok = sm.differing === 0;
  const val = (v: number | null, unit?: "count") => (v === null ? "—" : unit === "count" ? String(v) : formatDuration(v));
  return (
    <div data-testid="reconcile" className={`space-y-2 rounded-md border p-2 text-sm ${ok ? "border-og-line" : "border-red-600 bg-og-alert"}`}>
      <p className="font-semibold text-og-ink">{ok ? "✓ The Dashboard and the Reports agree for this month." : `● The Dashboard and the Reports differ for this month (${sm.differing} ${sm.differing === 1 ? "check" : "checks"}).`}</p>
      <HelpLine label="About these checks">{sm.agreeing} agree · {sm.differing} differ · {sm.unavailable} could not be checked. Where two views measure different things the reason is given and no pass or fail is claimed. Each figure links to the records behind it.</HelpLine>
      <ul className="divide-y divide-og-line" data-testid="reconcile-checks">
        {checks.map((c) => (
          <li key={c.id} className="space-y-0.5 py-1" data-testid={`check-${c.id}`} data-status={c.status}>
            <p className="font-semibold text-og-ink"><span aria-hidden="true">{sym[c.status]} </span>{c.title}: <span className={c.status === "differs" ? "text-red-700" : "text-og-sub"}>{word[c.status]}</span></p>
            <p className="text-xs text-og-ink"><Link className="underline" to={c.left.to}>{c.left.label}</Link> {val(c.left.value, c.unit)} · <Link className="underline" to={c.right.to}>{c.right.label}</Link> {val(c.right.value, c.unit)}{c.diff !== null && c.diff !== 0 ? ` · difference ${(c.unit === "count" ? String(Math.abs(c.diff)) : formatDuration(Math.abs(c.diff)))}` : ""}</p>
            <p className="text-xs text-og-sub">{c.why}</p>
          </li>
        ))}
      </ul>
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
            <div className="flex items-center gap-1.5"><h2 className="text-base font-semibold text-og-ink">{g}</h2><InfoTip label={`About ${g}`}>Reports in this group.</InfoTip></div>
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
