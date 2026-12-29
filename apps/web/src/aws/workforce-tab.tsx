// Workforce (Dashboard tab): where the agency is losing service opportunities and which eligible caregivers can help.
//  1. Unfilled shifts in the next 7 days, each with its eligible caregivers (the existing matching rule), their remaining capacity and the link to the shift's coverage panel.
//  2. One caregiver table: approved services, this week's scheduled hours, remaining permitted capacity, compliance, availability on request.
// Nothing here assigns, messages or schedules anyone. The server still checks overlap, the hour policy and service approval on every assignment.
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Card } from "@carelik/ui";
import { formatDuration } from "@/lib/service-verification";
import { useOrganization } from "@/providers/organization-provider";
import { addDays } from "./schedule-model";
import { useAgencyClock } from "./agency-clock";
import { useAwsApi } from "./aws-workspace";
import { caregiverName, useCaregivers } from "./care-team-admin";
import { nameWithCode } from "./name-label";
import { useAvailability } from "./readiness/queries";
import { weeklySummary } from "./readiness/format";
import { eligibleReplacements, type Matches } from "./replacement-model";
import type { Shift } from "./schedule-page";
import type { ComplianceHolds } from "./compliance/queries";
import { useReadiness } from "./readiness/queries";
import { COMPLIANCE_GROUPS, complianceCounts, complianceGroups, type ComplianceGroup, type DocReadinessRow } from "./workforce-compliance";
import { useWorkforceScope } from "./workforce-scope";
import { filterWorkforce, weekStartOf, workforceRows, type ApprovalLite, type Capacity, type LoadLite, type PolicyLite, type WorkforceRow } from "./workforce-model";
import { InfoTip } from "./ui/info-tip";
import { HelpLine } from "./ui/help-line";

const field = "block min-h-11 rounded-md border border-og-line bg-og-card px-2 text-base text-og-ink md:min-h-8 md:text-sm";
const capText = (c: Capacity) => (c.remaining === null ? "No limit set" : c.remaining < 0 ? `Over by ${formatDuration(-c.remaining)}` : `${formatDuration(c.remaining)} left of ${formatDuration(c.weeklyLimit)}`);

function useWorkforceData() {
  const api = useAwsApi();
  const { activeOrganizationId, hasPermission } = useOrganization();
  const { today } = useAgencyClock();
  const from = weekStartOf(today), to = addDays(from, 6);
  const org = activeOrganizationId;
  const roster = useCaregivers();
  const approvals = useQuery({ queryKey: ["caregiver-services", org, "all"], enabled: !!org && hasPermission("caregiver_services.read"), queryFn: async () => (await api.get<{ approvals: ApprovalLite[] }>("/v1/caregiver-services", { organizationId: org })).approvals });
  const load = useQuery({ queryKey: ["aws-caregiver-load", org, from, to], enabled: !!org, queryFn: async () => (await api.get<{ load: LoadLite[] }>("/v1/caregiver-load", { organizationId: org, from, to })).load });
  const policy = useQuery({ queryKey: ["aws-work-hour-policy", org], enabled: !!org, queryFn: async () => (await api.get<{ policy: PolicyLite }>("/v1/work-hour-policy", { organizationId: org })).policy });
  const holds = useQuery({ queryKey: ["compliance-holds", org], enabled: !!org && hasPermission("readiness.read"), queryFn: async () => api.get<ComplianceHolds>("/v1/compliance/holds", { organizationId: org }) });
  const docs = useQuery({ queryKey: ["document-readiness-all", org], enabled: !!org && hasPermission("documents.read"), retry: false, queryFn: async () => (await api.get<{ caregivers: DocReadinessRow[] }>("/v1/document-readiness/all", { organizationId: org })).caregivers });
  const readiness = useReadiness();
  return { roster, approvals, load, policy, holds, docs, readiness, today, canSeeDocs: hasPermission("documents.read") };
}

function Eligible({ shift, caps }: { shift: Shift; caps: Map<string, Capacity> }) {
  const api = useAwsApi();
  const { activeOrganizationId } = useOrganization();
  const q = useQuery({
    queryKey: ["shift-matches", activeOrganizationId, shift.shiftId, shift.startsAt, shift.endsAt],
    enabled: !!activeOrganizationId && !!shift.serviceId,
    queryFn: async () => (await api.post<{ matches: Matches }>("/v1/matching/candidates", { organizationId: activeOrganizationId, serviceId: shift.serviceId, clientId: shift.clientId, intervals: [{ startsAt: shift.startsAt, endsAt: shift.endsAt }] })).matches,
  });
  if (q.isLoading) return <p role="status" className="text-xs text-og-sub">Looking for eligible caregivers…</p>;
  if (q.isError || !q.data) return <p className="text-xs text-red-700" data-testid="eligible-error">Eligible caregivers could not be loaded. They are not shown as none.</p>;
  const list = eligibleReplacements(q.data, shift.caregiverRecordId);
  if (list.length === 0) return <p className="text-xs text-og-sub" data-testid="no-eligible-caregiver">No eligible caregiver was found for this time (service approval, availability, compliance and overlap are all checked by the server).</p>;
  return (
    <ul className="space-y-0.5 text-xs" data-testid="eligible-list">
      {list.slice(0, 5).map((c) => {
        const cap = caps.get(c.caregiverRecordId);
        return <li key={c.caregiverRecordId}><strong className="text-og-ink">{c.name}</strong>{c.assignedToClient ? " · already works with this client" : ""} · {formatDuration(c.scheduledMinutesThatWeek)} scheduled that week{cap ? ` · ${capText(cap)}` : ""}</li>;
      })}
    </ul>
  );
}

function Unfilled({ caps, scope }: { caps: Map<string, Capacity>; scope: ReturnType<typeof useWorkforceScope> }) {
  const api = useAwsApi();
  const { activeOrganizationId } = useOrganization();
  const { today, dayLabel, time } = useAgencyClock();
  const to = addDays(today, 7);
  const q = useQuery({ queryKey: ["aws-shifts", activeOrganizationId, today, to], enabled: !!activeOrganizationId, queryFn: async () => (await api.get<{ shifts: Shift[] }>("/v1/shifts", { organizationId: activeOrganizationId, from: today, to })).shifts });
  const [open, setOpen] = useState<string | null>(null);
  if (q.isLoading) return <p className="text-sm text-og-sub">Loading unfilled shifts…</p>;
  if (q.isError) return <p data-testid="unfilled-error" className="text-sm text-red-700">Unfilled shifts could not be loaded. They are not shown as none.</p>;
  const now = Date.now();
  if (scope.countyBlocked) return <div data-testid="unfilled-county-blocked"><HelpLine label="Unfilled shifts unavailable">Unavailable. A county is selected but county data is not available right now, so unfilled shifts could not be filtered. They are not shown unfiltered, and this is not zero.</HelpLine></div>;
  const unfilled = (q.data ?? []).filter((s) => s.coverageState === "needs_coverage" && Date.parse(s.endsAt) >= now && scope.clientIn(s.clientId)).sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  return (
    <section aria-label="Unfilled shifts" className="space-y-1" data-testid="unfilled-shifts">
      <div className="flex items-center gap-1.5"><h3 className="text-sm font-semibold text-og-ink">Unfilled shifts, next 7 days{scope.county ? ` (clients in ${scope.county === "none" ? "no county" : `${scope.county} County`})` : ""}: <span className="font-og-mono tabular-nums">{unfilled.length}</span></h3><InfoTip label="About this section">Shifts without a caregiver in the next 7 days.</InfoTip></div>
      {unfilled.length === 0 ? <p className="text-sm text-og-sub">Every shift in the next 7 days has a caregiver.</p> : (
        <ul className="space-y-1">
          {unfilled.map((s) => (
            <li key={s.shiftId} className="rounded-md border border-og-line p-2 text-sm" data-testid="unfilled-shift">
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                <span className="font-semibold text-og-ink">{s.clientName ?? s.clientCode} · {s.serviceName ?? "Service"} · {dayLabel(s.localDate)} {time(s.startsAt)}–{time(s.endsAt)}</span>
                <span className="flex flex-wrap gap-3">
                  <button type="button" aria-expanded={open === s.shiftId} onClick={() => setOpen(open === s.shiftId ? null : s.shiftId)} className="min-h-11 text-sm font-semibold text-og-link underline md:min-h-8">Eligible caregivers<span className="sr-only"> for {s.clientName ?? s.clientCode}</span></button>
                  <Link className="inline-flex min-h-11 items-center text-sm font-semibold text-og-link underline md:min-h-8" to={`/schedule?coverage=1&shift=${encodeURIComponent(s.shiftId)}&at=${encodeURIComponent(s.startsAt)}`}>Open the shift</Link>
                </span>
              </div>
              {open === s.shiftId ? <div className="mt-1"><Eligible shift={s} caps={caps} /></div> : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function AvailabilityLine({ caregiverRecordId }: { caregiverRecordId: string }) {
  const q = useAvailability(caregiverRecordId);
  if (q.isLoading) return <span className="text-xs text-og-sub">Loading availability…</span>;
  if (q.isError || !q.data) return <span className="text-xs text-red-700">Availability could not be loaded.</span>;
  return <span className="text-xs text-og-sub" data-testid="availability-line">{q.data.provided ? (weeklySummary(q.data.weekly).filter((d) => d.ranges.length > 0).map((d) => `${d.name} ${d.ranges.join(", ")}`).join(" · ") || "No weekly hours set.") : "No weekly availability provided yet."}{q.data.pending.length > 0 ? ` · ${q.data.pending.length} change${q.data.pending.length === 1 ? "" : "s"} awaiting review` : ""}</span>;
}


const dayText = (c: Capacity) => (c.dailyLimit === null ? `busiest day ${formatDuration(c.busiestDay)}, no daily limit set` : `busiest day ${formatDuration(c.busiestDay)} of ${formatDuration(c.dailyLimit)}${c.busiestDay > c.dailyLimit ? " (over)" : ""}`);
type Enriched = WorkforceRow & { groups: ComplianceGroup[] | null; counties: string[]; offices: string[]; docs: DocReadinessRow | undefined };

export function WorkforceTab() {
  const { hasPermission } = useOrganization();
  const d = useWorkforceData();
  const scope = useWorkforceScope();
  const [f, setF] = useState({ text: "", serviceId: "all", status: "all", hasCapacity: false, complianceIssue: false });
  const [group, setGroup] = useState<ComplianceGroup | "all">("all");
  const [shownAvail, setShownAvail] = useState<string | null>(null);
  const policy = d.policy.data;
  const officeNames = useMemo(() => new Map(scope.offices.map((o) => [o.officeId, o.isActive ? o.name : `${o.name} (inactive)`] as const)), [scope.offices]);
  const rows: Enriched[] = useMemo(() => workforceRows(d.roster.data ?? [], d.approvals.data ?? [], d.load.data ?? [], policy, (d.holds.data?.holds ?? []).map((h) => ({ caregiverRecordId: h.caregiverRecordId, reasons: h.reasons })), d.today, caregiverName).map((r) => {
    const doc = d.docs.data?.find((x) => x.caregiverRecordId === r.caregiverRecordId);
    return { ...r, docs: doc, groups: d.holds.isError ? null : complianceGroups(doc, r.hold !== null, d.today), counties: scope.facets.caregiverCounties.get(r.caregiverRecordId) ?? [], offices: (scope.facets.caregiverOffices.get(r.caregiverRecordId) ?? []).map((id) => officeNames.get(id) ?? "Office") };
  }),
  [d.roster.data, d.approvals.data, d.load.data, policy, d.holds.data, d.holds.isError, d.docs.data, d.today, scope.facets.caregiverCounties, scope.facets.caregiverOffices, officeNames]);
  const caps = useMemo(() => new Map(rows.map((r) => [r.caregiverRecordId, r.capacity])), [rows]);
  const services = useMemo(() => { const m = new Map<string, string>(); for (const a of d.approvals.data ?? []) m.set(a.serviceId, a.serviceName); return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1])); }, [d.approvals.data]);
  const counties = useMemo(() => [...new Set([...scope.facets.caregiverCounties.values()].flat())].sort((a, b) => a.localeCompare(b)), [scope.facets.caregiverCounties]);
  // Everything below the scope bar uses the SAME scoped caregivers; the summary counts are taken BEFORE the group chip so they stay comparable.
  const inScope = useMemo(() => rows.filter((r) => scope.caregiverIn(r.caregiverRecordId)), [rows, scope]);
  const summary = useMemo(() => complianceCounts(inScope), [inScope]);
  const shown = useMemo(() => (filterWorkforce(inScope, f) as Enriched[]).filter((r) => group === "all" || (r.groups ?? []).includes(group)).sort((a, b) => a.name.localeCompare(b.name)), [inScope, f, group]);
  if (!hasPermission("shifts.manage") && !hasPermission("visits.manage")) return null;
  const failed = [d.roster.isError && "caregivers", d.approvals.isError && "service approvals", d.load.isError && "scheduled hours", d.policy.isError && "the hour policy", d.holds.isError && "compliance holds", d.docs.isError && "required documents"].filter(Boolean) as string[];
  const docsUnavailable = !d.canSeeDocs || d.docs.isError;
  const checks = d.readiness.data?.serviceChecks;
  const assignBlocked = !!checks && (checks.alwaysBlocksAssignment === true || checks.state === "On");
  const field2 = field;
  return (
    <Card className="space-y-3 p-3" data-testid="workforce-tab">
      <div className="flex items-center gap-1.5"><h2 className="text-base font-semibold text-og-ink">Workforce</h2><InfoTip label="About Workforce">Who can cover unfilled care. Nothing is assigned, called or messaged here; the server checks service approval, availability, compliance, overlap and hours when you assign.</InfoTip></div>
      <section aria-label="Filters" className="space-y-1 rounded-md border border-og-line p-2" data-testid="workforce-scope-bar">
        <div className="flex flex-wrap items-end gap-2">
          {scope.facets.ready ? <label className="text-xs font-semibold text-og-sub">County<select value={scope.county} onChange={(e) => scope.setCounty(e.target.value)} className={field2} data-testid="wf-county"><option value="">All counties</option>{counties.map((c) => <option key={c} value={c}>{c}</option>)}<option value="none">No county set</option></select></label> : null}
          {!scope.headerOnly && scope.officesOn && scope.offices.length > 0 ? <label className="text-xs font-semibold text-og-sub">Caregiver office<select value={scope.office} onChange={(e) => scope.setOffice(e.target.value)} className={field2} data-testid="wf-office"><option value="">All offices</option>{scope.offices.map((o) => <option key={o.officeId} value={o.officeId}>{o.isActive ? o.name : `${o.name} (inactive)`}</option>)}<option value="none">No office</option></select></label> : null}
        </div>
        <div data-testid="workforce-county-note"><HelpLine>Scope: {scope.scopeLine}. A caregiver with two offices counts under each, so office totals overlap: never add them. All offices counts each caregiver once. Workload is agency-wide, not per office. An office does not mean assigned. County matches any county served (clients and unfilled shifts: the client's service county).</HelpLine></div>
      </section>
      {scope.blocked ? <p data-testid="workforce-blocked" className="text-sm font-semibold text-red-700">Unavailable. {scope.reason} The caregiver counts, the table and the unfilled shifts are not shown, and this is not zero.</p> : null}
      {checks || d.readiness.isError || !hasPermission("readiness.read") ? (
        <p className={`rounded-md border p-2 text-xs ${assignBlocked ? "border-emerald-300 bg-emerald-50 text-emerald-950" : "border-amber-300 bg-amber-50 text-amber-950"}`} data-testid="service-check-state">
          Service-approval check when assigning: <strong>{checks ? (assignBlocked ? "On" : checks.state) : "Unknown"}</strong>.{" "}
          {assignBlocked ? "The server refuses to assign a caregiver who is not approved for the shift's service." : checks ? "The server does NOT block assigning a caregiver without a service approval. Approvals here are information only until the check is turned on (an owner decision in Readiness)." : d.readiness.isError ? "It could not be read, so do not rely on approvals as a block." : "Your role cannot read this setting, so do not assume approvals block assignment."}
        </p>
      ) : null}
      {!scope.blocked ? <>
      <Unfilled caps={caps} scope={scope} />
      <section aria-label="Training and compliance" className="space-y-1" data-testid="compliance-summary">
        <div className="flex items-center gap-1.5"><h3 className="text-sm font-semibold text-og-ink">Training and compliance</h3><InfoTip label="About Training and compliance">CPR, TB and hold status by caregiver group.</InfoTip></div>
        {docsUnavailable ? <p className="text-sm text-og-sub" data-testid="docs-unavailable">Required-document status is unavailable{d.canSeeDocs ? " (it could not be loaded)" : " for your role"}. Groups that depend on it are not shown as zero.</p> : null}
        <div role="group" aria-label="Compliance groups" className="flex flex-wrap gap-1.5">
          <button type="button" aria-pressed={group === "all"} onClick={() => setGroup("all")} className={`min-h-11 rounded-full border px-3 text-sm md:min-h-8 ${group === "all" ? "border-og-ink bg-og-ink text-white" : "border-og-line bg-og-card text-og-ink"}`}>All <span className="font-og-mono tabular-nums">{inScope.length}</span></button>
          {COMPLIANCE_GROUPS.map((g) => {
            const dependsOnDocs = g.key !== "hold";
            const n = dependsOnDocs && docsUnavailable ? "—" : d.holds.isError && g.key === "hold" ? "—" : String(summary.counts[g.key]);
            return <button key={g.key} type="button" title={g.hint} aria-pressed={group === g.key} onClick={() => setGroup(g.key)} data-testid={`cg-${g.key}`} className={`min-h-11 rounded-full border px-3 text-sm md:min-h-8 ${group === g.key ? "border-og-ink bg-og-ink text-white" : "border-og-line bg-og-card text-og-ink"}`}>{g.label} <span className="font-og-mono tabular-nums">{n}</span></button>;
          })}
        </div>
        <ul className="list-disc space-y-0.5 pl-5 text-xs text-og-sub">
          <li>A caregiver can be in more than one group, so the groups are not added up.</li>
          <li>“Fully compliant” means CPR and TB verified and valid, none ending within 30 days, and no hold.</li>
          <li>CPR and TB are the only required work documents in the readiness records; no other training records exist there, so none are shown.</li>
          <li>Service-specific qualification is the service approval column. Open a caregiver to review or renew documents.</li>
        </ul>
      </section>
      <section aria-label="Caregivers" className="space-y-2">
        <div className="flex items-center gap-1.5"><h3 className="text-sm font-semibold text-og-ink">Caregivers</h3><InfoTip label="About Caregivers">Caregivers with their approvals, workload, coverage area and availability.</InfoTip></div>
        {failed.length > 0 ? <p data-testid="workforce-failed" className="text-sm text-red-700">Could not load {failed.join(", ")}. Those columns are shown as unavailable, not as empty or zero.</p> : null}
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-xs font-semibold text-og-sub">Search<input value={f.text} onChange={(e) => setF({ ...f, text: e.target.value })} className={field} placeholder="Name or code" /></label>
          <label className="text-xs font-semibold text-og-sub">Approved service<select value={f.serviceId} onChange={(e) => setF({ ...f, serviceId: e.target.value })} className={field}><option value="all">All services</option>{services.map(([id, n]) => <option key={id} value={id}>{n}</option>)}</select></label>
          <label className="text-xs font-semibold text-og-sub">Employment status<select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })} className={field}><option value="all">All</option><option value="active">Active</option><option value="ready">Ready</option><option value="onboarding">Onboarding</option><option value="inactive">Inactive</option></select></label>
          <label className="flex min-h-11 items-center gap-2 text-sm text-og-ink md:min-h-8"><input type="checkbox" checked={f.hasCapacity} onChange={(e) => setF({ ...f, hasCapacity: e.target.checked })} />Has weekly capacity left</label>
          <label className="flex min-h-11 items-center gap-2 text-sm text-og-ink md:min-h-8"><input type="checkbox" checked={f.complianceIssue} onChange={(e) => setF({ ...f, complianceIssue: e.target.checked })} />Compliance hold</label>
        </div>
        {d.roster.isLoading ? <p className="text-sm text-og-sub">Loading caregivers…</p> : null}
        {d.roster.data && shown.length === 0 ? <p className="text-sm text-og-sub" data-testid="workforce-empty">No caregivers match.</p> : null}
        {shown.length > 0 ? (
          <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Caregivers (scrolls sideways on small screens)">
            <table className="w-full min-w-[980px] border-collapse text-sm">
              <caption className="sr-only">Caregivers with employment status, approved services, agency-wide workload and capacity, coverage area, compliance and availability</caption>
              <thead><tr className="border-b border-og-line text-left text-xs font-semibold text-og-sub"><th scope="col" className="py-1 pr-2">Caregiver · employment status</th><th scope="col" className="px-2 py-1">Service approval</th><th scope="col" className="px-2 py-1 text-right">Workload this week (agency-wide)</th><th scope="col" className="px-2 py-1 text-right">Weekly and daily capacity</th><th scope="col" className="px-2 py-1">Coverage area</th><th scope="col" className="px-2 py-1">Compliance</th><th scope="col" className="py-1 pl-2"><span className="sr-only">Availability</span></th></tr></thead>
              <tbody>
                {shown.map((r) => <Row key={r.caregiverRecordId} r={r} approvalsFailed={d.approvals.isError} holdsFailed={d.holds.isError} docsUnavailable={docsUnavailable} availOpen={shownAvail === r.caregiverRecordId} onAvail={() => setShownAvail(shownAvail === r.caregiverRecordId ? null : r.caregiverRecordId)} />)}
              </tbody>
            </table>
          </div>
        ) : null}
        <details className="text-xs text-og-sub" data-testid="workforce-legend"><summary className="min-h-11 cursor-pointer py-2 font-semibold md:min-h-6 md:py-0">What each column means (eight different things)</summary>
          <ul className="list-disc space-y-0.5 pl-5">
            <li><strong>Employment status</strong>: onboarding, ready, active or inactive. Not a permission to take a shift.</li>
            <li><strong>Service approval</strong>: the services the agency approved the caregiver for today. Approval for two services does not make the caregiver eligible for a particular shift.</li>
            <li><strong>Availability</strong>: the hours the caregiver says they can work (open the row). It is not a schedule.</li>
            <li><strong>Compliance</strong>: CPR and TB records and any active hold, from the readiness records.</li>
            <li><strong>Training</strong>: only the required CPR and TB documents exist in the readiness records.</li>
            <li><strong>Weekly and daily capacity</strong>: the caregiver's own limit, else the agency policy, against their total scheduled time across all offices and clients.</li>
            <li><strong>Coverage area</strong>: the counties and offices on record. It shows where a caregiver may serve, not where they are scheduled.</li>
            <li><strong>Actual scheduling eligibility</strong>: decided for one shift at a time (time, client, service, availability, compliance, overlap, hours). See “Eligible caregivers” on each unfilled shift; the server checks it again on assignment.</li>
          </ul></details>
        <div data-testid="workforce-notes"><HelpLine>Remaining capacity is the caregiver's own weekly limit, else the agency policy ({policy?.applies && policy.maxWeeklyMinutes ? `${formatDuration(policy.maxWeeklyMinutes)} a week` : "no weekly policy set"}). A caregiver with no limit shows “No limit set”, not unlimited. Nothing here assigns anyone.</HelpLine></div>
      </section>
      </> : null}
    </Card>
  );
}

const GROUP_LABEL = Object.fromEntries(COMPLIANCE_GROUPS.map((g) => [g.key, g.label])) as Record<ComplianceGroup, string>;
function Row({ r, approvalsFailed, holdsFailed, docsUnavailable, availOpen, onAvail }: { r: Enriched; approvalsFailed: boolean; holdsFailed: boolean; docsUnavailable: boolean; availOpen: boolean; onAvail: () => void }) {
  const c = r.capacity;
  const doc = (label: string, status: string | null, until: string | null) => `${label}: ${status === "ok" ? `valid${until ? ` to ${until.slice(0, 10)}` : ""}` : status ? status.replace(/_/g, " ") : "unknown"}`;
  return (
    <>
      <tr className="border-b border-og-line" data-testid="workforce-row">
        <th scope="row" className="py-1 pr-2 text-left font-semibold text-og-ink"><Link className="underline" to={`/care-team/${r.caregiverRecordId}`}>{nameWithCode(r.name, r.caregiverCode, r.duplicateName)}</Link><span className="block text-xs font-normal capitalize text-og-sub">{r.status.replace("_", " ")}</span></th>
        <td className="px-2 py-1">{approvalsFailed ? "Unavailable" : r.services.length === 0 ? <span className="text-og-sub">None approved</span> : r.services.map((s) => <span key={s.serviceId} className="mr-1 inline-block rounded-full border border-og-line px-2 text-xs">{s.serviceName}</span>)}{r.services.length > 1 ? <HelpLine>Multi-service: eligibility is decided per shift</HelpLine> : null}</td>
        <td className="px-2 py-1 text-right font-og-mono tabular-nums">{formatDuration(c.scheduled)}</td>
        <td className={`px-2 py-1 text-right font-og-mono tabular-nums ${c.over > 0 ? "font-semibold text-red-700" : ""}`}>{c.over > 0 ? <span aria-hidden="true">● </span> : null}{capText(c)}<span className="block text-xs font-normal text-og-sub">{dayText(c)}</span>{c.enforced === "reports" ? <span className="block text-xs font-normal text-og-sub">limit is reported, not blocking</span> : null}</td>
        <td className="px-2 py-1 text-xs text-og-sub">{r.counties.length > 0 ? r.counties.join(", ") : "No county"}<span className="block">{r.offices.length > 0 ? r.offices.join(", ") : "No office"}</span></td>
        <td className="px-2 py-1 text-xs">
          {holdsFailed ? "Unavailable" : r.hold ? <span className="block font-semibold text-red-700"><span aria-hidden="true">● </span>On hold: {r.hold.reasons.map((x) => x.message || x.requirement).join("; ") || "see Compliance"}</span> : <span className="block text-og-sub">No hold</span>}
          {docsUnavailable ? <span className="block text-og-sub">Documents unavailable</span> : r.docs ? <span className="block text-og-sub">{doc("CPR", r.docs.cprStatus, r.docs.cprValidUntil)} · {doc("TB", r.docs.tbStatus, r.docs.tbValidUntil)}</span> : <span className="block text-og-sub">No document record</span>}
          {r.groups && r.groups.length > 0 ? <span className="block text-og-ink" data-testid="row-groups">{r.groups.map((g) => GROUP_LABEL[g]).join(" · ")}</span> : null}
        </td>
        <td className="py-1 pl-2 text-right"><button type="button" aria-expanded={availOpen} onClick={onAvail} className="min-h-11 text-sm font-semibold text-og-link underline md:min-h-8">Availability<span className="sr-only"> for {r.name}</span></button></td>
      </tr>
      {availOpen ? <tr className="border-b border-og-line"><td colSpan={7} className="px-2 py-1"><AvailabilityLine caregiverRecordId={r.caregiverRecordId} /></td></tr> : null}
    </>
  );
}
