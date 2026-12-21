// KPI cards with their definitions and a link to the rows behind each figure. Figures come from the per-client rows (same source as the Client utilisation table).
import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import { countyMatches, usePeopleFacets } from "./offices-data";
import { formatDuration } from "@/lib/service-verification";
import { useOrganization } from "@/providers/organization-provider";
import { useAgencyClock } from "./agency-clock";
import { useAwsApi } from "./aws-workspace";
import { useCaregivers } from "./care-team-admin";
import { useClients } from "./client-admin";
import { clientRows } from "./client-utilisation-model";
import { HOURS_TERMS } from "./hours-terms";
import type { TaggedRow } from "./utilisation-scope";
import { kpiTotals, multiServiceCount } from "./dashboard-kpi-model";
import { InfoTip } from "./ui/info-tip";
import { percent } from "./utilisation-history-model";
import type { ApprovalLite } from "./workforce-model";

function Card({ id, label, value, def, to, unavailable }: { id: string; label: string; value: string; def: string; to: string; unavailable?: boolean }) {
  return (
    <li className="rounded-og border border-og-line bg-og-card p-2" data-testid={`kpi-${id}`}>
      <div className="flex items-center gap-1 text-xs font-semibold text-og-sub">{label}<InfoTip label={`About ${label}`}>{def}</InfoTip></div>
      <p className={`font-og-mono text-xl font-semibold tabular-nums ${unavailable ? "text-og-sub" : "text-og-ink"}`}>{unavailable ? "Unavailable" : value}</p>
      <Link className="inline-flex min-h-11 items-center text-xs font-semibold text-og-link underline md:min-h-6" to={to}>See the rows</Link>
    </li>
  );
}

/** The hours cards. Authorised, Verified, Reserved, Over limit and Utilisation are sums of the SAME scoped rows the client table shows (the selected months).
 *  Two different "left over" figures are never mixed: Currently available = what is left to schedule THIS month under the same filters (independent of the range);
 *  Historical unused = hours left at the end of each COMPLETED month in the range, added together, which cannot be scheduled any more. */
export function HoursKpis({ rows, currentRows, months, current, scopeLine, failedMonths, currentFailed, blockReason, loading }: { rows: readonly TaggedRow[]; currentRows: readonly TaggedRow[]; months: readonly string[]; current: string; scopeLine: string; failedMonths: readonly string[]; currentFailed: boolean; blockReason: string | null; loading: boolean }) {
  const { hasPermission } = useOrganization();
  const t = useMemo(() => kpiTotals(clientRows(rows, "all", current)), [rows, current]);
  const now = useMemo(() => kpiTotals(clientRows(currentRows, "all", current)), [currentRows, current]);
  const hasCompleted = months.some((m) => m < current);
  if (!hasPermission("visits.read")) return null;
  const bad = failedMonths.length > 0 || months.length === 0 || !!blockReason;
  const nowBad = currentFailed || !!blockReason;
  const waiting = loading && !bad;
  const d = (m: number | null | undefined) => (waiting || m === null || m === undefined ? "—" : formatDuration(m));
  const q = "tab=hours";
  const multi = months.length > 1;
  return (
    <section aria-label="Hours for the selected scope" className="space-y-1">
      <p className="text-xs text-og-sub" data-testid="kpi-scope">Scope: {scopeLine}.{failedMonths.length > 0 ? ` ${failedMonths.join(", ")} could not be loaded, so the totals are unavailable.` : ""}</p>
      {blockReason ? <p className="text-sm text-red-700" data-testid="kpi-blocked">{blockReason}</p> : null}
      <ul className="grid grid-cols-2 gap-1.5 md:grid-cols-4" data-testid="kpi-hours">
        <Card id="authorized" label="Authorised" value={d(t.authorized)} unavailable={bad} def="Authorised time in force in the selected months, summed over every authorization. Not a forecast." to={`/reporting?${q}&rows=authorized`} />
        <Card id="verified" label={HOURS_TERMS.verified.label} value={d(t.verified)} unavailable={bad} def={`${HOURS_TERMS.verified.def} Not the same as Billable or Billing-Approved Hours.`} to={`/reporting?${q}&rows=confirmed`} />
        <Card id="reserved" label={multi ? "Scheduled / reserved in period" : "Scheduled / reserved"} value={d(t.reserved)} unavailable={bad} def="Time held for shifts in the selected months: ahead, under way, or ended and awaiting reconciliation. For a past month it is what was still held when the month closed, not time you can schedule." to={`/reporting?${q}&rows=reserved`} />
        <Card id="available" label="Currently available" value={d(now.availNow)} unavailable={nowBad} def="Hours left to schedule in the CURRENT month under the same filters, worked out for each authorization and never netted against another's overage. It does not depend on the date range." to={`/reporting?${q}&rows=left`} />
        <Card id="utilisation" label="Utilisation" value={bad || waiting ? "—" : percent(t.utilisation)} unavailable={bad} def="Verified Hours ÷ Authorised. “—” when nothing is authorised. Not a revenue figure." to={`/reporting?${q}`} />
        <Card id="over" label="Over limit" value={d(t.over)} unavailable={bad} def="Time beyond an authorization's limit. Shown, never hidden or offset." to={`/reporting?${q}&rows=over`} />
        <Card id="unused" label="Historical unused" value={hasCompleted ? d(t.unused) : "—"} unavailable={bad} def="Hours left unused at the end of each COMPLETED month in the range, added together. These hours can no longer be scheduled. It is a CURRENT calculation of those months (it includes later corrections), not a stored month-end snapshot. The cause is not recorded. “—” when the range has no completed month." to="/?tab=trends" />
      </ul>
    </section>
  );
}

export function DashboardKpis({ kind }: { kind: "people" }) {
  const { hasPermission } = useOrganization();
  const api = useAwsApi();
  const { activeOrganizationId } = useOrganization();
  const { today } = useAgencyClock();
  const clients = useClients();
  const caregivers = useCaregivers();
  const [params] = useSearchParams();
  const county = params.get("county") ?? "";
  const facets = usePeopleFacets(true);
  const approvals = useQuery({ queryKey: ["caregiver-services", activeOrganizationId, "all"], enabled: kind === "people" && !!activeOrganizationId && hasPermission("caregiver_services.read"), queryFn: async () => (await api.get<{ approvals: ApprovalLite[] }>("/v1/caregiver-services", { organizationId: activeOrganizationId })).approvals });
  if (!hasPermission("visits.read")) return null;
  // County (shared with the Workforce table): clients by service county, caregivers by ANY county they serve. If a county is chosen but county data is unavailable, the cards say so instead of showing agency-wide numbers.
  const blocked = !!county && !facets.ready;
  const cgIn = (id: string) => countyMatches(county, facets.caregiverCounties.get(id));
  const scopedClients = (clients.data ?? []).filter((c) => countyMatches(county, facets.clientCounty.get(c.clientId)));
  const scopedCaregivers = (caregivers.data ?? []).filter((c) => cgIn(c.caregiverRecordId));
  const activeClients = clients.data && !blocked ? scopedClients.filter((c) => c.status === "active").length : null;
  const activeCaregivers = caregivers.data && !blocked ? scopedCaregivers.filter((c) => c.status === "active").length : null;
  const multi = caregivers.data && approvals.data && !blocked ? multiServiceCount(scopedCaregivers, approvals.data, today) : null;
  const scopeLine = county ? `${county === "none" ? "No county set" : `${county} County`}. Clients by service county; caregivers by any county they serve` : "All counties";
  return (
    <section aria-label="People" className="space-y-1">
      <p className="text-xs text-og-sub" data-testid="people-scope">Scope: {scopeLine}. Multi-service counts caregivers approved today for two or more services.</p>
      {blocked ? <p className="text-sm text-red-700" data-testid="people-blocked">A county is selected but county data is not available right now, so these counts cannot be filtered. They are not shown agency-wide.</p> : null}
    <ul className="grid grid-cols-2 gap-1.5 md:grid-cols-3" data-testid="kpi-people" aria-label="People">
      <Card id="active-clients" label="Active clients" value={String(activeClients ?? "—")} unavailable={clients.isError || blocked} def="Clients whose status is Active. Inactive and discharged clients are not counted." to="/clients" />
      <Card id="active-caregivers" label="Active caregivers" value={String(activeCaregivers ?? "—")} unavailable={caregivers.isError || blocked} def="Caregivers whose status is Active. Onboarding, ready and inactive staff are not counted." to="/care-team" />
      <Card id="multi" label="Multi-service caregivers" value={String(multi ?? "—")} unavailable={blocked || approvals.isError || (!approvals.data && hasPermission("caregiver_services.read") === false)} def="Active caregivers approved today for two or more services. Approval is not the same as availability or compliance; see the table below." to="/?tab=workforce" />
    </ul>
    </section>
  );
}
