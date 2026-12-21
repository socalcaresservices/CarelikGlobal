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
import { kpiTotals, multiServiceCount } from "./dashboard-kpi-model";
import { useMonthChain } from "./month-chain-data";
import { InfoTip } from "./ui/info-tip";
import { monthList, percent } from "./utilisation-history-model";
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

export function DashboardKpis({ month, kind }: { month: string; kind: "hours" | "people" }) {
  const { hasPermission } = useOrganization();
  const api = useAwsApi();
  const { activeOrganizationId } = useOrganization();
  const { today } = useAgencyClock();
  const previous = monthList(month, 1)[0]!;
  const cur = useMonthChain(month);
  const prev = useMonthChain(previous);
  const clients = useClients();
  const caregivers = useCaregivers();
  const approvals = useQuery({ queryKey: ["caregiver-services", activeOrganizationId, "all"], enabled: kind === "people" && !!activeOrganizationId && hasPermission("caregiver_services.read"), queryFn: async () => (await api.get<{ approvals: ApprovalLite[] }>("/v1/caregiver-services", { organizationId: activeOrganizationId })).approvals });
  const t = useMemo(() => (cur.data ? kpiTotals(clientRows(cur.data, "all")) : null), [cur.data]);
  const unusedPrev = useMemo(() => (prev.data ? kpiTotals(clientRows(prev.data, "all")).left : null), [prev.data]);
  if (!hasPermission("visits.read")) return null;
  const d = (m: number | null | undefined) => (m === null || m === undefined ? "—" : formatDuration(m));
  if (kind === "hours") {
    const bad = cur.isError;
    return (
      <ul className="grid grid-cols-2 gap-1.5 md:grid-cols-4" data-testid="kpi-hours" aria-label="Hours for the month">
        <Card id="authorized" label="Authorised" value={d(t?.authorized)} unavailable={bad} def="Authorised time in force this month, summed over every authorization. Not a forecast." to="/reporting?tab=hours&rows=authorized" />
        <Card id="verified" label="Verified-delivered" value={d(t?.verified)} unavailable={bad} def="Worked time with a client or representative confirmation. Not the same as billable or billing-approved." to="/reporting?tab=hours&rows=confirmed" />
        <Card id="reserved" label="Scheduled / reserved" value={d(t?.reserved)} unavailable={bad} def="Time held for shifts ahead, under way, or ended and awaiting reconciliation." to="/reporting?tab=hours&rows=reserved" />
        <Card id="available" label="Available" value={d(t?.left)} unavailable={bad} def="Hours left, worked out for each authorization and never netted against another's overage. Over limit is shown separately." to="/reporting?tab=hours&rows=left" />
        <Card id="utilisation" label="Utilisation" value={bad ? "—" : percent(t?.utilisation ?? null)} unavailable={bad} def="Verified-delivered ÷ Authorised. “—” when nothing is authorised. Not a revenue figure." to="/reporting?tab=hours" />
        <Card id="over" label="Over limit" value={d(t?.over)} unavailable={bad} def="Time beyond an authorization's limit. Shown, never hidden or offset." to="/reporting?tab=hours&rows=over" />
        <Card id="unused-prev" label={`Unused, ${previous}`} value={prev.isError ? "—" : d(unusedPrev)} unavailable={prev.isError} def="Hours left at the end of the last completed month (each authorization's unused time). The cause is not recorded, so none is shown." to="/?tab=trends" />
      </ul>
    );
  }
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
