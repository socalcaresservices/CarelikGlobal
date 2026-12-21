// KPI cards with their definitions and a link to the rows behind each figure. Figures come from the per-client rows (same source as the Client utilisation table).
import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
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

/** The hours cards. Every figure is the sum of the SAME scoped rows the client table shows (see utilisation-scope.ts), so cards and table always reconcile. */
export function HoursKpis({ rows, months, current, scopeLine, failedMonths, loading }: { rows: readonly TaggedRow[]; months: readonly string[]; current: string; scopeLine: string; failedMonths: readonly string[]; loading: boolean }) {
  const { hasPermission } = useOrganization();
  const t = useMemo(() => kpiTotals(clientRows(rows, "all")), [rows]);
  // Unused = hours left at the end of each COMPLETED month in the range. The current month is not complete, so it is left out.
  const completed = useMemo(() => months.filter((m) => m < current), [months, current]);
  const unused = useMemo(() => kpiTotals(clientRows(rows.filter((r) => r.month < current), "all")).left, [rows, current]);
  if (!hasPermission("visits.read")) return null;
  const bad = failedMonths.length > 0 || months.length === 0;
  const waiting = loading && !bad;
  const d = (m: number | null | undefined) => (waiting || m === null || m === undefined ? "—" : formatDuration(m));
  const q = new URLSearchParams({ tab: "hours" }).toString();
  return (
    <section aria-label="Hours for the selected scope" className="space-y-1">
      <p className="text-xs text-og-sub" data-testid="kpi-scope">Scope: {scopeLine}.{bad && failedMonths.length > 0 ? ` ${failedMonths.join(", ")} could not be loaded, so the totals are unavailable.` : ""}</p>
      <ul className="grid grid-cols-2 gap-1.5 md:grid-cols-4" data-testid="kpi-hours">
        <Card id="authorized" label="Authorised" value={d(t.authorized)} unavailable={bad} def="Authorised time in force in the selected months, summed over every authorization. Not a forecast." to={`/reporting?${q}&rows=authorized`} />
        <Card id="verified" label={HOURS_TERMS.verified.label} value={d(t.verified)} unavailable={bad} def={`${HOURS_TERMS.verified.def} Not the same as Billable or Billing-Approved Hours.`} to={`/reporting?${q}&rows=confirmed`} />
        <Card id="reserved" label="Scheduled / reserved" value={d(t.reserved)} unavailable={bad} def="Time held for shifts ahead, under way, or ended and awaiting reconciliation." to={`/reporting?${q}&rows=reserved`} />
        <Card id="available" label="Available" value={d(t.left)} unavailable={bad} def="Hours left, worked out for each authorization and each month and never netted against another's overage. Over limit is shown separately." to={`/reporting?${q}&rows=left`} />
        <Card id="utilisation" label="Utilisation" value={bad || waiting ? "—" : percent(t.utilisation)} unavailable={bad} def="Verified Hours ÷ Authorised. “—” when nothing is authorised. Not a revenue figure." to={`/reporting?${q}`} />
        <Card id="over" label="Over limit" value={d(t.over)} unavailable={bad} def="Time beyond an authorization's limit. Shown, never hidden or offset." to={`/reporting?${q}&rows=over`} />
        <Card id="unused" label={completed.length === 0 ? "Unused (no completed month)" : "Unused, completed months"} value={completed.length === 0 ? "—" : d(unused)} unavailable={bad} def="Hours left at the end of each completed month in the range, added together. This is a CURRENT calculation of those months (it includes later corrections), not a stored month-end snapshot. The cause of unused hours is not recorded." to="/?tab=trends" />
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
  const approvals = useQuery({ queryKey: ["caregiver-services", activeOrganizationId, "all"], enabled: kind === "people" && !!activeOrganizationId && hasPermission("caregiver_services.read"), queryFn: async () => (await api.get<{ approvals: ApprovalLite[] }>("/v1/caregiver-services", { organizationId: activeOrganizationId })).approvals });
  if (!hasPermission("visits.read")) return null;
  const activeClients = clients.data ? clients.data.filter((c) => c.status === "active").length : null;
  const activeCaregivers = caregivers.data ? caregivers.data.filter((c) => c.status === "active").length : null;
  const multi = caregivers.data && approvals.data ? multiServiceCount(caregivers.data, approvals.data, today) : null;
  return (
    <ul className="grid grid-cols-2 gap-1.5 md:grid-cols-3" data-testid="kpi-people" aria-label="People">
      <Card id="active-clients" label="Active clients" value={String(activeClients ?? "—")} unavailable={clients.isError} def="Clients whose status is Active. Inactive and discharged clients are not counted." to="/clients" />
      <Card id="active-caregivers" label="Active caregivers" value={String(activeCaregivers ?? "—")} unavailable={caregivers.isError} def="Caregivers whose status is Active. Onboarding, ready and inactive staff are not counted." to="/care-team" />
      <Card id="multi" label="Multi-service caregivers" value={String(multi ?? "—")} unavailable={approvals.isError || (!approvals.data && hasPermission("caregiver_services.read") === false)} def="Active caregivers approved today for two or more services. Approval is not the same as availability or compliance; see the table below." to="/?tab=workforce" />
    </ul>
  );
}
